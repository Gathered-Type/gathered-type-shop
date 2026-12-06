import { browserOrigin } from "./shop-fixture";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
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
// These journeys explicitly exercise managed drawer reconciliation.
let previousPolicy: any;
test.beforeEach(async ({ request }) => {
  await login(request);
  previousPolicy = (
    await (await request.get("/shop-api/staff", { headers })).json()
  ).policy;
  await operation(request, "cash-policy", {
    ...previousPolicy,
    tillManagementEnabled: true,
    reason: "Test managed drawer",
  });
});
test.afterEach(async ({ request }) => {
  await login(request);
  await operation(request, "cash-policy", {
    ...previousPolicy,
    reason: "Restore test policy",
  });
});

await mkdir(".local/operations", { recursive: true });
async function login(r: APIRequestContext) {
  expect(
    (
      await r.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function operation(r: APIRequestContext, op: string, data: unknown) {
  const response = await r.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function book(r: APIRequestContext) {
  const id = crypto.randomUUID(),
    sku = "BETA-OPS-" + id;
  const p = product({
    id,
    sku,
    barcodes: [sku],
    title: { en: "Operations test " + id.slice(0, 8), km: "សៀវភៅសាកល្បង" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    bookLanguage: "km",
  });
  await operation(r, "product", {
    product: p,
    create: true,
    initialStock: 200,
    stockReason: "Synthetic operations fixture",
  });
  return p;
}
async function archive(r: APIRequestContext, id: string) {
  const response = await r.get("/shop-api/staff", { headers });
  expect(response.ok(), await response.text()).toBe(true);
  const data = await response.json();
  const p = data.products.find((p: any) => p.id === id);
  await operation(r, "product", { product: { ...p, active: false } });
}
async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
test("staff stock history preserves a stale count and records receiving on desktop and phone", async ({
  page,
}) => {
  await login(page.request);
  const p = await book(page.request);
  try {
    await page.goto("/staff#orders");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Catalog", exact: true })
      .click();
    await page.getByPlaceholder("Search title or SKU").fill(p.sku);
    const search = page.getByRole("searchbox", { name: "Search catalog" });
    const row = page.getByRole("row").filter({ hasText: p.sku });
    const bookTitle = row.getByRole("button", {
      name: p.title.en,
      exact: true,
    });
    await bookTitle.press("Enter");
    const editor = page.getByRole("region", { name: "Edit book" });
    await expect(
      editor.getByRole("heading", { name: "Book details" }),
    ).toBeFocused();
    await editor.getByRole("button", { name: "Back to catalog" }).click();
    await expect(bookTitle).toBeFocused();
    await row.getByRole("cell", { name: p.sku, exact: true }).click();
    await editor.getByRole("button", { name: "Save catalog changes" }).click();
    const notice = page.getByRole("region", { name: "Recent shop action" });
    await expect(notice.getByRole("status")).toHaveText("Book changes saved.");
    await expect(search).toHaveValue(p.sku);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: `.local/operations/catalog-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await notice.getByRole("button", { name: "Minimize notification" }).click();
    await expect(notice).toHaveCount(0);
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toBeEmpty();
    await expect(search).toBeFocused();
    await search.fill(p.sku);
    await search.press("Escape");
    await expect(search).toBeEmpty();
    await search.fill(p.sku);
    await page
      .getByRole("button", { name: "Update stock", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText("Synthetic operations fixture", { exact: true }),
    ).toBeVisible();
    await choose(page, "Operation", "Record a physical count");
    await dialog.getByLabel("Quantity", { exact: true }).fill("205");
    await dialog
      .getByLabel("Reason / delivery reference")
      .fill("Counted on shelf");
    await operation(page.request, "stock", {
      productId: p.id,
      quantity: 2,
      key: crypto.randomUUID(),
      reason: "Concurrent delivery",
    });
    await dialog.getByRole("button", { name: "Save stock update" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Inventory changed");
    await expect(dialog.getByLabel("Quantity", { exact: true })).toHaveValue(
      "205",
    );
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(
      page.getByRole("row").filter({ hasText: p.sku }),
    ).toContainText("202");
    await page
      .getByRole("button", { name: "Update stock", exact: true })
      .click();
    await dialog.getByLabel("Quantity", { exact: true }).fill("3");
    await dialog
      .getByLabel("Reason / delivery reference")
      .fill("Verified second delivery");
    await dialog.getByRole("button", { name: "Save stock update" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(notice.getByRole("status")).toHaveText("Stock updated.");
    await expect(
      page.getByRole("row").filter({ hasText: p.sku }),
    ).toContainText("205");
    await page
      .getByRole("button", { name: "Update stock", exact: true })
      .click();
    await expect(
      dialog.getByText("Verified second delivery", { exact: true }),
    ).toBeVisible();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `.local/operations/stock-${width}.png` });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect(
        dialog.getByRole("button", { name: "Close", exact: true }),
      ).toBeInViewport();
    }
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
  } finally {
    await archive(page.request, p.id);
  }
});
test("order queues, filtered totals, protected CSV and unpaid return controls are consistent", async ({
  page,
  request,
}) => {
  await login(page.request);
  const p = await book(page.request),
    name = "OpsQueue" + crypto.randomUUID();
  const ids: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const response = await page.request.post("/shop-api/orders", {
        headers,
        data: {
          items: [{ productId: p.id, quantity: 1 }],
          locale: "en",
          method: "pickup",
          payment: "person",
          customer: { name, phone: "+12025550100" },
          key: crypto.randomUUID(),
        },
      });
      expect(response.ok()).toBe(true);
      ids.push((await response.json()).order.id);
    }
    await page.goto("/staff#orders");
    await expect(
      page
        .getByRole("navigation", { name: "Order work queues" })
        .or(page.locator('[aria-label="Order work queues"]')),
    ).toBeVisible();
    await page.getByLabel("Search orders").fill(name);
    await expect(page.locator(".staff-summary").first()).toContainText("2");
    await expect(
      page.locator(".guided-order-list .guided-order-card"),
    ).toHaveCount(2);
    await choose(page, "Payment status", "Not paid");
    await choose(page, "Order scope", "Current orders");
    const response = await page.request.get(
      `/shop-api/staff?q=${encodeURIComponent(name)}&payment=unpaid&scope=current`,
      { headers },
    );
    const data = await response.json();
    expect(data.orderSummary).toMatchObject({ count: 2, net: 0, tax: 0 });
    const csv = await page.request.get(
      `/shop-api/sales-export?q=${encodeURIComponent(name)}`,
      { headers },
    );
    expect(csv.ok()).toBe(true);
    expect((await csv.text()).split("\r\n")).toHaveLength(3);
    expect((await request.get("/shop-api/sales-export")).status()).toBe(401);
    await page
      .getByRole("button", { name: data.orders[0].reference, exact: true })
      .click();
    await page
      .getByText("Refunds, returns & cancellation", { exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Record goods return" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Record refund", exact: true }),
    ).toBeDisabled();
    const invalid = await page.request.post("/shop-api/operations", {
      headers,
      data: {
        op: "return",
        data: {
          orderId: ids[0],
          productId: p.id,
          quantity: 1,
          key: crypto.randomUUID(),
          restock: true,
          reason: "Unpaid fixture",
        },
      },
    });
    expect(invalid.status()).toBe(409);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `.local/operations/orders-${width}.png` });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
  } finally {
    for (const orderId of ids)
      await operation(page.request, "cancel", { orderId });
    await archive(page.request, p.id);
  }
});
test("KHR cash refund changes the live drawer balance and the immutable original sale stays visible", async ({
  page,
}) => {
  await login(page.request);
  const p = await book(page.request);
  const device = await (
    await page.request.post("/shop-api/pos/enroll", {
      headers,
      data: { name: "Synthetic operations drawer" },
    })
  ).json();
  const sessionId = crypto.randomUUID();
  await operation(page.request, "session-open", {
    id: sessionId,
    deviceId: device.deviceId,
    opening: { USD: 1000, KHR: 20000 },
  });
  try {
    const placed = await (
      await page.request.post("/shop-api/orders", {
        headers,
        data: {
          items: [{ productId: p.id, quantity: 1 }],
          locale: "en",
          method: "pickup",
          payment: "person",
          customer: { name: "Synthetic cash refund", phone: "+12025550100" },
          key: crypto.randomUUID(),
        },
      })
    ).json();
    const state = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    const rate = state.policy.rate;
    await operation(page.request, "person-paid", {
      orderId: placed.order.id,
      sessionId,
      cash: {
        tenders: [{ currency: "USD", amount: 350 }],
        change: [],
        rate,
        version: `fx-${rate}-v1`,
      },
    });
    await page.goto("/staff#orders");
    await page.getByLabel("Search orders").fill(placed.order.reference);
    await page
      .getByRole("button", { name: placed.order.reference, exact: true })
      .click();
    await page
      .getByText("Refunds, returns & cancellation", { exact: true })
      .click();
    const form = page
      .getByRole("dialog")
      .locator("form")
      .filter({
        has: page.getByRole("heading", { name: "Refund payment", exact: true }),
      });
    await form.getByLabel("USD amount", { exact: true }).fill("1.00");
    await form
      .getByLabel("Reason", { exact: true })
      .fill("Synthetic KHR refund");
    await choose(page, "Cash refund currency", "KHR at current cash rate");
    await form
      .getByRole("combobox", { name: "Cash session", exact: true })
      .click();
    await page
      .getByRole("option", { name: sessionId.slice(0, 8), exact: true })
      .click();
    await form
      .getByRole("button", { name: "Record refund", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Cash sessions", exact: true })
      .click();
    const session = page.locator("section.staff-card").filter({
      has: page.getByRole("heading", {
        name: `Session ${sessionId.slice(0, 8)}`,
        exact: true,
      }),
    });
    await expect(
      session
        .locator(".staff-cash-balances > div")
        .filter({ hasText: "Current expected cash:" }),
    ).toContainText("$13.50");
    await expect(session).toContainText((20000 - rate).toLocaleString("en-US"));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await session.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.local/operations/cash-${width}.png` });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
  } finally {
    const state = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    const session = state.sessions.find((s: any) => s.id === sessionId);
    if (session && !session.closed_at)
      await operation(page.request, "session-close", {
        id: sessionId,
        counted: session.expected,
      });
    await archive(page.request, p.id);
  }
});
test("staff can collect and hand over pickups, ship paid orders, and recover cancelled history", async ({
  page,
}) => {
  await login(page.request);
  const p = await book(page.request);
  const name = "Synthetic workflow " + crypto.randomUUID().slice(0, 8);
  const enrolled = await (
    await page.request.post("/shop-api/pos/enroll", {
      headers,
      data: { name: "Synthetic workflow till" },
    })
  ).json();
  const sessionId = crypto.randomUUID();
  await operation(page.request, "session-open", {
    id: sessionId,
    deviceId: enrolled.deviceId,
    opening: { USD: 1000, KHR: 0 },
  });
  const place = async (method: string, payment = "person") => {
    const response = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [{ productId: p.id, quantity: 1 }],
        locale: "en",
        method,
        payment,
        customer: {
          name,
          phone: "+12025550100",
          address: "Synthetic delivery address",
          city: "Example Borough",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const state = async (id: string) =>
    (
      await (
        await page.request.get(`/shop-api/staff?q=${id}`, { headers })
      ).json()
    ).orders[0];
  const open = async (reference: string) => {
    await page.getByLabel("Search orders").fill(reference);
    await page.getByRole("button", { name: reference, exact: true }).click();
  };
  const dialog = page.getByRole("dialog");
  const workflow = dialog.getByRole("region", { name: "Next order action" });
  const shots = ".local/staff-order-workflows";
  await mkdir(shots, { recursive: true });
  try {
    const pickup = await place("pickup");
    const cancelled = await place("pickup");
    const shipping = await place("delivery", "payway");
    const bankPickup = await place("pickup", "payway");
    await page.goto("/staff#orders");
    await open(pickup.order.reference);
    await expect(
      workflow.getByRole("button", { name: "Mark picked up", exact: true }),
    ).toHaveCount(0);
    await workflow
      .getByRole("button", { name: "Mark ready for pickup", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await open(pickup.order.reference);
    await workflow.getByLabel("USD received", { exact: true }).fill("5.00");
    await choose(page, "Cash session", sessionId.slice(0, 8));
    await expect(workflow).toContainText("Give change: $1.50");
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await workflow.screenshot({
        path: `${shots}/cash-pickup-${width}.png`,
        animations: "disabled",
      });
    }
    let loseResponse = true;
    await page.route("**/shop-api/operations", async (route) => {
      if (!loseResponse || route.request().postDataJSON().op !== "person-paid")
        return route.continue();
      loseResponse = false;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort("failed");
    });
    await workflow
      .getByRole("button", { name: "Record payment & pickup", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Your change could not be confirmed",
    );
    await expect(
      workflow.getByLabel("USD received", { exact: true }),
    ).toHaveValue("5.00");
    expect(await state(pickup.order.reference)).toMatchObject({
      payment: "confirmed",
      fulfillment: "collected",
    });
    await workflow
      .getByRole("button", { name: "Record payment & pickup", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".staff-operation-status")).toContainText(
      "marked picked up",
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const placed of [shipping, bankPickup]) {
      await open(placed.order.reference);
      await expect(workflow).toContainText("Wait for verified ABA payment");
      await expect(
        workflow.getByLabel("USD received", { exact: true }),
      ).toHaveCount(0);
      await expect(
        workflow.getByRole("button", { name: /Mark (shipped|picked up)/ }),
      ).toHaveCount(0);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      const start = await page.request.post("/shop-api/payments/start", {
        headers,
        data: { orderId: placed.order.id, token: placed.token },
      });
      expect(start.ok(), await start.text()).toBe(true);
      const bank = await start.json();
      expect(bank.provider).toBe("mock");
      expect(
        (
          await page.request.post("/shop-api/mock-payment", {
            headers,
            data: {
              attemptId: bank.attemptId,
              token: placed.token,
              outcome: "approved",
            },
          })
        ).ok(),
      ).toBe(true);
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await open(placed.order.reference);
      const action = placed === shipping ? "Mark shipped" : "Mark picked up";
      await workflow.screenshot({
        path: `${shots}/${placed === shipping ? "paid-delivery" : "paid-pickup"}.png`,
        animations: "disabled",
      });
      await workflow.getByRole("button", { name: action, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(await state(placed.order.reference)).toMatchObject({
        payment: "confirmed",
        fulfillment: placed === shipping ? "dispatched" : "collected",
      });
    }
    await open(shipping.order.reference);
    await workflow
      .getByRole("button", { name: "Mark delivered", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await open(cancelled.order.reference);
    await dialog.locator(".order-corrections summary").click();
    await dialog
      .getByRole("button", { name: "Cancel order", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Cancel this unpaid order?" })
      .getByRole("button", { name: "Confirm cancellation" })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: cancelled.order.reference,
        exact: true,
      }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Cancelled orders", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: cancelled.order.reference,
        exact: true,
      }),
    ).toBeVisible();
    await open(cancelled.order.reference);
    await expect(workflow).toContainText("This order is cancelled");
    await expect(workflow.getByRole("button")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "All orders", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: cancelled.order.reference,
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    const staff = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    const session = staff.sessions.find((s: any) => s.id === sessionId);
    if (session && !session.closed_at)
      await operation(page.request, "session-close", {
        id: sessionId,
        counted: session.expected,
      });
    await archive(page.request, p.id);
  }
});
test("reader can use redacted reporting and stock history but cannot change operations", async ({
  browser,
  request,
}) => {
  await login(request);
  const email = `ops-reader-${crypto.randomUUID()}@example.test`,
    password = crypto.randomUUID() + crypto.randomUUID();
  const created = await (
    await request.post("/api/users", {
      headers,
      data: {
        name: "Synthetic reporting role",
        email,
        password,
        role: "reader",
      },
    })
  ).json();
  const context = await browser.newContext({
    baseURL: browserOrigin,
  });
  try {
    expect(
      (
        await context.request.post("/api/users/login", {
          headers,
          data: { email, password },
        })
      ).ok(),
    ).toBe(true);
    const data = await (
      await context.request.get("/shop-api/staff", { headers })
    ).json();
    expect(
      data.orders.every(
        (o: any) => !o.customer && !o.token_hash && !o.request_hash,
      ),
    ).toBe(true);
    expect(data.audit.every((a: any) => !a.detail)).toBe(true);
    expect(
      (await context.request.get("/shop-api/sales-export", { headers })).ok(),
    ).toBe(true);
    expect(
      (
        await context.request.get(
          `/shop-api/stock-movements?productId=${data.products[0].id}`,
          { headers },
        )
      ).ok(),
    ).toBe(true);
    expect(
      (
        await context.request.post("/shop-api/operations", {
          headers,
          data: { op: "stock", data: {} },
        })
      ).status(),
    ).toBe(403);
    const page = await context.newPage();
    await page.goto("/staff#orders");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Catalog", exact: true })
      .click();
    await page.getByLabel("Search catalog").fill(data.products[0].sku);
    await expect(
      page.getByRole("button", { name: "Edit", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Update stock", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Stock history", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Stock history" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("heading", { name: "Stock movement history" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Save stock update" }),
    ).toHaveCount(0);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Sales reports", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Export sales CSV" }),
    ).toBeVisible();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Activity log", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Activity log", exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
    await request.delete(`/api/users/${created.doc.id}`, { headers });
  }
});
