import brand from "@/domain/brand.json" with { type: "json" };
import type { CartItem, Locale, Product, Quote } from "./types";
import { titleOf } from "./types";
import { integer, percent, taxIncluded } from "./money";
import { sponsorshipEligible, validSponsorship } from "./sponsorship";
export type Coupon = {
  code: string;
  type: "percent" | "fixed" | "perItem";
  amount: number;
  minimum: number;
  productIds?: string[];
  restricted?: boolean;
  localeProductIds?: Partial<Record<Locale, string[]>>;
  maxUses?: number;
  expires?: string;
};
export function shippingFee(grams: number) {
  integer(grams, "Weight");
  return 500 + Math.max(0, Math.ceil((grams - 1000) / 1000)) * 100;
}
export function quoteCart(
  products: Product[],
  items: CartItem[],
  locale: Locale,
  method: "pickup" | "delivery" = "pickup",
  channel: "web" | "pos" = "web",
  coupon?: Coupon,
  approvedPrices?: Record<string, number>,
): Quote {
  if (!items.length || items.length > 100)
    throw new Error("Cart must contain 1–100 lines");
  const map = new Map(
    products.map((p) => [
      p.id,
      channel === "web" ? { ...p, ...p.localePolicies?.[locale] } : p,
    ]),
  );
  const seen = new Set<string>();
  let requiresSponsorship = false;
  function stockComponents(
    p: Product,
    n = 1,
    seen = new Set<string>(),
  ): { productId: string; quantity: number }[] {
    if (seen.has(p.id)) throw new Error("Bundle cycle");
    const next = new Set(seen).add(p.id);
    return p.components.flatMap((c) => {
      const child = map.get(c.productId);
      if (
        !child ||
        child.ebookOnly ||
        (channel === "web" &&
          !child.managed &&
          child.stockStatus === "outofstock")
      )
        throw new Error("Bundle component unavailable");
      return child.components.length
        ? stockComponents(child, n * c.quantity, next)
        : child.managed
          ? [{ productId: child.id, quantity: n * c.quantity }]
          : [];
    });
  }
  const lines = items.map((item) => {
    const p = map.get(item.productId);
    if (!p || !p.active || (channel === "web" && !p.visible.includes(locale)))
      throw new Error("Product unavailable");
    if (p.ebookOnly)
      throw new Error(
        "This book is eBook only. Download it from its book page; no order is needed.",
      );
    if (channel === "web" && !p.managed && p.stockStatus === "outofstock")
      throw new Error("Product is out of stock");
    if (seen.has(p.id)) throw new Error("Combine duplicate product lines");
    seen.add(p.id);
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 1000
    )
      throw new Error("Quantity must be 1–1000");
    const choices =
      channel === "pos"
        ? [
            ...new Set([
              ...(p.posChoices.length ? p.posChoices : p.choices),
              ...(p.posPrice !== null &&
              (p.posChoices.length || p.choices.length)
                ? [p.posPrice]
                : []),
            ]),
          ]
        : p.choices;
    const unit =
      approvedPrices?.[item.productId] ??
      item.chosenPrice ??
      (channel === "pos" && p.posPrice !== null ? p.posPrice : p.price);
    integer(unit);
    if (channel === "web") {
      if (unit !== p.price || item.sponsorship) {
        if (!sponsorshipEligible(p))
          throw new Error("Sponsorship is not available for this book");
        if (!validSponsorship(item.sponsorship))
          throw new Error(
            "Explain your sponsorship request and answer whether you have sought support elsewhere",
          );
        if (!approvedPrices && unit >= p.price && p.price !== 0)
          throw new Error("Request an amount below the regular book price");
        if (unit > p.price)
          throw new Error("Offered price exceeds the regular book price");
        requiresSponsorship = true;
      }
    } else if (
      choices.length
        ? !choices.includes(unit)
        : unit !==
          (channel === "pos" && p.posPrice !== null ? p.posPrice : p.price)
    )
      throw new Error("Price choice is not allowed");
    return {
      productId: p.id,
      sku: p.sku,
      title: titleOf(p, locale),
      quantity: item.quantity,
      unit,
      discount: 0,
      tax: 0,
      gross: integer(unit * item.quantity),
      weightGrams: p.weightGrams,
      components: stockComponents(p),
      managed: p.components.length ? false : p.managed,
      backorder: p.backorder,
    };
  });
  const subtotal = lines.reduce((n, l) => n + l.gross, 0);
  integer(subtotal);
  let discount = 0;
  if (coupon) {
    if (requiresSponsorship)
      throw new Error("Sponsorship requests cannot be combined with a coupon");
    if (coupon.expires && Date.parse(coupon.expires) < Date.now())
      throw new Error("Coupon expired");
    if (subtotal < coupon.minimum)
      throw new Error("Coupon minimum not reached");
    const allowed = coupon.localeProductIds?.[locale] || coupon.productIds;
    const eligible = lines.filter(
      (l) =>
        (!coupon.restricted && !allowed?.length) ||
        allowed?.includes(l.productId),
    );
    if (!eligible.length)
      throw new Error("Coupon does not apply to these books");
    const base = eligible.reduce((n, l) => n + l.gross, 0);
    discount = Math.min(
      base,
      coupon.type === "percent"
        ? percent(base, coupon.amount)
        : coupon.type === "perItem"
          ? eligible.reduce(
              (n, l) => n + Math.min(l.unit, coupon.amount) * l.quantity,
              0,
            )
          : coupon.amount,
    );
    // Deterministic largest-remainder allocation, sum of allocations equals the order discount.
    if (coupon.type === "perItem") {
      for (const l of eligible)
        l.discount = Math.min(l.unit, coupon.amount) * l.quantity;
    } else {
      let allocated = 0;
      const parts = eligible
        .map((l) => {
          const n = BigInt(discount) * BigInt(l.gross);
          const a = base ? Number(n / BigInt(base)) : 0;
          allocated += a;
          return { l, a, rem: base ? Number(n % BigInt(base)) : 0 };
        })
        .sort(
          (a, b) => b.rem - a.rem || a.l.productId.localeCompare(b.l.productId),
        );
      parts.forEach((p, i) => {
        p.l.discount = p.a + (i < discount - allocated ? 1 : 0);
      });
    }
  }
  // Every book in a catalog carries the shop's one tax mode. A cart
  // can't mix modes; that would mean products from two different catalogs.
  const modes = new Set(lines.map((l) => map.get(l.productId)!.taxMode));
  if (modes.size > 1)
    throw new Error("The shop's tax setting changed. Refresh and try again.");
  const taxMode = [...modes][0];
  const rateOf = (p: Product) => (channel === "pos" ? p.posTaxBps : p.taxBps);
  for (const l of lines) {
    const p = map.get(l.productId)!;
    l.tax =
      taxMode === "none"
        ? 0
        : taxMode === "added"
          ? percent(l.gross - l.discount, rateOf(p))
          : taxIncluded(l.gross - l.discount, rateOf(p));
  }
  const weightGrams = lines.reduce((n, l) => n + l.weightGrams * l.quantity, 0);
  // Offline POS v1 receipts keep their exact original calculation and hash.
  const physical = lines.filter(
    (l) => channel === "pos" || !map.get(l.productId)!.virtual,
  );
  const shippingWeight = physical.reduce(
    (n, l) => n + l.weightGrams * l.quantity,
    0,
  );
  const shippingNet =
    method === "delivery" && physical.length ? shippingFee(shippingWeight) : 0;
  // WooCommerce shipping rates are exclusive of tax even with inclusive catalog prices.
  const shippingTax =
    taxMode === "none"
      ? 0
      : percent(
          shippingNet,
          Math.max(0, ...physical.map((l) => rateOf(map.get(l.productId)!))),
        );
  const shipping = shippingNet + shippingTax;
  const lineTax = lines.reduce((n, l) => n + l.tax, 0);
  const tax = lineTax + shippingTax;
  return {
    lines,
    subtotal,
    discount,
    shipping,
    shippingTax,
    tax,
    total: integer(
      subtotal - discount + shipping + (taxMode === "added" ? lineTax : 0),
    ),
    weightGrams,
    ...(channel === "web" ? { requiresShipping: physical.length > 0 } : {}),
    ...(requiresSponsorship && !approvedPrices
      ? { requiresSponsorship: true }
      : {}),
    method,
    currency: brand.operations.accountingCurrency as "USD",
    // Quotes with tax included keep their original shape and versions.
    version:
      taxMode === "added"
        ? "tax-added-line-v1"
        : taxMode === "none"
          ? "tax-none-v1"
          : channel === "pos"
            ? "woo-inclusive-line-v1"
            : "woo-inclusive-line-v2",
    coupon: coupon?.code || "",
    channel,
    ...(taxMode
      ? {
          taxMode,
          ...(taxMode === "added"
            ? {
                taxRateBps: Math.max(
                  ...lines.map((l) => rateOf(map.get(l.productId)!)),
                ),
              }
            : {}),
        }
      : {}),
  };
}
