import { test, expect, type Page } from "@playwright/test";
import { product } from "../app/fixtures";
import { browserOrigin } from "./shop-fixture";

const headers = { Origin: new URL(browserOrigin).origin };
const workflow = (page: Page) => page.getByRole("region", { name: "Next order action" });

for (const surface of ["Staff guided orders", "Staff order details", "POS Orders"] as const) {
  test(`${surface} start cash collection in the configured change currency`, async ({ page, request }) => {
    expect(["localhost", "127.0.0.1"]).toContain(new URL(browserOrigin).hostname);
    expect(process.env.APP_ENV).toBe("local");
    const login = await request.post("/api/users/login", {
      headers,
      data: { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD },
    });
    expect(login.ok(), await login.text()).toBe(true);
    await page.context().addCookies((await request.storageState()).cookies);

    const op = async (op: string, data: unknown) => {
      const response = await request.post("/shop-api/operations", { headers, data: { op, data } });
      expect(response.ok(), await response.text()).toBe(true);
    };
    const staff = await request.get("/shop-api/staff", { headers });
    expect(staff.ok(), await staff.text()).toBe(true);
    const { policy } = await staff.json();
    const id = crypto.randomUUID();
    const customer = `Synthetic change ${id.slice(0, 8)}`;
    const book = product({
      id, sku: `CASH-${id}`, barcodes: [], managed: false, bookLanguage: "en", visible: ["en"],
      title: { en: "Sample paperback", km: "សៀវភៅគំរូ" }, slug: { en: id, km: id }, price: 350,
    });
    await op("product", { create: true, product: book });
    const response = await request.post("/shop-api/orders", {
      headers,
      data: { key: crypto.randomUUID(), locale: "en", method: "pickup", payment: "person",
        items: [{ productId: id, quantity: 1 }], customer: { name: customer, phone: "+12025550100" } },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const { order } = await response.json();
    try {
      if (policy.changeCurrency !== "KHR") {
        // Exercise the real response shape without relying on WebKit's
        // interception of requests from the service-worker-controlled till.
        await page.addInitScript(() => {
          const fetch = window.fetch.bind(window);
          window.fetch = async (input, options) => {
            const response = await fetch(input, options);
            if (!response.ok || !response.url) return response;
            const path = new URL(response.url).pathname;
            if (path !== "/shop-api/staff" && path !== "/shop-api/pos/orders")
              return response;
            const method = options?.method ?? (input instanceof Request ? input.method : "GET");
            if (method !== "GET") return response;
            const state = await response.json();
            return Response.json({
              ...state,
              policy: { ...state.policy, changeCurrency: "KHR" },
            });
          };
        });
      }

      if (surface === "Staff order details") {
        await page.goto("/staff/orders");
        await page.getByLabel("Search orders").fill(order.reference);
        await page.getByRole("button", { name: order.reference, exact: true }).click();
      } else {
        if (surface === "POS Orders") {
          await page.goto("/pos/index.html");
          await page.getByRole("button", { name: "Prepare this POS", exact: true }).click();
          await expect(page.getByLabel("Scan barcode or search books")).toBeEnabled();
          await page.locator(".rail").getByRole("button", { name: "Orders", exact: true }).click();
        } else {
          await page.goto("/staff");
        }
        await page.getByRole("button", { name: /Unpaid orders for pickup/ }).click();
        await page.locator(".guided-order-card").filter({ hasText: customer })
          .getByRole("button", { name: surface === "POS Orders" ? /View order/ : "Collect payment" }).click();
        await page.getByRole("button", { name: "Continue to next action", exact: true }).click();
      }

      const action = workflow(page);
      await expect(action.getByRole("combobox", { name: "Change currency" })).toHaveText("KHR");
      await action.getByLabel("USD received", { exact: true }).fill((order.quote.total / 100).toFixed(2));
      await action.getByLabel("KHR received", { exact: true }).fill("1");
      await expect(action).toContainText("Give change: 1 ៛");
    } finally {
      await op("cancel", { orderId: order.id });
      await op("product", { product: { ...book, active: false } });
    }
  });
}
