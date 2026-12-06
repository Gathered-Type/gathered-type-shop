import type { Product, Locale } from "./types";
export const categoriesFor = (p: Product, locale: Locale) =>
  p.localeCategories?.[locale] ?? p.categories;
