import { browserOrigin, shopImageAlt } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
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
test("both shops recover from missing pages, unavailable categories and inaccessible orders", async ({
  page,
}) => {
  for (const locale of ["en", "km"]) {
    // An unknown address inside a shop gets the same missing page as a missing book.
    await page.goto(`/${locale}/no-such-page-interface-test/deeper`);
    expect(
      (
        await page.request.get(`/${locale}/no-such-page-interface-test/deeper`)
      ).status(),
    ).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      locale === "en" ? "find that page" : "រកមិនឃើញ",
    );
    await page.goto(`/${locale}/product/does-not-exist-interface-test`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      locale === "en" ? "find that page" : "រកមិនឃើញ",
    );
    // It offers the newest books in that shop.
    await expect(page.locator(".missing-books li a").first()).toHaveAttribute(
      "href",
      new RegExp(`^/${locale}/product/`),
    );
    await expect(page.locator(`header img[alt=${JSON.stringify(shopImageAlt(locale))}]`)).toBeVisible();
    const catalog = page.getByRole("link", {
      name: locale === "en" ? "Browse all books" : "មើលសៀវភៅទាំងអស់",
      exact: true,
    });
    await expect(catalog).toHaveAttribute("href", `/${locale}?view=all`);
    await catalog.click();
    await expect(page).toHaveURL(new RegExp("/" + locale + "\\?view=all"));
    await page.goto(`/${locale}?category=Retired-Audit-Category`);
    const filter = page.getByRole("combobox", {
      name: locale === "en" ? "Category" : "ប្រភេទសៀវភៅ",
      exact: true,
    });
    await expect(filter).toContainText("Retired");
    await filter.click();
    await page.getByRole("option").first().click();
    await expect(page).not.toHaveURL(/category=/);
    await page.goto(
      `/${locale}/orders/00000000-0000-4000-8000-000000000001#not-a-token`,
    );
    await expect(page.locator(".order-recovery[role=alert]")).toContainText(
      "Order not found",
    );
    const retry = page.getByRole("button", {
      name: locale === "en" ? "Try again" : "សាកល្បងម្ដងទៀត",
      exact: true,
    });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(retry).toBeEnabled();
    await expect(
      page.getByRole("link", {
        name: locale === "en" ? "Back to books" : "មើលសៀវភៅ",
        exact: true,
      }),
    ).toBeVisible();
    const id = crypto.randomUUID();
    const quote = {
      lines: [
        {
          productId: "read-only-fixture",
          title: "Sample book",
          quantity: 1,
          unit: 350,
          gross: 350,
          discount: 0,
          tax: 32,
          sku: "SAMPLE",
        },
      ],
      subtotal: 350,
      total: 350,
      shipping: 0,
      tax: 32,
      discount: 0,
      method: "pickup",
      currency: "USD",
    };
    let payment = "refunded";
    await page.route(`**/shop-api/orders/${id}`, (route) =>
      route.fulfill({
        json: {
          id,
          reference: "SAMPLE-REFUND",
          payment,
          fulfillment: "delivered",
          state: "closed",
          method: "person",
          channel: "web",
          locale,
          customer: {},
          quote,
          refunded: payment === "refunded" ? 350 : 100,
          created_at: new Date().toISOString(),
        },
      }),
    );
    await mkdir(".impeccable/review/interface-pass/after", { recursive: true });
    for (const state of ["refunded", "partially-refunded"]) {
      payment = state;
      if (state === "refunded")
        await page.goto(`/${locale}/orders/${id}#read-only-fixture`);
      else await page.reload();
      await expect(page.locator(".receipt-heading")).toContainText(
        locale === "en"
          ? state === "refunded"
            ? "Refunded"
            : "Partially refunded"
          : "សងប្រាក់",
      );
      await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
        "data-kind",
        state,
      );
      await expect(page.locator(".order-acknowledgement")).toContainText(
        locale === "en"
          ? state === "refunded"
            ? "Your payment was refunded"
            : "Part of your payment was refunded"
          : state === "refunded"
            ? "ប្រាក់របស់អ្នកត្រូវបានសងវិញ"
            : "ប្រាក់របស់អ្នកត្រូវបានសងមួយផ្នែកវិញ",
      );
      await expect(
        page.getByRole("button", { name: "Pay now", exact: true }),
      ).toHaveCount(0);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          window.scrollTo(0, 0);
        });
        await page.screenshot({
          path: `.impeccable/review/interface-pass/after/order-${state}-${locale}-${width}-viewport.png`,
          animations: "disabled",
        });
      }
    }
    await page.unroute(`**/shop-api/orders/${id}`);
  }
});
test("Staff task searches, mobile forms, empty tables and dialog validation remain usable", async ({
  page,
  request,
}) => {
  await login(page.request);
  const base = await (
    await page.request.get("/shop-api/staff", { headers })
  ).json();
  const sample = {
    ...base,
    policy: { ...base.policy, tillManagementEnabled: true },
    orders: base.orders.filter((o: any) => !o.reporting_excluded).slice(0, 2),
    products: base.products.slice(0, 6),
    sessions: base.sessions.filter((s: any) => !s.closed_at).slice(0, 1),
  };
  if (!sample.orders.length) throw Error("Beta requires an order fixture");
  sample.orders[0] = {
    ...sample.orders[0],
    state: "placed",
    payment: "confirmed",
    fulfillment: "unfulfilled",
    sponsorship: undefined,
  };
  await page.route("**/shop-api/staff{,?*}", (r) =>
    r.fulfill({ json: sample }),
  );
  let writes = 0;
  await page.route("**/shop-api/operations", (r) => {
    writes++;
    return r.fulfill({
      status: 400,
      json: { error: "No operations are performed in this layout test" },
    });
  });
  await page.goto("/staff#orders");
  const nav = page.locator(".staff>aside");
  await page.getByLabel("Search orders").fill("NO-ORDER-MATCH");
  await expect(
    page.getByRole("heading", { name: "No orders in this view" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Catalog", exact: true }).click();
  await expect(page.getByLabel("Search catalog")).toHaveValue("");
  await expect(page.locator(".table-wrap tbody tr")).toHaveCount(6);
  await page.getByLabel("Search catalog").fill("NO-BOOK-MATCH");
  await expect(
    page.getByRole("heading", { name: "No books in this view" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1000 });
  const emptyTable = page.getByRole("region", {
    name: "Catalog table",
    exact: true,
  });
  expect(
    await emptyTable.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "Clear filters", exact: true }),
  ).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(page.getByLabel("Search orders")).toHaveValue("NO-ORDER-MATCH");
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(page.getByLabel("Search orders")).toHaveValue("");
  await page.setViewportSize({ width: 390, height: 1000 });
  const region = page.getByRole("region", {
    name: "Orders",
    exact: true,
  });
  await expect(region.locator(".guided-order-card")).toHaveCount(
    sample.orders.length,
  );
  expect(
    await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await expect(
    region.getByRole("button", { name: "View order", exact: true }).first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.getByRole("button", { name: "Cash sessions", exact: true }).click();
  if (sample.sessions.length) {
    await page.setViewportSize({ width: 390, height: 1000 });
    const first = page.getByLabel("Counted USD", { exact: true }),
      second = page.getByLabel("Counted KHR", { exact: true });
    const a = await first.boundingBox(),
      b = await second.boundingBox();
    expect(b!.y - a!.y).toBeGreaterThanOrEqual(70);
    expect(b!.y - a!.y).toBeLessThanOrEqual(105);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.getByRole("button", { name: "Customers", exact: true }).click();
  await expect(
    page.locator(".customer-directory tbody tr").first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1000 });
  const customers = page.getByRole("region", {
    name: "Customers table",
    exact: true,
  });
  const cue = page.getByText(/Scroll to see all columns/);
  await expect(cue).toBeInViewport();
  const cueBox = await cue.boundingBox(),
    tableBox = await customers.boundingBox();
  expect(cueBox!.y + cueBox!.height).toBeLessThanOrEqual(tableBox!.y);
  await customers.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => customers.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.getByRole("button", { name: "Orders", exact: true }).click();
  await page
    .getByRole("button", { name: sample.orders[0].reference, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("region", { name: "Next order action" }),
  ).toBeVisible();
  expect(writes).toBe(0);
  const correction = dialog.locator(".order-corrections");
  await expect(correction).not.toHaveAttribute("open", "");
  await correction.locator("summary").click();
  await page.setViewportSize({ width: 320, height: 1000 });
  await correction
    .getByRole("button", { name: "Record goods return", exact: true })
    .scrollIntoViewIfNeeded();
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const box = await close.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(1000);
  await close.click();
  await expect(dialog).toHaveCount(0);
  const legacyShape = "00000000-0000-f000-0000-0000000000c1";
  expect(
    (await request.get("/shop-api/staff-receipt/" + legacyShape)).status(),
  ).toBe(401);
  expect(
    (
      await page.request.get("/shop-api/staff-receipt/" + legacyShape, {
        headers,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await page.request.get("/shop-api/staff-receipt/not-an-id", { headers })
    ).status(),
  ).toBe(400);
});
test("a fresh till explains empty receipts and synchronization without requiring a customer or a sale", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
    viewport: { width: 390, height: 1000 },
  });
  const p = await context.newPage();
  try {
    await p.goto("/pos/index.html");
    await expect(p.getByText(/Authorization lasts 48 hours/)).toHaveCount(0);
    await p.getByLabel("Staff email").fill(env.BOOTSTRAP_EMAIL);
    await p
      .getByLabel("Password", { exact: true })
      .fill(env.BOOTSTRAP_PASSWORD);
    await p.getByRole("button", { name: "Sign in & prepare offline" }).click();
    await expect(p.getByLabel("Scan barcode or search books")).toBeEnabled();
    await expect(p.getByLabel("Scan barcode or search books")).toBeVisible();
    await p.getByRole("button", { name: "Receipts", exact: true }).click();
    await expect(
      p.getByRole("heading", { name: "No receipts on this device yet" }),
    ).toBeVisible();
    await p.getByRole("button", { name: /^Sync/ }).click();
    await expect(
      p.getByRole("heading", { name: "No sales to synchronize yet" }),
    ).toBeVisible();
    await p.getByRole("button", { name: "Back to sell", exact: true }).click();
    await expect(p.getByLabel("Scan barcode or search books")).toBeVisible();
  } finally {
    await context.close();
  }
});
