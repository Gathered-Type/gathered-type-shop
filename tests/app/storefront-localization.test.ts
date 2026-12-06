import { newBook, setBookLanguage, validateBookIdentity, withBookSlugs } from "@/domain/book-authoring";
import { productSchema } from "@/domain/validation";
import { titleOf } from "@/domain/types";
import PDFDocument from "pdfkit";
import { orderEmail } from "@/server/order-email";
import { receiptPdf } from "@/server/receipt-pdf";
import { receiptOrder } from "./receipt-fixture";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalStorefrontCode,
  localizedBookPath,
  matchesTranslatedBook,
  translatedBook,
} from "@/domain/storefront-localization";
import {
  defaultStorefrontLocale,
  enabledStorefrontLocales,
  getStorefrontLocale,
} from "@/server/storefront-localization";
import { storefrontOrderUrl } from "@/server/storefront-urls";
import { product } from "./fixtures";

const spanish = getStorefrontLocale("es", { SHOP_STOREFRONT_LOCALES: "es" })!;

describe("additional storefront languages", () => {
  it("authors a Spanish edition with just its printed title", () => {
    const draft = setBookLanguage(
      { ...newBook("spanish-edition"), sku: "ES-1", originalTitle: "  La colección de cometas  " },
      spanish.code,
      spanish.channel,
    );
    expect(() => validateBookIdentity(draft)).not.toThrow();
    expect(() => validateBookIdentity({ ...draft, originalTitle: " " })).toThrow(/original title/i);

    const saved = withBookSlugs(productSchema.parse(draft));
    expect(saved.bookLanguage).toBe("es");
    expect(saved.visible).toEqual(["en"]);
    expect(titleOf(saved, "en")).toBe("La colección de cometas");
    expect(saved.slug.en).toBe("la-colección-de-cometas");
    expect(localizedBookPath(spanish, saved)).toBe("/es/product/la-colecci%C3%B3n-de-cometas");
    expect(translatedBook(saved, spanish).title).toEqual({ text: "La colección de cometas", lang: "es" });
    expect(translatedBook(saved, { ...spanish, code: "en" }).title).toEqual({ text: "La colección de cometas", lang: "es" });

    const translated = withBookSlugs({ ...saved, title: { en: "Sample Pocket Almanac" } });
    expect(translated.slug).toEqual(saved.slug);
    expect(translatedBook(translated, spanish).title.lang).toBe("es");
    expect(translatedBook(translated, { ...spanish, code: "en" }).title).toEqual({ text: "Sample Pocket Almanac", lang: "en" });
  });

  it("enables only whole registered packs and validates the default", () => {
    expect(enabledStorefrontLocales({})).toEqual([]);
    expect(getStorefrontLocale("es", {})).toBeUndefined();
    expect(getStorefrontLocale("ES", { SHOP_STOREFRONT_LOCALES: "es" })).toBeUndefined();
    expect(enabledStorefrontLocales({ SHOP_STOREFRONT_LOCALES: "es, es" })).toHaveLength(1);
    expect(() => enabledStorefrontLocales({ SHOP_STOREFRONT_LOCALES: "fr" })).toThrow(
      /no storefront translation/i,
    );
    expect(() => defaultStorefrontLocale({ SHOP_STOREFRONT_DEFAULT: "es" })).toThrow(
      /enabled storefront locale/,
    );
    expect(defaultStorefrontLocale({ SHOP_STOREFRONT_LOCALES: "es", SHOP_STOREFRONT_DEFAULT: "es" })).toBe(
      "es",
    );
    expect(canonicalStorefrontCode("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(canonicalStorefrontCode("es-u-nu-latn")).toBeUndefined();
  });

  it("translates each authored field and identifies the language of each fallback", () => {
    const book = product({ description: { km: "ការពិពណ៌នា" } });
    const pack = { ...spanish, books: { [book.sku]: { title: "Colección de cometas", description: " " } } };
    expect(translatedBook(book, pack)).toEqual({
      title: { text: "Colección de cometas", lang: "es" },
      description: { text: "ការពិពណ៌នា", lang: "km" },
    });
    expect(translatedBook(book, spanish).title).toEqual({ text: "A book", lang: "en" });
    expect(matchesTranslatedBook(book, pack, "coleccion DE COMETAS")).toBe(true);
    expect(matchesTranslatedBook(book, pack, "salmos")).toBe(false);
  });

  it("creates a reading URL only for a product published on the pack’s commerce channel", () => {
    expect(localizedBookPath(spanish, product())).toBe("/es/product/a-book");
    expect(localizedBookPath(spanish, product({ visible: ["km"] }))).toBeUndefined();
    expect(localizedBookPath(spanish, product({ active: false }))).toBeUndefined();
    expect(localizedBookPath(spanish, product({ slug: { en: "colección" } }))).toBe("/es/product/colecci%C3%B3n");
  });
});

describe("protected order return URLs", () => {
  it("uses the configured app origin for matching enabled display languages and the commerce origin otherwise", () => {
    const env = {
      APP_URL: "https://shop.example.test",
      SHOP_KM_URL: "https://khmer.example.test",
      SHOP_EN_URL: "https://english.example.test",
      SHOP_STOREFRONT_LOCALES: "es",
    };
    const order = { id: "one", locale: "en", display_locale: "es" } as const;
    expect(storefrontOrderUrl(order, "opaque", env)).toBe("https://shop.example.test/es/orders/one#opaque");
    expect(storefrontOrderUrl(order, "opaque", { ...env, SHOP_STOREFRONT_LOCALES: "" })).toBe(
      "https://english.example.test/en/orders/one#opaque",
    );
    expect(storefrontOrderUrl({ ...order, locale: "km" }, "opaque", env)).toBe(
      "https://khmer.example.test/km/orders/one#opaque",
    );
    expect(storefrontOrderUrl({ ...order, display_locale: null }, "opaque", env)).toBe(
      "https://english.example.test/en/orders/one#opaque",
    );
  });
});

it("renders a paid Spanish order email and its receipt with original amounts and protected links", async () => {
  vi.stubEnv("SHOP_STOREFRONT_LOCALES", "es");
  const spy = vi.spyOn(PDFDocument.prototype, "text");
  try {
    const order = { ...receiptOrder(), channel: "web", display_locale: "es" };
    const url = storefrontOrderUrl(order, "opaque");
    const email = orderEmail(order, "paid", url);
    expect(email.subject).toContain("Pago recibido. Tu comprobante");
    expect(email.html).toContain('<html lang="es" dir="ltr">');
    expect(email.text).toContain("Adjuntamos el comprobante de pago.");
    expect(email.text).toContain("/es/orders/");
    const pdf = await receiptPdf(order, url);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const drawn = spy.mock.calls.map(([line]) => line).join("\n");
    expect(drawn).toContain("Comprobante de pago");
    expect(drawn).toContain("Ver tu pedido en línea");
    expect(drawn).toContain("$11.80");
  } finally {
    vi.unstubAllEnvs();
    spy.mockRestore();
  }
});
