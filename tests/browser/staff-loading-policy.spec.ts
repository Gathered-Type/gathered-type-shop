import { expect, test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { product } from "../app/fixtures";
import {
  account,
  overview,
  resellerEndpoint,
  terms,
} from "./reseller-layout-fixtures";
import { stabilityOrder } from "./staff-stability-fixtures";

const order = (name: string, pickup = true) => {
  const fixture = stabilityOrder();
  return {
    ...fixture,
    id: name,
    reference: name,
    customer: { ...fixture.customer, name },
    payment: pickup ? "confirmed" : "unpaid",
    quote: { ...fixture.quote, method: pickup ? "pickup" : "delivery" },
  };
};
const root = {
  actor: { id: "policy-manager", role: "manager" },
  products: [],
  stock: [],
  sessions: [],
  jobs: [],
  audit: [],
  worklist: [],
  sponsorshipOrders: [],
  refunds: [],
  taskCounts: {
    process: 1126,
    pickup: 2,
    delivery: 2,
    ship: 0,
    unpaidPickup: 0,
    payment: 0,
    exceptions: 0,
  },
};
const staffRead = (
  orders: ReturnType<typeof order>[],
  count = orders.length,
) => ({
  ...root,
  orders,
  orderSummary: { count, net: 2500, tax: 0 },
});
const staffEndpoint = (url: URL) => url.pathname === "/shop-api/staff";

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.pathname === resellerEndpoint,
    (route) => route.fulfill({ json: overview }),
  );
  await page.route("**/shop-api/resellers/product-holdings?*", (route) =>
    route.fulfill({ json: { products: [] } }),
  );
});

async function navigate(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (
    (await menu.isVisible()) &&
    (await menu.getAttribute("aria-expanded")) !== "true"
  )
    await menu.click();
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("button", { name, exact: true })
    .click();
}

function hold() {
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  return {
    started: started.promise,
    release: () => response.resolve(),
    async wait() {
      started.resolve();
      await response.promise;
    },
  };
}

async function showPickup(page: Page) {
  await page.getByRole("button", { name: /Paid orders for pickup/ }).click();
}

const refresh = (page: Page) =>
  page.getByRole("button", { name: "Refresh", exact: true });
const liveCards = (page: Page) =>
  page.locator(".guided-queue-results > .guided-order-list > article");
const reveal = (page: Page) =>
  page.locator(".guided-queue-results .ui-loading-reveal");

for (const width of [390, 1440]) {
  test(`pickup changes, out-of-order search, and manual refresh at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const pending = hold();
    const olderSearch = hold();
    const olderFinished = Promise.withResolvers<void>();
    const manual = hold();
    const first = order("Prior Delivery", false);
    const second = order("Pickup Anna");
    const third = order("Pickup Beth");
    let manualRefresh = false;
    await page.route(staffEndpoint, async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("queue") !== "pickup")
        return route.fulfill({ json: staffRead([first], 1126) });
      const search = params.get("q");
      if (search === "Anna") await olderSearch.wait();
      else if (manualRefresh) await manual.wait();
      else if (!search) await pending.wait();

      await route
        .fulfill({
          json: staffRead(
            search === "Anna"
              ? [second]
              : search === "Beth"
                ? [third]
                : [second, third],
          ),
        })
        .catch(() => {});
      if (search === "Anna") olderFinished.resolve();
    });
    try {
      await page.goto("/staff");
      await page
        .getByRole("button", { name: /Process existing orders/ })
        .click();
      await expect(liveCards(page)).toHaveCount(1);
      await expect(page.locator(".guided-search-count")).toHaveText(
        "1,126 waiting",
      );
      await page.evaluate(() => {
        const record = () => {
          const heading = document.querySelector(".workspace-head h1");
          const queue = document.querySelector(".guided-orders");
          if (
            heading?.textContent === "Paid orders for pickup" &&
            /Prior Delivery|1,126 waiting/.test(queue?.textContent ?? "")
          )
            document.documentElement.dataset.stalePickup = "true";
        };
        new MutationObserver(record).observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
        });
      });
      await page.getByRole("button", { name: "Back to dashboard" }).click();
      await showPickup(page);
      await pending.started;
      await expect(liveCards(page)).toHaveCount(0);
      await expect(page.locator(".guided-search-count")).toHaveText("");
      await expect(reveal(page)).toHaveCSS("opacity", "1");
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Loading paid orders for pickup…" }),
      ).toBeAttached();
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-stale-pickup",
      );
      pending.release();
      await expect(liveCards(page)).toHaveCount(2);
      await expect(page.locator(".guided-search-count")).toHaveText(
        "2 waiting",
      );
      await expect(liveCards(page).first()).toContainText("Pickup Anna");
      const bounds = await liveCards(page)
        .first()
        .evaluate((card) => {
          const bounds = card.getBoundingClientRect();
          const header = document
            .querySelector(".workspace-head")!
            .getBoundingClientRect();
          return {
            top: bounds.top,
            headerBottom: header.bottom,
            children: [".guided-order-customer", ".order-books-label"].map(
              (selector) => ({
                top: card.querySelector(selector)!.getBoundingClientRect().top,
                bottom: card.querySelector(selector)!.getBoundingClientRect()
                  .bottom,
              }),
            ),
          };
        });
      expect(bounds.top).toBeGreaterThan(bounds.headerBottom);
      for (const child of bounds.children) {
        expect(child.top).toBeGreaterThan(bounds.top);
        expect(child.bottom).toBeLessThan(900);
      }
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-stale-pickup",
      );

      const search = page.getByRole("searchbox", { name: "Find a customer" });
      await search.fill("Anna");
      await olderSearch.started;
      await search.fill("Beth");
      await expect(
        liveCards(page).getByText("Pickup Anna", { exact: true }),
      ).toHaveCount(0);
      await expect(liveCards(page).first()).toContainText("Pickup Beth");
      olderSearch.release();
      await olderFinished.promise;
      await expect(liveCards(page).first()).toContainText("Pickup Beth");
      await expect(search).toBeFocused();
      await expect(page.locator(".guided-search-count")).toHaveText(
        "1 matching",
      );

      manualRefresh = true;
      await refresh(page).focus();
      await refresh(page).press("Enter");
      await manual.started;
      await expect(liveCards(page)).toHaveCount(0);
      await expect(page.locator(".guided-search-count")).toHaveText("");
      await expect(reveal(page)).toHaveCSS("opacity", "1");
      await expect(refresh(page)).toBeFocused();
      manual.release();
      await expect(liveCards(page).first()).toContainText("Pickup Beth");
      await expect(refresh(page)).toBeFocused();
    } finally {
      pending.release();
      olderSearch.release();
      manual.release();
    }
  });
}

test("a fast repeat read reserves the queue without revealing its skeleton", async ({
  page,
}) => {
  const answer = staffRead([order("Fast pickup")]);
  await page.route(staffEndpoint, (route) => route.fulfill({ json: answer }));
  await page.goto("/staff");
  await showPickup(page);
  await expect(liveCards(page)).toHaveCount(1);
  const first = await liveCards(page).first().boundingBox();
  await page.evaluate(() => {
    const reveal = () => {
      const placeholder = document.querySelector(
        ".guided-queue-results .ui-loading-reveal",
      );
      if (placeholder && Number(getComputedStyle(placeholder).opacity) > 0)
        document.documentElement.dataset.skeletonFlashed = "true";
      requestAnimationFrame(reveal);
    };
    requestAnimationFrame(reveal);
  });
  const next = page.waitForResponse((response) =>
    response.url().includes("queue=pickup"),
  );
  await refresh(page).click();
  await next;
  await expect(liveCards(page)).toHaveCount(1);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-skeleton-flashed",
  );
  expect(await liveCards(page).first().boundingBox()).toEqual(first);
});

test("confirmed delivery leaves other cards usable and failed revalidation offers retry", async ({
  page,
  baseURL,
}) => {
  const headers = { Origin: new URL(baseURL!).origin };
  const env = parseEnv(readFileSync(".env", "utf8"));
  const login = await page.request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`/shop-api/${path}`, {
      headers,
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const id = crypto.randomUUID();
  const fixture = product({
    id,
    sku: `BETA-LOADING-${id}`,
    barcodes: [`BETA-LOADING-${id}`],
    bookLanguage: "km",
    slug: { en: `beta-loading-${id}`, km: `beta-loading-${id}` },
    title: { en: "Beta loading policy", km: "សៀវភៅសាកល្បង" },
  });
  const op = (op: string, data: unknown) => post("operations", { op, data });
  await op("product", {
    product: fixture,
    create: true,
    initialStock: 10,
    stockReason: "Beta loading policy delivery test",
  });
  const complete = hold();
  const reread = hold();
  let failRead = false;
  const refs = new Set<string>();
  try {
    for (const name of [
      "Loading policy delivery one",
      "Loading policy delivery two",
    ]) {
      const placed = await post("orders", {
        items: [{ productId: id, quantity: 1 }],
        locale: "en",
        method: "delivery",
        payment: "payway",
        key: crypto.randomUUID(),
        customer: {
          name,
          phone: "+12025550100",
          city: "Example Borough",
          address: "Beta test address",
        },
      });
      const bank = await post("payments/start", {
        orderId: placed.order.id,
        token: placed.token,
      });
      expect(bank.provider).toBe("mock");
      await post("mock-payment", {
        attemptId: bank.attemptId,
        token: placed.token,
        outcome: "approved",
      });
      await op("fulfillment", {
        orderId: placed.order.id,
        state: "dispatched",
        key: crypto.randomUUID(),
      });
      refs.add(placed.order.reference);
    }
    await page.route(staffEndpoint, async (route) => {
      if (
        new URL(route.request().url()).searchParams.get("queue") !== "delivery"
      )
        return route.continue();
      if (failRead) {
        await reread.wait();
        return route.fulfill({
          status: 503,
          json: { error: "Delivery queue temporarily unavailable" },
        });
      }
      const response = await page.request.get(route.request().url(), {
        headers,
      });
      expect(response.ok(), await response.text()).toBe(true);
      const body = await response.json();
      const orders = body.orders.filter((row: { reference: string }) =>
        refs.has(row.reference),
      );
      return route.fulfill({
        response,
        json: {
          ...body,
          orders,
          orderSummary: { ...body.orderSummary, count: orders.length },
        },
      });
    });
    await page.route("**/shop-api/operations", async (route) => {
      const data = route.request().postDataJSON();
      if (data.data.state !== "delivered") return route.continue();
      await complete.wait();
      const response = await page.request.post("/shop-api/operations", {
        headers,
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
      failRead = true;
      await route.fulfill({ response });
    });
    await page.goto("/staff");
    await page.getByRole("button", { name: /Out for delivery/ }).click();
    const acted = liveCards(page).filter({ hasText: "delivery one" });
    const other = liveCards(page).filter({ hasText: "delivery two" });
    await acted.getByRole("button", { name: "Mark delivered" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm delivery" });
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Confirm delivery" }).click();
    await complete.started;
    await expect(acted).toHaveAttribute("aria-busy", "true");
    await expect(other).toHaveAttribute("aria-busy", "false");
    await expect(
      other.getByRole("button", { name: "View order" }),
    ).toBeEnabled();
    await expect(reveal(page)).toHaveCount(0);
    complete.release();
    await reread.started;
    await expect(acted).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    await expect(
      other.getByRole("button", { name: "View order" }),
    ).toBeEnabled();
    await expect(reveal(page)).toHaveCount(0);
    reread.release();
    await expect(
      page.getByText("Delivery queue temporarily unavailable"),
    ).toBeVisible();
    await expect(other).toBeVisible();
    failRead = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(other).toBeVisible();
    await expect(
      page.getByText("Delivery queue temporarily unavailable"),
    ).toHaveCount(0);
  } finally {
    complete.release();
    reread.release();
    await op("product", {
      product: { ...fixture, active: false, visible: [] },
    });
  }
});

test("Customers clears a superseded search and keeps profile edits during failed revalidation", async ({
  page,
}) => {
  const jane = {
    id: "customer-one",
    data: { name: "Jane fixture", phone: "+12025550100", locale: "en" },
    version: 1,
    archived: false,
  };
  const don = {
    ...jane,
    id: "customer-two",
    data: { ...jane.data, name: "Don fixture" },
  };
  const searchRequest = hold();
  const profileRead = hold();
  let fail = false;
  await page.route(staffEndpoint, (route) =>
    route.fulfill({ json: staffRead([]) }),
  );
  await page.route(
    (url) => url.pathname === "/shop-api/customers",
    async (route) => {
      if (route.request().method() === "POST") {
        fail = true;
        return route.fulfill({
          json: {
            customer: { ...don, ...route.request().postDataJSON(), version: 2 },
          },
        });
      }
      if (new URL(route.request().url()).searchParams.get("q") === "Don") {
        await searchRequest.wait();
        return route.fulfill({ json: { total: 1, customers: [don] } });
      }
      return route.fulfill({ json: { total: 67, customers: [jane] } });
    },
  );
  await page.route("**/shop-api/customers/customer-two", async (route) => {
    if (fail) {
      await profileRead.wait();
      return route.fulfill({
        status: 503,
        json: { error: "Customer profile read failed" },
      });
    }
    return route.fulfill({
      json: { customer: don, orders: [], hasMore: false },
    });
  });
  try {
    await page.goto("/staff");
    await navigate(page, "Customers");
    await expect(page.getByText("67 active customers")).toBeVisible();
    await page.getByRole("textbox", { name: "Search customers" }).fill("Don");
    await expect(page.getByText("67 active customers")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Jane fixture" }),
    ).toHaveCount(0);
    await searchRequest.started;
    await expect(
      page.locator(".customer-directory .ui-loading-reveal"),
    ).toHaveCSS("opacity", "1");
    searchRequest.release();
    await page.getByRole("button", { name: "Don fixture" }).click();
    const name = page.getByRole("textbox", {
      name: "Customer name",
      exact: true,
    });
    await expect(name).toHaveValue("Don fixture");
    await name.fill("Don amended");
    await page
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await profileRead.started;
    await expect(name).toHaveValue("Don amended");
    await expect(name).toBeEnabled();
    await expect(
      page.locator(".customer-directory .ui-loading-reveal"),
    ).toHaveCount(0);
    profileRead.release();
    await expect(page.getByText("Customer profile read failed")).toBeVisible();
    await expect(name).toHaveValue("Don amended");
    fail = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(name).toBeVisible();
    await expect(page.getByText("Customer profile read failed")).toHaveCount(0);
    await page.getByRole("button", { name: "Back to customers" }).click();
    const repeated = hold();
    await page.route(
      (url) => url.pathname === "/shop-api/customers",
      async (route) => {
        await repeated.wait();
        return route.fulfill({ json: { total: 1, customers: [don] } });
      },
    );
    try {
      await refresh(page).click();
      await repeated.started;
      await expect(
        page.getByRole("button", { name: "Don fixture" }),
      ).toHaveCount(0);
      await expect(
        page.locator(".customer-directory .ui-loading-reveal"),
      ).toHaveCSS("opacity", "1");
      repeated.release();
      await expect(
        page.getByRole("button", { name: "Don fixture" }),
      ).toBeVisible();
    } finally {
      repeated.release();
    }
  } finally {
    searchRequest.release();
    profileRead.release();
  }
});

test("Catalog filters immediately, retains rows after a stock save, and replaces rows on Refresh", async ({
  page,
}) => {
  const alpha = product({
    id: "alpha",
    sku: "ALPHA",
    title: { en: "Alpha title" },
    available: 5,
  });
  const beta = product({
    id: "beta",
    sku: "BETA",
    title: { en: "Beta title" },
    available: 5,
  });
  const rootResult = {
    ...staffRead([]),
    products: [alpha, beta],
    stock: [alpha, beta].map((item) => ({
      product_id: item.id,
      on_hand: 5,
      reserved: 0,
      version: 1,
    })),
  };
  const background = hold();
  const manual = hold();
  let next: "background" | "manual" | undefined;
  await page.route(staffEndpoint, async (route) => {
    if (next === "background") {
      await background.wait();
      return route.fulfill({
        status: 503,
        json: { error: "Stock refresh failed" },
      });
    }
    if (next === "manual") await manual.wait();
    return route.fulfill({ json: rootResult });
  });
  await page.route("**/shop-api/stock-movements?*", (route) =>
    route.fulfill({ json: { movements: [], next: null } }),
  );
  await page.route("**/shop-api/operations", (route) => {
    expect(route.request().postDataJSON().op).toBe("stock");
    next = "background";
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/staff");
    await navigate(page, "Catalog");
    await expect(page.getByText("Alpha title", { exact: true })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search catalog" }).fill("beta");
    await expect(page.getByText("Alpha title", { exact: true })).toHaveCount(0);
    const row = page.getByRole("row").filter({ hasText: "Beta title" });
    await row.getByRole("button", { name: "Update stock" }).click();
    const panel = page.getByRole("dialog", { name: "Update stock" });
    await panel.getByLabel("Quantity", { exact: true }).fill("1");
    await panel
      .getByLabel("Reason / delivery reference")
      .fill("Synthetic catalog save");
    await panel.getByRole("button", { name: "Save stock update" }).click();
    await background.started;
    await expect(panel).toHaveCount(0);
    await expect(row).toBeVisible();
    await expect(page.locator(".staff-catalog .ui-loading-reveal")).toHaveCount(
      0,
    );
    background.release();
    await expect(page.getByText("Stock refresh failed")).toBeVisible();
    await expect(row).toBeVisible();
    next = "manual";
    await refresh(page).click();
    await manual.started;
    await expect(row).toHaveCount(0);
    await expect(page.locator(".staff-catalog .ui-loading-reveal")).toHaveCSS(
      "opacity",
      "1",
    );
    manual.release();
    await expect(row).toBeVisible();
  } finally {
    background.release();
    manual.release();
  }
});

test("Book Share replaces filter answers and manual errors in the report region", async ({
  page,
}) => {
  const read = hold();
  const manual = hold();
  const background = hold();
  let reverseSaved = false;
  let refreshReport = false;
  await page.route(staffEndpoint, (route) =>
    route.fulfill({ json: staffRead([]) }),
  );
  await page.route(
    (url) => url.pathname === "/shop-api/book-share",
    async (route) => {
      const filter = new URL(route.request().url()).searchParams.get("q");
      if (reverseSaved) {
        await background.wait();
        return route.fulfill({
          status: 503,
          json: { error: "Book Share revalidation failed" },
        });
      }
      if (refreshReport) {
        await manual.wait();
        return route.fulfill({
          status: 503,
          json: { error: "Book Share refresh failed" },
        });
      }
      if (filter) await read.wait();
      return route.fulfill({
        json: {
          scope: "all",
          privateDetails: true,
          count: 1,
          offset: 0,
          summary: { books: filter ? 25 : 125, giveaways: 2, reversed: 0 },
          byBook: [],
          byRecipient: [],
          records: [
            {
              id: "policy-giveaway",
              givenOn: "2026-11-19",
              recipient: "Policy report church",
              lines: [
                {
                  productId: "book",
                  title: { en: "Policy book" },
                  sku: "BOOK",
                  quantity: 1,
                },
              ],
              status: "recorded",
              recordedAt: "2026-11-19T03:00:00Z",
            },
          ],
        },
      });
    },
  );
  await page.route("**/shop-api/book-share/reverse", (route) => {
    reverseSaved = true;
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/staff");
    await navigate(page, "Book Share");
    await page
      .getByRole("button", { name: "Book Share report", exact: true })
      .click();
    const summary = page.locator(".book-share .staff-summary");
    await expect(summary.getByText("125", { exact: true })).toBeVisible();
    await page.getByLabel("Recipient / conference").fill("Church");
    await expect(summary.getByText("125", { exact: true })).toHaveCount(0);
    await read.started;
    read.release();
    await expect(summary.getByText("25", { exact: true })).toBeVisible();
    refreshReport = true;
    await page.getByRole("button", { name: "Refresh report" }).click();
    await manual.started;
    await expect(summary.getByText("25", { exact: true })).toHaveCount(0);
    await expect(page.locator(".book-share .ui-loading-reveal")).toHaveCSS(
      "opacity",
      "1",
    );
    manual.release();
    await expect(page.getByText("Book Share refresh failed")).toBeVisible();
    await expect(summary).toHaveCount(0);
    refreshReport = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(summary.getByText("25", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Reverse entry" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Reverse Book Share entry",
    });
    await dialog.getByLabel("Reversal reason").fill("Synthetic returned stock");
    await dialog.getByRole("checkbox").check();
    await dialog
      .getByRole("button", { name: "Reverse and restore stock" })
      .click();
    await background.started;
    await expect(summary.getByText("25", { exact: true })).toBeVisible();
    await expect(page.locator(".book-share .ui-loading-reveal")).toHaveCount(0);
    background.release();
    await expect(
      page.getByText("Book Share revalidation failed"),
    ).toBeVisible();
    await expect(summary.getByText("25", { exact: true })).toBeVisible();
  } finally {
    read.release();
    manual.release();
    background.release();
  }
});

test("Resellers home and account keep navigation and separate replace from focus revalidation", async ({
  page,
}) => {
  const homeRead = hold();
  const accountRead = hold();
  const focusRead = hold();
  let holdHome = false;
  let holdAccount = false;
  let failFocus = false;
  await page.route(staffEndpoint, (route) =>
    route.fulfill({ json: staffRead([]) }),
  );
  await page.route(
    (url) => url.pathname === resellerEndpoint,
    async (route) => {
      if (holdHome) await homeRead.wait();
      return route.fulfill({ json: overview });
    },
  );
  await page.route(`**${resellerEndpoint}/${terms.id}`, async (route) => {
    if (failFocus) {
      await focusRead.wait();
      return route.fulfill({
        status: 503,
        json: { error: "Reseller account refresh failed" },
      });
    }
    if (holdAccount) await accountRead.wait();
    return route.fulfill({ json: account });
  });
  await page.route(
    `**${resellerEndpoint}/${terms.id}/import-profiles`,
    (route) => route.fulfill({ json: { profiles: [] } }),
  );
  try {
    await page.goto("/staff#resellers");
    const shop = page.getByRole("link", { name: terms.nameEn, exact: true });
    await expect(shop).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search resellers" });
    await search.fill("no-match");
    await expect(shop).toHaveCount(0);
    await search.clear();
    await expect(shop).toBeVisible();
    holdHome = true;
    await refresh(page).click();
    await homeRead.started;
    await expect(shop).toHaveCount(0);
    await expect(
      page.locator(".resellers .ui-loading-reveal").first(),
    ).toHaveCSS("opacity", "1");
    homeRead.release();
    await shop.click();
    const accountHeading = page.locator(".resellers-account-heading").first();
    await expect(accountHeading).toBeVisible();
    holdAccount = true;
    await refresh(page).click();
    await accountRead.started;
    await expect(accountHeading).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Back to resellers" }),
    ).toBeVisible();
    accountRead.release();
    await expect(accountHeading).toBeVisible();
    failFocus = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await focusRead.started;
    await expect(accountHeading).toBeVisible();
    await expect(page.locator(".resellers .ui-loading-reveal")).toHaveCount(0);
    focusRead.release();
    await expect(
      page.getByText("Reseller account refresh failed"),
    ).toBeVisible();
    await expect(accountHeading).toBeVisible();
    failFocus = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(accountHeading).toBeVisible();
    await expect(page.getByText("Reseller account refresh failed")).toHaveCount(
      0,
    );
  } finally {
    homeRead.release();
    accountRead.release();
    focusRead.release();
  }
});

test("Sales reports replace a changed channel and keep totals during action revalidation", async ({
  page,
}) => {
  const scopeRead = hold();
  const background = hold();
  const action = hold();
  let failRefresh = false;
  const toPrepare = order("Sales update order");
  await page.route(staffEndpoint, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (failRefresh) {
      await background.wait();
      return route.fulfill({
        status: 503,
        json: { error: "Sales refresh failed" },
      });
    }
    if (params.get("channel") === "pos") await scopeRead.wait();
    return route.fulfill({
      json: {
        ...staffRead([toPrepare], params.get("channel") === "pos" ? 31 : 6),
        tenderTotals: { USD: 2200, KHR: 0 },
        paymentTotals: [{ method: "cash", count: 3, net: 2200 }],
      },
    });
  });
  await page.route("**/shop-api/operations", async (route) => {
    await action.wait();
    failRefresh = true;
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/staff");
    await navigate(page, "Sales reports");
    const totals = page.locator(".sales-report-totals");
    await expect(totals).toContainText("6");
    await page.getByRole("combobox", { name: "Channel", exact: true }).click();
    await page.getByRole("option", { name: "POS", exact: true }).click();
    await scopeRead.started;
    await expect(
      page.locator(".staff-sales-report > .sales-report-summary"),
    ).toHaveCount(0);
    await expect(
      page.locator(".staff-sales-report .ui-loading-reveal"),
    ).toHaveCSS("opacity", "1");
    scopeRead.release();
    await expect(totals).toContainText("31");
    await navigate(page, "Dashboard");
    await showPickup(page);
    await page
      .getByRole("button", { name: "Start preparing", exact: true })
      .click();
    await action.started;
    await navigate(page, "Sales reports");
    await expect(totals).toBeVisible();
    action.release();
    await background.started;
    await expect(totals).toBeVisible();
    await expect(
      page.locator(".staff-sales-report .ui-loading-reveal"),
    ).toHaveCount(0);
    background.release();
    await expect(page.getByText("Sales refresh failed")).toBeVisible();
    await expect(totals).toBeVisible();
    failRefresh = false;
    await refresh(page).click();
    await expect(page.getByText("Sales refresh failed")).toHaveCount(0);
    await expect(totals).toBeVisible();
  } finally {
    scopeRead.release();
    action.release();
    background.release();
  }
});

test("Analytics retains its chart during a collection settings reread and clears it on manual refresh", async ({
  page,
  baseURL,
}) => {
  const headers = { Origin: new URL(baseURL!).origin };
  const env = parseEnv(readFileSync(".env", "utf8"));
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const survey = hold();
  const manual = hold();
  let mode: "initial" | "background" | "manual" = "initial";
  await page.route(
    (url) => url.pathname === "/shop-api/analytics",
    async (route) => {
      if (mode === "background") {
        await survey.wait();
        return route.fulfill({
          status: 503,
          json: { error: "Analytics background refresh failed" },
        });
      }
      if (mode === "manual") await manual.wait();
      return route.continue();
    },
  );
  await page.route("**/shop-api/analytics/settings", (route) => {
    mode = "background";
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto("/staff/analytics");
    const metrics = page.locator(
      ".analytics-dashboard > .analytics-results .analytics-metrics",
    );
    await expect(metrics).toBeVisible();
    await page.getByText("Manage visit collection", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Reason for this change", exact: true })
      .fill("Synthetic settings update");
    await page
      .getByRole("button", { name: "Save collection settings" })
      .click();
    await survey.started;
    await expect(metrics).toBeVisible();
    await expect(
      page.locator(".analytics-dashboard .ui-loading-reveal"),
    ).toHaveCount(0);
    survey.release();
    await expect(
      page.getByText("Analytics background refresh failed"),
    ).toBeVisible();
    await expect(metrics).toBeVisible();
    mode = "manual";
    await page
      .getByRole("button", { name: "Refresh analytics", exact: true })
      .click();
    await manual.started;
    await expect(metrics).toHaveCount(0);
    await expect(
      page.locator(".analytics-dashboard .ui-loading-reveal"),
    ).toHaveCSS("opacity", "1");
    manual.release();
    await expect(metrics).toBeVisible();
  } finally {
    survey.release();
    manual.release();
  }
});
