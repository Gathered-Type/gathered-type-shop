import type { Product, Locale } from "./types";
import type { StorefrontSettings } from "./storefront";

/** Less than two calendar months since first publication in this shop language. */
export function isNewBook(p: Product, locale: Locale, now = new Date()) {
  const added = Date.parse(p.publishedAt?.[locale] || "");
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 2);
  const lastDay = new Date(
    Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0),
  ).getUTCDate();
  cutoff.setUTCDate(Math.min(day, lastDay));
  return (
    p.active &&
    p.visible.includes(locale) &&
    added <= now.getTime() &&
    added > cutoff.getTime()
  );
}

/** First-publication stamps survive edits, unpublishing and stale editor submissions. */
export function publicationDates(p: Product, old?: Product, now = new Date()) {
  const dates = { ...old?.publishedAt };
  if (p.active)
    for (const locale of p.visible)
      if (!dates[locale] && (!old?.active || !old.visible.includes(locale)))
        dates[locale] = now.toISOString();
  return dates;
}

export function outOfStock(p: Product): boolean {
  if (p.ebookOnly) return false;
  return p.managed || p.components.length
    ? (p.available ?? 0) <= 0
    : p.stockStatus === "outofstock";
}
export function listedInShop(
  p: Product,
  locale: Locale,
  settings: Pick<StorefrontSettings, "hideOutOfStock">,
) {
  return (
    p.active &&
    p.visible.includes(locale) &&
    (!settings.hideOutOfStock ||
      !outOfStock({ ...p, ...p.localePolicies?.[locale] }))
  );
}
export function stockAlert(
  p: Product,
  threshold: number,
): "out" | "low" | null {
  if (!p.active || p.ebookOnly) return null;
  if (outOfStock(p)) return "out";
  return (p.managed || p.components.length) && (p.available ?? 0) <= threshold
    ? "low"
    : null;
}
export function newestFirst(a: Product, b: Product, locale: Locale) {
  return (
    (Date.parse(b.publishedAt?.[locale] || "") || 0) -
      (Date.parse(a.publishedAt?.[locale] || "") || 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}
export function isOrderable(p: Product) {
  return (
    p.active &&
    !p.ebookOnly &&
    (!p.managed && !p.components.length
      ? p.stockStatus !== "outofstock"
      : p.backorder || (p.available ?? 0) > 0)
  );
}

/** A printed page count for the book page: "158" or Khmer digits "១៥៨". */
export function pageCount(pages: number, locale: Locale) {
  return locale === "km"
    ? new Intl.NumberFormat("km-KH-u-nu-khmr", { useGrouping: false }).format(
        pages,
      )
    : new Intl.NumberFormat("en-US").format(pages);
}
