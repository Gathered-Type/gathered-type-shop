import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Product } from "../../src/domain/types";
import { product } from "./fixtures";

vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
const catalog = vi.hoisted(() => ({ products: [] as Product[] }));
vi.mock("../../src/server/commerce", () => ({
  catalog: async () => catalog.products,
  publicProduct: (p: Product) => p,
}));
vi.mock("../../src/server/storefront", async () => ({
  storefrontSettings: async () =>
    (await import("../../src/domain/storefront")).defaultStorefrontSettings,
}));
vi.mock("../../src/server/book-images", () => ({
  imageBackground: async () => "#ffffff",
}));
vi.mock("../../src/components/header", () => ({ Header: () => null }));
vi.mock("../../src/components/shop", () => ({
  Footer: () => null,
  ProductForm: () => null,
}));
vi.mock("../../src/components/book-gallery", () => ({
  BookGallery: () => null,
}));
vi.mock("../../src/components/book-resources", () => ({
  BookResources: () => null,
}));
afterEach(() => vi.unstubAllEnvs());

it.each(["name", "description", "sku"] as const)(
  "the product page keeps authored %s inside its JSON-LD element",
  async (field) => {
    vi.stubEnv("APP_ENV", "test");
    vi.stubEnv("APP_URL", "http://localhost:3210");
    vi.stubEnv("SHOP_EN_URL", "");
    vi.stubEnv("SHOP_KM_URL", "");
    const value = "</script><script>globalThis.__auditMarker=1</script>";
    catalog.products = [
      product({
        ...(field === "name" ? { title: { en: value } } : {}),
        ...(field === "description" ? { description: { en: value } } : {}),
        ...(field === "sku" ? { sku: value } : {}),
      }),
    ];
    const { default: Page } =
      await import("../../src/app/(web)/[locale]/product/[slug]/page");
    const html = renderToStaticMarkup(
      await Page({ params: Promise.resolve({ locale: "en", slug: "a-book" }) }),
    );
    expect(html.match(/<script\b/gi)).toHaveLength(1);
    const content = html.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    )?.[1];
    expect(content).toBeDefined();
    expect(JSON.parse(content!)[field]).toBe(value);
    expect(content).not.toContain("<");
  },
);

it("shows a known page count on the book page and in its JSON-LD", async () => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("APP_URL", "http://localhost:3210");
  vi.stubEnv("SHOP_EN_URL", "");
  vi.stubEnv("SHOP_KM_URL", "");
  catalog.products = [product({ pages: 158, visible: ["en", "km"] })];
  const { default: Page } =
    await import("../../src/app/(web)/[locale]/product/[slug]/page");
  const html = async (locale: "en" | "km") =>
    renderToStaticMarkup(
      await Page({ params: Promise.resolve({ locale, slug: "a-book" }) }),
    );
  const en = await html("en");
  expect(en).toContain("<dt>Pages</dt><dd>158</dd>");
  const json = en.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  )?.[1];
  expect(JSON.parse(json!).numberOfPages).toBe(158);
  expect(await html("km")).toContain("<dt>ចំនួនទំព័រ</dt><dd>១៥៨</dd>");
  // Without a page count, neither appears.
  catalog.products = [product()];
  const none = await html("en");
  expect(none).not.toContain("<dt>Pages</dt>");
  expect(none).not.toContain("numberOfPages");
});
