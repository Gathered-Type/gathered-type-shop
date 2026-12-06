import brand from "./brand.json" with { type: "json" };
import type { Locale, Product } from "./types";
import { titleOf } from "./types";
import { categoriesFor } from "./categories";
import { newestFirst } from "./catalog";
import { searchProducts } from "./search";

export interface CatalogDiscovery {
  titleOrder: string[];
  popularOrder: string[];
  hotOrder: string[];
  newBookIds: string[];
}

const compact = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s'’_\-\u200b-\u200d\ufeff]/g, "");
const aliases: Record<string, string> = {};
const labels: Record<string, { en: string; km: string }> = {};
for (const [key, en, km, ...names] of brand.site.categoryAliases) {
  labels[key] = { en, km };
  for (const name of [key, en, km, ...names]) aliases[compact(name)] = key;
}

export const categoryKey = (value: string) =>
  aliases[compact(value)] || compact(value);
export const categoryLabel = (value: string, locale: Locale) =>
  labels[categoryKey(value)]?.[locale] || value;
export const categoryMatches = (
  product: Product,
  value: string,
  locale: Locale,
) =>
  categoriesFor(product, locale).some(
    (category) => categoryKey(category) === categoryKey(value),
  );

export interface Collection {
  key: string;
  label: string;
  count: number;
}
// Serialize the server's localized order. Node and browser ICU versions can
// disagree on Khmer collation; hydration must not independently reorder books.
export function catalogTitleOrder(products: Product[], locale: Locale) {
  const collator = new Intl.Collator(locale, {
    sensitivity: "base",
    numeric: true,
  });
  return [...products]
    .sort(
      (a, b) =>
        collator.compare(titleOf(a, locale), titleOf(b, locale)) ||
        a.id.localeCompare(b.id),
    )
    .map((p) => p.id);
}
export function collectionsFor(
  products: Product[],
  locale: Locale,
): Collection[] {
  const groups = new Map<string, { label: string; ids: Set<string> }>();
  for (const product of products) {
    for (const category of categoriesFor(product, locale)) {
      const key = categoryKey(category);
      if (!groups.has(key))
        groups.set(key, {
          label: categoryLabel(category, locale),
          ids: new Set(),
        });
      groups.get(key)!.ids.add(product.id);
    }
  }
  // Codepoint order is stable across server/browser ICU versions; localized book
  // sorting is performed separately, never inherited from database row order.
  return [...groups]
    .map(([key, group]) => ({ key, label: group.label, count: group.ids.size }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}
export function primaryCollections(collections: Collection[]) {
  return brand.site.primaryCategories.flatMap(
    (key) => collections.find((collection) => collection.key === key) || [],
  );
}
export function categoryFromPath(pathname: string) {
  const raw = pathname.match(/^\/(?:en|km)\/category\/(.+?)\/?$/)?.[1];
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
/** Search, category or full-catalogue views replace the homepage hero with results. */
export function homeFiltered(
  params: { get(name: string): string | null },
  pathname: string,
) {
  return Boolean(
    params.get("q") ||
    params.get("category") ||
    params.get("view") === "all" ||
    categoryFromPath(pathname),
  );
}
export function catalogPath(
  locale: Locale,
  options: {
    category?: string;
    query?: string;
    sort?: string;
    limit?: number;
    all?: boolean;
  } = {},
) {
  const params = new URLSearchParams();
  if (options.query?.trim()) params.set("q", options.query.trim());
  if (options.sort && options.sort !== "title")
    params.set("sort", options.sort);
  if (options.limit && options.limit > 24)
    params.set("limit", String(options.limit));
  if (options.all && !options.category && !options.query)
    params.set("view", "all");
  return `/${locale}${options.category ? `/category/${encodeURIComponent(categoryKey(options.category))}` : ""}${params.size ? `?${params}` : ""}#books`;
}
export function discoverProducts(
  products: Product[],
  locale: Locale,
  options: {
    category?: string;
    query?: string;
    sort?: string;
    home?: boolean;
    khmerSearchEnabled?: boolean;
    khmerSearchWords?: string[];
    titleOrder?: string[];
    popularOrder?: string[];
    hotOrder?: string[];
  },
) {
  const query = (options.query || "").normalize("NFKC").trim().toLowerCase();
  const collator = new Intl.Collator(locale, {
    sensitivity: "base",
    numeric: true,
  });
  const ranks = new Map(options.titleOrder?.map((id, rank) => [id, rank]));
  const titleCompare = (a: Product, b: Product) =>
    options.titleOrder
      ? (ranks.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (ranks.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
        a.id.localeCompare(b.id)
      : collator.compare(titleOf(a, locale), titleOf(b, locale)) ||
        a.id.localeCompare(b.id);
  const demandOrder =
    options.sort === "popular" ? options.popularOrder : options.hotOrder;
  const demandRanks = new Map(demandOrder?.map((id, rank) => [id, rank]));
  const demandCompare = (a: Product, b: Product) =>
    (demandRanks.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
      (demandRanks.get(b.id) ?? Number.MAX_SAFE_INTEGER) || titleCompare(a, b);
  const eligible = products.filter((product) => {
    if (options.category && !categoryMatches(product, options.category, locale))
      return false;
    if (
      options.home &&
      !query &&
      !options.category &&
      product.homeHidden?.includes(locale)
    )
      return false;
    return true;
  });
  return searchProducts(
    eligible,
    options.query || "",
    options.khmerSearchEnabled,
    options.khmerSearchWords,
  ).sort((a, b) =>
    options.sort === "price"
      ? a.price - b.price || titleCompare(a, b)
      : options.sort === "newest"
        ? newestFirst(a, b, locale)
        : options.sort === "popular" || options.sort === "hot"
          ? demandCompare(a, b)
          : titleCompare(a, b),
  );
}
