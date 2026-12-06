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
async function login(r: APIRequestContext) {
  const response = await r.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function op(r: APIRequestContext, op: string, data: unknown) {
  const response = await r.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function data(r: APIRequestContext, query = "") {
  const response = await r.get("/shop-api/staff" + query, { headers });
  expect(response.ok()).toBe(true);
  return response.json();
}
async function fixture(
  r: APIRequestContext,
  title = "Dashboard guide test book",
) {
  const id = crypto.randomUUID();
  const p = product({
    id,
    sku: "BETA-HOME-" + id,
    barcodes: ["BETA-HOME-" + id],
    slug: { en: "home-" + id, km: "home-" + id },
    title: { en: title, km: "សៀវភៅសាកល្បង" },
    bookLanguage: "km",
    choices: [350, 100, 0],
  });
  await op(r, "product", {
    product: p,
    create: true,
    initialStock: 20,
    stockReason: "Synthetic dashboard fixture",
  });
  return p;
}
async function archive(r: APIRequestContext, id: string) {
  await login(r);
  const d = await data(r);
  const p = d.products.find((p: any) => p.id === id);
  await op(r, "product", { product: { ...p, active: false, visible: [] } });
}
async function home(page: Page) {
  await page.goto("/staff");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}
async function capture(page: Page, name: string, fullPage = true) {
  await page.evaluate(async () => {
    (document.activeElement as HTMLElement)?.blur();
    await document.fonts.ready;
    document.documentElement.style.scrollBehavior = "auto";
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await page.screenshot({
    path: `.impeccable/review/staff-dashboard/${name}.png`,
    fullPage,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("dashboard is the default, launches all tasks and ships a paid order through a recoverable guide", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  await mkdir(".impeccable/review/staff-dashboard", { recursive: true });
  try {
    const response = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [{ productId: p.id, quantity: 2 }],
        locale: "en",
        method: "delivery",
        payment: "payway",
        customer: {
          name: "Synthetic dashboard recipient",
          phone: "+12025550100",
          address: "Synthetic bus station",
          city: "Example Borough",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const placed = await response.json();
    const bank = await (
      await page.request.post("/shop-api/payments/start", {
        headers,
        data: { orderId: placed.order.id, token: placed.token },
      })
    ).json();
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
    await home(page);
    await expect(
      page.getByRole("link", { name: /Sell books/ }),
    ).toHaveAttribute("href", "/pos/index.html");
    for (const name of [
      "Process existing orders",
      "Prepare orders to ship",
      "Give away books",
      "Review sponsorship requests",
      "Add a new book",
    ])
      await expect(
        page.getByRole("button", { name: new RegExp(name) }).last(),
      ).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      page
        .locator(".home-task")
        .filter({ hasText: "Process existing orders" })
        .locator(".home-task-count"),
    ).toBeVisible();
    await capture(page, "mobile");
    await page.setViewportSize({ width: 320, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    // The task sits below the phone's first screen. Opening it starts at the
    // queue heading/search, rather than retaining the dashboard's scroll.
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(
      page.getByRole("heading", { name: "Process existing orders", level: 1 }),
    ).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel("Find a customer").fill("NO-SUCH-ORDER-DASHBOARD");
    await expect(
      page.getByRole("heading", { name: "No matching orders" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(page.getByLabel("Find a customer")).toBeFocused();
    await page
      .getByLabel("Find a customer")
      .fill("Synthetic dashboard recipient");
    const namedOrder = page
      .locator(".guided-order-card")
      .filter({ hasText: placed.order.reference });
    await expect(namedOrder.locator(".guided-order-customer")).toHaveText(
      "Synthetic dashboard recipient",
    );
    expect(
      await namedOrder.evaluate(
        (el) =>
          parseFloat(
            getComputedStyle(el.querySelector(".guided-order-customer")!)
              .fontSize,
          ) >
          parseFloat(
            getComputedStyle(el.querySelector(".guided-order-reference")!)
              .fontSize,
          ),
      ),
    ).toBe(true);
    await capture(page, "customer-queue-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "customer-queue-mobile");
    await page.setViewportSize({ width: 320, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel("Find a customer").fill(placed.order.reference);
    await expect(
      page.getByRole("button", { name: new RegExp(placed.order.reference) }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await page.getByRole("button", { name: /Prepare orders to ship/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator(".guided-order-card")
      .filter({ hasText: placed.order.reference })
      .getByRole("button", { name: "Prepare shipment", exact: true })
      .click();
    async function expectGuideStart() {
      const heading = page.locator(".order-preparation h2");
      await expect(heading).toBeFocused();
      expect(
        await heading.evaluate((el) => {
          const header = document
            .querySelector(".workspace-head")!
            .getBoundingClientRect();
          const rect = el.getBoundingClientRect();
          return rect.top >= header.bottom && rect.bottom <= innerHeight;
        }),
      ).toBe(true);
    }
    await expectGuideStart();
    const next = page.getByRole("button", { name: "Continue to packing" });
    await expect(next).toBeDisabled();
    await page
      .getByRole("checkbox", { name: /Dashboard guide test book/ })
      .check();
    await next.click();
    await expectGuideStart();
    await expect(
      page.getByRole("button", { name: "Continue to handover" }),
    ).toBeDisabled();
    await page
      .getByLabel("All books are packed and the recipient details are correct.")
      .check();
    await page.getByRole("button", { name: "Continue to handover" }).click();
    await expectGuideStart();
    await expect(
      page.getByRole("button", { name: "Mark shipped", exact: true }),
    ).toBeDisabled();
    await page
      .getByLabel("The driver or delivery service has taken this parcel.")
      .check();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "shipping-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "shipping-mobile");
    // A lost acknowledgement preserves the checklist; replay uses the existing safe operation.
    let lose = true;
    await page.route("**/shop-api/operations", async (route) => {
      if (lose && route.request().postDataJSON().op === "fulfillment") {
        lose = false;
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort("failed");
      } else await route.continue();
    });
    await page
      .getByRole("button", { name: "Mark shipped", exact: true })
      .click();
    await expect(
      page.locator(".order-preparation").getByRole("alert"),
    ).toContainText("Your change could not be confirmed");
    await expect(
      page.getByLabel("The driver or delivery service has taken this parcel."),
    ).toBeChecked();
    await page
      .getByRole("button", { name: "Mark shipped", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Order updated" }),
    ).toBeVisible();
    await login(page.request);
    const state = await data(page.request, "?q=" + placed.order.reference);
    expect(state.orders[0].fulfillment).toBe("dispatched");
    expect(
      (await data(page.request, "?queue=ship")).orders.some(
        (o: any) => o.id === placed.order.id,
      ),
    ).toBe(false);
    await home(page);
    await page.getByRole("button", { name: /Add a new book/ }).click();
    await expect(
      page.getByRole("button", { name: "Continue", exact: true }),
    ).toBeVisible();
    await home(page);
    await page
      .getByRole("button", { name: /Review sponsorship requests/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Choose a sponsorship request" }),
    ).toBeVisible();
  } finally {
    await archive(page.request, p.id);
  }
});

test("Book Share guide preserves a draft across navigation and a failed save", async ({
  page,
}) => {
  page.setDefaultTimeout(10000);
  await login(page.request);
  const p = await fixture(page.request);
  try {
    await home(page);
    await page.getByRole("button", { name: /Give away books/ }).click();
    await expect(
      page.getByRole("button", { name: "Continue to books" }),
    ).toBeDisabled();
    await page
      .getByLabel("Recipient ministry / organization")
      .fill("Synthetic guided ministry");
    await page.getByRole("button", { name: "Continue to books" }).click();
    await page.getByLabel("Find or scan a book").fill(p.sku);
    await page.getByLabel("Find or scan a book").press("Enter");
    await expect(
      page.getByRole("heading", { name: "Books to give", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Review giveaway" }).click();
    await expect(
      page.getByRole("heading", { name: "Review the giveaway" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await page.getByRole("button", { name: /Give away books/ }).click();
    await expect(
      page.getByLabel("Recipient ministry / organization"),
    ).toHaveValue("Synthetic guided ministry");
    await page.getByRole("button", { name: "Continue to books" }).click();
    await page.getByRole("button", { name: "Review giveaway" }).click();
    await page
      .getByRole("button", { name: "Discard draft", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Discard draft", exact: true })
      .click();
    await expect(
      page.getByLabel("Recipient ministry / organization"),
    ).toBeVisible();
    await expect(
      page.getByLabel("Recipient ministry / organization"),
    ).toHaveValue("");
    await page
      .getByLabel("Recipient ministry / organization")
      .fill("Synthetic guided ministry");
    await page.getByRole("button", { name: "Continue to books" }).click();
    await page.getByLabel("Find or scan a book").fill(p.sku);
    await page.getByLabel("Find or scan a book").press("Enter");
    await page.getByRole("button", { name: "Review giveaway" }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "book-share-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "book-share-mobile");
    await page.route("**/shop-api/book-share", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 503,
            json: { error: "Temporary test outage. Retry the saved request." },
          })
        : route.continue(),
    );
    await page
      .getByRole("button", { name: "Record free giveaway", exact: true })
      .click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Temporary test outage" }),
    ).toBeVisible();
    await page.unroute("**/shop-api/book-share");
    await page.getByRole("button", { name: "Retry saved request" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Book Share recorded" }),
    ).toBeVisible();
    expect(
      (await data(page.request)).stock.find((s: any) => s.product_id === p.id)
        .on_hand,
    ).toBe(19);
    await page
      .getByRole("button", { name: "Undo giveaway", exact: true })
      .click();
    const reversal = page.getByRole("dialog", {
      name: "Reverse Book Share entry",
    });
    await reversal
      .getByLabel("Reversal reason")
      .fill("Synthetic accidental handover test");
    await reversal
      .getByLabel("All listed books are physically back in stock.")
      .check();
    await reversal
      .getByRole("button", { name: "Reverse and restore stock", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Entry reversed" }),
    ).toBeVisible();
    expect(
      (await data(page.request)).stock.find((s: any) => s.product_id === p.id)
        .on_hand,
    ).toBe(20);
  } finally {
    await archive(page.request, p.id);
  }
});

test("sponsorship guide separates request reading from the price decision", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  try {
    const response = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [
          {
            productId: p.id,
            quantity: 1,
            chosenPrice: 100,
            sponsorship: {
              reason: "Synthetic ministry needs a study book.",
              soughtElsewhere: false,
            },
          },
        ],
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: {
          name: "Synthetic guided sponsorship",
          phone: "+12025550100",
          email: "dashboard-guide@example.test",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const placed = await response.json();
    await home(page);
    await page
      .getByRole("button", { name: /Review sponsorship requests/ })
      .click();
    await page
      .locator(".guided-order-card")
      .filter({ hasText: placed.order.reference })
      .getByRole("button", { name: "Review sponsorship", exact: true })
      .click();
    await expect(
      page.getByText("Synthetic ministry needs a study book."),
    ).toBeVisible();
    await expect(
      page.getByLabel("Price we can offer per copy (USD)"),
    ).toBeHidden();
    await page
      .getByRole("button", { name: "Approve requested amount" })
      .click();
    await page
      .getByRole("button", { name: "Edit message", exact: true })
      .click();
    await page
      .getByLabel("Message to the customer")
      .fill("Synthetic test: your requested contribution is approved.");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "sponsorship-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "sponsorship-mobile");
    await page
      .getByRole("button", { name: "Send approval", exact: true })
      .click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Sponsorship decision saved" }),
    ).toBeVisible();
    const state = await data(page.request, "?q=" + placed.order.reference);
    expect(state.orders[0].sponsorship.status).toBe("offered");
    expect(state.orders[0].payment).toBe("unpaid");
    expect(state.stock.find((s: any) => s.product_id === p.id).on_hand).toBe(
      20,
    );
  } finally {
    await archive(page.request, p.id);
  }
});

test("verified payment restarts delivery preparation with an unchecked book list", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  try {
    const response = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [{ productId: p.id, quantity: 1 }],
        locale: "en",
        method: "delivery",
        payment: "payway",
        customer: {
          name: "Synthetic unpaid guide",
          phone: "+12025550100",
          address: "Synthetic delivery address",
          city: "Example Borough",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const placed = await response.json();
    await home(page);
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(placed.order.reference);
    await page
      .locator(".guided-order-card")
      .filter({ hasText: placed.order.reference })
      .getByRole("button", { name: "Check payment", exact: true })
      .click();
    await page.getByRole("button", { name: "Continue to next action" }).click();
    await page.getByRole("button", { name: "Prepare ABA payment" }).click();
    const bankURL = await page
      .getByRole("link", { name: "Open ABA checkout" })
      .getAttribute("href");
    const token = new URL(bankURL!).hash.slice(1);
    const start = await page.request.post("/shop-api/payments/start", {
      headers,
      data: { orderId: placed.order.id, token },
    });
    expect(start.ok(), await start.text()).toBe(true);
    const bank = await start.json();
    expect(
      (
        await page.request.post("/shop-api/mock-payment", {
          headers,
          data: { attemptId: bank.attemptId, token, outcome: "approved" },
        })
      ).ok(),
    ).toBe(true);
    await page.getByRole("button", { name: "Check payment status" }).click();
    await expect(
      page.getByRole("heading", { name: "Pick and check the books" }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /Dashboard guide test book/ }),
    ).not.toBeChecked();
    await expect(
      page.getByRole("button", { name: "Continue to packing" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Mark shipped", exact: true }),
    ).toHaveCount(0);
  } finally {
    await archive(page.request, p.id);
  }
});

async function recoveryOrder(
  r: APIRequestContext,
  products: { id: string }[],
  name: string,
  paid = false,
) {
  const response = await r.post("/shop-api/orders", {
    headers,
    data: {
      items: products.map((p, i) => ({
        productId: p.id,
        quantity: i === 0 ? 2 : 1,
      })),
      locale: "en",
      method: "pickup",
      payment: paid ? "payway" : "person",
      customer: { name, phone: "+12025550100" },
      key: crypto.randomUUID(),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const placed = await response.json();
  if (paid) {
    const start = await r.post("/shop-api/payments/start", {
      headers,
      data: { orderId: placed.order.id, token: placed.token },
    });
    expect(start.ok(), await start.text()).toBe(true);
    const bank = await start.json();
    expect(
      (
        await r.post("/shop-api/mock-payment", {
          headers,
          data: {
            attemptId: bank.attemptId,
            token: placed.token,
            outcome: "approved",
          },
        })
      ).ok(),
    ).toBe(true);
  }
  return placed.order;
}

test("inline book previews expand without opening an order, and accidental pickup can be undone safely after a lost response", async ({
  page,
}) => {
  await login(page.request);
  const books: Awaited<ReturnType<typeof fixture>>[] = [];
  for (const title of [
    "Preview first book",
    "Preview second book",
    "Preview third book",
    "Preview fourth book",
  ])
    books.push(await fixture(page.request, title));
  const name = "Synthetic preview " + crypto.randomUUID().slice(0, 6);
  try {
    const placed = await recoveryOrder(page.request, books, name, true);
    await home(page);
    await page.getByRole("button", { name: /Paid orders for pickup/ }).click();
    await page.getByLabel("Find a customer").fill(name);
    await expect(
      page.locator(".guided-orders .home-section-heading > strong"),
    ).toHaveText("1 matching");
    const card = page
      .locator(".guided-order-card")
      .filter({ hasText: placed.reference });
    await expect(card.locator(".order-books-preview li")).toHaveCount(3);
    await expect(card).toContainText("2 ×");
    await card.getByRole("button", { name: "View all 4 titles" }).click();
    await expect(card.locator(".order-books-preview li")).toHaveCount(4);
    await expect(page.locator(".order-preparation")).toHaveCount(0);
    await card.getByRole("button", { name: "Show fewer books" }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "books-preview-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "books-preview-mobile");
    await page.setViewportSize({ width: 320, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card
      .getByRole("button", { name: new RegExp(placed.reference) })
      .click();
    await page
      .getByRole("button", { name: "Mark picked up", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    const undo = page.getByRole("dialog", { name: "Undo order status" });
    await expect(
      undo.getByRole("button", { name: "Undo status change", exact: true }),
    ).toBeDisabled();
    await undo.getByRole("checkbox").check();
    await capture(page, "undo-desktop", false);
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "undo-mobile", false);
    let lose = true;
    await page.route("**/shop-api/operations", async (route) => {
      if (lose && route.request().postDataJSON().op === "fulfillment-undo") {
        lose = false;
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort("failed");
      } else await route.continue();
    });
    await undo
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    await expect(undo.getByRole("alert")).toContainText(
      "Your change could not be confirmed",
    );
    await expect(undo.getByRole("checkbox")).toBeChecked();
    await undo
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    await expect(undo).toHaveCount(0);
    await expect(
      page.locator(".guided-order-card").filter({ hasText: placed.reference }),
    ).toBeVisible();
    const state = await data(page.request, "?q=" + placed.reference);
    expect(state.orders[0]).toMatchObject({
      payment: "confirmed",
      fulfillment: "unfulfilled",
      returned: {},
    });
    expect(
      state.stock.find((s: any) => s.product_id === books[0].id).on_hand,
    ).toBe(18);
  } finally {
    for (const p of books) await archive(page.request, p.id);
  }
});

test("unpaid cancellation is clear and recoverable, while paid cancellation leads to refunds", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  const name = "Synthetic cancel " + crypto.randomUUID().slice(0, 6);
  try {
    const placed = await recoveryOrder(page.request, [p], name);
    await home(page);
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(name);
    await page
      .getByRole("button", { name: new RegExp(placed.reference) })
      .click();
    await page
      .getByRole("button", { name: "Cancel order", exact: true })
      .click();
    const cancellation = page.getByRole("dialog", {
      name: "Cancel this unpaid order?",
    });
    await cancellation
      .getByRole("button", { name: "Keep order", exact: true })
      .click();
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0].state,
    ).toBe("placed");
    await page
      .getByRole("button", { name: "Cancel order", exact: true })
      .click();
    await capture(page, "cancel-unpaid-desktop", false);
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "cancel-unpaid-mobile", false);
    await cancellation
      .getByRole("button", { name: "Confirm cancellation" })
      .click();
    await expect(
      page.getByRole("button", { name: "Undo cancellation" }),
    ).toBeVisible();
    expect(
      await page.getByRole("button", { name: "Undo cancellation" }).innerText(),
    ).toBe("Undo cancel");
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0].state,
    ).toBe("cancelled");
    await page.getByRole("button", { name: "Undo cancellation" }).click();
    let rejectReopen = true;
    await page.route("**/shop-api/operations", async (route) => {
      if (
        rejectReopen &&
        route.request().postDataJSON().op === "reopen-unpaid"
      ) {
        rejectReopen = false;
        await route.fulfill({
          status: 409,
          json: {
            error: "Synthetic stock recheck failed; retry after review.",
          },
        });
      } else await route.continue();
    });
    const reopen = page.getByRole("dialog", { name: "Reopen unpaid order" });
    await reopen
      .getByRole("button", { name: "Reopen order", exact: true })
      .click();
    await expect(reopen.getByRole("alert")).toContainText(
      "Synthetic stock recheck failed",
    );
    await expect(
      reopen.getByRole("button", { name: "Reopen order", exact: true }),
    ).toBeEnabled();
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0].state,
    ).toBe("cancelled");
    await page
      .getByRole("dialog", { name: "Reopen unpaid order" })
      .getByRole("button", { name: "Reopen order", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Reopen unpaid order" }),
    ).toHaveCount(0);
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0],
    ).toMatchObject({ state: "placed", payment: "unpaid" });
    const paid = await recoveryOrder(page.request, [p], name + " paid", true);
    await home(page);
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(paid.reference);
    await page
      .getByRole("button", { name: new RegExp(paid.reference) })
      .click();
    await page
      .getByRole("button", { name: "Cancel order", exact: true })
      .click();
    const warning = page.getByRole("dialog", {
      name: "Paid order: review refund first",
    });
    await expect(warning).toContainText("does not refund money");
    await expect(
      warning.getByRole("button", { name: "Confirm cancellation" }),
    ).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "paid-warning-desktop", false);
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "paid-warning-mobile", false);
    await warning
      .getByRole("button", { name: "Review refund & returns" })
      .click();
    await expect(page.locator(".order-corrections")).toHaveAttribute(
      "open",
      "",
    );
    expect(
      (await data(page.request, "?q=" + paid.reference)).orders[0],
    ).toMatchObject({ state: "placed", payment: "confirmed" });
  } finally {
    await archive(page.request, p.id);
  }
});

test("quick preparation is optimistic, rolls back rejected saves and preserves uncertain retries", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  const name = "Synthetic optimistic " + crypto.randomUUID().slice(0, 6);
  try {
    const placed = await recoveryOrder(page.request, [p], name, true);
    const other = await recoveryOrder(
      page.request,
      [p],
      "Other preparation",
      true,
    );
    await home(page);
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(name);
    await expect(
      page.locator(".guided-orders .home-section-heading > strong"),
    ).toHaveText("1 matching");
    const card = page
      .locator(".guided-order-card")
      .filter({ hasText: placed.reference });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/shop-api/operations", async (route) => {
      const d = route.request().postDataJSON();
      if (d.op === "fulfillment" && d.data.state === "preparing") {
        await gate;
        await route.fulfill({
          status: 409,
          json: { error: "Synthetic conflict: refresh this order." },
        });
      } else await route.continue();
    });
    await card
      .getByRole("button", { name: "Start preparing", exact: true })
      .click();
    // The row changes before the server request is allowed to complete.
    await expect(card).toContainText("Preparing");
    await expect(card).toHaveAttribute("aria-busy", "true");
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0]
        .fulfillment,
    ).toBe("unfulfilled");
    release();
    await expect(
      page.getByRole("alert").filter({ hasText: "Synthetic conflict" }),
    ).toBeVisible();
    await expect(card).toContainText("Not started");
    await expect(
      card.getByRole("button", { name: "Start preparing", exact: true }),
    ).toBeEnabled();
    await page.unroute("**/shop-api/operations");
    let lose = true;
    await page.route("**/shop-api/operations", async (route) => {
      const d = route.request().postDataJSON();
      if (lose && d.op === "fulfillment" && d.data.state === "preparing") {
        lose = false;
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort("failed");
      } else await route.continue();
    });
    await card
      .getByRole("button", { name: "Start preparing", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Retry saved update" }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Saving preparation…" }),
    ).toBeDisabled();
    await page.getByLabel("Find a customer").fill(other.reference);
    const otherCard = page
      .locator(".guided-order-card")
      .filter({ hasText: other.reference });
    await otherCard
      .getByRole("button", { name: "Start preparing", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Retry the saved preparation" }),
    ).toBeVisible();
    expect(
      (await data(page.request, "?q=" + other.reference)).orders[0].fulfillment,
    ).toBe("unfulfilled");
    await page.getByLabel("Find a customer").fill(name);
    await expect(card).toBeVisible();
    await page.getByRole("button", { name: "Retry saved update" }).click();
    await expect(
      page.getByRole("button", { name: "Retry saved update" }),
    ).toHaveCount(0);
    await expect(card).toContainText("Preparing");
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0]
        .fulfillment,
    ).toBe("preparing");
    await page
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Undo order status" })
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    await expect(card).toContainText("Not started");
  } finally {
    await archive(page.request, p.id);
  }
});

test("compact cards align books beside the customer and advance through preparation, pickup confirmation and Undo", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request);
  try {
    const placed = await recoveryOrder(
      page.request,
      [p],
      "Synthetic compact workflow",
      true,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await home(page);
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(placed.reference);
    const card = page
      .locator(".guided-order-card")
      .filter({ hasText: placed.reference });
    await expect(card).toBeVisible();
    await expect(
      page.locator(".guided-orders .home-section-heading > strong"),
    ).toHaveText("1 matching");
    const identity = await card.locator(".guided-order-identity").boundingBox();
    const books = await card.locator(".order-books-preview").boundingBox();
    expect(Math.abs(identity!.y - books!.y)).toBeLessThan(2);
    expect((await card.boundingBox())!.height).toBeLessThan(220);
    await capture(page, "compact-card-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "compact-card-mobile");
    await page.setViewportSize({ width: 320, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card
      .getByRole("button", { name: "Start preparing", exact: true })
      .click();
    await expect(card).toContainText("Preparing");
    await card
      .getByRole("button", { name: "Mark ready for pickup", exact: true })
      .click();
    await expect(card).toContainText("Ready for pickup");
    await card
      .getByRole("button", { name: "Mark picked up", exact: true })
      .click();
    const pickup = page.getByRole("dialog", { name: "Confirm pickup" });
    await expect(
      pickup.getByRole("button", { name: "Confirm pickup", exact: true }),
    ).toBeDisabled();
    await pickup.getByRole("checkbox", { name: /All of these books/ }).check();
    await pickup
      .getByRole("button", { name: "Confirm pickup", exact: true })
      .click();
    await expect(pickup).toHaveCount(0);
    expect(
      (await data(page.request, "?q=" + placed.reference)).orders[0]
        .fulfillment,
    ).toBe("collected");
    await page
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    const undo = page.getByRole("dialog", { name: "Undo order status" });
    await undo.getByRole("checkbox").check();
    await undo
      .getByRole("button", { name: "Undo status change", exact: true })
      .click();
    await expect(card).toContainText("Ready for pickup");
    await card.getByRole("button", { name: /^View order/ }).click();
    await expect(
      page.getByRole("dialog", { name: placed.reference }),
    ).toBeVisible();
  } finally {
    await archive(page.request, p.id);
  }
});
