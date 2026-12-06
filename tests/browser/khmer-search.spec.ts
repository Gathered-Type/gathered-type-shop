import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { product } from "../app/fixtures";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => [s.slice(0, s.indexOf("=")), s.slice(s.indexOf("=") + 1)]),
);

test("Khmer module switches across both shops, staff and durable offline POS", async ({
  page,
  context,
  baseURL,
}) => {
  page.setDefaultTimeout(10000);
  // Offline clients must not depend on the browser shipping a Khmer ICU dictionary.
  await context.addInitScript(() => {
    Object.defineProperty(Intl, "Segmenter", {
      value: undefined,
      configurable: true,
    });
  });
  const headers = { Origin: new URL(baseURL!).origin };
  const op = async (op: string, data: unknown) => {
    const response = await page.request.post("/shop-api/operations", {
      headers,
      data: { op, data },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const initial = await (
    await page.request.get("/shop-api/staff", { headers })
  ).json();
  const id = crypto.randomUUID();
  const book = product({
    id,
    sku: `BETA-KHMER-${id}`,
    barcodes: [`BETA-KHMER-${id}`],
    title: { en: `Khmer search ${id}`, km: "ផ្ទះ\u200bដែលមាន\u200bឈើ" },
    slug: { en: `khmer-search-${id}`, km: `khmer-search-${id}` },
    bookLanguage: "km",
    author: "Test Author",
    categories: [`BETA-KHMER-${id}`],
    images: initial.products.find((p: any) => p.images.length)?.images || [],
  });
  await op("product", {
    product: book,
    create: true,
    initialStock: 10,
    stockReason: "Synthetic Khmer search fixture",
  });
  let pos: Awaited<ReturnType<typeof context.newPage>> | undefined;
  try {
    await op("storefront-settings", { khmerSearchEnabled: true });
    for (const locale of ["en", "km"]) {
      await page.goto(
        `/${locale}/category/${book.categories[0].toLowerCase()}?q=${encodeURIComponent("ផ្ទះឈើ")}`,
      );
      await expect(
        page.locator(`.book[data-product-id="${id}"]`),
      ).toBeVisible();
      await page.getByRole("searchbox").fill("ផ្ទះដែលមានឈើ");
      const composingPrevented = await page
        .getByRole("searchbox")
        .evaluate((input) => {
          const event = new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            isComposing: true,
            bubbles: true,
            cancelable: true,
          });
          input.dispatchEvent(event);
          return event.defaultPrevented;
        });
      expect(composingPrevented).toBe(true);
      await page.getByRole("searchbox").press("Enter");
      await expect
        .poll(() => new URL(page.url()).searchParams.get("q"))
        .toBe("ផ្ទះដែលមានឈើ");
      await expect(
        page.locator(`.book[data-product-id="${id}"]`),
      ).toBeVisible();
    }
    await page.goto("/staff");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Catalog", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Catalog table", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await page
      .locator(".catalog-search")
      .getByRole("searchbox", { name: "Search catalog", exact: true })
      .fill("ផ្ទះឈើ");
    await expect(page.locator(".staff")).toContainText(book.sku);
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    const finder = page.getByLabel("Find or scan a book", { exact: true });
    await expect(finder).toBeEditable();
    await finder.fill(`ឈើ ${book.sku}`);
    await expect(
      page.getByRole("option").filter({ hasText: book.sku }),
    ).toBeVisible();
    await page
      .getByLabel("Find or scan a book", { exact: true })
      .press("Escape");

    pos = await context.newPage();
    await pos.goto("/pos/index.html");
    await pos
      .getByRole("button", { name: "Prepare this POS", exact: true })
      .click();
    const search = pos.getByLabel("Scan barcode or search books");
    await expect(search).toBeVisible();
    await search.fill(`ផ្ទះឈើ ${book.sku}`);
    await expect(pos.locator(".product-tiles")).toContainText(book.title.en!);
    await context.setOffline(true);
    await pos.reload();
    await search.fill(`ផ្ទះឈើ ${book.sku}`);
    await expect(pos.locator(".product-tiles")).toContainText(book.title.en!);
    await context.setOffline(false);

    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Storefront", exact: true })
      .click();
    await page
      .getByRole("switch", { name: "Enable Khmer search", exact: true })
      .uncheck();
    await page
      .getByRole("button", { name: "Save storefront settings", exact: true })
      .click();
    await expect(
      page.getByText("Storefront settings saved.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("switch", { name: "Enable Khmer search", exact: true }),
    ).not.toBeChecked();
    for (const locale of ["en", "km"]) {
      await page.goto(
        `/${locale}/category/${book.categories[0].toLowerCase()}?q=${encodeURIComponent("ផ្ទះឈើ")}`,
      );
      await expect(page.locator(".catalog-empty")).toBeVisible();
      await page.goto(`/${locale}?q=${book.sku}`);
      await expect(
        page.locator(`.book[data-product-id="${id}"]`),
      ).toBeVisible();
    }
    // An already prepared device keeps its durable option until refreshed online.
    await context.setOffline(true);
    await pos.reload();
    await search.fill(`ផ្ទះឈើ ${book.sku}`);
    await expect(pos.locator(".product-tiles")).toContainText(book.title.en!);
    await context.setOffline(false);
    await pos.getByRole("button", { name: "Setup", exact: true }).click();
    await pos
      .getByRole("button", { name: "Refresh this POS", exact: true })
      .click();
    await expect(search).toBeVisible();
    await search.fill(`ផ្ទះឈើ ${book.sku}`);
    await expect(pos.locator(".product-tiles")).not.toContainText(
      book.title.en!,
    );
    await search.fill(book.sku);
    await expect(pos.locator(".product-tiles")).toContainText(book.title.en!);
  } finally {
    await context.setOffline(false);
    await pos?.close();
    await op("storefront-settings", initial.storefront);
    await op("product", { product: { ...book, active: false } });
  }
});
