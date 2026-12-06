import { browserOrigin } from "./shop-fixture";
import { test, expect, chromium, webkit } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = { Origin: browserOrigin };
const shots = ".impeccable/review/pos-ipad/after";
const sizes = [
  [744, 1133],
  [1133, 744],
  [768, 1024],
  [1024, 768],
  [820, 1180],
  [1180, 820],
  [834, 1194],
  [1194, 834],
  [1024, 1366],
  [1366, 1024],
  [1032, 1376],
  [1376, 1032],
];
for (const [name, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
] as const) {
  test(`${name} touch tablet keeps both sale panes reachable through rotation and offline checkout`, async ({
    request,
  }) => {
    await mkdir(shots, { recursive: true });
    expect(
      (
        await request.post("/api/users/login", {
          headers,
          data: {
            email: env.BOOTSTRAP_EMAIL,
            password: env.BOOTSTRAP_PASSWORD,
          },
        })
      ).ok(),
    ).toBe(true);
    const data = await (
      await request.get("/shop-api/staff", { headers })
    ).json();
    const source = data.products.find((p: any) => p.images.length),
      id = crypto.randomUUID();
    const product = {
      ...source,
      id,
      sku: "BETA-IPAD-" + id,
      title: {
        en: "iPad layout fixture — a long book title for touch checkout",
        km: "សៀវភៅសាកល្បងសម្រាប់ការលក់",
      },
      slug: { en: "ipad-" + id, km: "ipad-" + id },
      description: {
        en: "Synthetic tablet journey fixture.",
        km: "សៀវភៅសាកល្បង",
      },
      bookLanguage: "km",
      active: true,
      visible: [],
      price: 300,
      posPrice: 300,
      taxBps: 0,
      posTaxBps: 0,
      choices: [300, 200],
      posChoices: [300, 200],
      managed: false,
      backorder: false,
      barcodes: [],
      components: [],
      legacy: undefined,
      // The copied book's shop prices would disagree with this fixture's one price.
      localePolicies: undefined,
      resources: [],
      version: 1,
    };
    expect(
      (
        await request.post("/shop-api/operations", {
          headers,
          data: { op: "product", data: { product, create: true } },
        })
      ).ok(),
    ).toBe(true);
    const b = await engine.launch();
    const c = await b.newContext({
      baseURL: browserOrigin,
      viewport: { width: 744, height: 1133 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await c.newPage();
    page.setDefaultTimeout(10000);
    try {
      await page.goto("/pos/index.html");
      await page.getByLabel("Staff email").fill(env.BOOTSTRAP_EMAIL);
      await page
        .getByLabel("Password", { exact: true })
        .fill(env.BOOTSTRAP_PASSWORD);
      await page
        .getByRole("button", { name: "Sign in & prepare offline" })
        .tap();
      await expect(
        page.getByLabel("Scan barcode or search books"),
      ).toBeEnabled();
      const scan = page.getByLabel("Scan barcode or search books");
      await scan.fill(product.sku);
      await scan.press("Enter");
      await expect(page.locator(".sale-line")).toHaveCount(1);
      await page
        .getByRole("button", {
          name: "Increase Quantity for " + product.sku,
          exact: true,
        })
        .tap();
      await expect(page.locator(".sale-line input")).toHaveValue("2");
      const details = page.locator(".pos-customer-details");
      await expect(details).toHaveAttribute("open", "");
      await page.getByLabel("Name", { exact: true }).fill("iPad test customer");
      await page.getByLabel("Name", { exact: true }).press("Escape");
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.evaluate(async () => {
          await document.fonts.ready;
          (document.activeElement as HTMLElement)?.blur?.();
          document.querySelector(".sale-panel")?.scrollTo(0, 0);
          document.querySelector(".selection")?.scrollTo(0, 0);
        });
        await expect(page.locator(".selection")).toBeInViewport();
        await expect(page.locator(".sale-panel")).toBeInViewport();
        await expect(page.locator(".pos-mobile-tabs")).toBeHidden();
        const metrics = await page.evaluate(() => {
          const s = document
              .querySelector(".selection")!
              .getBoundingClientRect(),
            p = document.querySelector(".sale-panel")!.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            saleWidth: p.width,
            overlap: s.right > p.left + 1,
            saleBottom: p.bottom,
            selectionBottom: s.bottom,
            small: [
              ...document.querySelectorAll(
                '.rail button,.sale-line button,.sale-line input,.sale-line [role="combobox"]',
              ),
            ].some((e) => {
              const r = e.getBoundingClientRect();
              return (
                r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44)
              );
            }),
          };
        });
        expect(metrics.overflow).toBe(false);
        expect(metrics.overlap).toBe(false);
        expect(metrics.saleWidth).toBeGreaterThanOrEqual(320);
        expect(metrics.saleBottom).toBeLessThanOrEqual(height + 1);
        expect(metrics.selectionBottom).toBeLessThanOrEqual(height + 1);
        expect(metrics.small).toBe(false);
        await expect(
          page.getByRole("button", {
            name: "Remove " + product.sku,
            exact: true,
          }),
        ).toBeInViewport();
        await page.screenshot({
          path: `${shots}/${name}-sale-${width}x${height}.png`,
          animations: "disabled",
        });
      }
      await page.setViewportSize({ width: 820, height: 1180 });
      const tiles = page.locator(".product-tiles > button");
      await tiles.last().scrollIntoViewIfNeeded();
      await expect(scan).toBeVisible();
      const header = page.locator(".pos-header");
      await expect(header).toBeInViewport();
      await page.locator(".selection").evaluate((el) => el.scrollTo(0, 0));
      await page.getByRole("button", { name: "Hold", exact: true }).tap();
      await page.getByText("Held carts (1)", { exact: true }).tap();
      await page.getByRole("button", { name: /books$/, exact: false }).tap();
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
        "iPad test customer",
      );
      // Playwright's WebKit runner cannot exercise service-worker offline navigation.
      // Keep Chromium's cold offline reload; verify WebKit persistence online first.
      if (name === "webkit") await page.reload();
      await c.setOffline(true);
      if (name === "chromium") await page.reload();
      await expect(page.locator(".sale-line input")).toHaveValue("2");
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
        "iPad test customer",
      );
      await page.setViewportSize({ width: 1180, height: 500 });
      await page.getByLabel("USD received", { exact: true }).fill("10");
      const pay = page.getByRole("button", {
        name: "Complete cash sale",
        exact: true,
      });
      await pay.scrollIntoViewIfNeeded();
      await expect(pay).toBeInViewport();
      await expect(pay).toBeEnabled();
      await expect(header).toBeInViewport();
      if (name === "chromium")
        await page.screenshot({
          path: `${shots}/chromium-tender-1180x500-scrolled.png`,
          animations: "disabled",
        });
      await page.setViewportSize({ width: 820, height: 1180 });
      await pay.tap();
      await expect(page.locator(".receipt-overlay")).toBeVisible();
      await expect(page.locator(".sales-receipt")).toContainText(
        "iPad test customer",
      );
      if (name === "chromium")
        await page.screenshot({
          path: `${shots}/chromium-receipt-820x1180.png`,
          animations: "disabled",
        });
      await page
        .getByRole("button", { name: "Back to till", exact: true })
        .tap();
      await c.setOffline(false);
      await page.locator(".rail").getByRole("button", { name: /^Sync/ }).tap();
      await page.getByRole("button", { name: "Retry sync", exact: true }).tap();
      await expect(
        page.getByText("0 sales need acknowledgement.", { exact: false }),
      ).toBeVisible();
      await page.setViewportSize({ width: 600, height: 800 });
      await page
        .locator(".rail")
        .getByRole("button", { name: "Sell", exact: true })
        .tap();
      await expect(page.locator(".pos-mobile-tabs")).toBeVisible();
      await expect(page.locator(".rail")).toBeInViewport();
      await page.screenshot({
        path: `${shots}/${name}-split-600x800.png`,
        animations: "disabled",
      });
    } finally {
      await c.setOffline(false);
      await c.close();
      await b.close();
      const current = await (
        await request.get("/shop-api/staff", { headers })
      ).json();
      const p = current.products.find((p: any) => p.id === id);
      if (p)
        expect(
          (
            await request.post("/shop-api/operations", {
              headers,
              data: {
                op: "product",
                data: { product: { ...p, active: false, visible: [] } },
              },
            })
          ).ok(),
        ).toBe(true);
    }
  });
}
