import type { Product } from "./types";
import { khmerSearch, buildKhmerVocabulary } from "../modules/khmer-search";

export const SEARCH_QUERY_MAX_LENGTH = 120;

/** Shared catalog fields for the shops, staff book finders and offline POS. */
export function productSearchText(p: Product): string {
  return [p.title.en, p.title.km, p.author, p.sku, ...p.barcodes]
    .filter(Boolean)
    .join(" ");
}

/** Call with the eligible catalog, before sorting, paging or limiting results. */
export function searchProducts(
  products: Product[],
  rawQuery: string,
  khmerSearchEnabled = false,
  khmerSearchWords?: readonly string[],
): Product[] {
  const query = rawQuery.trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
  if (!query) return products;
  if (khmerSearchEnabled)
    return khmerSearch(products, query, productSearchText, khmerSearchWords);
  const phrase = query.normalize("NFKC").toLowerCase();
  return products.filter((p) =>
    productSearchText(p).normalize("NFKC").toLowerCase().includes(phrase),
  );
}

/** Serialize this once with the eligible catalog; disabled shops prepare nothing. */
export function catalogSearchWords(products: Product[], enabled: boolean) {
  return enabled
    ? buildKhmerVocabulary(products.map(productSearchText))
    : undefined;
}
