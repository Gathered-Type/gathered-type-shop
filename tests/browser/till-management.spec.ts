import { browserOrigin, posDatabase, posWorkspaceKey } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const headers = { Origin: browserOrigin };
const shots = ".local/till-management";
await mkdir(shots, { recursive: true });
// A restart tests committed IndexedDB data; input events start asynchronous writes.
async function savedCustomerName(page: Page) {
  return page.evaluate(
    ({ posDatabase, posWorkspaceKey }) =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open(posDatabase, 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const id = sessionStorage.getItem(posWorkspaceKey);
          const read = db
            .transaction("meta")
            .objectStore("meta")
            .get(`workspace:${id}:customer`);
          read.onsuccess = () => {
            resolve(read.result?.name || "");
            db.close();
          };
          read.onerror = () => {
            reject(read.error);
            db.close();
          };
        };
      }), { posDatabase, posWorkspaceKey },
  );
}

test("shop defaults to sessionless POS with isolated duplicate tabs, durable offline sales, and opt-in till ownership", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
    viewport: { width: 1440, height: 1000 },
  });
  const r = context.request;
  const login = await r.post("/api/users/login", {
    headers,
    data: { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const state = await (await r.get("/shop-api/staff", { headers })).json();
  const save = async (enabled: boolean) => {
    const response = await r.post("/shop-api/operations", {
      headers,
      data: {
        op: "cash-policy",
        data: {
          ...state.policy,
          tillManagementEnabled: enabled,
          reason: "Synthetic till test",
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  // Default assertion is also covered without fixtures by the invariant test.
  expect(state.policy.tillManagementEnabled).toBe(false);
  const id = crypto.randomUUID(),
    sku = `BETA-TILL-${id}`;
  const book = product({
    id,
    sku,
    bookLanguage: "en",
    visible: ["en"],
    barcodes: [sku],
    title: { en: "Till management test", km: "សាកល្បង" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    price: 350,
    posPrice: 350,
    choices: [],
    posChoices: [],
    managed: false,
    backorder: true,
    images: [],
  });
  const create = await r.post("/shop-api/operations", {
    headers,
    data: { op: "product", data: { product: book } },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const first = await context.newPage();
  try {
    await first.goto("/staff");
    await first.getByRole("button", { name: "Settings", exact: true }).click();
    await first
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "POS & cash", exact: true })
      .click();
    await expect(
      first.getByLabel("Enable till management", { exact: true }),
    ).not.toBeChecked();
    const cashierDiscounts = first.getByLabel(
      "Allow cashiers to apply discounts",
      { exact: true },
    );
    const reason = first.getByLabel("Reason", { exact: true });
    const tillManagement = first.getByLabel("Enable till management", {
      exact: true,
    });
    const settingsLayout = () =>
      tillManagement.evaluate((field) => {
        const { left, top, width, height } = field.getBoundingClientRect();
        return {
          x: left + scrollX,
          y: top + scrollY,
          width,
          height,
          fits: document.documentElement.scrollWidth <= innerWidth,
        };
      });
    const desktopLayout = await settingsLayout();
    expect(desktopLayout.fits).toBe(true);
    await expect(cashierDiscounts).toBeChecked();
    await cashierDiscounts.uncheck();
    await reason.fill("Require manager discounts in this test");
    await first
      .getByRole("button", { name: "Save POS & cash settings", exact: true })
      .click();
    await expect(
      first.getByText("POS & cash settings saved.", { exact: true }),
    ).toBeVisible();
    await expect.poll(settingsLayout).toEqual(desktopLayout);
    await expect(reason).toHaveValue("");
    expect(
      (await (await r.get("/shop-api/staff", { headers })).json()).policy
        .cashierDiscountsEnabled,
    ).toBe(false);
    await tillManagement.evaluate((field) =>
      field.scrollIntoView({ block: "nearest" }),
    );
    await first.screenshot({ path: `${shots}/settings-1440.png` });
    await first.setViewportSize({ width: 390, height: 1000 });
    const mobileLayout = await settingsLayout();
    expect(mobileLayout.fits).toBe(true);
    await cashierDiscounts.check();
    await reason.fill("Restore cashier discounts");
    await first
      .getByRole("button", { name: "Save POS & cash settings", exact: true })
      .click();
    await expect(
      first.getByText("POS & cash settings saved.", { exact: true }),
    ).toBeVisible();
    await expect(reason).toHaveValue("");
    await expect.poll(settingsLayout).toEqual(mobileLayout);
    await expect(cashierDiscounts).toBeChecked();
    await tillManagement.evaluate((field) =>
      field.scrollIntoView({ block: "nearest" }),
    );
    await first.screenshot({ path: `${shots}/settings-390.png` });
    await first.setViewportSize({ width: 1440, height: 1000 });
    await first.goto("/pos/index.html");
    await first
      .getByRole("button", { name: "Prepare this POS", exact: true })
      .click();
    await expect(
      first.getByLabel("Scan barcode or search books"),
    ).toBeVisible();
    await expect(
      first.getByRole("heading", { name: "Open cash session" }),
    ).toHaveCount(0);
    await first.getByLabel("Scan barcode or search books").fill(sku);
    await first.getByLabel("Scan barcode or search books").press("Enter");
    await first
      .getByLabel("Name", { exact: true })
      .fill(`First customer ${id}`);
    await first.getByLabel("Name", { exact: true }).press("Tab");
    const firstId = await first.evaluate(({ posWorkspaceKey }) =>
      sessionStorage.getItem(posWorkspaceKey), { posWorkspaceKey },
    );
    // window.open copies sessionStorage, just like Duplicate tab.
    const [second] = await Promise.all([
      context.waitForEvent("page"),
      first.evaluate(() => {
        window.open("/pos/index.html", "_blank");
      }),
    ]);
    await expect(
      second.getByLabel("Scan barcode or search books"),
    ).toBeVisible();
    expect(
      await second.evaluate(({ posWorkspaceKey }) =>
        sessionStorage.getItem(posWorkspaceKey), { posWorkspaceKey },
      ),
    ).not.toBe(firstId);
    await expect(
      second.getByRole("button", { name: `Remove ${sku}`, exact: true }),
    ).toHaveCount(0);
    await second.getByLabel("Scan barcode or search books").fill(sku);
    await second.getByLabel("Scan barcode or search books").press("Enter");
    await second.getByLabel("Scan barcode or search books").fill(sku);
    await second.getByLabel("Scan barcode or search books").press("Enter");
    await second
      .getByLabel("Name", { exact: true })
      .fill(`Second customer ${id}`);
    await second.getByLabel("Name", { exact: true }).press("Tab");
    await expect
      .poll(() => savedCustomerName(first))
      .toBe(`First customer ${id}`);
    await expect
      .poll(() => savedCustomerName(second))
      .toBe(`Second customer ${id}`);
    await context.setOffline(true);
    await Promise.all([first.reload(), second.reload()]);
    await expect(first.getByLabel("Name", { exact: true })).toHaveValue(
      `First customer ${id}`,
    );
    await expect(second.getByLabel("Name", { exact: true })).toHaveValue(
      `Second customer ${id}`,
    );
    await expect(first.locator(".sale-line input")).toHaveValue("1");
    await expect(second.locator(".sale-line input")).toHaveValue("2");
    for (const width of [1440, 390]) {
      await first.setViewportSize({ width, height: 1000 });
      await first.screenshot({ path: `${shots}/pos-off-${width}.png` });
      expect(
        await first.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await first.setViewportSize({ width: 1440, height: 1000 });
    await first.getByLabel("USD received", { exact: true }).fill("3.50");
    await first
      .getByRole("button", { name: "Complete cash sale", exact: true })
      .click();
    await expect(
      first.getByRole("heading", { name: "Sales receipt", exact: true }),
    ).toBeVisible();
    // Completing tab A must preserve tab B's persisted draft and customer.
    await second.reload();
    await expect(second.locator(".sale-line input")).toHaveValue("2");
    await expect(second.getByLabel("Name", { exact: true })).toHaveValue(
      `Second customer ${id}`,
    );
    await second.getByLabel("USD received", { exact: true }).fill("7.00");
    await second
      .getByRole("button", { name: "Complete cash sale", exact: true })
      .click();
    await expect(
      second.getByRole("heading", { name: "Sales receipt", exact: true }),
    ).toBeVisible();
    await second.reload();
    await second.getByRole("button", { name: "Receipts", exact: true }).click();
    await expect(second.locator(".receipt-row")).toHaveCount(2);
    await context.setOffline(false);
    // Toggle through the real shop form, then retain the old offline authorizations for sync.
    const settings = await context.newPage();
    await settings.goto("/staff");
    await settings
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await settings
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "POS & cash", exact: true })
      .click();
    await settings.getByLabel("Enable till management").check();
    const form = settings
      .locator("form")
      .filter({ has: settings.getByLabel("Enable till management") });
    await form.getByLabel("Reason", { exact: true }).fill("Test managed till");
    await form
      .getByRole("button", { name: "Save POS & cash settings", exact: true })
      .click();
    await expect(
      settings.getByText("POS & cash settings saved.", { exact: true }),
    ).toBeVisible();
    await second.getByRole("button", { name: /^Sync/ }).click();
    await second
      .getByRole("button", { name: "Retry sync", exact: true })
      .click();
    await expect(second.getByText("Acknowledged", { exact: true })).toHaveCount(
      2,
    );
    await second
      .getByRole("button", { name: "Retry sync", exact: true })
      .click();
    const sales = (
      await (await r.get(`/shop-api/staff?search=${id}`, { headers })).json()
    ).orders.filter((o: any) =>
      o.quote.lines.some((l: any) => l.productId === id),
    );
    expect(sales).toHaveLength(2);
    expect(
      sales
        .map((o: any) => o.quote.total)
        .sort((a: number, b: number) => a - b),
    ).toEqual([350, 700]);
    expect(sales.every((o: any) => !o.cash.sessionId)).toBe(true);
    await settings.close();
    await first
      .getByRole("button", { name: "Back to till", exact: true })
      .click();
    await first.getByRole("button", { name: "Setup", exact: true }).click();
    await first
      .getByRole("button", { name: "Refresh this POS", exact: true })
      .click();
    await expect(
      first.getByRole("heading", { name: "Open cash session", exact: true }),
    ).toBeVisible();
    await first
      .getByRole("button", { name: "Open session", exact: true })
      .click();
    await expect(
      first.getByLabel("Scan barcode or search books"),
    ).toBeVisible();
    const blocked = await context.newPage();
    await blocked.goto("/pos/index.html");
    await expect(
      blocked.getByText(/This till is open in another tab/),
    ).toBeVisible();
    await expect(
      blocked.getByLabel("Scan barcode or search books"),
    ).toBeDisabled();
    await blocked.screenshot({ path: `${shots}/pos-on-second-tab.png` });
    // A blocked tab can adopt the shop's new off setting without closing the
    // original selling tab or mutating that tab's prepared authorization.
    await save(false);
    await blocked.getByRole("button", { name: "Setup", exact: true }).click();
    await expect(
      blocked.getByRole("button", { name: "Refresh this POS", exact: true }),
    ).toBeEnabled();
    await blocked
      .getByRole("button", { name: "Refresh this POS", exact: true })
      .click();
    await expect(
      blocked.getByLabel("Scan barcode or search books"),
    ).toBeEnabled();
    await expect(
      first.getByLabel("Scan barcode or search books"),
    ).toBeEnabled();
    await blocked.close();
    const unblocked = await context.newPage();
    await unblocked.goto("/pos/index.html");
    await expect(
      unblocked.getByLabel("Scan barcode or search books"),
    ).toBeEnabled();
    await expect(
      unblocked.getByText(/This till is open in another tab/),
    ).toHaveCount(0);
  } finally {
    await context.setOffline(false);
    await r.post("/shop-api/operations", {
      headers,
      data: {
        op: "cash-policy",
        data: { ...state.policy, reason: "Restore till policy" },
      },
    });
    const current = (
      await (await r.get("/shop-api/staff", { headers })).json()
    ).products.find((p: any) => p.id === id);
    if (current)
      await r.post("/shop-api/operations", {
        headers,
        data: {
          op: "product",
          data: { product: { ...current, active: false, visible: [] } },
        },
      });
    await context.close();
  }
});
