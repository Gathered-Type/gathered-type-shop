import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Product, Order, Quote } from "@/domain/types";
import { businessDay } from "@/domain/analytics";
import type { SupportCategory } from "@/domain/support-finance";

// Snapshot outside the quote: offline v1 quote hashes and durable receipts stay compatible.
export function supportBasis(
  products: Product[],
  quote: Quote,
  locale: "en" | "km",
) {
  return Object.fromEntries(
    quote.lines.map((l) => {
      const p = products.find((p) => p.id === l.productId)!;
      return [
        l.productId,
        quote.channel === "pos"
          ? p.price
          : (p.localePolicies?.[locale]?.price ?? p.price),
      ];
    }),
  );
}
export async function recordOrderSupport(
  db: PoolClient,
  id: string,
  occurredAt = new Date(),
) {
  const o = (await db.query("SELECT * FROM shop.orders WHERE id=$1", [id]))
    .rows[0] as Order & { support_basis: Record<string, number> | null };
  if (
    !o ||
    o.reporting_excluded ||
    !["confirmed", "partially-refunded", "refunded"].includes(o.payment)
  )
    return;
  for (const l of o.quote.lines) {
    const regularUnit =
      o.sponsorship?.regularQuote.lines.find((r) => r.productId === l.productId)
        ?.unit ??
      o.support_basis?.[l.productId] ??
      l.unit;
    const amount = Math.max(0, regularUnit - l.unit) * l.quantity + l.discount;
    if (!amount) continue;
    const category: SupportCategory = o.sponsorship
      ? "sponsorship"
      : o.quote.coupon.startsWith("POS:")
        ? "pos-discount"
        : o.quote.coupon
          ? "coupon"
          : "price-reduction";
    await db.query(
      `INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
      VALUES($1,$2,'order',$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(dedupe) DO NOTHING`,
      [
        randomUUID(),
        `order:${id}:${l.productId}`,
        id,
        l.productId,
        businessDay(occurredAt),
        category,
        l.quantity,
        amount,
        JSON.stringify({
          reference: o.reference,
          name: o.customer.name,
          organization: o.customer.organization,
          phone: o.customer.phone,
          email: o.customer.email,
          sku: l.sku,
          title: l.title,
          regularUnit,
          chargedUnit: l.unit,
          reason:
            o.sponsorship?.lines.find((r) => r.productId === l.productId)
              ?.reason || o.quote.coupon,
        }),
      ],
    );
  }
}
export async function recordSupportReturn(
  db: PoolClient,
  id: string,
  productId: string,
  previous: number,
  quantity: number,
  key: string,
  reason: string,
) {
  const originals = (
    await db.query("SELECT * FROM shop.support_entries WHERE dedupe=$1", [
      `order:${id}:${productId}`,
    ])
  ).rows;
  for (const e of originals) {
    const before = (BigInt(e.amount) * BigInt(previous)) / BigInt(e.quantity);
    const after =
      (BigInt(e.amount) * BigInt(previous + quantity)) / BigInt(e.quantity);
    await db.query(
      `INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
      VALUES($1,$2,'order',$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(dedupe) DO NOTHING`,
      [
        randomUUID(),
        `return:${key}`,
        id,
        productId,
        businessDay(),
        e.category,
        -quantity,
        (-(after - before)).toString(),
        JSON.stringify({ ...e.details, adjustment: reason }),
      ],
    );
  }
}
export async function recordBookShareSupport(
  db: PoolClient,
  id: string,
  reversalReason?: string,
) {
  const s = (
    await db.query(
      "SELECT *,given_on::text AS day FROM shop.book_shares WHERE id=$1",
      [id],
    )
  ).rows[0];
  const lines = (
    await db.query("SELECT * FROM shop.book_share_lines WHERE share_id=$1", [
      id,
    ])
  ).rows;
  for (const l of lines)
    await db.query(
      `INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
    VALUES($1,$2,'book-share',$3,$4,$5,'book-share',$6,$7,$8) ON CONFLICT(dedupe) DO NOTHING`,
      [
        randomUUID(),
        `${reversalReason ? "book-share-reversal" : "book-share"}:${id}:${l.product_id}`,
        id,
        l.product_id,
        reversalReason ? businessDay() : s.day,
        (reversalReason ? -1 : 1) * l.quantity,
        l.regular_unit === null
          ? null
          : (reversalReason ? -1 : 1) * l.regular_unit * l.quantity,
        JSON.stringify({
          reference: s.reference,
          organization: s.recipient,
          sku: l.sku,
          title: l.title.en || l.title.km || l.sku,
          regularUnit: l.regular_unit,
          chargedUnit: 0,
          reason: s.notes,
          ...(reversalReason ? { adjustment: reversalReason } : {}),
          ...(l.regular_unit === null
            ? { valuation: "Historical Book Share value unavailable" }
            : {}),
        }),
      ],
    );
}
