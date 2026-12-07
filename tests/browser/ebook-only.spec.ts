import { browserOrigin, cartKey, testBrand } from "./shop-fixture";
import { uploadTestCover, uploadTestPdf } from "./synthetic-media";
import { test, expect, type Page } from "@playwright/test";
import { rememberDownloadSignup } from "./download-access";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);
const base = new URL(
  browserOrigin,
).origin;
const headers = { Origin: base };
async function select(page: Page, name: string, option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
test("staff mark a book as eBook-only; both shops offer PDF/audio and share the cover", async ({
  page,
}) => {
  await rememberDownloadSignup(page);
  await mkdir(".local/ebook-only", { recursive: true });
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const pdf = await uploadTestPdf(page.request, base);
  const id = crypto.randomUUID(),
    sku = "BETA-EBOOK-" + id;
  const p = product({
    id,
    sku,
    barcodes: [],
    bookLanguage: "km",
    managed: false,
    title: { en: "Free eBook beta fixture", km: "សៀវភៅអេឡិចត្រូនិកសាកល្បង" },
    description: {
      en: "A free digital book for reading and listening.",
      km: "សៀវភៅឥតគិតថ្លៃសម្រាប់អាន និងស្តាប់។",
    },
    slug: { en: "ebook-" + id, km: "ebook-" + id },
    images: [await uploadTestCover(page.request, base)],
    resources: [
      {
        id: "pdf",
        url: pdf,
        format: "pdf",
        kind: "full",
        language: "km",
        shops: ["en", "km"],
      },
      {
        id: "audio",
        url: "https://example.test/listen?type=audio",
        format: "audio",
        kind: "full",
        language: "km",
        shops: ["en", "km"],
      },
    ],
  });
  const create = await page.request.post("/shop-api/operations", {
    headers,
    data: { op: "product", data: { product: p } },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const saved = async () =>
    (
      await (await page.request.get("/shop-api/staff", { headers })).json()
    ).products.find((b: any) => b.id === id);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff#orders");
    await page.getByRole("button", { name: "Catalog", exact: true }).click();
    await page.getByLabel("Search catalog").fill(sku);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = page.locator(".book-editor");
    await editor
      .getByLabel("eBook only — free download", { exact: true })
      .check();
    await expect(
      editor.getByLabel("Price (USD)", { exact: true }),
    ).toBeHidden();
    await select(page, "File purpose 1", "Sample / excerpt");
    await editor
      .getByRole("button", { name: "Save catalog changes", exact: true })
      .click();
    await expect(editor.getByRole("alert")).toContainText("full-book PDF");
    await expect(
      editor.getByLabel("eBook only — free download", { exact: true }),
    ).toBeChecked();
    await select(page, "File purpose 1", "Full book");
    await editor
      .getByRole("button", { name: "Use guided entry", exact: true })
      .click();
    await expect(
      editor.getByLabel("eBook only — free download", { exact: true }),
    ).toBeChecked();
    await page.screenshot({
      path: ".local/ebook-only/guided-editor.png",
      fullPage: true,
    });
    await editor
      .getByRole("button", { name: "Use regular editor", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Save catalog changes", exact: true })
      .click();
    await expect(editor).toHaveCount(0);
    expect(await saved()).toMatchObject({
      ebookOnly: true,
      price: 0,
      resources: p.resources,
    });
    for (const locale of ["en", "km"] as const) {
      const crawled = await page.request.get(
        `/${locale}/product/${p.slug[locale]}`,
        { headers: { "User-Agent": "facebookexternalhit/1.1" } },
      );
      expect(crawled.ok()).toBe(true);
      const html = await crawled.text();
      expect(html).toContain(
        `<meta property="og:image" content="${base}${p.images[0]}"`,
      );
      expect(html).toContain('name="twitter:image"');
      await page.goto(`/${locale}/product/${p.slug[locale]}`);
      await expect(page.locator(".ebook-access")).toBeVisible();
      await expect(
        page.locator(".product-purchase .book-resources li"),
      ).toHaveCount(2);
      await expect(page.locator(".product-detail .book-resources")).toHaveCount(
        0,
      );
      await expect(
        page.locator(".product-actions, .sponsorship-entry"),
      ).toHaveCount(0);
      await expect(page.locator('input[role="spinbutton"]')).toHaveCount(0);
      await expect(page.locator(".book-resources a").first()).toHaveAttribute(
        "href",
        pdf,
      );
      await expect(page.locator(".book-resources a").last()).toHaveAttribute(
        "href",
        /type=audio/,
      );
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        "content",
        base + p.images[0],
      );
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute(
        "content",
        locale === "en" ? "en_US" : "km_KH",
      );
      await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
        "content",
        base + p.images[0],
      );
      const structured = JSON.parse(
        (await page
          .locator('script[type="application/ld+json"]')
          .textContent())!,
      );
      expect(structured.bookFormat).toBe("https://schema.org/EBook");
      expect(structured.offers).toBeUndefined();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            [...document.images].map((img) => img.decode().catch(() => {})),
          );
        });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: `.local/ebook-only/product-${locale}-${width}.png`,
          fullPage: true,
        });
      }
      await page.goto(`/${locale}?q=${sku}`);
      const card = page.locator(`.book[data-product-id="${id}"]`);
      await expect(card).toBeVisible();
      await expect(card.locator(".selection-toggle")).toHaveCount(0);
      await expect(card.getByRole("button", { name: /Buy|ទិញ/ })).toHaveCount(
        0,
      );
      await expect(card.locator(".book-price")).toHaveText(
        locale === "en" ? "Free eBook" : "សៀវភៅអេឡិចត្រូនិកឥតគិតថ្លៃ",
      );
      const download = card.getByRole("link", {
        name: locale === "en" ? "Get eBook" : "ទាញយកសៀវភៅ",
        exact: true,
      });
      await expect(download).toHaveAttribute(
        "href",
        `/${locale}/product/${p.slug[locale]}`,
      );
    }
    expect((await page.request.get(pdf)).headers()["content-type"]).toContain(
      "application/pdf",
    );
    await page.evaluate(
      ({ value: id, cartKey }) =>
        localStorage.setItem(
          cartKey,
          JSON.stringify([{ productId: id, quantity: 1 }]),
        ),
      { value: id, cartKey },
    );
    await page.goto("/en/favorites");
    await expect(page.locator(".cart-page").getByRole("alert")).toContainText(
      "now a free eBook",
    );
    await expect(
      page.getByRole("link", { name: "Get eBook", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".cart-item .quantity-label")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Checkout", exact: true }),
    ).toHaveCount(0);
    await page.evaluate(({ cartKey }) => localStorage.removeItem(cartKey), { cartKey });
  } finally {
    const current = await saved();
    if (current)
      expect(
        (
          await page.request.post("/shop-api/operations", {
            headers,
            data: {
              op: "product",
              data: { product: { ...current, active: false } },
            },
          })
        ).ok(),
      ).toBe(true);
  }
});
test("localized home, category and content pages provide complete sharing metadata and branded fallbacks", async ({
  page,
}) => {
  for (const locale of ["en", "km"]) {
    await page.goto(`/${locale}`);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${base}/brand/social-${locale}.png`,
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
    await page.goto(`/${locale}/category/children`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      new RegExp(RegExp.escape(testBrand.name.en)),
    );
    await page.goto(`/${locale}/pages/privacy-policy`);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      `${base}/${locale}/pages/privacy-policy`,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${base}/brand/social-${locale}.png`,
    );
  }
});
