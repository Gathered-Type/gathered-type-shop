import brand from "@/server/installation.json";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Actor, Locale } from "@/domain/types";
import {
  newsletterRequestSchema,
  newsletterPreferencesSchema,
} from "@/domain/marketing";
import { pool, transaction } from "./db";
import { requireRole, ShopError } from "./auth";
import {
  MauticClient,
  MauticError,
  mauticConfigured,
  publicMarketingError,
  requireConfigured,
} from "./mautic";
import { storefrontUrl } from "./storefront-urls";
import { ShopMailError } from "./mail";
import { emailMessage } from "./email-template";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const emailOf = (s: string) => s.trim().toLowerCase();
const languages = (v: string[]) =>
  [...new Set(v)].filter((x) => x === "en" || x === "km").sort();
type DB = Pick<PoolClient, "query">;
function signature(value: string) {
  if (!process.env.PAYLOAD_SECRET)
    throw new ShopError("Email preferences are temporarily unavailable", 503);
  return createHmac("sha256", process.env.PAYLOAD_SECRET)
    .update("shop-newsletter-v1:" + value)
    .digest("base64url");
}
function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function newsletterToken(c: any, kind: "confirm" | "manage") {
  const body = [
    kind,
    c.id,
    kind === "confirm" ? c.confirmation_nonce : c.manage_nonce,
  ].join(".");
  return body + "." + signature(body);
}
function parseToken(token: string, kind: "confirm" | "manage") {
  const p = token.split(".");
  if (
    p.length !== 4 ||
    p[0] !== kind ||
    !z.uuid().safeParse(p[1]).success ||
    !z.uuid().safeParse(p[2]).success ||
    !equal(p[3], signature(p.slice(0, 3).join(".")))
  )
    throw new ShopError("This email link is invalid or has expired", 404);
  return { id: p[1], nonce: p[2] };
}
async function contactByToken(
  db: DB,
  token: string,
  kind: "confirm" | "manage",
  lock = false,
) {
  const p = parseToken(token, kind);
  const c = (
    await db.query(
      `SELECT * FROM shop.marketing_contacts WHERE id=$1 ${lock ? "FOR UPDATE" : ""}`,
      [p.id],
    )
  ).rows[0];
  if (
    !c ||
    (kind === "confirm" ? c.confirmation_nonce : c.manage_nonce) !== p.nonce ||
    (kind === "confirm" &&
      (!c.confirmation_expires_at ||
        c.confirmation_expires_at.getTime() < Date.now()))
  )
    throw new ShopError("This email link is invalid or has expired", 404);
  return c;
}
async function ensureContact(db: DB, email: string, historical = false) {
  const inserted = await db.query(
    "INSERT INTO shop.marketing_contacts(id,email,manage_nonce,historical) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id",
    [randomUUID(), email, randomUUID(), historical],
  );
  if (inserted.rowCount) {
    const block = (
      await db.query(
        "SELECT status FROM shop.consents WHERE lower(btrim(email))=$1 AND status IN ('unsubscribed','opt-out','bounced','suppressed') AND created_at>COALESCE((SELECT max(created_at) FROM shop.consents WHERE lower(btrim(email))=$1 AND status='confirmed'),'1970-01-01') ORDER BY created_at DESC LIMIT 1",
        [email],
      )
    ).rows[0];
    if (block)
      await db.query(
        "UPDATE shop.marketing_contacts SET status='unsubscribed',suppression=CASE WHEN $2='bounced' THEN 'bounced' ELSE 'none' END WHERE id=$1",
        [inserted.rows[0].id, block.status],
      );
  }
  return (
    await db.query(
      "SELECT * FROM shop.marketing_contacts WHERE email=$1 FOR UPDATE",
      [email],
    )
  ).rows[0];
}
async function consent(
  db: DB,
  c: any,
  status: string,
  locales: string[],
  provenance: string,
) {
  for (const locale of locales.length ? locales : ["en"])
    await db.query(
      "INSERT INTO shop.consents(id,email,locale,status,provenance) VALUES($1,$2,$3,$4,$5)",
      [randomUUID(), c.email, locale, status, provenance],
    );
}
async function queue(db: DB, c: any, kind = "sync", suffix = "") {
  await db.query(
    "INSERT INTO shop.marketing_jobs(id,contact_id,kind,dedupe,data) VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe) DO NOTHING",
    [
      randomUUID(),
      c.id,
      kind,
      `${kind}:${c.id}:${kind === "confirmation" ? c.confirmation_nonce : c.version + ":" + c.facts_hash}:${suffix}`,
      JSON.stringify(
        kind === "confirmation" ? { nonce: c.confirmation_nonce } : {},
      ),
    ],
  );
}
export async function requestNewsletter(input: unknown) {
  const d = newsletterRequestSchema.parse(input);
  await transaction((db) =>
    requestConfirmation(db, d.email, d.locale, "shop-newsletter-v2"),
  );
  return { ok: true };
}
/** Asks an email to confirm book news; nobody joins without clicking the link. */
export async function requestConfirmation(
  db: DB,
  email: string,
  locale: Locale,
  provenance: string,
) {
  signature("configuration-check");
  const c = await ensureContact(db, emailOf(email));
  const requested = languages([
    ...c.languages,
    ...c.requested_languages,
    locale,
  ]);
  // Repeated requests are quiet; one additional language may replace the challenge.
  if (
    c.confirmation_sent_at &&
    Date.now() - c.confirmation_sent_at.getTime() < 15 * 60 * 1000 &&
    requested.length === c.requested_languages.length
  )
    return;
  const rate = (
    await db.query(
      "INSERT INTO shop.rate_limits(key,count,until) VALUES($1,1,now()+interval '1 day') ON CONFLICT(key) DO UPDATE SET count=CASE WHEN shop.rate_limits.until<now() THEN 1 ELSE shop.rate_limits.count+1 END,until=CASE WHEN shop.rate_limits.until<now() THEN now()+interval '1 day' ELSE shop.rate_limits.until END RETURNING count",
      ["newsletter:" + digest(c.email)],
    )
  ).rows[0];
  if (rate.count > 3) return;
  const updated = (
    await db.query(
      "UPDATE shop.marketing_contacts SET status=CASE WHEN status='none' THEN 'pending' ELSE status END,requested_languages=$2,confirmation_nonce=$3,confirmation_expires_at=now()+interval '48 hours',confirmation_sent_at=now(),updated_at=now() WHERE id=$1 RETURNING *",
      [c.id, requested, randomUUID()],
    )
  ).rows[0];
  await consent(db, updated, "pending-confirmation", [locale], provenance);
  await queue(db, updated, "confirmation");
}
export async function confirmNewsletter(token: string) {
  return transaction(async (db) => {
    const c = await contactByToken(db, token, "confirm", true);
    if (
      c.status === "subscribed" &&
      c.confirmed_at &&
      c.confirmation_sent_at &&
      c.confirmed_at.getTime() >= c.confirmation_sent_at.getTime() &&
      JSON.stringify(languages(c.languages)) ===
        JSON.stringify(languages(c.requested_languages))
    )
      return { ok: true, manageToken: newsletterToken(c, "manage") };
    const updated = (
      await db.query(
        "UPDATE shop.marketing_contacts SET status='subscribed',historical=false,languages=requested_languages,confirmed_at=now(),version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
        [c.id],
      )
    ).rows[0];
    await consent(
      db,
      updated,
      "confirmed",
      updated.languages,
      "shop-email-confirmation-v2",
    );
    await queue(db, updated);
    return { ok: true, manageToken: newsletterToken(updated, "manage") };
  });
}
function preferences(c: any) {
  return {
    email: c.email,
    status: c.status,
    languages: c.languages,
    suppression: c.suppression,
    version: c.version,
  };
}
export async function newsletterPreferences(token: string) {
  return preferences(await contactByToken(pool, token, "manage"));
}
export async function saveNewsletterPreferences(input: unknown) {
  const d = newsletterPreferencesSchema.parse(input);
  return transaction(async (db) => {
    const c = await contactByToken(db, d.token, "manage", true);
    if (c.version !== d.version)
      throw new ShopError("Preferences changed. Reload before saving.", 409);
    const next = languages(d.languages);
    if (d.subscribed && c.status !== "subscribed") {
      const updated = (
        await db.query(
          "UPDATE shop.marketing_contacts SET requested_languages=$2,confirmation_nonce=$3,confirmation_expires_at=now()+interval '48 hours',confirmation_sent_at=now(),version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
          [c.id, next, randomUUID()],
        )
      ).rows[0];
      await queue(db, updated, "confirmation");
      return { ...preferences(updated), confirmationRequired: true };
    }
    const state = d.subscribed ? "subscribed" : "unsubscribed";
    if (
      c.status === state &&
      JSON.stringify(languages(c.languages)) === JSON.stringify(next)
    )
      return { ...preferences(c), confirmationRequired: false };
    const updated = (
      await db.query(
        "UPDATE shop.marketing_contacts SET status=$2,languages=$3,requested_languages=$3,confirmation_nonce=NULL,confirmation_expires_at=NULL,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
        [c.id, state, next],
      )
    ).rows[0];
    await consent(db, updated, state, next, "shop-email-preferences-v2");
    await queue(db, updated);
    return { ...preferences(updated), confirmationRequired: false };
  });
}
export function newsletterConfirmationMail(c: any) {
  const locale: Locale = c.requested_languages.includes("km") ? "km" : "en";
  const confirm =
    storefrontUrl(locale, "/newsletter-preferences") +
    "#" +
    newsletterToken(c, "confirm");
  const manage =
    storefrontUrl(locale, "/newsletter-preferences") +
    "#" +
    newsletterToken(c, "manage");
  return {
    to: c.email,
    subject:
      locale === "km"
        ? `Book news · បញ្ជាក់ការជាវព័ត៌មានសៀវភៅ | ${brand.name.km}`
        : `Confirm your book-news subscription | ${brand.name.en}`,
    ...emailMessage({
      locale,
      category: "Book news",
      title:
        locale === "km"
          ? "បញ្ជាក់ការជាវព័ត៌មានសៀវភៅ"
          : "Confirm your book-news subscription",
      paragraphs:
        locale === "km"
          ? [
              "សូមបញ្ជាក់ថាអ្នកចង់ទទួលព័ត៌មានសៀវភៅតាមអ៊ីមែល។ តំណនេះមានសុពលភាព ៤៨ ម៉ោង។",
              "ប្រសិនបើអ្នកមិនបានស្នើសុំ សូមមិនអើពើអ៊ីមែលនេះ។",
            ]
          : [
              "Please confirm that you want to receive book news by email. This link is valid for 48 hours.",
              "If you did not request this, you can ignore this email.",
            ],
      details: [
        [
          locale === "km" ? "ភាសា" : "Languages",
          c.requested_languages
            .map((v: string) => (v === "km" ? "ខ្មែរ" : "English"))
            .join(", "),
        ],
      ],
      action: {
        label:
          locale === "km" ? "បញ្ជាក់ការជាវ" : "Confirm book-news subscription",
        url: confirm,
      },
      secondary: {
        label:
          locale === "km"
            ? "គ្រប់គ្រងជម្រើសអ៊ីមែល"
            : "Manage email preferences",
        url: manage,
      },
    }),
  };
}
async function facts(db: DB, email: string) {
  const r = (
    await db.query(
      "SELECT count(*)::int AS count,COALESCE(sum((quote->>'total')::bigint-refunded),0)::text AS net,max(created_at) AS last FROM shop.orders WHERE lower(btrim(customer->>'email'))=$1 AND payment IN ('confirmed','partially-refunded','refunded') AND NOT reporting_excluded",
      [email],
    )
  ).rows[0];
  const name =
    (
      await db.query(
        "SELECT name FROM (SELECT data->>'name' AS name,0 AS priority,updated_at AS at FROM shop.customers WHERE NOT archived AND lower(btrim(data->>'email'))=$1 UNION ALL SELECT customer->>'name',1,created_at FROM shop.orders WHERE lower(btrim(customer->>'email'))=$1) contacts ORDER BY priority,at DESC LIMIT 1",
        [email],
      )
    ).rows[0]?.name || "";
  const n = BigInt(r.net);
  return {
    name: String(name).slice(0, 200),
    paidOrders: r.count,
    netUsd:
      (n / 100n).toString() + "." + (n % 100n).toString().padStart(2, "0"),
    lastOrder: r.last?.toISOString() || null,
  };
}
export async function discoverMarketingContacts(historical = false) {
  // New post-install purchases are discovered durably; old purchases require the explicit backfill.
  return transaction(async (db) => {
    const emails = (
      await db.query(
        `WITH source AS (
          SELECT lower(btrim(customer->>'email')) AS email,locale,created_at FROM shop.orders WHERE COALESCE(customer->>'email','')<>''
          UNION ALL SELECT lower(btrim(data->>'email')),COALESCE(data->>'locale','en'),updated_at AS created_at FROM shop.customers c WHERE NOT archived AND COALESCE(data->>'email','')<>'' AND NOT EXISTS(SELECT 1 FROM shop.ghost_entries e WHERE e.customer_id=c.id) AND NOT EXISTS(SELECT 1 FROM shop.download_signups d WHERE d.customer_id=c.id)
          UNION ALL SELECT lower(btrim(email)),locale,created_at FROM shop.consents WHERE status='opt-in' AND provenance='shop-form-v1'
        ) SELECT DISTINCT ON (s.email) s.email,s.locale FROM source s WHERE ($1::boolean OR s.created_at>=(SELECT capture_from FROM shop.marketing_settings WHERE id=true)) AND NOT EXISTS(SELECT 1 FROM shop.marketing_contacts c WHERE c.email=s.email) ORDER BY s.email,s.created_at DESC`,
        [historical],
      )
    ).rows;
    let created = 0;
    for (const r of emails
      .filter((r) => z.email().max(254).safeParse(r.email).success)
      .slice(0, 100)) {
      if (!z.email().max(254).safeParse(r.email).success) continue;
      const c = await ensureContact(db, r.email, historical);
      await enrollCustomer(db, c, r.locale === "km" ? "km" : "en");
      created++;
    }
    return created;
  });
}
async function enrollCustomer(db: DB, c: any, locale: Locale) {
  if (!["none", "pending"].includes(c.status) || c.suppression !== "none")
    return c;
  const selected = c.languages.length ? c.languages : [locale];
  const updated = (
    await db.query(
      "UPDATE shop.marketing_contacts SET status='subscribed',languages=$2,requested_languages=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
      [c.id, selected],
    )
  ).rows[0];
  await consent(
    db,
    updated,
    "owner-enrolled",
    selected,
    "owner-newsletter-enrollment-2026-10-26",
  );
  await queue(db, updated);
  return updated;
}
export async function importMarketingConsent(input: unknown, apply = false) {
  const rows = z
    .array(
      z
        .object({
          email: z.email().max(254).transform(emailOf),
          languages: z
            .array(z.enum(["en", "km"]))
            .min(1)
            .max(2),
          status: z.enum(["confirmed", "unsubscribed", "bounced"]),
          at: z.iso.datetime(),
          evidence: z.string().trim().min(1).max(1000),
        })
        .strict(),
    )
    .max(10000)
    .parse(input);
  if (rows.some((r) => Date.parse(r.at) > Date.now()))
    throw new ShopError("Consent evidence cannot be dated in the future");
  // Suppression wins within a reviewed manifest, even when a conflicting positive row appears later.
  const selected = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const old = selected.get(row.email);
    if (
      !old ||
      row.status !== "confirmed" ||
      (old.status === "confirmed" && old.at < row.at)
    )
      selected.set(row.email, row);
  }
  const summary = {
    contacts: selected.size,
    confirmed: [...selected.values()].filter((r) => r.status === "confirmed")
      .length,
    suppressed: [...selected.values()].filter((r) => r.status !== "confirmed")
      .length,
    applied: 0,
    skipped: 0,
  };
  if (!apply) return { ...summary, mode: "dry-run" };
  const hash = digest(JSON.stringify(rows));
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "marketing-import:" + hash,
    ]);
    const prior = (
      await db.query(
        "SELECT summary FROM shop.marketing_import_batches WHERE hash=$1",
        [hash],
      )
    ).rows[0];
    if (prior) return { ...prior.summary, replayed: true };
    for (const row of [...selected.values()].sort((a, b) =>
      a.email.localeCompare(b.email),
    )) {
      const c = await ensureContact(db, row.email, true);
      if (
        row.status === "confirmed" &&
        (c.status === "subscribed" ||
          c.status === "unsubscribed" ||
          c.suppression !== "none")
      ) {
        summary.skipped++;
        continue;
      }
      const updated = (
        await db.query(
          "UPDATE shop.marketing_contacts SET status=$2,languages=$3,requested_languages=$3,historical=true,confirmed_at=CASE WHEN $2='subscribed' THEN $4::timestamptz ELSE confirmed_at END,suppression=CASE WHEN $5 THEN 'bounced' ELSE suppression END,confirmation_nonce=NULL,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
          [
            c.id,
            row.status === "confirmed" ? "subscribed" : "unsubscribed",
            languages(row.languages),
            row.at,
            row.status === "bounced",
          ],
        )
      ).rows[0];
      await consent(
        db,
        updated,
        row.status,
        updated.languages,
        "reviewed-marketing-import:" + digest(row.evidence).slice(0, 16),
      );
      await queue(db, updated);
      summary.applied++;
    }
    const result = { ...summary, mode: "applied" };
    await db.query(
      "INSERT INTO shop.marketing_import_batches(hash,summary) VALUES($1,$2)",
      [hash, JSON.stringify(result)],
    );
    return result;
  });
}
export async function refreshMarketingFacts(limit = 25) {
  return transaction(async (db) => {
    const contacts = (
      await db.query(
        "SELECT * FROM shop.marketing_contacts ORDER BY evaluated_at,id LIMIT $1 FOR UPDATE SKIP LOCKED",
        [limit],
      )
    ).rows;
    for (const c of contacts) {
      const data = await facts(db, c.email),
        h = digest(JSON.stringify(data));
      if (["none", "pending"].includes(c.status)) {
        const customer = (
          await db.query(
            "SELECT locale FROM shop.orders WHERE lower(btrim(customer->>'email'))=$1 UNION ALL SELECT COALESCE(data->>'locale','en') AS locale FROM shop.customers WHERE NOT archived AND lower(btrim(data->>'email'))=$1 LIMIT 1",
            [c.email],
          )
        ).rows[0];
        if (customer)
          await enrollCustomer(db, c, customer.locale === "km" ? "km" : "en");
      }
      const updated = (
        await db.query(
          "UPDATE shop.marketing_contacts SET facts=$2,facts_hash=$3,evaluated_at=now() WHERE id=$1 RETURNING *",
          [c.id, JSON.stringify(data), h],
        )
      ).rows[0];
      if (h !== c.facts_hash || !c.last_synced_at) await queue(db, updated);
    }
    return contacts.length;
  });
}
function remoteSuppression(remote: any) {
  const rows = remote.doNotContact.filter((r: any) => r.channel === "email");
  if (rows.some((r: any) => Number(r.reason) === 2)) return "bounced";
  if (rows.some((r: any) => Number(r.reason) === 1)) return "unsubscribed";
  return rows.length ? "manual" : "none";
}
async function syncContact(id: string, client: MauticClient) {
  let c = (
    await pool.query("SELECT * FROM shop.marketing_contacts WHERE id=$1", [id])
  ).rows[0];
  let remote = c.mautic_id
    ? await client.contact(Number(c.mautic_id))
    : await client.find(c.email);
  if (!remote)
    remote = await client.create({
      email: c.email,
      ppshop_contact_id: c.id,
      ppshop_news_en: 0,
      ppshop_news_km: 0,
    });
  if (emailOf(remote.fields.all.email) !== c.email)
    throw new MauticError("contact_identity_review");
  // Retain a mapping before further requests, including when the remote create acknowledgement was lost.
  await pool.query(
    "UPDATE shop.marketing_contacts SET mautic_id=$2 WHERE id=$1",
    [id, remote.id],
  );
  c = await transaction(async (db) => {
    const old = (
      await db.query(
        "SELECT * FROM shop.marketing_contacts WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    // A new remote contact has no knowledge of a previously imported bounce.
    // Only an explicit reviewed correction may clear that local delivery block.
    const observed = remoteSuppression(remote);
    const suppression = old.suppression === "bounced" ? "bounced" : observed;
    const state = suppression === "unsubscribed" ? "unsubscribed" : old.status;
    if (suppression !== old.suppression || state !== old.status) {
      const updated = (
        await db.query(
          "UPDATE shop.marketing_contacts SET suppression=$2,status=$3,confirmation_nonce=CASE WHEN $2='none' THEN confirmation_nonce ELSE NULL END,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
          [id, suppression, state],
        )
      ).rows[0];
      if (state !== old.status)
        await consent(
          db,
          updated,
          state,
          old.languages,
          "mautic-channel-webhook-v1",
        );
      return updated;
    }
    return old;
  });
  const active = c.status === "subscribed" && c.suppression === "none";
  const fields = {
    ppshop_contact_id: c.id,
    ppshop_name: c.facts.name || "",
    ppshop_news_en: active && c.languages.includes("en") ? 1 : 0,
    ppshop_news_km: active && c.languages.includes("km") ? 1 : 0,
    ppshop_customer: c.facts.paidOrders > 0 ? 1 : 0,
    ppshop_historical: c.historical ? 1 : 0,
    ppshop_paid_orders: c.facts.paidOrders || 0,
    ppshop_net_usd: c.facts.netUsd || "0.00",
    ppshop_last_order: c.facts.lastOrder
      ? c.facts.lastOrder.replace("T", " ").replace(/\.\d+Z$/, "")
      : "",
    ppshop_preferences_url:
      storefrontUrl(
        c.languages.includes("km") ? "km" : "en",
        "/newsletter-preferences",
      ) +
      "#" +
      newsletterToken(c, "manage"),
  };
  await client.update(remote.id, fields);
  await transaction(async (db) => {
    const fresh = (
      await db.query(
        "SELECT * FROM shop.marketing_contacts WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (fresh.version === c.version && fresh.facts_hash === c.facts_hash)
      await db.query(
        "UPDATE shop.marketing_contacts SET synced_hash=$2,last_synced_at=now() WHERE id=$1",
        [id, digest(JSON.stringify(fields))],
      );
    else await queue(db, fresh);
  });
}
export async function runMarketingJobs(
  sendConfirmation: (
    mail: ReturnType<typeof newsletterConfirmationMail>,
    dedupe: string,
  ) => Promise<void>,
  client = new MauticClient(),
) {
  const enabled = (
    await pool.query(
      "SELECT enabled FROM shop.marketing_settings WHERE id=true",
    )
  ).rows[0].enabled;
  if (enabled) {
    await discoverMarketingContacts();
    await refreshMarketingFacts();
  }
  const results = [];
  const deadline = Date.now() + 25000;
  for (let i = 0; i < 5; i++) {
    if (Date.now() > deadline) break;
    const job = await transaction(async (db) => {
      const j = (
        await db.query(
          "SELECT * FROM shop.marketing_jobs WHERE ((state='pending' AND next_at<=now()) OR (state='running' AND lease_until<now())) AND ((kind='confirmation' AND (SELECT active_provider<>'none' FROM shop.email_delivery_settings WHERE id=true)) OR (kind='sync' AND (SELECT enabled FROM shop.marketing_settings WHERE id=true))) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",
        )
      ).rows[0];
      if (!j) return null;
      const token = randomUUID();
      await db.query(
        "UPDATE shop.marketing_jobs SET state='running',lease_token=$2,lease_until=now()+interval '2 minutes',tries=tries+1 WHERE id=$1",
        [j.id, token],
      );
      return { ...j, lease_token: token };
    });
    if (!job) break;
    try {
      // Session-level lock prevents two leases for the same contact making concurrent remote creates.
      const connection = await pool.connect();
      try {
        const locked = (
          await connection.query(
            "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
            ["marketing:" + job.contact_id],
          )
        ).rows[0].locked;
        if (!locked) throw new Error("contact_busy");
        try {
          if (job.kind === "sync") await syncContact(job.contact_id, client);
          else {
            const c = (
              await pool.query(
                "SELECT * FROM shop.marketing_contacts WHERE id=$1",
                [job.contact_id],
              )
            ).rows[0];
            if (
              c.confirmation_nonce === job.data.nonce &&
              c.confirmation_expires_at?.getTime() > Date.now()
            )
              await sendConfirmation(newsletterConfirmationMail(c), job.dedupe);
          }
        } finally {
          await connection.query("SELECT pg_advisory_unlock(hashtext($1))", [
            "marketing:" + job.contact_id,
          ]);
        }
      } finally {
        connection.release();
      }
      await pool.query(
        "UPDATE shop.marketing_jobs SET state='done',finished_at=now(),error=NULL WHERE id=$1 AND lease_token=$2",
        [job.id, job.lease_token],
      );
      results.push({ id: job.id, ok: true });
    } catch (e) {
      if (e instanceof ShopMailError && e.code === "delivery_disabled") {
        await pool.query(
          "UPDATE shop.marketing_jobs SET state='pending',tries=GREATEST(0,tries-1),next_at=now()+interval '1 minute',error='delivery_disabled' WHERE id=$1 AND lease_token=$2",
          [job.id, job.lease_token],
        );
      } else
        await pool.query(
          "UPDATE shop.marketing_jobs SET state=CASE WHEN tries>=10 THEN 'failed' ELSE 'pending' END,next_at=now()+interval '5 minutes',error=$3 WHERE id=$1 AND lease_token=$2",
          [job.id, job.lease_token, publicMarketingError(e)],
        );
      results.push({ id: job.id, ok: false });
    }
  }
  return results;
}
export async function receiveMauticWebhook(
  raw: string,
  signatureHeader: string | null,
) {
  const secret = process.env.MAUTIC_WEBHOOK_SECRET;
  if (!secret) throw new ShopError("Webhook unavailable", 503);
  const expected = createHmac("sha256", secret).update(raw).digest("base64");
  if (!signatureHeader || !equal(expected, signatureHeader))
    throw new ShopError("Webhook authentication failed", 401);
  const input = z
    .record(z.string(), z.array(z.unknown()))
    .parse(JSON.parse(raw));
  const events = input["mautic.lead_channel_subscription_changed"] || [];
  if (events.length > 100) throw new ShopError("Webhook batch too large", 413);
  return transaction(async (db) => {
    const hash = digest(raw);
    if (
      !(
        await db.query(
          "INSERT INTO shop.marketing_webhook_receipts(hash) VALUES($1) ON CONFLICT DO NOTHING RETURNING hash",
          [hash],
        )
      ).rowCount
    )
      return { ok: true };
    for (const rawEvent of events) {
      const event = z
        .object({
          channel: z.string(),
          new_status: z.string(),
          contact: z.object({ id: z.number().int().positive() }),
        })
        .passthrough()
        .parse(rawEvent);
      if (event.channel !== "email") continue;
      const c = (
        await db.query(
          "SELECT * FROM shop.marketing_contacts WHERE mautic_id=$1 FOR UPDATE",
          [event.contact.id],
        )
      ).rows[0];
      if (!c) continue;
      let updated = c;
      if (["unsubscribed", "bounced", "manual"].includes(event.new_status))
        updated = (
          await db.query(
            "UPDATE shop.marketing_contacts SET suppression=CASE WHEN suppression='bounced' THEN suppression ELSE 'review' END,confirmation_nonce=NULL,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
            [c.id],
          )
        ).rows[0];
      // Never trust contactable callbacks as a new opt-in; inspect current DNC state through the API.
      await queue(db, updated, "sync", "webhook:" + hash);
    }
    return { ok: true };
  });
}
export async function marketingStatus(a: Actor) {
  requireRole(a, ["admin", "manager"]);
  const [settings, counts, jobs] = await Promise.all([
    pool.query("SELECT * FROM shop.marketing_settings WHERE id=true"),
    pool.query(
      "SELECT status,suppression,count(*)::int AS count FROM shop.marketing_contacts GROUP BY status,suppression ORDER BY status,suppression",
    ),
    pool.query(
      "SELECT id,kind,state,tries,error,created_at,next_at,finished_at FROM shop.marketing_jobs WHERE state<>'done' ORDER BY created_at DESC LIMIT 30",
    ),
  ]);
  return {
    settings: settings.rows[0],
    configured: mauticConfigured(),
    webhookConfigured: !!process.env.MAUTIC_WEBHOOK_SECRET,
    counts: counts.rows,
    jobs: jobs.rows,
  };
}
export async function saveMarketingSettings(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = z
    .object({
      enabled: z.boolean(),
      version: z.number().int().positive(),
      reason: z.string().trim().min(1).max(1000),
    })
    .strict()
    .parse(input);
  if (d.enabled) {
    requireConfigured();
    if (!process.env.MAUTIC_WEBHOOK_SECRET)
      throw new ShopError(
        "Configure Mautic unsubscribe verification before enabling synchronization",
        409,
      );
    const readiness = await new MauticClient().setup(false);
    if (readiness.missingFields.length || readiness.missingSegments.length)
      throw new ShopError(
        "Finish the Mautic fields and audience setup before enabling synchronization",
        409,
      );
  }
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(82193070)");
    const c = (
      await db.query(
        "SELECT * FROM shop.marketing_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    if (
      d.enabled &&
      (await db.query("SELECT enabled FROM shop.ghost_settings WHERE id=true"))
        .rows[0]?.enabled
    )
      throw new ShopError(
        "Disable Ghost synchronization before enabling Mautic",
        409,
      );
    if (c.version !== d.version)
      throw new ShopError(
        "Marketing settings changed. Refresh before saving.",
        409,
      );
    await db.query(
      "UPDATE shop.marketing_settings SET enabled=$1,version=version+1 WHERE id=true",
      [d.enabled],
    );
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
      [
        randomUUID(),
        a.id,
        "marketing-settings",
        "marketing",
        JSON.stringify({ enabled: d.enabled, reason: d.reason }),
      ],
    );
    return { ok: true };
  });
}
export async function retryMarketingJob(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = z
    .object({ id: z.uuid(), reason: z.string().trim().min(1).max(1000) })
    .strict()
    .parse(input);
  return transaction(async (db) => {
    const j = (
      await db.query(
        "UPDATE shop.marketing_jobs SET state='pending',tries=0,next_at=now(),error=NULL,lease_token=NULL,lease_until=NULL WHERE id=$1 AND state='failed' RETURNING id",
        [d.id],
      )
    ).rows[0];
    if (!j)
      throw new ShopError("Only failed marketing jobs can be retried", 409);
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
      [
        randomUUID(),
        a.id,
        "marketing-retry",
        d.id,
        JSON.stringify({ reason: d.reason }),
      ],
    );
    return { ok: true };
  });
}
