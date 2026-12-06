import brand from "@/domain/brand.json" with { type: "json" };
import type { Product, Quote, QuoteLine } from "./types";

/**
 * One tax setting for the whole shop: every book, in both online
 * shops and at the POS, uses the mode and rate in Settings → Tax. Rates are
 * basis points: 1000 = 10%.
 *
 * - "included": prices include tax; the rate decides how much of a price is
 *   reported as tax, not what customers pay.
 * - "added": prices are before tax; tax at the rate is added on top.
 * - "none": no tax is charged or reported. The rate is kept for switching back.
 *
 * Delivery fees are before tax; in both taxed modes tax is added on top.
 */
export const taxModes = ["included", "added", "none"] as const;
export type TaxMode = (typeof taxModes)[number];

export type TaxPolicy = { mode: TaxMode; rateBps: number; version: string };

export const isTaxMode = (value: unknown): value is TaxMode =>
  taxModes.includes(value as TaxMode);

export function taxPolicyFrom(
  data: { mode?: unknown; rateBps?: unknown } | null | undefined,
  defaults: Pick<TaxPolicy, "mode" | "rateBps"> = {
    mode: brand.operations.tax.mode as TaxMode,
    rateBps: brand.operations.tax.rateBps,
  },
) {
  const rateBps =
    Number.isSafeInteger(data?.rateBps) &&
    (data!.rateBps as number) >= 0 &&
    (data!.rateBps as number) <= 10000
      ? (data!.rateBps as number)
      : defaults.rateBps;
  const stored = data?.mode;
  const mode = isTaxMode(stored) ? stored : defaults.mode;
  return {
    mode,
    rateBps,
    version: `tax-${mode}-${rateBps}-v2`,
  } satisfies TaxPolicy;
}

/**
 * The book as it is priced: the shop's rate replaces every per-book rate
 * (online default, POS, and each shop's policy). Stored per-book rates from
 * the WooCommerce import are no longer used. With a mode, the book also
 * carries how its prices handle tax; "included" adds nothing, so catalogs and
 * quotes priced with tax included are unchanged (queued offline sales still
 * verify).
 */
export function withShopTax(
  p: Product,
  rateBps: number,
  mode: TaxMode = "included",
): Product {
  const book = { ...p };
  delete book.taxMode;
  return {
    ...book,
    taxBps: rateBps,
    posTaxBps: rateBps,
    ...(mode === "included" ? {} : { taxMode: mode }),
    ...(p.localePolicies
      ? {
          localePolicies: Object.fromEntries(
            Object.entries(p.localePolicies).map(([locale, policy]) => [
              locale,
              policy
                ? { ...policy, taxBps: rateBps, posTaxBps: rateBps }
                : policy,
            ]),
          ),
        }
      : {}),
  };
}

export const quoteTaxMode = (q: Pick<Quote, "taxMode">): TaxMode =>
  q.taxMode ?? "included";

/** What the customer pays for a line, tax included in every mode. */
export const lineTotal = (
  q: Pick<Quote, "taxMode">,
  l: Pick<QuoteLine, "gross" | "discount" | "tax">,
) => l.gross - l.discount + (q.taxMode === "added" ? l.tax : 0);

/**
 * The tax breakdown every receipt and report uses. In every mode
 * total = Σ lineTotal + shipping and tax = Σ line tax + shippingTax.
 */
export function taxSummary(q: Quote) {
  const mode = quoteTaxMode(q);
  return {
    mode,
    rateBps: q.taxRateBps,
    /** Book amounts as listed on the receipt (before tax when "added"). */
    books: q.subtotal - q.discount,
    /** Delivery as listed: with "added" its tax joins the one tax line. */
    delivery: mode === "added" ? q.shipping - q.shippingTax : q.shipping,
    tax: q.tax,
    beforeTax: q.total - q.tax,
    total: q.total,
  };
}

/** "10" or "7.5" (percent, at most two decimals) to basis points, or null. */
export function parseTaxPercent(value: string) {
  const text = value.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bps <= 10000 ? bps : null;
}

export function formatTaxPercent(bps: number) {
  return `${bps / 100}%`;
}

/** The tax row a receipt shows, in English and Khmer; null with no tax. */
export function taxLabel(q: Quote) {
  const mode = quoteTaxMode(q);
  if (mode === "none") return null;
  if (mode === "included") return { en: "Tax included", km: "រួមបញ្ចូលពន្ធ" };
  const rate = formatTaxPercent(q.taxRateBps ?? 0);
  return { en: `Tax (${rate})`, km: `ពន្ធ (${rate})` };
}

/** The shop's current setting in a few words, for staff screens. */
export function describeTaxPolicy(policy: Pick<TaxPolicy, "mode" | "rateBps">) {
  const rate = formatTaxPercent(policy.rateBps);
  return policy.mode === "none"
    ? "No tax is charged"
    : policy.mode === "added"
      ? `${rate} tax is added to prices`
      : `Prices include ${rate} tax`;
}
