import { afterEach, expect, it, vi } from "vitest";
import brand from "../../src/server/installation.json";
import { product } from "./fixtures";
import {
  metaDescription,
  productMetadata,
  socialMetadata,
} from "../../src/server/seo";
afterEach(() => vi.unstubAllEnvs());
function origins() {
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("APP_URL", "https://app.example.test");
  vi.stubEnv("SHOP_KM_URL", "https://books.example.test");
  vi.stubEnv("SHOP_EN_URL", "https://en.books.example.test");
}
it("uses the primary cover, localized title, own domain and matching Twitter metadata", () => {
  origins();
  const p = product({
    images: ["/media/cover.webp", "/media/back.webp"],
    description: { en: "English summary", km: "សៀវភៅសម្រាប់អ្នក" },
  });
  for (const locale of ["en", "km"] as const) {
    const data = productMetadata(p, locale);
    const origin =
      locale === "en"
        ? "https://en.books.example.test"
        : "https://books.example.test";
    expect(data.alternates?.canonical).toBe(
      `${origin}/${locale}/product/a-book`,
    );
    expect(data.openGraph).toMatchObject({
      locale: locale === "en" ? "en_US" : "km_KH",
      siteName: brand.site.seoName || brand.name[locale],
      description: p.description[locale],
      images: [{ url: `${origin}/media/cover.webp`, alt: p.title[locale] }],
    });
    expect(data.twitter).toMatchObject({
      card: "summary",
      images: [{ url: `${origin}/media/cover.webp`, alt: p.title[locale] }],
    });
  }
});
it("provides localized branded fallbacks and a clean bounded summary", () => {
  origins();
  const p = product({
    ebookOnly: true,
    description: {},
    content: {},
    images: [],
  });
  expect(productMetadata(p, "en").description).toContain(
    "Download and read for free",
  );
  expect(socialMetadata("km").openGraph).toMatchObject({
    images: [
      {
        url: "https://books.example.test/brand/social-km.png",
        width: 1200,
        height: 630,
      },
    ],
  });
  expect(productMetadata(p, "en").twitter).toMatchObject({
    card: "summary_large_image",
  });
  expect(metaDescription("<p>A &amp; B</p>\n  text", "fallback")).toBe(
    "A & B text",
  );
  expect(Array.from(metaDescription("a".repeat(300), "fallback"))).toHaveLength(
    178,
  );
});
