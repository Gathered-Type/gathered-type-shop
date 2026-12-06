import { browserOrigin } from "./shop-fixture";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { stabilityOrder } from "./staff-stability-fixtures";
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
const shots = ".impeccable/review/customers";
await mkdir(shots, { recursive: true });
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
async function capture(p: Page, name: string, width = 1440) {
  await p.setViewportSize({ width, height: 1000 });
  await p.evaluate(async () => {
    await document.fonts.ready;
    document.documentElement.style.scrollBehavior = "auto";
    window.scrollTo(0, 0);
  });
  await p.screenshot({
    path: `${shots}/${name}-viewport.png`,
    animations: "disabled",
  });
  await p.screenshot({
    path: `${shots}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
}
async function archive(r: APIRequestContext, id: string) {
  const c = (
    await (await r.get("/shop-api/customers/" + id, { headers })).json()
  ).customer;
  expect(
    (
      await r.post("/shop-api/customers", {
        headers,
        data: { id, version: c.version, data: c.data, archived: true },
      })
    ).ok(),
  ).toBe(true);
}

test("customer directory creates, edits and archives profiles while preserving linked order details", async ({
  page,
  request,
}) => {
  await login(page.request);
  const name = "Customer beta " + crypto.randomUUID().slice(0, 8),
    email = name.replaceAll(" ", "").toLowerCase() + "@example.test";
  let id = "",
    orderId = "";
  await page.goto("/staff");
  await page.getByRole("button", { name: "Customers", exact: true }).click();
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  await page.getByLabel("Customer name", { exact: true }).fill(name);
  await page.getByLabel("Phone", { exact: true }).fill("+12025550100");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Address", { exact: true }).fill("Profile address");
  await page.getByLabel("Staff notes").fill("Internal fixture note");
  await page
    .getByRole("button", { name: "Save customer", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Customer saved.");
  id = (
    await (
      await page.request.get(
        "/shop-api/customers?q=" + encodeURIComponent(name),
        { headers },
      )
    ).json()
  ).customers[0].id;
  expect((await request.get("/shop-api/customers")).status()).toBe(401);
  expect((await request.get("/shop-api/customers/" + id)).status()).toBe(401);
  expect(
    (
      await request.get(
        "/shop-api/customers/lookup?q=" + encodeURIComponent(name),
      )
    ).status(),
  ).toBe(401);
  try {
    const { products } = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    const book = products.find(
      (p: any) =>
        p.active &&
        p.visible.includes("en") &&
        p.available > 10 &&
        p.price > 0 &&
        !p.components.length,
    );
    const res = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [{ productId: book.id, quantity: 1 }],
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: {
          name,
          phone: "+12025550100",
          email,
          address: "Immutable order address",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(res.ok()).toBe(true);
    const { order } = await res.json();
    orderId = order.id;
    expect(order.customer_id).toBe(id);
    await page
      .getByRole("button", { name: "Back to customers", exact: true })
      .click();
    await page.getByLabel("Search customers").fill(name);
    await expect(page.locator(".customer-directory tbody tr")).toHaveCount(1);
    await capture(page, "directory-desktop");
    await capture(page, "directory-mobile", 390);
    await page
      .getByRole("button", { name: "View profile", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: new RegExp(order.reference) }),
    ).toBeVisible();
    await capture(page, "profile-mobile", 390);
    await capture(page, "profile-desktop", 1440);
    const longName = "Customer" + "X".repeat(192);
    await page.getByLabel("Customer name", { exact: true }).fill(longName);
    await page
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: longName, exact: true }),
    ).toBeVisible();
    await capture(page, "profile-long-name-desktop");
    await capture(page, "profile-long-name-mobile", 390);
    await page.getByLabel("Phone", { exact: true }).fill("+12025550105");
    await page
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Customer saved.");
    const detail = await (
      await page.request.get("/shop-api/customers/" + id, { headers })
    ).json();
    expect(detail.orders[0].customer.address).toBe("Immutable order address");
    expect(detail.orders[0].customer.phone).toBe("+12025550100");
    expect(detail.customer.data.phone).toBe("+12025550105");
    const history = page.getByRole("button", {
      name: new RegExp(order.reference),
    });
    await history.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(history).toBeFocused();
    const archiveButton = page.getByRole("button", {
      name: "Archive customer",
      exact: true,
    });
    await archiveButton.click();
    const prompt = page.getByRole("alertdialog", { name: "Archive customer?" });
    await prompt.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(archiveButton).toBeFocused();
    await archiveButton.click();
    await prompt
      .getByRole("button", { name: "Archive customer", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Customer archived." }),
    ).toHaveAttribute("data-tone", "success");
    await expect(history).toBeVisible();
  } finally {
    if (orderId)
      await page.request.post("/shop-api/operations", {
        headers,
        data: { op: "cancel", data: { orderId } },
      });
    if (id) await archive(page.request, id);
  }
});

test("POS selected contact survives offline reload, hold, cash receipt and idempotent sync", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
  });
  await login(context.request);
  const id = crypto.randomUUID(),
    name = ("POS" + id.slice(0, 8) + "សុភា".repeat(48)).slice(0, 200);
  const data = {
    name,
    phone: "+12025550100",
    email: "pos" + id + "@example.test",
    organization: "Example club",
    address: "",
    city: "",
    staffNotes: "Never send this note to POS",
    locale: "km",
  };
  expect(
    (
      await context.request.post("/shop-api/customers", {
        headers,
        data: { id, version: 0, data, archived: false },
      })
    ).ok(),
  ).toBe(true);
  const page = await context.newPage();
  await page.goto("/pos/index.html");
  // Already signed in to the shop: the till is prepared without signing in again.
  await page.getByRole("button", { name: "Prepare this POS" }).click();
  await expect(page.getByLabel("Scan barcode or search books")).toBeEnabled();
  const { products } = await (
    await context.request.get("/shop-api/staff", { headers })
  ).json();
  const book = products.find(
    (p: any) =>
      p.active &&
      p.available > 20 &&
      !p.components.length &&
      (p.posPrice ?? p.price) > 0,
  );
  await page.getByLabel("Scan barcode or search books").fill(book.sku);
  await page.getByLabel("Scan barcode or search books").press("Enter");
  await expect(page.locator(".pos-customer-details")).toHaveAttribute(
    "open",
    "",
  );
  await page.getByLabel("Name").fill(name);
  await expect(
    page.getByRole("option", { name: new RegExp(name) }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.getByRole("button", { name: /^Current sale \(/ }).click();
  await page.getByLabel("Name").click();
  await capture(page, "pos-long-name-results-mobile", 390);
  await page.getByRole("option", { name: new RegExp(name) }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  expect(await page.locator("body").innerText()).not.toContain(
    "Never send this note",
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel("Scan barcode or search books").fill(book.sku);
  await capture(page, "pos-customer-desktop");
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.locator("summary").filter({ hasText: "Held carts" }).click();
  await page.getByRole("button", { name: /\+12025550100.*books/ }).click();
  await expect(page.locator(".pos-customer-details")).toHaveAttribute(
    "open",
    "",
  );
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".pos-customer-details")).toHaveAttribute(
    "open",
    "",
  );
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  await expect(page.getByLabel("Name", { exact: true })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Show customer suggestions" }),
  ).toBeDisabled();
  await capture(page, "pos-offline-books-mobile", 390);
  await page.getByRole("button", { name: /^Current sale \(/ }).click();
  await capture(page, "pos-customer-sale-mobile", 390);
  const clear = page
    .locator(".customer-attached")
    .getByRole("button", { name: "Clear", exact: true });
  await clear.scrollIntoViewIfNeeded();
  const bounds = await clear.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.width).toBeGreaterThanOrEqual(44);
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.getByLabel("USD received", { exact: true }).fill("100");
  await page
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Sales receipt", exact: true }),
  ).toBeVisible();
  const reference = await page
    .locator(".receipt .receipt-reference")
    .innerText();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Back to till" }).click();
  await page.getByRole("button", { name: /^Sync/ }).click();
  await page.getByRole("button", { name: "Retry sync" }).click();
  await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry sync" }).click();
  const detail = await (
    await context.request.get("/shop-api/customers/" + id, { headers })
  ).json();
  expect(
    detail.orders.filter((o: any) => o.reference === reference),
  ).toHaveLength(1);
  expect(detail.orders[0].customer.name).toBe(name);
  await archive(context.request, id);
  await context.close();
});

test("older customer history cannot cross into another profile after navigation", async ({
  page,
}) => {
  await login(page.request);
  const profiles = ["History A", "History B"].map((name) => ({
    id: crypto.randomUUID(),
    version: 1,
    archived: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    data: {
      name,
      phone: "",
      email: "",
      organization: "",
      address: "",
      city: "",
      staffNotes: "",
      locale: "km",
    },
    orderCount: 2,
    paidTotal: 0,
  }));
  const order = (reference: string) => ({
    ...stabilityOrder(),
    id: crypto.randomUUID(),
    reference,
  });
  let release!: () => void, started!: () => void;
  let releaseOpen!: () => void, startedOpen!: () => void;
  let firstOpen = true;
  const delayed = new Promise<void>((r) => {
    release = r;
  });
  const requested = new Promise<void>((r) => {
    started = r;
  });
  const delayedOpen = new Promise<void>((r) => {
    releaseOpen = r;
  });
  const requestedOpen = new Promise<void>((r) => {
    startedOpen = r;
  });
  await page.route("**/shop-api/customers**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/shop-api/customers") {
      await route.fulfill({ json: { customers: profiles, total: 2 } });
    } else if (
      url.pathname.endsWith(profiles[0].id) &&
      url.searchParams.has("offset")
    ) {
      started();
      await delayed;
      await route.fulfill({
        json: {
          customer: profiles[0],
          orders: [order("STALE-A-OLDER")],
          hasMore: true,
        },
      });
    } else {
      const first = url.pathname.endsWith(profiles[0].id);
      if (first && firstOpen) {
        firstOpen = false;
        startedOpen();
        await delayedOpen;
      }
      await route.fulfill({
        json: {
          customer: profiles[first ? 0 : 1],
          orders: [order(first ? "A-RECENT" : "B-RECENT")],
          hasMore: first,
        },
      });
    }
  });
  await page.goto("/staff");
  await page.getByRole("button", { name: "Customers", exact: true }).click();
  await page.getByRole("button", { name: "History A", exact: true }).click();
  await requestedOpen;
  await expect(
    page.getByRole("button", { name: "Back to customers", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Add customer", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator(".customer-directory .ui-loading-reveal"),
  ).toHaveCSS("opacity", "1");
  await capture(page, "profile-open-pending-desktop");
  releaseOpen();
  await expect(
    page.getByRole("heading", { name: "History A", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Customer name", { exact: true })).toBeEnabled();
  await page
    .getByRole("button", { name: "Back to customers", exact: true })
    .click();
  await page.getByRole("button", { name: "Add customer", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Add a customer", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Customer name", { exact: true })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Save customer", exact: true }),
  ).toBeEnabled();
  await capture(page, "new-profile-after-open-desktop");
  await page
    .getByRole("button", { name: "Back to customers", exact: true })
    .click();
  await page.getByRole("button", { name: "History A", exact: true }).click();
  await page
    .getByRole("button", { name: "Load older orders", exact: true })
    .click();
  await requested;
  await page
    .getByRole("button", { name: "Back to customers", exact: true })
    .click();
  await page.getByRole("button", { name: "History B", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "History B", exact: true }),
  ).toBeVisible();
  const response = page.waitForResponse((r) =>
    r.url().includes(profiles[0].id + "?offset="),
  );
  release();
  await (await response).finished();
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(page.locator(".customer-order-list")).toContainText("B-RECENT");
  await expect(page.locator(".customer-order-list")).not.toContainText(
    "STALE-A-OLDER",
  );
  await expect(
    page.getByRole("button", { name: "Load older orders", exact: true }),
  ).toHaveCount(0);
  await capture(page, "history-navigation-desktop");
});
