import { listOrderBy } from "@/domain/list-sorting";
import { compareStockProductIds } from "./stock-lock-order";
import { recordBookShareSupport } from "./support-ledger";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { transaction } from "./db";
import { requireRole, ShopError } from "./auth";
import { audit, hash } from "./commerce";
import type { Actor, Product } from "@/domain/types";
import { businessDay, exactMetric } from "@/domain/analytics";
import { csv } from "@/domain/operations";
import {
  bookShareSchema,
  reverseBookShareSchema,
  bookShareFiltersSchema,
  bookShareEligible,
  type BookShareRecord,
  type BookShareReport,
} from "@/domain/book-share";

async function movement(
  db: PoolClient,
  a: Actor,
  id: string,
  quantity: number,
  operation: string,
  reason: string,
) {
  await db.query(
    "INSERT INTO shop.movements(id,product_id,quantity,reason,operation_id,actor) VALUES($1,$2,$3,$4,$5,$6)",
    [randomUUID(), id, quantity, reason, operation, a.id],
  );
  await db.query(
    "UPDATE shop.stock SET on_hand=on_hand+$2,version=version+1 WHERE product_id=$1",
    [id, quantity],
  );
}
async function lockStock(db: PoolClient, ids: string[]) {
  const stocks = [];
  for (const id of [...ids].sort(compareStockProductIds)) {
    const stock = (
      await db.query(
        "SELECT * FROM shop.stock WHERE product_id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (stock) stocks.push(stock);
  }
  return stocks;
}
export async function recordBookShare(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager", "cashier", "fulfillment"]);
  const d = bookShareSchema.parse(input);
  if (d.givenOn > businessDay())
    throw new ShopError(
      "Book Share records books already handed over. Choose today or an earlier date.",
    );
  // Preserve the request digest of giveaways recorded before the lock-order change.
  d.items.sort((x, y) => x.productId.localeCompare(y.productId));
  const orderedIds = d.items
    .map(({ productId }) => productId)
    .sort(compareStockProductIds);
  const digest = hash({ ...d, actor: a.id });
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `book-share:${d.key}`,
    ]);
    const old = (
      await db.query(
        "SELECT request_hash,reversed_at FROM shop.book_shares WHERE id=$1",
        [d.key],
      )
    ).rows[0];
    if (old) {
      if (old.request_hash !== digest)
        throw new ShopError(
          "Book Share request ID already used with different details",
          409,
        );
      return { id: d.key, status: old.reversed_at ? "reversed" : "recorded" };
    }
    // Serialize catalog edits as well, so eligibility and snapshots describe the same handover.
    for (const id of orderedIds)
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `book:${id}`,
      ]);
    // Match the stock ledger's sorted locking order; reserved customer books cannot be given away.
    const stocks = await lockStock(db, orderedIds);
    const products = (
      await db.query(
        "SELECT id,sku,data FROM shop.products WHERE id=ANY($1::text[])",
        [d.items.map((i) => i.productId)],
      )
    ).rows;
    for (const item of d.items) {
      const p = products.find((p) => p.id === item.productId);
      if (!p || !bookShareEligible(p.data as Product))
        throw new ShopError(
          "Choose active, tracked physical books individually. Bundles and digital or untracked items cannot use Book Share.",
          409,
        );
      const stock = stocks.find((s) => s.product_id === item.productId);
      if (!stock || stock.on_hand - stock.reserved < item.quantity)
        throw new ShopError(
          `Not enough available stock for ${p.sku}. Refresh stock and review the quantity.`,
          409,
        );
    }
    await db.query(
      "INSERT INTO shop.book_shares(id,request_hash,given_on,recipient,reference,notes,actor) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [d.key, digest, d.givenOn, d.recipient, d.reference, d.notes, a.id],
    );
    for (const item of d.items) {
      const p = products.find((p) => p.id === item.productId)!;
      await db.query(
        "INSERT INTO shop.book_share_lines(share_id,product_id,sku,title,quantity,regular_unit) VALUES($1,$2,$3,$4,$5,$6)",
        [
          d.key,
          p.id,
          p.sku,
          JSON.stringify(p.data.title),
          item.quantity,
          p.data.price,
        ],
      );
      await movement(
        db,
        a,
        p.id,
        -item.quantity,
        `book-share:${d.key}`,
        "Book Share giveaway",
      );
    }
    await recordBookShareSupport(db, d.key);
    await audit(db, a, "book-share", d.key, { fund: "book-share", ...d });
    return { id: d.key, status: "recorded" };
  });
}
export async function reverseBookShare(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = reverseBookShareSchema.parse(input);
  return transaction(async (db) => {
    const record = (
      await db.query("SELECT * FROM shop.book_shares WHERE id=$1 FOR UPDATE", [
        d.id,
      ])
    ).rows[0];
    if (!record) throw new ShopError("Book Share entry not found", 404);
    if (record.reversed_at) {
      if (record.reversal_reason !== d.reason || record.reversed_by !== a.id)
        throw new ShopError(
          "This entry was already reversed. Refresh to review the recorded reason.",
          409,
        );
      return { id: d.id };
    }
    const lines = (
      await db.query(
        "SELECT * FROM shop.book_share_lines WHERE share_id=$1 ORDER BY product_id",
        [d.id],
      )
    ).rows;
    lines.sort((a, b) => compareStockProductIds(a.product_id, b.product_id));
    for (const line of lines)
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `book:${line.product_id}`,
      ]);
    const stock = await lockStock(
      db,
      lines.map((l) => l.product_id),
    );
    if (stock.length !== lines.length)
      throw new ShopError(
        "Inventory is missing. Ask a manager to reconcile the stock item.",
        409,
      );
    // Private explanations belong in the Book Share record and audit, not stock history.
    for (const line of lines)
      await movement(
        db,
        a,
        line.product_id,
        line.quantity,
        `book-share-reversal:${d.id}`,
        "Book Share reversal",
      );
    await db.query(
      "UPDATE shop.book_shares SET reversed_at=now(),reversed_by=$2,reversal_reason=$3 WHERE id=$1",
      [d.id, a.id, d.reason],
    );
    await recordBookShareSupport(db, d.id, d.reason);
    await audit(db, a, "book-share-reverse", d.id, d);
    return { id: d.id };
  });
}

export async function bookShareReport(
  a: Actor,
  filters: unknown,
  exportCsv = false,
): Promise<BookShareReport | string> {
  requireRole(a, ["admin", "manager", "reader", "cashier", "fulfillment"]);
  const f = bookShareFiltersSchema.parse(filters);
  if (a.role === "reader" && /^(recipient|reference):/.test(f.sort))
    throw new ShopError("Recipient sorting needs operational access", 403);
  const ordering = listOrderBy(
    f.sort,
    {
      date: "s.given_on",
      recorded: "s.created_at",
      recipient: "lower(s.recipient)",
      reference: "lower(s.reference)",
    },
    "s.created_at DESC,s.id DESC",
  );
  const own = ["cashier", "fulfillment"].includes(a.role);
  const privateDetails = a.role !== "reader";
  if (!privateDetails && f.q)
    throw new ShopError("Recipient search needs operational access", 403);
  const values: unknown[] = [];
  const clauses = ["true"];
  const add = (sql: string, v: unknown) => {
    values.push(v);
    clauses.push(sql.replace("?", "$" + values.length));
  };
  if (own) add("s.actor=?", a.id);
  if (f.from) add("s.given_on>=?::date", f.from);
  if (f.to) add("s.given_on<=?::date", f.to);
  if (f.q) add("strpos(lower(s.recipient||' '||s.reference),lower(?))>0", f.q);
  if (f.status !== "all")
    clauses.push(
      f.status === "recorded"
        ? "s.reversed_at IS NULL"
        : "s.reversed_at IS NOT NULL",
    );
  const where = clauses.join(" AND ");
  return transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const summary = (
      await db.query(
        `SELECT count(DISTINCT s.id) FILTER(WHERE s.reversed_at IS NULL) AS giveaways,
      coalesce(sum(l.quantity) FILTER(WHERE s.reversed_at IS NULL),0) AS books,
      count(DISTINCT s.id) FILTER(WHERE s.reversed_at IS NOT NULL) AS reversed,
      count(DISTINCT s.id) AS count
      FROM shop.book_shares s JOIN shop.book_share_lines l ON l.share_id=s.id WHERE ${where}`,
        values,
      )
    ).rows[0];
    const byBook = (
      await db.query(
        `SELECT l.product_id AS "productId", (array_agg(l.sku ORDER BY s.created_at DESC,s.id DESC))[1] AS sku,
      (jsonb_agg(l.title ORDER BY s.created_at DESC,s.id DESC))->0 AS title, sum(l.quantity) AS quantity
      FROM shop.book_shares s JOIN shop.book_share_lines l ON l.share_id=s.id WHERE ${where} AND s.reversed_at IS NULL GROUP BY l.product_id ORDER BY sum(l.quantity) DESC,l.product_id`,
        values,
      )
    ).rows.map((r) => ({ ...r, quantity: exactMetric(r.quantity) }));
    const byRecipient = privateDetails
      ? (
          await db.query(
            `SELECT s.recipient, count(DISTINCT s.id) AS giveaways, sum(l.quantity) AS quantity
      FROM shop.book_shares s JOIN shop.book_share_lines l ON l.share_id=s.id WHERE ${where} AND s.reversed_at IS NULL GROUP BY s.recipient ORDER BY sum(l.quantity) DESC,s.recipient`,
            values,
          )
        ).rows.map((r) => ({
          ...r,
          giveaways: exactMetric(r.giveaways),
          quantity: exactMetric(r.quantity),
        }))
      : [];
    const records: BookShareRecord[] = (
      await db.query(
        `SELECT s.id,s.given_on::text AS "givenOn",s.created_at AS "recordedAt",
      ${privateDetails ? 's.recipient,s.reference,s.notes,s.actor,s.reversal_reason AS "reversalReason",' : ""}
      CASE WHEN s.reversed_at IS NULL THEN 'recorded' ELSE 'reversed' END AS status,s.reversed_at AS "reversedAt",
      (SELECT jsonb_agg(jsonb_build_object('productId',l.product_id,'sku',l.sku,'title',l.title,'quantity',l.quantity) ORDER BY l.product_id) FROM shop.book_share_lines l WHERE l.share_id=s.id) AS lines
      FROM shop.book_shares s WHERE ${where} ORDER BY ${ordering} ${exportCsv ? "" : `LIMIT 30 OFFSET ${f.offset}`}`,
        values,
      )
    ).rows;
    if (exportCsv)
      return csv([
        [
          "fund",
          "entry_id",
          "given_on",
          "status",
          ...(privateDetails
            ? ["recipient", "event_reference", "notes", "staff_id"]
            : []),
          "product_id",
          "sku",
          "title_en",
          "title_km",
          "quantity_given",
          "quantity_reversed",
          "net_books_given",
          "recorded_at",
          "reversed_at",
          ...(privateDetails ? ["reversal_reason"] : []),
        ],
        ...records.flatMap((r) =>
          r.lines.map((l) => [
            "Book Share",
            r.id,
            r.givenOn,
            r.status,
            ...(privateDetails
              ? [r.recipient, r.reference, r.notes, r.actor]
              : []),
            l.productId,
            l.sku,
            l.title.en,
            l.title.km,
            l.quantity,
            r.status === "reversed" ? l.quantity : 0,
            r.status === "reversed" ? 0 : l.quantity,
            new Date(r.recordedAt).toISOString(),
            r.reversedAt ? new Date(r.reversedAt).toISOString() : "",
            ...(privateDetails ? [r.reversalReason] : []),
          ]),
        ),
      ]);
    return {
      scope: own ? "own" : "all",
      privateDetails,
      count: exactMetric(summary.count),
      offset: f.offset,
      summary: {
        giveaways: exactMetric(summary.giveaways),
        books: exactMetric(summary.books),
        reversed: exactMetric(summary.reversed),
      },
      byBook,
      byRecipient,
      records,
    };
  });
}
