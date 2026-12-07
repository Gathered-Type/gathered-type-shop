import { expect, test as browserTest } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { product } from "../app/fixtures";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { captureAlignment } from "./alignment-captures";
import { disableNativePosOverlays } from "./pos-overlays";

const staff = {
  id: "alignment-cashier",
  name: "Alignment cashier",
  role: "manager",
};
const deviceId = "10000000-0000-4000-8000-000000000003";
const snapshotId = "10000000-0000-4000-8000-000000000004";
const books = [
  product({
    id: "alignment-book-a",
    sku: "ALIGN-A",
    title: {
      en: "A book with a deliberately long catalogue title for the till display",
    },
    images: ["/brand/icon-192.png"],
    posChoices: [350, 425, 500],
    barcodes: ["9789999999991"],
    available: 100,
  }),
  product({
    id: "alignment-book-b",
    sku: "ALIGN-B",
    title: { km: "សៀវភៅសាកល្បងសម្រាប់ការលក់នៅក្នុងហាងសៀវភៅ" },
    images: ["/brand/icon-192.png"],
    barcodes: ["9789999999992"],
    available: 100,
  }),
];

// Serve the built till and its fixture APIs from one loopback origin. WebKit
// can bypass Playwright's route interception for requests from a PWA document.
const test = browserTest.extend<{ tillOrigin: string }>({
  tillOrigin: async ({}, use) => {
    let signedIn = false;
    const publicDir = resolve("public");
    const staticTypes: Record<string, string> = {
      ".html": "text/html",
      ".css": "text/css",
      ".js": "text/javascript",
      ".json": "application/json",
      ".webmanifest": "application/manifest+json",
      ".ttf": "font/ttf",
      ".woff2": "font/woff2",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
    };
    const server = createServer(async (req, res) => {
      const path = new URL(req.url!, "http://127.0.0.1").pathname;
      const json = (value: unknown) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      try {
        if (path === "/api/users/me")
          return json({ user: signedIn ? staff : null });
        if (path === "/api/users/login") {
          signedIn = true;
          return json({ user: staff });
        }
        if (path === "/shop-api/turnstile") return json({ siteKey: null });
        if (path === "/shop-api/pos/enroll") return json({ deviceId });
        if (path === "/shop-api/pos/catalog")
          return json({
            id: snapshotId,
            deviceId,
            products: books,
            session: null,
            policy: {
              tillManagementEnabled: true,
              staffId: staff.id,
              expiresAt: new Date(Date.now() + 86400000).toISOString(),
              rate: 4200,
              version: "alignment",
              canDiscount: true,
              receipt: originalReceiptIdentity,
            },
          });
        if (path === "/shop-api/operations") {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { op, data } = JSON.parse(Buffer.concat(chunks).toString());
          if (op !== "session-open")
            throw new Error("Unexpected till operation");
          return json({
            id: data.id,
            deviceId,
            opening: data.opening,
            openedAt: new Date().toISOString(),
          });
        }
        if (path === "/shop-api/pos/sync") return json({ results: [] });
        if (path === "/shop-api/customers/lookup")
          return json({
            customers: [
              {
                id: "alignment-reader",
                name: "Alignment reader with a long customer name",
                phone: "+12025550100",
                email: "reader@example.test",
              },
            ],
          });
        if (path === "/shop-api/pos/orders")
          return json({
            orders: [],
            total: 0,
            counts: {},
            sessions: [],
            policy: { rate: 4200, tillManagementEnabled: true },
          });
        const file = resolve(publicDir, "." + path);
        if (!file.startsWith(publicDir + sep))
          throw new Error("Outside public assets");
        const contents = await readFile(file);
        res.writeHead(200, {
          "Content-Type":
            staticTypes[extname(file)] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        });
        res.end(contents);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No till fixture port");
    try {
      await use(`http://127.0.0.1:${address.port}`);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  },
});

for (const [width, height] of [
  [390, 844],
  [820, 1180],
  [1180, 820],
  [1366, 1024],
]) {
  test.describe(`Till alignment at ${width}×${height}`, () => {
    test.use({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: true,
    });
    test("setup, sale, open controls, offline receipt and workspaces", async ({
      page,
      context,
      tillOrigin,
    }) => {
      // Run the phone case with the same no-Popover-API path as older till browsers.
      if (width === 390) await disableNativePosOverlays(context);
      const audit = captureAlignment(
        page,
        "till",
        `${width}x${height}`,
        "en-km-books",
        "workspace",
      );
      const scan = page.getByLabel("Scan barcode or search books");
      const rail = page.locator(".rail");
      const sale = page.locator(".sale-panel");
      try {
        await page.goto(`${tillOrigin}/pos/index.html`);
        await expect(page.getByLabel("Staff email")).toBeVisible();
        await audit.screen("sign-in");
        await page
          .getByRole("button", { name: "Sign in & prepare offline" })
          .click();
        await expect(page.locator(".ui-form-errors")).toBeVisible();
        await audit.screen("sign-in-validation", true);
        await page.getByLabel("Staff email").fill("alignment@example.test");
        await page
          .getByLabel("Password", { exact: true })
          .fill("alignment-fixture");
        await page
          .getByRole("button", { name: "Sign in & prepare offline" })
          .click();
        const open = page.getByRole("button", {
          name: "Open session",
          exact: true,
        });
        await expect(open).toBeEnabled({ timeout: 35000 });
        await audit.screen("open-cash-session");
        await open.click();
        await expect(scan).toBeEnabled();
        await audit.screen("books");
        const mobileSale = page
          .locator(".pos-mobile-tabs")
          .getByRole("button", { name: /^Current sale/ });
        const mobileBooks = page
          .locator(".pos-mobile-tabs")
          .getByRole("button", { name: "Books", exact: true });
        if (await mobileSale.isVisible()) await mobileSale.click();
        await expect(sale).toBeVisible();
        await audit.screen("sale-empty");
        if (await mobileBooks.isVisible()) await mobileBooks.click();
        await scan.fill("no matching alignment book");
        await expect(page.locator(".pos-no-results")).toBeVisible();
        await scan.press("Enter");
        await expect(
          page.getByRole("alert").filter({ hasText: "Barcode not found" }),
        ).toBeVisible();
        await audit.screen("scan-error-empty");
        await scan.fill("9789999999991");
        await scan.press("Enter");
        if (await mobileBooks.isVisible()) await mobileBooks.click();
        await scan.fill("9789999999992");
        await scan.press("Enter");
        if (await mobileSale.isVisible()) await mobileSale.click();
        await expect(sale.locator(".sale-line")).toHaveCount(2);
        await audit.screen("sale-two-lines");
        await sale.getByRole("combobox", { name: "Price for ALIGN-A" }).click();
        await expect(page.getByRole("option", { name: "$4.25" })).toBeVisible();
        await audit.screen("sale-price-presets", true);
        await page.keyboard.press("Escape");
        await sale.getByRole("button", { name: "Add discount" }).click();
        await audit.screen("sale-discount", true);
        await sale
          .getByRole("button", { name: "Cancel discount", exact: true })
          .click();

        const lookup = sale.getByRole("combobox", {
          name: "Name",
          exact: true,
        });
        await lookup.scrollIntoViewIfNeeded();
        await lookup.fill("Alignment");
        await expect(page.getByRole("option")).toBeVisible();
        await audit.screen("sale-customer-lookup", true);
        await page.keyboard.press("Escape");
        await sale.getByRole("button", { name: "Hold", exact: true }).click();
        const held = sale.locator("summary").filter({ hasText: "Held carts" });
        await held.click();
        await audit.screen("held-carts", true);
        await sale.locator(".held").click();
        const usd = sale.getByLabel("USD received", { exact: true });
        const khr = sale.getByLabel("KHR received", { exact: true });
        await usd.fill("10");
        await khr.fill("4200");
        const currency = sale.getByRole("combobox", {
          name: "Change currency",
        });
        await currency.click();
        await expect(page.getByRole("option", { name: "KHR" })).toBeVisible();
        await audit.screen("sale-change-currency", true);
        await page.getByRole("option", { name: "KHR" }).click();
        await audit.screen("sale-tender-and-change");
        // Reduced viewport approximates the space left after an on-screen keyboard opens.
        await page.setViewportSize({
          width,
          height: Math.floor(height * 0.63),
        });
        await khr.focus();
        await audit.screen("tender-short-viewport", true);
        await page.setViewportSize({ width, height });
        await context.setOffline(true);
        await expect(page.locator(".connection.offline")).toBeVisible();
        await audit.screen("sale-offline");
        await sale
          .getByRole("button", { name: "Complete cash sale", exact: true })
          .click();
        await expect(page.locator(".receipt-overlay")).toBeVisible();
        await audit.screen("offline-receipt", true);
        await page
          .getByRole("button", { name: "Back to till", exact: true })
          .click();

        await rail.getByRole("button", { name: /^Sync/ }).click();
        await expect(page.locator(".queue-row")).toBeVisible();
        await audit.screen("sync-queued");
        await rail
          .getByRole("button", { name: "Receipts", exact: true })
          .click();
        await expect(page.locator(".receipt-row")).toBeVisible();
        await audit.screen("saved-receipts");
        await context.setOffline(false);
        await rail.getByRole("button", { name: "Orders", exact: true }).click();
        await expect(page.locator(".pos-orders")).toBeVisible();
        await audit.screen("orders");
        await rail.getByRole("button", { name: "Setup", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "POS setup", exact: true }).first(),
        ).toBeVisible();
        await audit.screen("prepared-setup");
      } finally {
        await audit.save();
      }
    });
  });
}
