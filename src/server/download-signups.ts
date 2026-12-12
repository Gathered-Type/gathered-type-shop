import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { emailMessage } from "./email-template";
import { storefrontUrl } from "./storefront-urls";
import type { Actor, Product } from "@/domain/types";
import { installedBookResources } from "./book-resources";
import { resourceUrl } from "@/domain/book-resources";
import {
  downloadSignupRequest,
  signupContact,
  signupWords,
  signupGated,
} from "@/domain/download-signups";
import { csv } from "@/domain/operations";
import { requireRole, ShopError } from "./auth";
import { pool, transaction } from "./db";
import { resolveOrderCustomer } from "./customers";
import {
  ensureContact,
  consent,
  signature,
  equal,
  newsletterToken,
} from "./marketing";

const CONSENT = "download-newsletter-v2";
export const downloadCookie = "shop_downloads";
export const accessSeconds = 365 * 86400;

export function downloadAccess(contactId: string) {
  const body = `${contactId}.${Date.now() + accessSeconds * 1000}`;
  return body + "." + signature("access:" + body);
}
export async function hasDownloadAccess(value?: string) {
  if (!value) return false;
  const parts = value.split(".");
  const [id, expires, supplied] = parts;
  if (
    parts.length !== 3 ||
    !z.uuid().safeParse(id).success ||
    !(Number(expires) > Date.now()) ||
    !equal(supplied, signature("access:" + id + "." + expires))
  )
    return false;
  return Boolean(
    (
      await pool.query(
        "SELECT 1 FROM shop.marketing_contacts WHERE id=$1 AND status='subscribed' AND confirmed_at IS NOT NULL AND suppression='none'",
        [id],
      )
    ).rowCount,
  );
}

function available(
  product: Product | undefined,
  locale: "en" | "km",
  resourceId: string,
) {
  if (!product?.active || !product.visible.includes(locale)) return;
  return installedBookResources(product).find(
    (r) =>
      r.id === resourceId &&
      signupGated(r) &&
      r.shops.includes(locale) &&
      resourceUrl(r.url),
  );
}

export async function recordDownloadSignup(input: unknown) {
  const d = downloadSignupRequest.parse(input);
  // Bots that fill the hidden field get the same answer and record nothing.
  if (d.website) return { ok: true, newsletter: false };
  const parsed = signupContact(d);
  if ("problem" in parsed)
    throw new ShopError(
      signupWords.en.problems[parsed.problem],
      400,
      "download_" + parsed.problem,
    );
  const { contact } = parsed;
  const product = (
    await pool.query("SELECT data FROM shop.products WHERE id=$1", [
      d.productId,
    ])
  ).rows[0]?.data as Product | undefined;
  if (!available(product, d.locale, d.resourceId))
    throw new ShopError(
      "This download is not available",
      404,
      "download_unavailable",
    );
  const snapshot = { ...contact, consent: CONSENT, newsletterRequested: true };
  const result = { ok: true, newsletter: true };
  return transaction(async (db) => {
    // A retried request (same ID) records once; changed details need a new ID.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "download-signup:" + d.id,
    ]);
    const prior = (
      await db.query(
        "SELECT product_id,resource_id,locale,data FROM shop.download_signups WHERE id=$1",
        [d.id],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.product_id !== d.productId ||
        prior.resource_id !== d.resourceId ||
        prior.locale !== d.locale ||
        !isDeepStrictEqual(prior.data, {
          ...snapshot,
          contactVersion: prior.data.contactVersion,
        })
      )
        throw new ShopError(
          "This signup was already saved with other details",
          409,
          "download_replayed",
        );
      return result;
    }
    const limit = await db.query(
      "INSERT INTO shop.rate_limits(key,count,until) VALUES($1,1,now()+interval '1 hour') ON CONFLICT(key) DO UPDATE SET count=CASE WHEN shop.rate_limits.until<now() THEN 1 ELSE shop.rate_limits.count+1 END,until=CASE WHEN shop.rate_limits.until<now() THEN now()+interval '1 hour' ELSE shop.rate_limits.until END RETURNING count",
      ["download-mail:" + signature(contact.email)],
    );
    if (limit.rows[0].count > 10)
      throw new ShopError("Try again later", 429, "rate_limited");
    const c = await ensureContact(db, contact.email);
    if (c.suppression !== "none") return result;
    const customerId = await resolveOrderCustomer(db, contact, d.locale);
    if (!customerId)
      throw new ShopError(
        signupWords.en.problems.contact,
        400,
        "download_contact",
      );
    if (c.status === "none")
      await db.query(
        "UPDATE shop.marketing_contacts SET status='pending' WHERE id=$1",
        [c.id],
      );
    await consent(db, c, "pending-confirmation", [d.locale], CONSENT);
    await db.query(
      "INSERT INTO shop.marketing_jobs(id,contact_id,kind,dedupe,data) VALUES($1,$2,'confirmation',$3,$4)",
      [
        randomUUID(),
        c.id,
        "download:" + d.id,
        JSON.stringify({ downloadId: d.id }),
      ],
    );
    await db.query(
      "INSERT INTO shop.download_signups(id,customer_id,product_id,resource_id,locale,data) VALUES($1,$2,$3,$4,$5,$6)",
      [
        d.id,
        customerId,
        d.productId,
        d.resourceId,
        d.locale,
        JSON.stringify({ ...snapshot, contactVersion: c.version }),
      ],
    );
    return result;
  });
}

const recent = `SELECT d.*, p.data AS product FROM shop.download_signups d
  JOIN shop.products p ON p.id=d.product_id
  WHERE d.id=$1 AND d.created_at > now()-interval '48 hours' AND d.data->>'consent'=$2`;

export async function downloadMail(db: PoolClient, c: any, id: string) {
  const row = (await db.query(recent, [id, CONSENT])).rows[0];
  if (
    !row ||
    c.email !== row.data.email ||
    c.suppression !== "none" ||
    !available(row.product, row.locale, row.resource_id)
  )
    return;
  const km = row.locale === "km";
  const member =
    c.status === "subscribed" &&
    c.confirmed_at &&
    c.languages.includes(row.locale);
  if (!member && c.version !== row.data.contactVersion) return;
  const page = storefrontUrl(row.locale, "/newsletter-preferences");
  const title = km ? "តំណទាញយករបស់អ្នក" : "Your download link";
  return {
    to: c.email,
    subject: title,
    ...emailMessage({
      locale: row.locale,
      category: "Book news",
      title,
      paragraphs: km
        ? [
            member
              ? "ចុចតំណនេះដើម្បីបើកឯកសារ។ តំណនេះមានសុពលភាព ៤៨ ម៉ោង។"
              : "ចុចតំណនេះដើម្បីបញ្ជាក់ការជាវព័ត៌មានសៀវភៅ និងបើកឯកសារ។ តំណនេះមានសុពលភាព ៤៨ ម៉ោង។",
            "បើអ្នកមិនបានស្នើសុំ សូមមិនអើពើអ៊ីមែលនេះ។",
          ]
        : [
            member
              ? "Here’s the file you requested. The link is valid for 48 hours."
              : "Open this link to confirm your book-news subscription and get your file. The link is valid for 48 hours.",
            "If you didn’t request this, ignore this email.",
          ],
      details: [
        [
          km ? "សៀវភៅ" : "Book",
          row.product.title[row.locale] ||
            row.product.title.en ||
            row.product.title.km,
        ],
      ],
      action: {
        label: member
          ? signupWords[row.locale as "km" | "en"].open
          : km
            ? "បញ្ជាក់ការជាវ និងទាញយក"
            : "Subscribe and download",
        url: page + "#download." + id + "." + signature("download:" + id),
      },
      secondary: {
        label: km ? "គ្រប់គ្រងជម្រើសអ៊ីមែល" : "Manage email preferences",
        url: page + "#" + newsletterToken(c, "manage"),
      },
    }),
  };
}

export async function openDownload(token: string) {
  const [kind, id, mac, ...rest] = token.split(".");
  const expired = new ShopError("Request a new download link", 404);
  if (
    kind !== "download" ||
    rest.length ||
    !z.uuid().safeParse(id).success ||
    !mac ||
    !equal(mac, signature("download:" + id))
  )
    throw expired;
  return transaction(async (db) => {
    const row = (await db.query(recent, [id, CONSENT])).rows[0];
    if (!row) throw expired;
    const file = available(row.product, row.locale, row.resource_id);
    if (!file) throw expired;
    const c = (
      await db.query(
        "SELECT * FROM shop.marketing_contacts WHERE email=$1 FOR UPDATE",
        [row.data.email],
      )
    ).rows[0];
    if (!c || c.suppression !== "none") throw expired;
    const active = c.status === "subscribed" && c.confirmed_at;
    if (!active || !c.languages.includes(row.locale)) {
      if (row.data.contactVersion !== c.version) throw expired;
      const langs = [...(active ? c.languages : []), row.locale].sort();
      await db.query(
        "UPDATE shop.marketing_contacts SET status='subscribed',historical=false,languages=$2,requested_languages=$2,confirmed_at=now(),confirmation_nonce=NULL,confirmation_expires_at=NULL,version=version+1,updated_at=now() WHERE id=$1",
        [c.id, langs],
      );
      await consent(db, c, "confirmed", [row.locale], CONSENT);
    }
    return { url: file.url, contactId: c.id };
  });
}

const signupRows = `SELECT d.id,d.created_at,d.locale,d.product_id,d.resource_id,d.customer_id,
  d.data->>'name' AS name,d.data->>'phone' AS phone,d.data->>'email' AS email,
  COALESCE(NULLIF(p.data->'title'->>d.locale,''),NULLIF(p.data->'title'->>'en',''),NULLIF(p.data->'title'->>'km',''),d.product_id) AS book,
  CASE WHEN COALESCE(d.data->>'email','')='' THEN NULL WHEN m.status='subscribed' AND m.confirmed_at IS NULL THEN 'pending' ELSE COALESCE(m.status,'none') END AS newsletter
  FROM shop.download_signups d
  LEFT JOIN shop.products p ON p.id=d.product_id
  LEFT JOIN shop.marketing_contacts m ON m.email=d.data->>'email'
  ORDER BY d.created_at DESC,d.id DESC`;
export async function recentDownloadSignups() {
  const [rows, total] = await Promise.all([
    pool.query(signupRows + " LIMIT 30"),
    pool.query("SELECT count(*)::int AS count FROM shop.download_signups"),
  ]);
  return { total: total.rows[0].count as number, recent: rows.rows };
}
export async function downloadSignupExport(actor: Actor) {
  requireRole(actor, ["admin", "manager"]);
  const rows = (await pool.query(signupRows + " LIMIT 10001")).rows;
  if (rows.length > 10000)
    throw new ShopError(
      "Download signups need a paginated administrative export",
      409,
    );
  return csv([
    [
      "Signup ID",
      "Signed up at",
      "Name",
      "Phone",
      "Phone verified",
      "Email",
      "Email newsletter",
      "Language",
      "Book",
      "Product ID",
      "File ID",
      "Customer ID",
    ],
    ...rows.map((r) => [
      r.id,
      r.created_at.toISOString(),
      r.name,
      r.phone,
      "false",
      r.email,
      r.newsletter ?? "",
      r.locale,
      r.book,
      r.product_id,
      r.resource_id,
      r.customer_id,
    ]),
  ]);
}
