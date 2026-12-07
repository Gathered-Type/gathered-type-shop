import { browserOrigin } from "./shop-fixture";
import {
  test,
  expect,
  request as apiRequest,
  chromium,
  webkit,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
import { cashSettlement } from "../../src/domain/money";
import {
  disableNativePosOverlays,
  expectPosPopupInViewport,
} from "./pos-overlays";
import {
  displacedScans,
  humanKeyDelay,
  scannerNotice,
  sendPosScan,
} from "./pos-scanner";
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };
async function op(r: APIRequestContext, op: string, data: unknown) {
  const res = await r.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}
async function staff(r: APIRequestContext) {
  const res = await r.get("/shop-api/staff", { headers });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}
async function readOrder(r: APIRequestContext, placed: any) {
  return (
    await r.get(`/shop-api/orders/${placed.order.id}`, {
      headers: { "x-order-token": placed.token },
    })
  ).json();
}
async function bounded(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  for (const b of await page
    .locator(".rail button,.pos-order-queues button")
    .all()) {
    if (await b.isVisible()) {
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    }
  }
}
for (const [name, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
] as const) {
  test(`${name} POS handles existing pickup payments and shipping without losing the sale or replaying offline actions`, async () => {
    test.setTimeout(180000);
    expect(process.env.APP_ENV).not.toBe("production");
    expect(["localhost", "127.0.0.1"]).toContain(new URL(baseURL).hostname);
    const browser = await engine.launch();
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
    });
    await disableNativePosOverlays(context);
    const page = await context.newPage();
    const r = context.request;
    await mkdir(".local/pos-orders", { recursive: true });
    expect(
      (
        await r.post("/api/users/login", {
          headers,
          data: {
            email: process.env.BOOTSTRAP_EMAIL,
            password: process.env.BOOTSTRAP_PASSWORD,
          },
        })
      ).ok(),
    ).toBe(true);
    const initial = await staff(r);
    const id = crypto.randomUUID();
    const marker = `Counter ${name} ${id.slice(0, 6)}`;
    const p = product({
      id,
      sku: `BETA-COUNTER-${id}`,
      barcodes: [],
      bookLanguage: "km",
      title: { en: marker, km: "សៀវភៅសម្រាប់សាកល្បង" },
      slug: { en: id, km: id },
      managed: false,
      price: 300,
      posPrice: 300,
    });
    await op(r, "cash-policy", {
      ...initial.policy,
      tillManagementEnabled: false,
      reason: "Local counter browser test",
    });
    await op(r, "product", { product: p, create: true });
    const placed = async (
      suffix: string,
      method = "pickup",
      payment = "person",
    ) => {
      const res = await r.post("/shop-api/orders", {
        headers,
        data: {
          key: crypto.randomUUID(),
          locale: "en",
          method,
          payment,
          items: [{ productId: id, quantity: 1 }],
          customer: {
            name: `${marker} ${suffix}`,
            phone: "+12025550104",
            address: "Synthetic bus station",
            city: "Example Borough",
          },
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    try {
      const cash = await placed("cash");
      const bank = await placed("bank");
      const shipping = await placed("ship", "delivery");
      await op(r, "person-paid", {
        orderId: shipping.order.id,
        cash: cashSettlement(
          shipping.order.quote.total,
          [{ currency: "USD", amount: shipping.order.quote.total }],
          initial.policy.rate,
        ),
      });
      const before = (await staff(r)).orderSummary.count;
      await page.goto("/staff");
      await expect(
        page.getByRole("button", { name: /Unpaid orders for pickup/ }),
      ).toBeVisible();
      const attention = page.locator(".home-attention-row");
      const labels = await attention.allTextContents();
      expect(
        labels.findIndex((s) => s.includes("Unpaid orders for pickup")),
      ).toBe(labels.findIndex((s) => s.includes("Paid orders for pickup")) + 1);
      await page
        .getByRole("button", { name: /Unpaid orders for pickup/ })
        .click();
      await expect(
        page.getByRole("heading", {
          name: "Unpaid orders for pickup",
          exact: true,
          level: 1,
        }),
      ).toBeVisible();
      await page.goto("/pos/index.html");
      await page
        .getByRole("button", { name: "Prepare this POS", exact: true })
        .click();
      const scan = page.getByLabel("Scan barcode or search books");
      await expect(scan).toBeEnabled();
      await scan.fill(p.sku);
      await scan.press("Enter");
      await expect(
        page.locator(".sale-line").filter({ hasText: marker }),
      ).toBeVisible();
      await page
        .locator(".rail")
        .getByRole("button", { name: "Orders", exact: true })
        .click();
      const desk = page.getByRole("region", {
        name: "Existing orders",
        exact: true,
      });
      async function searchOrders(value: string) {
        const search = desk.getByRole("searchbox", { name: "Find a customer" });
        await search.clear();
        await Promise.all([
          page.waitForResponse((candidate) => {
            const url = new URL(candidate.url());
            return (
              candidate.ok() &&
              url.pathname === "/shop-api/pos/orders" &&
              url.searchParams.get("q") === value
            );
          }),
          search.pressSequentially(value, { delay: humanKeyDelay }),
        ]);
      }

      await expect(
        desk.getByRole("button", { name: /Unpaid orders for pickup/ }),
      ).toBeVisible();
      await searchOrders(marker);
      await expect(desk.locator(".guided-order-card")).toHaveCount(3);
      for (const [width, height] of [
        [320, 900],
        [390, 900],
        [568, 320],
        [768, 1024],
        [1024, 768],
        [1440, 1000],
        [2000, 1100],
      ]) {
        await page.setViewportSize({ width, height });
        await expect(desk.locator(".guided-order-list")).toBeVisible();
        await bounded(page);
        if (width <= 700)
          await expect(
            desk.getByRole("combobox", { name: "Order task", exact: true }),
          ).toBeVisible();
        if (width === 390) {
          const task = desk.getByRole("combobox", {
            name: "Order task",
            exact: true,
          });
          await task.click();
          const choice = page.getByRole("option", {
            name: /Unpaid orders for pickup/,
          });
          await expectPosPopupInViewport(choice);
          await page.screenshot({
            path: `.impeccable/review/ui-sdk-till/after/${name}-fallback-order-task-390.png`,
            animations: "disabled",
          });
          await page.keyboard.press("Escape");
          await expect(task).toBeFocused();
          await expect(task).toHaveAttribute("aria-expanded", "false");
        }
        if (width === 320) {
          await desk
            .getByRole("combobox", { name: "Order task", exact: true })
            .click();
          await page
            .getByRole("option", { name: /Unpaid orders for pickup/ })
            .click();
          await searchOrders(marker);
          await expect(desk.locator(".guided-order-card")).toHaveCount(2);
          await desk
            .getByRole("combobox", { name: "Order task", exact: true })
            .click();
          await page
            .getByRole("option", { name: "Find an order", exact: true })
            .click();
          await searchOrders(marker);
          await expect(desk.locator(".guided-order-card")).toHaveCount(3);
        }

        if ([320, 390, 768, 1024, 2000].includes(width)) {
          await page.screenshot({
            path: `.local/pos-orders/${name}-queue-${width}.png`,
            fullPage: true,
          });
          await page.screenshot({
            path: `.local/pos-orders/${name}-queue-${width}-viewport.png`,
          });
        }
      }
      await page.setViewportSize({ width: 1024, height: 768 });
      async function openOrder(queue: RegExp, suffix: string) {
        await desk.getByRole("button", { name: queue }).click();
        await searchOrders(`${marker} ${suffix}`);
        const card = desk
          .locator(".guided-order-card")
          .filter({ hasText: `${marker} ${suffix}` });
        await expect(card).toHaveCount(1);
        await card.getByRole("button", { name: /View order/ }).click();
        await expect(
          desk.getByRole("button", { name: "Continue to next action" }),
        ).toBeEnabled();
        await desk
          .getByRole("button", { name: "Continue to next action" })
          .click();
      }
      await openOrder(/Unpaid orders for pickup/, "cash");
      let droppedPayments = 0;
      if (name === "chromium")
        await page.route("**/shop-api/pos/orders", async (route) => {
          if (
            route.request().method() === "POST" &&
            route.request().postDataJSON().op === "person-paid"
          ) {
            droppedPayments++;
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            await route.abort();
          } else await route.continue();
        });
      await desk.getByLabel("USD received", { exact: true }).fill("10");
      const change = desk.getByRole("combobox", {
        name: "Change currency",
        exact: true,
      });
      await change.press("Enter");
      const khr = page.getByRole("option", { name: "KHR", exact: true });
      await expectPosPopupInViewport(khr);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(change).toHaveText("KHR");
      await expect(change).toBeFocused();
      await page.setViewportSize({ width: 320, height: 900 });
      await bounded(page);
      await desk
        .getByLabel("USD received", { exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `.local/pos-orders/${name}-cash-phone.png`,
      });
      await page.setViewportSize({ width: 1024, height: 768 });

      const recordPayment = desk.getByRole("button", {
        name: "Record payment & pickup",
        exact: true,
      });
      let cashRequests = 0;
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/shop-api/pos/orders" &&
          request.postDataJSON()?.op === "person-paid"
        ) {
          cashRequests++;
        }
      });
      await recordPayment.focus();
      await page.clock.install();
      const notice = page
        .getByRole("status")
        .filter({ hasText: scannerNotice });
      for (const sequence of displacedScans) {
        await sendPosScan(page, sequence);
        await expect(recordPayment).toBeEnabled();
        await expect(notice).toBeVisible();
      }
      expect(cashRequests).toBe(0);

      await recordPayment.click({ clickCount: 2 });
      await expect
        .poll(async () => {
          const o = await readOrder(r, cash);
          return [o.payment, o.fulfillment];
        })
        .toEqual(["confirmed", "collected"]);
      if (name === "chromium") {
        await expect(desk.getByRole("alert")).toContainText(
          "Refresh the order before trying another action",
        );
        expect(droppedPayments).toBe(1);
        await desk
          .getByRole("button", { name: "Reload orders", exact: true })
          .click();
        expect(droppedPayments).toBe(1);
        await page.unroute("**/shop-api/pos/orders");
      }
      await expect(desk.locator(".pos-order-undo")).toBeVisible();
      await desk.locator(".pos-order-undo summary").click();
      await desk
        .getByLabel(
          "This was a mistaken status click; the real handover matches the previous status.",
        )
        .check();
      const undo = desk.getByRole("button", {
        name: "Undo status change",
        exact: true,
      });
      await undo.focus();
      await sendPosScan(page, { splitAfter: 2 });
      await expect(undo).toBeEnabled();
      expect((await readOrder(r, cash)).fulfillment).toBe("collected");
      await undo.click();
      await expect
        .poll(async () => {
          const o = await readOrder(r, cash);
          return [o.payment, o.fulfillment];
        })
        .toEqual(["confirmed", "unfulfilled"]);
      await desk
        .getByRole("button", { name: "Back to order tasks", exact: true })
        .click();
      await openOrder(/Unpaid orders for pickup/, "bank");
      await desk
        .getByRole("button", { name: "Prepare ABA payment", exact: true })
        .click();
      await expect(
        desk.getByRole("link", { name: "Open ABA checkout", exact: true }),
      ).toHaveAttribute("href", new RegExp(bank.order.id));
      await expect(
        desk.getByLabel("USD received", { exact: true }),
      ).toHaveCount(0);
      await desk
        .getByRole("button", { name: "Use cash instead", exact: true })
        .click();
      await expect(
        desk.getByLabel("USD received", { exact: true }),
      ).toBeVisible();
      await desk
        .getByRole("button", { name: "Prepare ABA payment", exact: true })
        .click();
      await desk
        .getByRole("button", { name: "Check payment status", exact: true })
        .click();
      await expect(
        desk.getByRole("button", { name: "Mark picked up", exact: true }),
      ).toHaveCount(0);
      const started = await r.post("/shop-api/payments/start", {
        headers,
        data: { orderId: bank.order.id, token: bank.token },
      });
      expect(started.ok()).toBe(true);
      const attempt = await started.json();
      await desk
        .getByRole("button", { name: "Use cash instead", exact: true })
        .click();
      await expect(desk.getByRole("alert")).toContainText(
        "may still receive money",
      );
      await desk
        .getByRole("button", { name: "Reload orders", exact: true })
        .click();
      await expect(
        desk.getByRole("button", { name: "Check payment status", exact: true }),
      ).toBeEnabled();

      expect(
        (
          await r.post("/shop-api/mock-payment", {
            headers,
            data: {
              attemptId: attempt.attemptId,
              token: bank.token,
              outcome: "approved",
            },
          })
        ).ok(),
      ).toBe(true);
      await desk
        .getByRole("button", { name: "Check payment status", exact: true })
        .click();
      await expect(
        desk.getByRole("button", { name: "Mark picked up", exact: true }),
      ).toBeEnabled();
      await desk
        .getByRole("button", { name: "Mark picked up", exact: true })
        .click();
      const confirmation = desk.getByLabel(
        "All of these books have been handed to the customer.",
      );
      await confirmation.check();
      await confirmation.focus();
      await sendPosScan(page, { suffix: "Space" });
      await expect(confirmation).toBeChecked();
      const handover = desk.getByRole("button", {
        name: "Confirm handover",
        exact: true,
      });
      let handovers = 0;
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/shop-api/pos/orders" &&
          request.postDataJSON()?.op === "fulfillment"
        )
          handovers++;
      });
      await handover.focus();
      for (const sequence of displacedScans) {
        await sendPosScan(page, sequence);
        await expect(handover).toBeEnabled();
        expect(handovers).toBe(0);
        expect((await readOrder(r, bank)).fulfillment).toBe("unfulfilled");
      }
      await handover.click();
      await expect
        .poll(async () => (await readOrder(r, bank)).fulfillment)
        .toBe("collected");
      await desk
        .getByRole("button", { name: "Back to order tasks", exact: true })
        .click();
      await desk
        .getByRole("button", { name: /Prepare orders to ship/ })
        .click();
      await desk.getByLabel("Find a customer").fill(`${marker} ship`);
      const card = desk
        .locator(".guided-order-card")
        .filter({ hasText: `${marker} ship` });
      await expect(card).toHaveCount(1);
      await card.getByRole("button", { name: /View order/ }).click();
      await expect(
        desk.getByRole("button", { name: "Continue to packing" }),
      ).toBeDisabled();
      await desk.locator(".order-pick-list input").check();
      const pack = desk.getByRole("button", { name: "Continue to packing" });
      await pack.focus();
      await sendPosScan(page, { enterDelay: 400 });
      await expect(pack).toBeEnabled();
      await pack.click();
      await desk
        .getByLabel(
          "All books are packed and the recipient details are correct.",
        )
        .check();
      await desk.getByRole("button", { name: "Continue to handover" }).click();
      await desk
        .getByLabel("The driver or delivery service has taken this parcel.")
        .check();
      const ship = desk.getByRole("button", {
        name: "Mark shipped",
        exact: true,
      });
      await ship.focus();
      await sendPosScan(page, { splitAfter: 6 });
      await expect(ship).toBeEnabled();
      expect((await readOrder(r, shipping)).fulfillment).toBe("unfulfilled");
      await ship.click();
      await expect
        .poll(async () => (await readOrder(r, shipping)).fulfillment)
        .toBe("dispatched");
      await expect(
        desk.getByRole("button", { name: "Refresh orders", exact: true }),
      ).toBeEnabled();
      await page.screenshot({
        path: `.local/pos-orders/${name}-shipment.png`,
        fullPage: true,
      });
      await bounded(page);
      await desk
        .getByRole("button", { name: "Back to order tasks", exact: true })
        .click();
      await context.setOffline(true);
      await expect(desk).toContainText(
        "Connect to the internet to handle existing orders.",
      );
      await expect(
        desk.getByRole("button", { name: "Refresh orders", exact: true }),
      ).toBeDisabled();
      await page
        .locator(".rail")
        .getByRole("button", { name: "Sell", exact: true })
        .click();
      await expect(
        page.locator(".sale-line").filter({ hasText: marker }),
      ).toBeVisible();
      await context.setOffline(false);
      await page
        .locator(".rail")
        .getByRole("button", { name: "Orders", exact: true })
        .click();
      await expect(
        desk.getByRole("button", { name: "Refresh orders", exact: true }),
      ).toBeEnabled();
      // An expired online session does not replay the operation or clear the durable cart.
      const cookiesBeforeExpiry = await context.cookies();
      await context.clearCookies();
      await desk
        .getByRole("button", { name: "Refresh orders", exact: true })
        .click();
      await expect(desk.getByRole("alert")).toContainText(
        "online sign-in has ended",
      );
      await page
        .locator(".rail")
        .getByRole("button", { name: "Sell", exact: true })
        .click();
      await expect(
        page.locator(".sale-line").filter({ hasText: marker }),
      ).toBeVisible();
      await context.addCookies(cookiesBeforeExpiry);
      expect((await staff(r)).orderSummary.count).toBe(before);
    } finally {
      // The browser intentionally expires its own session. Keep fixture cleanup
      // independent from WebKit's delayed cookie updates after going online.
      const cleanup = await apiRequest.newContext({ baseURL });
      try {
        const login = await cleanup.post("/api/users/login", {
          headers,
          data: {
            email: process.env.BOOTSTRAP_EMAIL,
            password: process.env.BOOTSTRAP_PASSWORD,
          },
        });
        expect(login.ok(), await login.text()).toBe(true);
        const current = await staff(cleanup);
        const latest = current.products.find((b: any) => b.id === id);
        if (latest)
          await op(cleanup, "product", {
            product: { ...latest, active: false },
          });
        await op(cleanup, "cash-policy", {
          ...initial.policy,
          reason: "Restore local counter browser test policy",
        });
      } finally {
        await cleanup.dispose();
        await context.close();
        await browser.close();
      }
    }
  });
}
