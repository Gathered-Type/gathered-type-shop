import { additionalBookLanguage } from "./book-authoring";
import type { Locale, Product } from "./types";

export type CommerceTranslations = {
  words: Partial<Record<keyof typeof import("@/components/i18n").words.en, string>>;
  selection: Record<"cart" | "favorites", { empty: string; help: string }>;
  copy: Record<string, string>;
};

export type CommerceLocale = Pick<StorefrontLocale, "code" | "channel" | "commerce" | "messages" | "books" | "localizedDocuments" | "direction">;

export function commerceText(locale: Locale, display?: CommerceLocale) {
  return (en: string, km: string) =>
    (display && Object.hasOwn(display.commerce.copy, en)
      ? display.commerce.copy[en]
      : undefined) ?? (locale === "km" ? km : en);
}

export function quantityTranslations(display?: CommerceLocale) {
  if (!display) return;
  const text = commerceText(display.channel, display);
  return {
    group: text("Quantity controls", "ការកំណត់ចំនួន"),
    decrease: text("Decrease quantity", "បន្ថយចំនួន"),
    increase: text("Increase quantity", "បង្កើនចំនួន"),
  };
}

type SelectionLabels = { name: string; add: string; remove: string };
type EditorialPage = { title: string; paragraphs: string[] };
export type StorefrontTranslation = {
  label: string;
  direction: "ltr" | "rtl";
  localizedDocuments?: boolean;
  channel: Locale;
  messages: {
    home: string;
    languages: string;
    skip: string;
    headline: string;
    intro: string;
    catalog: string;
    search: string;
    searchButton: string;
    noResults: string;
    all: string;
    details: string;
    unavailable: string;
    available: string;
    free: string;
    access: string;
    original: string;
    cart: SelectionLabels;
    favorites: SelectionLabels;
    storageError: string;
    beta: string;
    pages: string;
  };
  commerce: CommerceTranslations;
  books: Record<string, { title?: string; description?: string }>;
  pages: Record<string, EditorialPage>;
};
export type StorefrontLocale = StorefrontTranslation & { code: string };
export type LanguageOption = { code: string; label: string; href: string };

export function canonicalStorefrontCode(code: string) {
  try {
    const locale = new Intl.Locale(code);
    return locale.baseName === locale.toString() ? locale.baseName : undefined;
  } catch {
    return undefined;
  }
}

export function translatedBook(product: Product, locale: Pick<StorefrontLocale, "books" | "channel" | "code">) {
  const copy = Object.hasOwn(locale.books, product.sku) ? locale.books[product.sku] : undefined;
  const saved = product.storefrontCopy && Object.hasOwn(product.storefrontCopy, locale.code)
    ? product.storefrontCopy[locale.code]
    : undefined;
  const other: Locale = locale.channel === "en" ? "km" : "en";
  const originalLanguage = additionalBookLanguage(product.bookLanguage);
  const original = originalLanguage && product.originalTitle?.trim()
    ? { text: product.originalTitle, lang: originalLanguage }
    : undefined;
  const field = (value: string | undefined, source: Product["title"], originalTitle?: typeof original) => {
    if (value?.trim()) return { text: value, lang: locale.code };
    if (originalTitle?.lang === locale.code) return originalTitle;
    for (const lang of [locale.channel, other]) {
      const text = source[lang];
      if (text?.trim()) return originalTitle?.text === text ? originalTitle : { text, lang };
    }
    return originalTitle;
  };
  return {
    title: field(saved?.title?.trim() ? saved.title : copy?.title, product.title, original) ?? { text: product.sku, lang: undefined },
    description: field(saved?.description?.trim() ? saved.description : copy?.description, product.description),
  };
}

export function localizedBookPath(locale: StorefrontLocale, product: Product) {
  const slug = product.slug[locale.channel];
  if (!product.active || !product.visible.includes(locale.channel) || !slug) return;
  return `/${locale.code}/product/${encodeURIComponent(slug)}`;
}

export function matchesTranslatedBook(product: Product, locale: StorefrontLocale, query: string) {
  const normalize = (value: string) =>
    value
      .toLocaleLowerCase(locale.code)
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");
  const { title, description } = translatedBook(product, locale);
  const fields = [title.text, description?.text, product.author, product.sku, product.attributes?.ISBN];
  const indexed = normalize(fields.filter(Boolean).join("\n"));
  return normalize(query.trim())
    .split(/\s+/)
    .every((word) => indexed.includes(word));
}
