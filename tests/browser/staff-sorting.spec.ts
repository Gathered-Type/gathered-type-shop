import { test, expect, chromium, webkit, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
import { stabilityOrder } from "./staff-stability-fixtures";
import { overview } from "./reseller-layout-fixtures";

const books = [
  product({
    id: "z",
    sku: "Z",
    title: { en: "Zebra book" },
    price: 200,
    posPrice: 400,
    available: 20,
    publishedAt: { en: "2020-01-01" },
  }),
  product({
    id: "a",
    sku: "A",
    title: { en: "Alpha book", km: "សៀវភៅ" },
    price: 1000,
    posPrice: 100,
    available: 2,
    publishedAt: { en: "2026-01-01" },
  }),
  product({
    id: "k",
    sku: "K",
    title: { km: "ខ្មែរ" },
    description: {},
    barcodes: ["K"],
    price: 300,
    posPrice: 200,
    available: 5,
  }),
];
const orders = [1, 2, 3].map((n) => ({
  ...stabilityOrder(),
  id: `o${n}`,
  reference: `SORT-00${n}`,
  created_at: `2026-11-0${n}T00:00:00Z`,
  quote: { ...stabilityOrder().quote, total: n * 100 },
}));
const root = {
  actor: { id: "sort-admin", role: "admin" },
  policy: { tillManagementEnabled: true, rate: 4200 },
  products: books,
  stock: books.map((p) => ({
    product_id: p.id,
    on_hand:
      (p.available || 0) +
      (({ z: 3, a: 0, k: 7 } as Record<string, number>)[p.id] || 0),
    reserved: ({ z: 3, a: 0, k: 7 } as Record<string, number>)[p.id] || 0,
  })),
  orders,
  sessions: [],
  worklist: [],
  jobs: [],
  refunds: [],
  devices: [],
  audit: [
    {
      id: "z-audit",
      actor: "Manager",
      action: "stock",
      target: "Z",
      created_at: "2026-11-02T00:00:00Z",
    },
    {
      id: "a-audit",
      actor: "Admin",
      action: "product",
      target: "A",
      created_at: "2026-11-01T00:00:00Z",
    },
  ],
  sponsorshipOrders: [],
  orderSummary: { count: 61, net: 600, tax: 0 },
  taskCounts: {
    process: 3,
    ship: 0,
    pickup: 3,
    delivery: 0,
    unpaidPickup: 0,
    payment: 0,
    exceptions: 0,
  },
};
async function navigate(page: Page, name: string) {
  await expect(page.locator(".workspace-head")).toBeVisible();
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
async function choose(page: Page, list: string, option: string) {
  const control = page.getByRole("combobox", {
    name: `Sort ${list} by`,
    exact: true,
  });
  await control.click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(control).toContainText(option);
}
async function fixtures(page: Page) {
  await page.route("**/shop-api/**", async (route) => {
    expect(route.request().method()).toBe("GET");
    const url = new URL(route.request().url()),
      path = url.pathname;
    if (path === "/shop-api/staff") {
      const sorted =
        url.searchParams.get("sort") === "date:asc"
          ? orders
          : [...orders].reverse();
      return route.fulfill({ json: { ...root, orders: sorted } });
    }
    if (path === "/shop-api/resellers")
      return route.fulfill({ json: overview });
    if (path === "/shop-api/customers")
      return route.fulfill({
        json: {
          total: 35,
          customers: [
            {
              id: "c",
              data: {
                name:
                  url.searchParams.get("sort") === "name:asc"
                    ? "Alpha customer"
                    : "Zebra customer",
              },
              orderCount: 1,
              paidTotal: 100,
            },
          ],
        },
      });
    if (path === "/shop-api/staff-pages")
      return route.fulfill({
        json: [
          {
            id: "z",
            slug: "zebra",
            published: false,
            title: { en: "Zebra page" },
            createdAt: "2020-01-01",
          },
          {
            id: "a",
            slug: "alpha",
            published: false,
            title: { en: "Alpha page" },
            createdAt: "2026-01-01",
          },
        ],
      });
    if (path === "/shop-api/staff-accounts")
      return route.fulfill({
        json: [
          {
            id: "z",
            name: "Zebra staff",
            email: "z@example.test",
            role: "manager",
            disabled: false,
          },
          {
            id: "a",
            name: "Alpha staff",
            email: "a@example.test",
            role: "cashier",
            disabled: false,
          },
        ],
      });
    if (path === "/shop-api/book-share")
      return route.fulfill({
        json: {
          scope: "all",
          privateDetails: true,
          count: 0,
          offset: 0,
          summary: { books: 0, giveaways: 0, reversed: 0 },
          byBook: [],
          byRecipient: [],
          records: [],
        },
      });
    if (path === "/shop-api/support-finance")
      return route.fulfill({
        json: {
          month: "2026-11",
          totals: {
            amount: 0,
            sponsorship: 0,
            bookShare: 0,
            otherDiscounts: 0,
            unvaluedLines: 0,
          },
          lifetime: {
            amount: 0,
            sponsorship: 0,
            bookShare: 0,
            otherDiscounts: 0,
            unvaluedLines: 0,
          },
          entries: [],
          monthly: [],
          reports: [],
          count: 0,
          privateDetails: true,
        },
      });
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected sorting fixture request" },
    });
  });
}
for (const [engineName, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
] as const)
  for (const width of [1440, 390])
    test(`${engineName} ${width}: staff sorting composes with filters, keyboard, refresh and pagination`, async ({
      baseURL,
    }) => {
      const browser = await engine.launch();
      const page = await browser.newPage({
        baseURL,
        viewport: { width, height: 900 },
      });
      page.setDefaultTimeout(15000);
      await fixtures(page);
      try {
        await page.goto("/staff");
        await navigate(page, "Catalog");
        const titles = page.locator(".staff-catalog tbody .catalog-book-title");
        await expect(titles).toHaveText(["Alpha book", "Zebra book", "ខ្មែរ"]);
        const table = page.getByRole("region", {
          name: "Catalog table",
          exact: true,
        });
        const book = table.getByRole("button", {
          name: "Book: sort descending",
          exact: true,
        });
        await book.click();
        await expect(titles).toHaveText(["ខ្មែរ", "Zebra book", "Alpha book"]);
        await expect(table.locator('th[aria-sort="descending"]')).toHaveText(
          "Book",
        );
        await table
          .getByRole("button", { name: "Book: sort ascending", exact: true })
          .focus();
        await page.keyboard.press("Enter");
        await expect(titles).toHaveText(["Alpha book", "Zebra book", "ខ្មែរ"]);
        await expect(book).toBeFocused();
        await page.keyboard.press("Space");
        await expect(titles).toHaveText(["ខ្មែរ", "Zebra book", "Alpha book"]);
        for (const [label, expected] of [
          ["SKU", ["Alpha book", "ខ្មែរ", "Zebra book"]],
          ["Web price", ["Zebra book", "ខ្មែរ", "Alpha book"]],
          ["POS price", ["Alpha book", "ខ្មែរ", "Zebra book"]],
          ["On hand", ["Alpha book", "ខ្មែរ", "Zebra book"]],
          ["Reserved", ["Alpha book", "Zebra book", "ខ្មែរ"]],
          ["Available", ["Alpha book", "ខ្មែរ", "Zebra book"]],
        ] as const) {
          await table
            .getByRole("button", {
              name: `${label}: sort ascending`,
              exact: true,
            })
            .click();
          await expect(titles).toHaveText([...expected]);
          await expect(table.locator("th[aria-sort]")).toHaveCount(1);
          await table
            .getByRole("button", {
              name: `${label}: sort descending`,
              exact: true,
            })
            .click();
          await expect(titles).toHaveText([...expected].reverse());
        }
        await expect(
          table
            .getByRole("columnheader", { name: "Actions", exact: true })
            .getByRole("button"),
        ).toHaveCount(0);
        await expect(
          page.getByRole("combobox", { name: "Sort catalog by" }),
        ).toContainText("Available stock: high to low");
        await page.locator(".staff-catalog .table-wrap").evaluate((element) => {
          element.scrollLeft = 0;
        });
        await mkdir(".local/staff-sort-headers", { recursive: true });
        await page.locator(".staff-catalog").screenshot({
          path: `.local/staff-sort-headers/${engineName}-${width}.png`,
        });
        await choose(page, "catalog", "Publication date: oldest first");
        await expect(titles).toHaveText(["Zebra book", "Alpha book", "ខ្មែរ"]);
        await choose(page, "catalog", "Web price: high to low");
        await expect(titles).toHaveText(["Alpha book", "ខ្មែរ", "Zebra book"]);
        await page
          .getByRole("searchbox", { name: "Search catalog" })
          .fill("book");
        await expect(titles).toHaveText(["Alpha book", "Zebra book"]);
        const control = page.getByRole("combobox", { name: "Sort catalog by" });
        await control.focus();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Escape");
        await expect(control).toBeFocused();
        await expect(control).toContainText("Web price: high to low");
        await page
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
        await expect(titles).toHaveText(["Alpha book", "Zebra book"]);
        await navigate(page, "Orders");
        await page
          .getByRole("button", { name: "All dates", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Next orders", exact: true })
          .click();
        const requested = page.waitForRequest((req) => {
          const u = new URL(req.url());
          return (
            u.pathname === "/shop-api/staff" &&
            u.searchParams.get("sort") === "date:asc" &&
            !u.searchParams.has("offset")
          );
        });
        await choose(page, "orders", "Date: oldest first");
        await requested;
        await expect(
          page.locator(".guided-order-list > article").first(),
        ).toContainText("SORT-001");
        await navigate(page, "Customers");
        await page
          .getByRole("columnheader")
          .getByRole("button", {
            name: "Customer: sort ascending",
            exact: true,
          })
          .click();
        await expect(
          page.getByRole("button", { name: "Alpha customer", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("columnheader").getByRole("button", {
            name: "Customer: sort descending",
            exact: true,
          }),
        ).toBeFocused();
        await navigate(page, "Pages");
        await choose(page, "pages", "Title: Z–A");
        await expect(
          page.locator(".staff-page-list > li").first(),
        ).toContainText("Zebra page");
        await choose(page, "pages", "Date added: newest first");
        await expect(
          page.locator(".staff-page-list > li").first(),
        ).toContainText("Alpha page");
        await navigate(page, "Staff");
        await choose(page, "staff", "Name: Z–A");
        await expect(
          page.locator(".staff-accounts .staff-list > li").first(),
        ).toContainText("Zebra staff");
        await navigate(page, "Sponsorship");
        await choose(page, "sponsorship requests", "Customer: A–Z");
        await navigate(page, "Resellers");
        await page
          .getByRole("columnheader")
          .getByRole("button", {
            name: "Reseller: sort descending",
            exact: true,
          })
          .click();
        await navigate(page, "Book Share");
        await page.getByRole("button", { name: "Book Share report" }).click();
        await choose(page, "Book Share entries", "Handover date: oldest first");
        await navigate(page, "Support reports");
        await choose(page, "support line items", "Value: high to low");
        await navigate(page, "Cash sessions");
        await choose(page, "cash sessions", "Opened: oldest first");
        await navigate(page, "Activity log");
        await page
          .getByRole("columnheader")
          .getByRole("button", { name: "Actions: sort ascending", exact: true })
          .click();
        await expect(
          page
            .getByRole("region", { name: "Audit table" })
            .locator("tbody tr")
            .first(),
        ).toContainText("product");
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      } finally {
        await browser.close();
      }
    });

test("remote sort changes discard superseded answers and recover from a failed read", async ({
  page,
}) => {
  await fixtures(page);
  let holdAscending = true,
    failAscending = false;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === "/shop-api/staff",
    async (route) => {
      const asc =
        new URL(route.request().url()).searchParams.get("sort") === "date:asc";
      if (asc && holdAscending) {
        started.resolve();
        await release.promise;
      }
      if (asc && failAscending)
        return route.fulfill({
          status: 503,
          json: { error: "Sorting temporarily unavailable" },
        });
      await route
        .fulfill({
          json: { ...root, orders: asc ? orders : [...orders].reverse() },
        })
        .catch(() => {});
    },
  );
  try {
    await page.goto("/staff");
    await navigate(page, "Orders");
    await page.getByRole("button", { name: "All dates", exact: true }).click();
    const cards = page.locator(
      '.guided-order-list[aria-label="Orders"] > article',
    );
    await expect(cards.first()).toContainText("SORT-003");
    await choose(page, "orders", "Date: oldest first");
    await started.promise;
    await expect(cards).toHaveCount(0);
    await choose(page, "orders", "Date: newest first");
    await expect(cards.first()).toContainText("SORT-003");
    holdAscending = false;
    release.resolve();
    failAscending = true;
    await choose(page, "orders", "Date: oldest first");
    await expect(
      page.getByText("Sorting temporarily unavailable"),
    ).toBeVisible();
    await expect(cards).toHaveCount(0);
    failAscending = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(cards.first()).toContainText("SORT-001");
  } finally {
    release.resolve();
  }
});

test("customer header sorts reset pagination, replace results, retry and restore keyboard focus", async ({
  page,
}) => {
  await fixtures(page);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let hold = true,
    fail = false;
  await page.route(
    (url) => url.pathname === "/shop-api/customers",
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("sort") === "name:asc") {
        expect(params.get("offset")).toBe("0");
        started.resolve();
        if (hold) await release.promise;
        if (fail)
          return route.fulfill({
            status: 503,
            json: { error: "Customer sort unavailable" },
          });
      }
      await route.fulfill({
        json: {
          total: 35,
          customers: [
            {
              id: "c",
              data: {
                name:
                  params.get("sort") === "name:asc"
                    ? "Alpha customer"
                    : "Zebra customer",
              },
              orderCount: 1,
              paidTotal: 100,
            },
          ],
        },
      });
    },
  );
  try {
    await page.goto("/staff");
    await navigate(page, "Customers");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const ascending = page
      .getByRole("columnheader")
      .getByRole("button", { name: "Customer: sort ascending", exact: true });
    await ascending.focus();
    await page.keyboard.press("Enter");
    await started.promise;
    await expect(
      page.getByRole("button", { name: "Zebra customer", exact: true }),
    ).toHaveCount(0);
    hold = false;
    fail = true;
    release.resolve();
    await expect(page.getByText("Customer sort unavailable")).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Alpha customer", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("columnheader").getByRole("button", {
        name: "Customer: sort descending",
        exact: true,
      }),
    ).toBeFocused();
  } finally {
    release.resolve();
  }
});
