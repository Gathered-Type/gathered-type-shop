import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { alignmentWidths, measureAlignment } from "./alignment-geometry";
import {
  account,
  overview,
  deliveryNote,
  manualSalesReview,
  noteId,
  resellerEndpoint,
  terms,
} from "./reseller-layout-fixtures";
import { stabilityOrder } from "./staff-stability-fixtures";
import type { Order, Product } from "../../src/domain/types";

const captureDirectory = process.env.ALIGNMENT_CAPTURES;
const baseline = process.env.ALIGNMENT_BASELINE === "1";
if (baseline && !captureDirectory)
  throw new Error("Baseline recording requires ALIGNMENT_CAPTURES.");

const env = (await readFile(".env", "utf8")).split("\n");
const local = (key: string) =>
  env.find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1);
const captureWidths = [390, 1440, 1920];

function localOrigin(baseURL: string) {
  const url = new URL(baseURL);
  expect(["localhost", "127.0.0.1"]).toContain(url.hostname);
  expect(local("APP_ENV")).not.toBe("production");
  return url.origin;
}

const longName = "Long customer name " + "សុភាសៀវភៅ".repeat(14);
const longEmail = `${"customer".repeat(12)}@example.test`;
const order = {
  ...stabilityOrder(),
  customer: { name: longName, phone: "+12025550100", email: longEmail },
};
const customers = Array.from({ length: 12 }, (_, index) => ({
  id: `alignment-customer-${index}`,
  data: {
    name: index === 1 ? longName : `Alignment customer ${index + 1}`,
    phone: "+1 202 555 0100",
    email: index === 1 ? longEmail : "customer@example.test",
    organization: "Community library",
    locale: "en",
  },
  orderCount: 12345,
  paidTotal: 123456789,
  version: 1,
  archived: false,
}));

let staffData: Awaited<ReturnType<typeof readStaff>>;
async function readStaff(request: Page["request"], baseURL: string) {
  const headers = { Origin: localOrigin(baseURL) };
  const login = await request.post("/api/users/login", {
    headers,
    data: {
      email: local("BOOTSTRAP_EMAIL"),
      password: local("BOOTSTRAP_PASSWORD"),
    },
  });
  expect(login.ok()).toBe(true);
  const response = await request.get("/shop-api/staff", { headers });
  expect(response.ok()).toBe(true);
  return {
    data: await response.json(),
    cookies: (await request.storageState()).cookies as Parameters<
      BrowserContext["addCookies"]
    >[0],
  };
}

test.beforeAll(async ({ request, baseURL }) => {
  staffData = await readStaff(request, baseURL!);
});

async function prepare(page: Page, baseURL: string, role = "admin") {
  localOrigin(baseURL);
  const { data, cookies } = staffData;
  await page.context().addCookies(cookies);
  const actor = { ...data.actor, role };
  const catalog: Product[] = data.products;
  const sample = catalog
    .filter(
      (p) =>
        p.active &&
        p.visible.includes("km") &&
        p.available &&
        p.available > 0 &&
        !p.virtual &&
        !p.ebookOnly &&
        !p.components.length,
    )
    .slice(0, 12);
  expect(sample.length).toBeGreaterThan(0);
  const sponsoredQuote = {
    ...order.quote,
    lines: [{ ...order.quote.lines[0], productId: sample[0].id }],
  };
  const sponsorship: Order = {
    ...order,
    id: "synthetic-alignment-sponsorship",
    reference: "BETA-ALIGNMENT-SPONSORSHIP",
    payment: "unpaid",
    quote: sponsoredQuote,
    sponsorship: {
      status: "pending",
      version: 1,
      requestedAt: order.created_at,
      lines: [
        {
          productId: sample[0].id,
          regularUnit: 350,
          requestedUnit: 350,
          reason: "Synthetic request from a community library.",
          soughtElsewhere: false,
        },
      ],
      regularQuote: sponsoredQuote,
      requestedQuote: sponsoredQuote,
    },
  };
  const staff = {
    ...data,
    actor,
    products: sample,
    orders: [order],
    sponsorshipOrders: [sponsorship],
    orderSummary: { count: 1, net: 1400, tax: 0 },
    paymentTotals: [{ method: "person", count: 1, net: 1400 }],
    policy: { ...data.policy, tillManagementEnabled: true },
  };
  let customerState: "data" | "empty" | "error" | "loading" = "data";
  let expired = false;
  const gate = Promise.withResolvers<void>();
  const writes: string[] = [];

  await page.route("**/shop-api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/shop-api/sponsorship/email-preview")
      return route.fulfill({
        status: 503,
        json: { error: "The synthetic email preview is unavailable." },
      });
    if (request.method() !== "GET") {
      writes.push(pathname);
      return route.fulfill({
        status: 409,
        json: { error: "Synthetic alignment fixture" },
      });
    }
    if (pathname === "/shop-api/staff")
      return expired
        ? route.fulfill({ status: 401, json: { error: "Sign in required" } })
        : route.fulfill({ json: staff });
    if (pathname === resellerEndpoint) return route.fulfill({ json: overview });
    if (pathname === "/shop-api/customers") {
      if (customerState === "loading") await gate.promise;
      if (customerState === "error")
        return route.fulfill({
          status: 503,
          json: { error: "Customer directory could not load." },
        });
      return route.fulfill({
        json:
          customerState === "empty"
            ? { customers: [], total: 0 }
            : { customers, total: customers.length },
      });
    }
    if (pathname.startsWith("/shop-api/customers/alignment-customer-")) {
      const customer = customers.find((entry) => pathname.endsWith(entry.id));
      return route.fulfill({
        json: { customer, orders: [order], hasMore: false },
      });
    }
    if (pathname === "/shop-api/stock-movements")
      return route.fulfill({
        json: {
          movements: [
            {
              id: "alignment-stock-movement",
              created_at: "2026-06-01T12:00:00Z",
              quantity: 12,
              reason: "Synthetic stock delivery",
              actor: "Staff member",
              operation_id: "00000000-0000-4000-8000-000000000001",
            },
          ],
          next: null,
        },
      });
    if (pathname === "/shop-api/staff-accounts")
      return route.fulfill({
        json: [
          {
            id: String(actor.id),
            name: "Shop administrator",
            email: "admin@example.test",
            role,
            disabled: false,
          },
          {
            id: "alignment-reader",
            name: longName,
            email: longEmail,
            role: "reader",
            disabled: false,
          },
          {
            id: "alignment-cashier",
            name: "Shop cashier",
            email: "cashier@example.test",
            role: "cashier",
            disabled: true,
          },
        ],
      });
    return route.continue();
  });
  return {
    writes,
    products: sample,
    customers: (state: typeof customerState) => {
      customerState = state;
    },
    expire: () => {
      expired = true;
    },
    release: gate.resolve,
  };
}

async function section(page: Page, name: string) {
  await expect(page.locator(".workspace-head h1")).toBeVisible();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (
    (await menu.isVisible()) &&
    (await menu.getAttribute("aria-expanded")) === "false"
  )
    await menu.click();
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("link", { name, exact: true })
    .click();
  await expect(page.locator(".workspace-head h1")).toHaveText(name);
}

async function loaded(page: Page) {
  await expect(
    page.locator(".staff > main [aria-busy=true]:visible"),
  ).toHaveCount(0);
}

function inspector(page: Page, width: number) {
  const findings: Record<string, string[]> = {};
  return {
    async screen(name: string, { keepScroll = false } = {}) {
      if (!keepScroll) await page.evaluate(() => window.scrollTo(0, 0));
      const violations = await measureAlignment(page);
      findings[name] = violations;
      if (captureDirectory && captureWidths.includes(width)) {
        await page.screenshot({
          path: `${captureDirectory}/${width}/${name}.png`,
          fullPage: true,
          animations: "disabled",
        });
      }
      if (!baseline)
        expect
          .soft(violations, `${name} at ${width}px\n${violations.join("\n")}`)
          .toEqual([]);
    },
    async save(group: string) {
      if (!captureDirectory) return;
      await mkdir(captureDirectory, { recursive: true });
      await writeFile(
        `${captureDirectory}/${group}-${width}.json`,
        JSON.stringify(findings, null, 2) + "\n",
      );
    },
  };
}

for (const width of alignmentWidths) {
  test.describe(`Staff alignment at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    test.beforeEach(async ({ page }) => {
      page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(30000);
    });
    test("all administrator destinations and editors", async ({
      page,
      baseURL,
    }) => {
      test.setTimeout(210_000);
      const fixture = await prepare(page, baseURL!);
      const audit = inspector(page, width);
      try {
        await page.goto("/staff");
        await expect(page.locator(".staff-home")).toBeVisible();
        await audit.screen("dashboard");
        await page
          .getByRole("button", { name: /^Process existing orders/ })
          .click();
        await expect(
          page.locator(".guided-orders, .guided-queue-status").first(),
        ).toBeVisible();
        await loaded(page);
        await audit.screen("orders-guided");

        for (const [name, state] of [
          ["Orders", "orders-history"],
          ["Sponsorship", "sponsorship"],
          ["Book Share", "book-share-entry"],
          ["Resellers", "resellers"],
          ["Catalog", "catalog"],
          ["Add Book", "add-book-guided"],
          ["Cash sessions", "cash-sessions"],
          ["Analytics", "analytics"],
          ["Sales reports", "sales-reports"],
          ["Support reports", "support-reports"],
          ["Activity log", "activity-log"],
          ["Pages", "pages"],
          ["Staff", "staff-accounts"],
        ]) {
          await section(page, name);
          await loaded(page);
          if (name === "Sales reports") {
            await expect(
              page
                .getByRole("region", {
                  name: "Exact payment method totals table",
                })
                .getByRole("cell", { name: "$14.00", exact: true }),
            ).toBeVisible();
          }
          await audit.screen(state);
          if (name === "Orders") {
            await page
              .locator(".guided-order-identity")
              .getByRole("button", { name: order.reference })
              .click();
            await expect(page.getByRole("dialog")).toBeVisible();
            await audit.screen("order-detail", { keepScroll: true });
            await page.keyboard.press("Escape");
            const filterToggle = page.getByRole("button", {
              name: /^Filters\b/,
            });
            if (await filterToggle.isVisible()) {
              await filterToggle.click();
              await audit.screen("order-filters", { keepScroll: true });
            }
            await page
              .getByRole("button", { name: "From", exact: true })
              .click();
            await audit.screen("order-date-picker", { keepScroll: true });
            await page.keyboard.press("Escape");
          }
          if (name === "Sponsorship") {
            await page
              .getByRole("button", { name: "Review sponsorship", exact: true })
              .click();
            await expect(page.locator(".sponsorship-review")).toBeVisible();
            await audit.screen("sponsorship-request");
            await page
              .getByRole("button", { name: "Decline sponsorship", exact: true })
              .click();
            await audit.screen("sponsorship-decision");
          }
          if (name === "Book Share") {
            await page
              .getByRole("button", { name: "Date given", exact: true })
              .click();
            await expect(page.getByRole("grid")).toBeVisible();
            await audit.screen("book-share-date-picker", { keepScroll: true });
            await page.keyboard.press("Escape");
            await page
              .getByRole("combobox", {
                name: "Find or scan a book",
                exact: true,
              })
              .fill(fixture.products[0].sku);
            await expect(page.locator(".book-share-popup")).toBeVisible();
            await audit.screen("book-share-book-picker", { keepScroll: true });
            await page.keyboard.press("Escape");
            await page
              .getByRole("button", { name: "Book Share report", exact: true })
              .click();
            await expect(
              page.getByRole("region", { name: "Book Share reporting" }),
            ).toBeVisible();
            await loaded(page);
            await audit.screen("book-share-report");
          }
          if (name === "Catalog") {
            await page
              .getByRole("combobox", { name: "Stock status", exact: true })
              .click();
            await expect(
              page.getByRole("option", { name: "Out of stock", exact: true }),
            ).toBeVisible();
            await audit.screen("catalog-stock-filter", { keepScroll: true });
            await page.keyboard.press("Escape");
            const catalog = page.getByRole("searchbox", {
              name: "Search catalog",
              exact: true,
            });
            await catalog.fill("not-in-the-catalog-alignment");
            await expect(
              page.getByRole("button", { name: "Clear search" }),
            ).toBeVisible();
            await audit.screen("catalog-empty-search");
            await catalog.press("Escape");
            await page
              .getByRole("button", { name: "Update stock", exact: true })
              .first()
              .click();
            await expect(
              page.getByRole("dialog").getByRole("cell", {
                name: "Synthetic stock delivery",
              }),
            ).toBeVisible();
            await audit.screen("catalog-stock-panel", { keepScroll: true });
            await page.keyboard.press("Escape");
          }
          if (name === "Add Book") {
            await page
              .getByRole("button", { name: "Use regular editor" })
              .click();
            await expect(page.locator(".book-editor-layout")).toBeVisible();
            await audit.screen("add-book-regular");
          }
          if (name === "Pages") {
            await page
              .getByRole("button", { name: "New page", exact: true })
              .click();
            await expect(page.locator(".page-editor")).toBeVisible();
            await audit.screen("pages-new");
          }
        }
        await page.goto("/staff/reconciliation");
        await page.reload();
        await expect(page.locator(".workspace-head h1")).toHaveText(
          "Sync & exceptions",
        );
        await audit.screen("sync-exceptions");
      } finally {
        await audit.save("workspace");
      }
      expect(fixture.writes).toEqual([]);
    });

    test("all settings sections and section picker", async ({
      page,
      baseURL,
    }) => {
      test.setTimeout(150_000);
      await prepare(page, baseURL!);
      const audit = inspector(page, width);
      try {
        await page.goto("/staff/settings#settings/storefront");
        await expect(page.locator(".settings-workspace")).toBeVisible();
        const navigation = page.locator(".settings-navigation");
        const picker = page.getByRole("combobox", { name: "Settings section" });
        const names = (
          await navigation.locator("button").allTextContents()
        ).map((name) => name.trim());
        expect(names.length).toBeGreaterThanOrEqual(11);
        if (await picker.isVisible()) {
          await picker.click();
          await audit.screen("settings-section-picker", { keepScroll: true });
          await page.keyboard.press("Escape");
        }
        for (const name of names) {
          if (await navigation.isVisible())
            await navigation.getByRole("button", { name, exact: true }).click();
          else {
            await picker.click();
            await page.getByRole("option", { name, exact: true }).click();
          }
          await expect(page.locator(".settings-content")).toHaveAttribute(
            "aria-label",
            name,
          );
          await loaded(page);
          await audit.screen(
            `settings-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          );
        }
      } finally {
        await audit.save("settings");
      }
    });

    test("customer directory states, profile and confirmation", async ({
      page,
      baseURL,
    }) => {
      const fixture = await prepare(page, baseURL!);
      const audit = inspector(page, width);
      try {
        fixture.customers("loading");
        await page.goto("/staff");
        await section(page, "Customers");
        await expect(
          page.locator(".customer-directory .ui-loading-reveal"),
        ).toHaveCSS("opacity", "1");
        await audit.screen("customers-loading");
        fixture.release();
        await expect(page.locator(".customer-directory tbody")).toContainText(
          customers[0].data.name,
        );
        await audit.screen("customers-data-and-long-content");
        await page.getByRole("combobox", { name: "Customer status" }).click();
        await expect(
          page.getByRole("option", { name: "Archived customers" }),
        ).toBeVisible();
        await audit.screen("customers-status-picker", { keepScroll: true });
        await page.keyboard.press("Escape");

        await page
          .getByRole("button", { name: customers[1].data.name, exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: longName }),
        ).toBeVisible();
        await audit.screen("customer-profile-long");
        await page
          .getByRole("button", { name: "Archive customer", exact: true })
          .click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await audit.screen("customer-archive-confirmation", {
          keepScroll: true,
        });
        await page.keyboard.press("Escape");
        await page
          .getByRole("button", { name: "Back to customers", exact: true })
          .click();

        const search = page.getByLabel("Search customers", { exact: true });
        fixture.customers("empty");
        await search.fill("empty");
        await expect(
          page.getByRole("heading", { name: "No matching customers" }),
        ).toBeVisible();
        await audit.screen("customers-empty");
        fixture.customers("error");
        await search.fill("error");
        await expect(
          page
            .getByRole("alert")
            .filter({ hasText: "Customer directory could not load." }),
        ).toBeVisible();
        await audit.screen("customers-error");
        await page
          .getByRole("button", { name: "Add customer", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Add a customer" }),
        ).toBeVisible();
        await audit.screen("customers-add");
        await page
          .getByRole("button", { name: "Save customer", exact: true })
          .click();
        await expect(
          page.getByLabel("Customer name", { exact: true }),
        ).toBeFocused();
        await audit.screen("customers-validation", { keepScroll: true });
      } finally {
        fixture.release();
        await audit.save("customers");
      }
      expect(fixture.writes).toEqual([]);
    });

    test("sign-in, account menu and password dialogs", async ({
      page,
      baseURL,
    }) => {
      localOrigin(baseURL!);
      const audit = inspector(page, width);
      try {
        await page.goto("/staff");
        await expect(
          page.getByRole("button", { name: "Sign in", exact: true }),
        ).toBeVisible();
        await audit.screen("sign-in");
        await page.getByRole("button", { name: "Forgot password?" }).click();
        await expect(
          page.getByRole("button", { name: "Email me a reset link" }),
        ).toBeVisible();
        await audit.screen("forgot-password");
        await page.goto("/staff/set-password");
        await expect(page.locator(".staff-login")).toBeVisible();
        await audit.screen("set-password-invalid");
        const fixture = await prepare(page, baseURL!);
        await page.goto("/staff");
        await expect(page.locator(".staff-home")).toBeVisible();
        const menu = page.getByRole("button", { name: "Menu", exact: true });
        if (await menu.isVisible()) await menu.click();
        await page.locator(".workspace-account > summary").click();
        await audit.screen("account-menu", { keepScroll: true });
        await page
          .getByRole("button", { name: "Change password", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await audit.screen("change-password", { keepScroll: true });
        await page.keyboard.press("Escape");
        fixture.expire();
        await page
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
        await expect(
          page.getByRole("dialog", { name: "Sign in to continue" }),
        ).toBeVisible();
        await audit.screen("session-recovery", { keepScroll: true });
      } finally {
        await audit.save("authentication");
      }
    });

    test("reseller actions, wizards and delivery signing", async ({
      page,
      baseURL,
    }) => {
      test.setTimeout(120_000);
      const fixture = await prepare(page, baseURL!);
      await page.route(
        (url) => url.pathname === resellerEndpoint + "/" + terms.id,
        (route) => route.fulfill({ json: account }),
      );
      await page.route(
        (url) => url.pathname === resellerEndpoint + "/deliveries/" + noteId,
        (route) => route.fulfill({ json: deliveryNote }),
      );
      await page.route(
        (url) =>
          url.pathname === resellerEndpoint + "/" + terms.id + "/sales-review",
        (route) => route.fulfill({ json: manualSalesReview }),
      );
      const audit = inspector(page, width);
      async function open(path: string, ready: string) {
        await page.goto(
          `/staff/resellers?alignment=${encodeURIComponent(path)}#resellers/${path}`,
          { waitUntil: "domcontentloaded" },
        );
        await expect(page.locator(ready).first()).toBeVisible();
        await loaded(page);
      }
      try {
        await open("", ".resellers-metrics");
        await audit.screen("resellers-with-accounts");
        await page.getByRole("button", { name: "Add reseller" }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await audit.screen("reseller-add-dialog", { keepScroll: true });
        await page.getByRole("combobox", { name: "Tax treatment" }).click();
        await expect(
          page.getByRole("option", { name: "No tax" }),
        ).toBeVisible();
        await audit.screen("reseller-tax-picker", { keepScroll: true });

        await open(terms.id, ".resellers-heading");
        await audit.screen("reseller-detail");
        for (const [path, name] of [
          ["deliver", "reseller-deliver"],
          ["opening", "reseller-opening"],
          ["sales", "reseller-sales"],
          ["payment", "reseller-payment"],
          ["adjust", "reseller-adjustment"],
          ["return", "reseller-return"],
        ]) {
          await open(path + "/" + terms.id, ".resellers-wizard");
          await audit.screen(name);
          if (path === "deliver") {
            await page
              .getByRole("button", { name: "Continue to books", exact: true })
              .click();
            const picker = page.getByRole("combobox", {
              name: "Find or scan a book",
            });
            const product = fixture.products.find(
              (p) =>
                p.active &&
                p.available &&
                p.available > 0 &&
                !p.virtual &&
                !p.ebookOnly &&
                !p.components.length,
            );
            expect(product).toBeTruthy();
            await picker.fill(product!.sku);
            await expect(
              page
                .locator(".resellers-book-picker")
                .getByRole("option")
                .filter({ hasText: product!.sku }),
            ).toBeVisible();
            await audit.screen("reseller-deliver-book-picker", {
              keepScroll: true,
            });
            await picker.press("Enter");
            await audit.screen("reseller-deliver-books");
            await page
              .getByRole("button", { name: "Review delivery", exact: true })
              .click();
            await expect(
              page.getByRole("heading", { name: "Review delivery" }),
            ).toBeVisible();
            await audit.screen("reseller-deliver-review");
          }
          if (path === "sales") {
            await page
              .getByRole("button", { name: "Continue", exact: true })
              .click();
            await expect(
              page.getByRole("button", { name: "Enter by hand" }),
            ).toBeVisible();
            await audit.screen("reseller-sales-documents");
            await page.getByRole("button", { name: "Enter by hand" }).click();
            await expect(
              page.locator(".resellers-review-summary"),
            ).toBeVisible();
            await audit.screen("reseller-sales-books");
          }
        }
        await open("deliveries/" + noteId, ".resellers-note-lines");
        await audit.screen("reseller-delivery-note");
        await page
          .getByRole("button", { name: "Waive signature", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await audit.screen("reseller-waive-signature", { keepScroll: true });
        await page.keyboard.press("Escape");
        await page
          .getByRole("link", { name: "Collect signature", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await audit.screen("reseller-collect-signature", { keepScroll: true });
      } finally {
        await audit.save("resellers");
      }
      expect(fixture.writes).toEqual([]);
    });

    for (const role of ["cashier", "reader"]) {
      test(`${role} destinations`, async ({ page, baseURL }) => {
        await prepare(page, baseURL!, role);
        const audit = inspector(page, width);
        try {
          await page.goto("/staff");
          await expect(page.locator(".staff-home")).toBeVisible();
          const names = (
            await page.locator(".workspace-nav a").allTextContents()
          ).map((name) => name.trim());
          expect(names.length).toBeGreaterThan(1);
          for (const name of names) {
            await section(page, name);
            await loaded(page);
            await audit.screen(
              `${role}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            );
          }
        } finally {
          await audit.save(role);
        }
      });
    }
  });
}
