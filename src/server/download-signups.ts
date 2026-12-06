import { isDeepStrictEqual } from "node:util";
import type { Actor, Product } from "@/domain/types";
import { installedBookResources } from "./book-resources";
import { resourceUrl } from "@/domain/book-resources";
import {
  downloadSignupRequest,
  signupContact,
  signupWords,
} from "@/domain/download-signups";
import { csv } from "@/domain/operations";
import { requireRole, ShopError } from "./auth";
import { pool, transaction } from "./db";
import { resolveOrderCustomer } from "./customers";
import { requestConfirmation } from "./marketing";

const CONSENT = "download-signup-v1";
/**
 * Records a free-download signup. Phone numbers join the customer directory
 * (and the Ghost companion through contact sync); emails also get the normal
 * confirmation link before joining the Ghost newsletter.
 */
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
  if (
    !product?.active ||
    !product.visible?.includes(d.locale) ||
    !installedBookResources(product).some(
      (r) =>
        r.id === d.resourceId &&
        r.shops.includes(d.locale) &&
        resourceUrl(r.url),
    )
  )
    throw new ShopError(
      "This download is not available",
      404,
      "download_unavailable",
    );
  const snapshot = {
    ...contact,
    consent: CONSENT,
    newsletterRequested: Boolean(contact.email),
  };
  return transaction(async (db) => {
    // Readers already receiving book news in this language need no new link.
    const subscribed =
      !!contact.email &&
      Boolean(
        (
          await db.query(
            "SELECT 1 FROM shop.marketing_contacts WHERE email=$1 AND status='subscribed' AND $2=ANY(languages)",
            [contact.email, d.locale],
          )
        ).rowCount,
      );
    const result = {
      ok: true,
      newsletter: snapshot.newsletterRequested && !subscribed,
    };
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
        !isDeepStrictEqual(prior.data, snapshot)
      )
        throw new ShopError(
          "This signup was already saved with other details",
          409,
          "download_replayed",
        );
      return result;
    }
    const customerId = await resolveOrderCustomer(db, contact, d.locale);
    if (!customerId)
      throw new ShopError(
        signupWords.en.problems.contact,
        400,
        "download_contact",
      );
    if (result.newsletter)
      await requestConfirmation(
        db,
        contact.email,
        d.locale,
        "shop-download-signup-v1",
      );
    await db.query(
      "INSERT INTO shop.download_signups(id,customer_id,product_id,resource_id,locale,data) VALUES($1,$2,$3,$4,$5,$6)",
      [
        d.id,
        customerId,
        d.productId,
        d.resourceId,
        d.locale,
        JSON.stringify(snapshot),
      ],
    );
    return result;
  });
}

const signupRows = `SELECT d.id,d.created_at,d.locale,d.product_id,d.resource_id,d.customer_id,
  d.data->>'name' AS name,d.data->>'phone' AS phone,d.data->>'email' AS email,
  COALESCE(NULLIF(p.data->'title'->>d.locale,''),NULLIF(p.data->'title'->>'en',''),NULLIF(p.data->'title'->>'km',''),d.product_id) AS book,
  CASE WHEN COALESCE(d.data->>'email','')='' THEN NULL ELSE COALESCE(m.status,'none') END AS newsletter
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
