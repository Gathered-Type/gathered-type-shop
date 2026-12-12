import { expect, test } from "@playwright/test";
import { browserOrigin } from "./shop-fixture";
import { product } from "../app/fixtures";

test("staff can enable donation checkout and reprint an offline donation after switching back", async ({ page, context }) => {
  const origin = new URL(browserOrigin);
  expect(["localhost", "127.0.0.1"]).toContain(origin.hostname);
  expect(process.env.APP_ENV).toBe("local");
  const headers = { Origin: origin.origin };
  const settings = await context.newPage();
  const api = context.request;
  async function op(operation: string, data: unknown) {
    const res = await api.post("/shop-api/operations", { headers, data: { op: operation, data } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  const signIn = await api.post("/api/users/login", {
    headers,
    data: { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD },
  });
  expect(signIn.ok()).toBe(true);
  const staff = await api.get("/shop-api/staff", { headers });
  expect(staff.ok()).toBe(true);
  const before = await staff.json();
  const id = crypto.randomUUID();
  const freeId = crypto.randomUUID();
  const catalogQuery = `DonationProbe${id.slice(0, 8)}`;
  const book = product({
    id,
    slug: { en: id, km: id },
    sku: `${catalogQuery}-PAID`,
    title: { en: "Donation mode test book", km: "សៀវភៅសាកល្បងការបរិច្ចាគ" },
    bookLanguage: "km",
    price: 500,
    barcodes: [],
    managed: false,
  });
  try {
    await op("storefront-settings", { donationMode: false });
    await op("tax-policy", { mode: "none", rateBps: 1000 });
    await op("cash-policy", { ...before.policy, tillManagementEnabled: false, reason: "Local donation browser test" });
    await op("product", { product: book, create: true });
    await op("product", {
      product: product({
        id: freeId,
        sku: `${catalogQuery}-FREE`,
        slug: { en: freeId, km: freeId },
        title: {
          en: "Free donation mode test book with a longer title",
          km: "សៀវភៅសាកល្បងឥតគិតថ្លៃដែលមានចំណងជើងវែងជាង",
        },
        bookLanguage: "km",
        price: 0,
        barcodes: [],
        managed: false,
      }),
      create: true,
    });
    await page.goto(`/en/product/${id}`);
    await expect(page.getByRole("button", { name: "Buy now", exact: true })).toBeVisible();

    await settings.goto("/staff/settings#settings/storefront");
    const toggle = settings.getByRole("switch", { name: "Donation mode" });
    await expect(toggle).toBeVisible();
    await toggle.focus();
    await toggle.press("Space");
    await expect(toggle).toBeChecked();
    await settings.getByRole("button", { name: "Save storefront settings" }).click();
    await expect(settings.getByText("Storefront settings saved.")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Donation per book · $5.00")).toBeVisible();
    await page.getByRole("button", { name: "Order now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Donation checkout" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Donate now" })).toBeEnabled();
    await expect(page.getByText("Donation total", { exact: true })).toBeVisible();
    await page.getByRole("radio", { name: /Donate in person/ }).check();
    await page.getByLabel(/Your name/).fill("Local test donor");
    await page.getByLabel(/Phone number/).fill("+12025550104");
    await page.getByRole("button", { name: "Order now", exact: true }).click();
    await expect(page.getByText("Donation pending", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View receipt", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Donation invoice" })).toBeVisible();
    const orderUrl = page.url();

    await page.goto(`/km/product/${id}`);
    await expect(page.getByRole("button", { name: "បញ្ជាទុកឥឡូវ", exact: true })).toBeVisible();
    await page.goto(`/km?q=${catalogQuery}`);
    const paidCard = page.locator(`.book[data-product-id="${id}"]`);
    const freeCard = page.locator(`.book[data-product-id="${freeId}"]`);
    const order = paidCard.getByRole("button", { name: "បញ្ជាទុកឥឡូវ", exact: true });
    await expect(paidCard.locator(".book-price strong")).toHaveText("$5.00");
    const freePrice = freeCard.locator(".book-price > span");
    await expect(freePrice).toHaveText("ឥតគិតថ្លៃ");
    await expect(freePrice).toHaveCSS("color", "rgb(96, 99, 106)");
    await expect(freePrice).toHaveCSS("font-size", "13px");
    await expect(order).toHaveCSS("border-top-color", "rgb(204, 71, 35)");
    await expect(order).toHaveCSS("background-color", "rgb(249, 238, 233)");

    const viewport = page.viewportSize()!;
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: viewport.height });
      const geometry = await paidCard.evaluate((card) => {
        const price = card.querySelector(".book-price")!.getBoundingClientRect();
        const action = card.querySelector(".catalog-buy")!.getBoundingClientRect();
        return {
          height: action.height,
          beside: action.left >= price.right,
          withinCard: action.right <= card.getBoundingClientRect().right + 1,
        };
      });
      expect(geometry.height).toBeGreaterThanOrEqual(44);
      expect(geometry.beside).toBe(width === 1280);
      expect(geometry.withinCard).toBe(true);
    }
    await order.focus();
    await order.press("Enter");
    await expect(page.getByRole("heading", { name: "បញ្ជាទិញដោយបរិច្ចាគ", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "បរិច្ចាគឥឡូវនេះ" })).toBeEnabled();
    await page.setViewportSize(viewport);

    await page.goto("/pos/index.html");
    await page.getByRole("button", { name: "Prepare this POS", exact: true }).click();
    const scan = page.getByLabel("Scan barcode or search books");
    await expect(scan).toBeEnabled();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Current donation" })).toBeVisible();
    await scan.fill(book.sku);
    await scan.press("Enter");
    await expect(page.getByText("no tax", { exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "USD received" }).fill("5.00");
    await page.getByRole("button", { name: "Complete cash donation" }).click();
    await expect(page.getByRole("heading", { name: "Donation receipt" })).toBeVisible();
    await expect(page.getByText("Donation saved on this device. Sync pending.")).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText("Donation synced to the shop.")).toBeVisible();
    await page.getByRole("button", { name: "Back to till", exact: true }).click();
    await op("storefront-settings", { donationMode: false });
    await page.getByRole("button", { name: "Setup", exact: true }).click();
    await page.getByRole("button", { name: "Refresh this POS", exact: true }).click();
    await page.getByRole("button", { name: "Sell", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Current sale" })).toBeVisible();
    await page.getByRole("button", { name: "Receipts", exact: true }).click();
    await page.getByRole("button", { name: /^POS-/ }).click();
    await expect(page.getByRole("heading", { name: "Donation receipt" })).toBeVisible();
    await page.goto(orderUrl);
    await page.getByRole("button", { name: "View receipt", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Donation invoice" })).toBeVisible();
  } finally {
    await context.setOffline(false);
    await op("storefront-settings", before.storefront);
    await op("tax-policy", before.tax);
    await op("cash-policy", { ...before.policy, reason: "Restore local test till policy" });
    const staff = await api.get("/shop-api/staff", { headers });
    for (const latest of (await staff.json()).products) {
      if (latest.id === id || latest.id === freeId)
        await op("product", { product: { ...latest, active: false } });
    }
  }
});
