import brand from "@/domain/brand.json" with { type: "json" };
import type { Product } from "./types";
import { bookResources, resourceUrl, type VerifiedReadingFiles } from "./book-resources";

export const bookSteps = [
  "Language & shops",
  "Titles & details",
  "Covers & files",
  "Prices",
  "Stock & delivery",
  "Review",
];
export function generateBookCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return `${brand.site.skuPrefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}
export function newBook(id: string): Product {
  return {
    id,
    sku: "",
    ebookOnly: false,
    title: { en: "", km: "" },
    slug: { en: "", km: "" },
    description: { en: "", km: "" },
    author: "",
    categories: [],
    images: [],
    visible: [],
    active: true,
    price: 0,
    posPrice: null,
    choices: [],
    posChoices: [],
    taxBps: 1000,
    posTaxBps: 1000,
    weightGrams: 0,
    managed: true,
    backorder: false,
    components: [],
    barcodes: [],
    version: 1,
  };
}
export function bookSlug(title: string, fallback: string) {
  return (
    (title.trim() || fallback)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 280) || "book"
  );
}
/** The explicit format controls commerce; a zero price alone never does. */
export function withEbookPricing(p: Product): Product {
  if (!p.ebookOnly) return p;
  return {
    ...p,
    price: 0,
    posPrice: null,
    choices: [],
    posChoices: [],
    localePolicies: p.localePolicies
      ? Object.fromEntries(
          Object.entries(p.localePolicies).map(([locale, policy]) => [
            locale,
            {
              ...policy,
              price: 0,
              posPrice: null,
              choices: [],
              posChoices: [],
            },
          ]),
        )
      : undefined,
  };
}
export function validateEbook(p: Product, verifiedReadingFiles?: VerifiedReadingFiles) {
  if (!p.ebookOnly) return;
  const policies = [p, ...Object.values(p.localePolicies || {})];
  if (
    policies.some(
      (policy) =>
        policy.price !== 0 ||
        (policy.posPrice ?? 0) !== 0 ||
        [...policy.choices, ...policy.posChoices].some((price) => price !== 0),
    )
  )
    throw Error("eBook-only books must be free in every shop and at POS.");
  if (p.components.length)
    throw Error(
      "An eBook-only book cannot contain physical bundle components.",
    );
  if (!p.active) return;
  const files = bookResources(p, verifiedReadingFiles);
  for (const locale of p.visible)
    if (
      !files.some(
        (file) =>
          file.format === "pdf" &&
          file.kind === "full" &&
          file.shops.includes(locale) &&
          resourceUrl(file.url),
      )
    )
      throw Error(
        `Add a full-book PDF for the ${locale === "en" ? "English" : "Khmer"} shop in Covers & files before publishing this eBook.`,
      );
}
export function additionalBookLanguage(code: Product["bookLanguage"]) {
  return code && code !== "en" && code !== "km" && code !== "bilingual"
    ? code
    : undefined;
}

export function bookLanguageName(code: string, locale = "en") {
  return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
}

export function setBookLanguage(
  p: Product,
  language: NonNullable<Product["bookLanguage"]>,
  sourceChannel?: "en" | "km",
): Product {
  return {
    ...p,
    bookLanguage: language,
    visible: language === "en" ? ["en"] : sourceChannel ? [sourceChannel] : ["en", "km"],
  };
}
export function validateBookIdentity(p: Product, requireLanguage = true) {
  if (requireLanguage && !p.bookLanguage)
    throw Error("Choose the language printed in the book.");
  if (!p.sku.trim())
    throw Error("Enter a SKU or primary barcode for this book.");
  if (additionalBookLanguage(p.bookLanguage)) {
    if (!p.originalTitle?.trim())
      throw Error("Enter the original title printed on this book.");
    return;
  }
  if (!p.title.en?.trim() && !p.title.km?.trim())
    throw Error("Enter a book title.");
  if (p.bookLanguage === "en") {
    if (!p.title.en?.trim())
      throw Error("Enter the English title for an English-language book.");
    if (p.visible.includes("km"))
      throw Error(
        "English-language books can only appear in the English shop.",
      );
  }
  if (["km", "bilingual"].includes(p.bookLanguage || "") && !p.title.km?.trim())
    throw Error("Enter the Khmer title printed on this book.");
  if (p.bookLanguage === "km" && !p.title.en?.trim())
    throw Error("Enter the English translation of the Khmer book’s title.");
  if (p.bookLanguage === "bilingual" && !p.title.en?.trim())
    throw Error("Enter both titles for a bilingual book.");
}
// A book has one price in every shop; an English edition of a Khmer book is its own book.
export function validateUnifiedPrice(p: Product) {
  if (
    Object.values(p.localePolicies || {}).some((x) => x && x.price !== p.price)
  )
    throw Error(
      "A book has one price in every shop. Add an English edition as its own book.",
    );
}
export function bookPriceLocale(p: Product): "en" | "km" {
  if (additionalBookLanguage(p.bookLanguage)) return p.visible[0] || "en";
  const printed =
    p.bookLanguage === "en" || p.bookLanguage === "bilingual"
      ? "en"
      : p.bookLanguage === "km"
        ? "km"
        : p.title.en
          ? "en"
          : "km";
  return p.visible.includes(printed) ? printed : p.visible[0] || printed;
}
export function withBookSlugs(p: Product): Product {
  const originalTitle = additionalBookLanguage(p.bookLanguage)
    ? p.originalTitle?.trim()
    : undefined;
  const title = {
    en: p.title.en?.trim(),
    // An English-language book has no Khmer title; a Khmer translation is its own book.
    km: p.bookLanguage === "en" ? undefined : p.title.km?.trim(),
  };
  if (originalTitle) {
    for (const locale of p.visible) title[locale] ||= originalTitle;
    if (!title.en && !title.km) title.en = originalTitle;
  }
  const slug = { ...p.slug };
  for (const locale of p.visible) {
    if (slug[locale]?.trim()) continue;
    const listingTitle = originalTitle
      ? title[locale] || originalTitle
      : p.title[locale] || p.title.en || p.title.km;
    slug[locale] = bookSlug(listingTitle || "", p.sku);
  }
  return {
    ...p,
    sku: p.sku.trim(),
    title,
    originalTitle,
    slug,
  };
}
