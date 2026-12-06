import { brandFilename } from "../../src/domain/brand-filename";
import { browserOrigin } from "./shop-fixture";
import { uploadTestCover, uploadTestPdf } from "./synthetic-media";
import { test, expect, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = {
  Origin: new URL(browserOrigin)
    .origin,
};
async function filter(page: Page, option: string) {
  await page
    .getByRole("combobox", { name: "Stock status", exact: true })
    .click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(
    page.getByRole("option", { name: option, exact: true }),
  ).toBeHidden();
}
test("stock visibility, configurable inclusive alerts and Staff filters share available inventory", async ({
  page,
}) => {
  page.setDefaultTimeout(10000);
  await mkdir(".local/stock-visibility", { recursive: true });
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const staff = async () =>
    await (await page.request.get("/shop-api/staff", { headers })).json();
  const before = await staff();
  const original = before.storefront;
  const group = "BETA-STOCK-" + crypto.randomUUID();
  const images = [await uploadTestCover(page.request, headers.Origin)];
  const pdf = await uploadTestPdf(page.request, headers.Origin);
  const books = ["out", "low", "plenty", "ebook", "bundle"].map((name) =>
    product({
      id: crypto.randomUUID(),
      sku: `${group}-${name}`,
      barcodes: [],
      bookLanguage: "km",
      title: { en: `${group} ${name}`, km: `សៀវភៅ ${group} ${name}` },
      slug: {
        en: `${group.toLowerCase()}-${name}`,
        km: `${group.toLowerCase()}-${name}`,
      },
      categories: [group],
      images,
    }),
  );
  const [out, low, plenty, ebook, bundle] = books;
  Object.assign(ebook, {
    ebookOnly: true,
    price: 0,
    resources: [
      {
        id: "pdf",
        url: pdf,
        format: "pdf",
        kind: "full",
        language: "unknown",
        shops: ["en", "km"],
      },
    ],
  });
  Object.assign(bundle, {
    managed: false,
    components: [{ productId: low.id, quantity: 2 }],
  });
  const created: string[] = [];
  const catalogSearch = page
    .locator(".catalog-search")
    .getByRole("searchbox", { name: "Search catalog", exact: true });
  async function section(name: string) {
    await page.locator(".staff").waitFor();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    if (
      (await menu.isVisible()) &&
      (await menu.getAttribute("aria-expanded")) !== "true"
    )
      await menu.click();
    await page
      .getByRole("navigation", { name: "Workspace sections" })
      .getByRole("button", { name, exact: true })
      .click();
    if (name === "Catalog") {
      // The local beta can render the entire unfiltered catalog on entry.
      await expect(
        page.getByRole("region", { name: "Catalog table", exact: true }),
      ).toBeVisible({ timeout: 30_000 });
    }
  }
  async function settings() {
    await page.goto("/staff");
    await section("Settings");
  }
  async function save(hide: boolean, threshold: string) {
    await page
      .getByRole("switch", { name: "Hide out-of-stock books", exact: true })
      .setChecked(hide);
    await page
      .getByLabel("Low-stock threshold (available copies)", { exact: true })
      .fill(threshold);
    await page
      .getByRole("button", { name: "Save storefront settings", exact: true })
      .click();
    await expect(
      page.getByText("Storefront settings saved.", { exact: true }),
    ).toBeVisible();
  }
  try {
    for (const p of books) {
      const r = await page.request.post("/shop-api/operations", {
        headers,
        data: {
          op: "product",
          data: {
            product: p,
            initialStock: p === low ? 100 : p === plenty ? 101 : 0,
            stockReason: "Synthetic stock-visibility browser fixture",
          },
        },
      });
      expect(r.ok(), await r.text()).toBe(true);
      created.push(p.id);
    }
    // Saved beta preferences can differ from defaults. Establish this fixture's
    // baseline explicitly and restore the original preferences in finally.
    const baseline = await page.request.post("/shop-api/operations", {
      headers,
      data: {
        op: "storefront-settings",
        data: { ...original, hideOutOfStock: true, lowStockThreshold: 100 },
      },
    });
    expect(baseline.ok(), await baseline.text()).toBe(true);
    await settings();
    await expect(
      page.getByRole("switch", { name: "Hide out-of-stock books" }),
    ).toBeChecked();
    await expect(
      page.getByLabel("Low-stock threshold (available copies)"),
    ).toHaveValue("100");
    for (const locale of ["en", "km"] as const) {
      await page.goto(`/${locale}?q=${group}&view=all`);
      await expect(
        page.locator(`.book[data-product-id="${out.id}"]`),
      ).toHaveCount(0);
      for (const p of [low, plenty, ebook, bundle])
        await expect(
          page.locator(`.book[data-product-id="${p.id}"]`),
        ).toHaveCount(1);
      await page.goto(`/${locale}/category/${group.toLowerCase()}`);
      await expect(
        page.locator(`.book[data-product-id="${out.id}"]`),
      ).toHaveCount(0);
      await expect(page.locator(".book")).toHaveCount(4);
      await page.goto(`/${locale}/product/${out.slug[locale]}`);
      await expect(page.locator(".product-purchase")).toBeVisible();
    }
    await page.goto("/staff");
    await section("Catalog");
    await catalogSearch.fill(group);
    const row = (p: typeof out) =>
      page.locator("tbody tr").filter({ hasText: p.sku });
    await expect(row(out).locator(".stock-flag")).toHaveText("Out of stock");
    await expect(row(low).locator(".stock-flag")).toHaveText("Low stock");
    await expect(row(bundle).locator(".stock-flag")).toHaveText("Low stock");
    for (const p of [plenty, ebook])
      await expect(row(p).locator(".stock-flag")).toHaveCount(0);
    await filter(page, "Low stock (100 or fewer available)");
    await expect(page.locator("tbody tr")).toHaveCount(3);
    await filter(page, "Out of stock");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page
        .getByRole("button", { name: "Export stock CSV", exact: true })
        .click(),
    ]);
    expect(download.suggestedFilename()).toBe(brandFilename("stock.csv"));
    const exported = await readFile((await download.path())!, "utf8");
    expect(exported).toContain(out.sku);
    expect(exported).not.toContain(plenty.sku);
    await expect(row(out).locator(".stock-flag")).toHaveText("Out of stock");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(
      page.getByRole("combobox", { name: "Stock status" }),
    ).toHaveText("Out of stock");
    await catalogSearch.fill(group);
    await filter(page, "All stock");
    for (const p of [out, low, plenty])
      await expect(
        row(p).getByRole("button", { name: "Update stock", exact: true }),
      ).toBeVisible();
    for (const p of [ebook, bundle]) {
      await expect(
        row(p).getByRole("button", { name: "Update stock", exact: true }),
      ).toHaveCount(0);
      await expect(
        row(p).getByRole("button", { name: "Stock history", exact: true }),
      ).toBeVisible();
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({
        path: `.local/stock-visibility/stock-${width}.png`,
        fullPage: true,
      });
    }
    await settings();
    await save(false, "50");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await settings();
      await expect(
        page.getByLabel("Low-stock threshold (available copies)"),
      ).toHaveValue("50");
      await page
        .locator("form")
        .filter({
          has: page.getByRole("switch", {
            name: "Hide out-of-stock books",
            exact: true,
          }),
        })
        .screenshot({ path: `.local/stock-visibility/settings-${width}.png` });
    }
    await page.reload();
    await section("Settings");
    await expect(
      page.getByRole("switch", { name: "Hide out-of-stock books" }),
    ).not.toBeChecked();
    await expect(
      page.getByLabel("Low-stock threshold (available copies)"),
    ).toHaveValue("50");
    await section("Catalog");
    await filter(page, "All stock");
    await expect(row(low).locator(".stock-flag")).toHaveCount(0);
    await expect(row(bundle).locator(".stock-flag")).toHaveText("Low stock");
    for (const locale of ["en", "km"]) {
      await page.goto(`/${locale}?q=${group}&view=all`);
      await expect(
        page.locator(`.book[data-product-id="${out.id}"]`),
      ).toHaveCount(1);
    }
  } finally {
    const current = await staff();
    for (const id of created.reverse()) {
      const p = current.products.find((p: any) => p.id === id);
      expect(
        (
          await page.request.post("/shop-api/operations", {
            headers,
            data: {
              op: "product",
              data: { product: { ...p, active: false, visible: [] } },
            },
          })
        ).ok(),
      ).toBe(true);
    }
    expect(
      (
        await page.request.post("/shop-api/operations", {
          headers,
          data: { op: "storefront-settings", data: original },
        })
      ).ok(),
    ).toBe(true);
  }
});
