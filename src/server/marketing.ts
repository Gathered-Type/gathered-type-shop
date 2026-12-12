import brand from "@/server/installation.json";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Locale } from "@/domain/types";
import {
  newsletterRequestSchema,
  newsletterPreferencesSchema,
} from "@/domain/marketing";
import { pool, transaction } from "./db";
import { ShopError } from "./auth";
import { storefrontUrl } from "./storefront-urls";
import { ShopMailError } from "./mail";
import { emailMessage } from "./email-template";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const emailOf = (s: string) => s.trim().toLowerCase();
const languages = (v: string[]) =>
  [...new Set(v)].filter((x) => x === "en" || x === "km").sort();
type DB = Pick<PoolClient, "query">;
export function signature(value: string) {
  if (!process.env.PAYLOAD_SECRET)
    throw new ShopError("Email preferences are temporarily unavailable", 503);
  return createHmac("sha256", process.env.PAYLOAD_SECRET)
    .update("shop-newsletter-v1:" + value)
    .digest("base64url");
}
export function equal(a: string, b: string) {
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
export async function ensureContact(db: DB, email: string, historical = false) {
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
export async function consent(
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
async function queueConfirmation(db: DB, c: any) {
  await db.query(
    "INSERT INTO shop.marketing_jobs(id,contact_id,kind,dedupe,data) VALUES($1,$2,'confirmation',$3,$4) ON CONFLICT(dedupe) DO NOTHING",
    [
      randomUUID(),
      c.id,
      `confirmation:${c.id}:${c.confirmation_nonce}:`,
      JSON.stringify({ nonce: c.confirmation_nonce }),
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
  if (c.suppression !== "none") return;
  const requested = languages([
    ...(c.status === "subscribed" && c.confirmed_at ? c.languages : []),
    ...(c.confirmation_nonce && c.confirmation_expires_at > new Date()
      ? c.requested_languages
      : []),
    locale,
  ]);
  // Repeated requests are quiet; one additional language may replace the challenge.
  if (
    c.confirmation_sent_at &&
    Date.now() - c.confirmation_sent_at.getTime() < 15 * 60 * 1000 &&
    c.confirmation_nonce &&
    JSON.stringify(requested) === JSON.stringify(c.requested_languages)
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
  await queueConfirmation(db, updated);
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
      return {
        ok: true,
        contactId: c.id,
        manageToken: newsletterToken(c, "manage"),
      };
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
    return {
      ok: true,
      contactId: updated.id,
      manageToken: newsletterToken(updated, "manage"),
    };
  });
}
function preferences(c: any) {
  return {
    email: c.email,
    status: c.status === "subscribed" && !c.confirmed_at ? "none" : c.status,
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
    if (d.subscribed && (c.status !== "subscribed" || !c.confirmed_at)) {
      const updated = (
        await db.query(
          "UPDATE shop.marketing_contacts SET requested_languages=$2,confirmation_nonce=$3,confirmation_expires_at=now()+interval '48 hours',confirmation_sent_at=now(),version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
          [c.id, next, randomUUID()],
        )
      ).rows[0];
      await queueConfirmation(db, updated);
      return { ...preferences(updated), confirmationRequired: true };
    }
    const state = d.subscribed ? "subscribed" : "unsubscribed";
    if (
      d.subscribed &&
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
        label: locale === "km" ? "គ្រប់គ្រងជម្រើសអ៊ីមែល" : "Manage email preferences",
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
      await db.query(
        "UPDATE shop.marketing_contacts SET facts=$2,facts_hash=$3,evaluated_at=now() WHERE id=$1",
        [c.id, JSON.stringify(data), h],
      );
    }
    return contacts.length;
  });
}
export async function runMarketingJobs(
  sendConfirmation: (
    mail: ReturnType<typeof newsletterConfirmationMail>,
    dedupe: string,
  ) => Promise<void>,
) {
  const results = [];
  const deadline = Date.now() + 25000;
  for (let i = 0; i < 5; i++) {
    if (Date.now() > deadline) break;
    const job = await transaction(async (db) => {
      const j = (
        await db.query(
          "SELECT * FROM shop.marketing_jobs WHERE ((state='pending' AND next_at<=now()) OR (state='running' AND lease_until<now())) AND kind='confirmation' AND (SELECT active_provider<>'none' FROM shop.email_delivery_settings WHERE id=true) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",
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
          const c = (
            await connection.query(
              "SELECT * FROM shop.marketing_contacts WHERE id=$1",
              [job.contact_id],
            )
          ).rows[0];
          if (job.data.downloadId) {
            const { downloadMail } = await import("./download-signups");
            const message = await downloadMail(
              connection,
              c,
              job.data.downloadId,
            );
            if (message) await sendConfirmation(message, job.dedupe);
          } else if (
            c.suppression === "none" &&
            c.confirmation_nonce === job.data.nonce &&
            c.confirmation_expires_at?.getTime() > Date.now()
          )
            await sendConfirmation(newsletterConfirmationMail(c), job.dedupe);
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
          [job.id, job.lease_token, "processing_failed"],
        );
      results.push({ id: job.id, ok: false });
    }
  }
  return results;
}
