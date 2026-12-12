import { cartKey, orderHistoryKey } from "./shop-fixture";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

import type { Product } from "../../src/domain/types";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { stabilityOrder } from "./staff-stability-fixtures";
import {
  account,
  deliveryNote,
  manualSalesReview,
  noteId,
  overview,
  readOverview,
  resellerEndpoint,
  resellerPath,
  terms,
} from "./reseller-layout-fixtures";

const captureDirectory = process.env.LOADING_LAYOUT_CAPTURES;
const baseline = process.env.LOADING_LAYOUT_BASELINE === "1";
const staffWidths =
  process.env.LOADING_LAYOUT_WIDE === "1" ? [1920] : [390, 1440];
if (baseline && !captureDirectory) {
  throw new Error("Baseline measurements require a capture directory.");
}
const localEnv = (await readFile(".env", "utf8")).split("\n");
const local = (key: string) =>
  localEnv.find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1);

const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );

async function bounds(target: Locator) {
  return target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x + scrollX,
      y: rect.y + scrollY,
      width: rect.width,
      height: rect.height,
    };
  });
}

type LayoutCase = {
  name: string;
  label: string;
  loaded: string;
  landmarks: string[];
  matches?: [string, string][];
  variable: string;
};

async function measureSwap(
  page: Page,
  scenario: LayoutCase,
  release: () => void,
) {
  const status = page.getByRole("status").filter({
    hasText: new RegExp(
      "^" + scenario.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$",
    ),
  });
  const skeleton = status.locator("..").locator(".ui-loading-reveal");
  await expect(skeleton).toHaveCSS("opacity", "1");
  await page.evaluate(() => document.fonts.ready);
  const matching = scenario.matches ?? [];
  const before = {
    region: await bounds(skeleton),
    landmarks: await Promise.all(
      scenario.landmarks.map((selector) =>
        bounds(page.locator(selector).first()),
      ),
    ),
    matches: await Promise.all(
      matching.map(([selector]) => bounds(skeleton.locator(selector).first())),
    ),
  };
  const viewport = page.viewportSize()!;
  const stem = `${scenario.name}-${viewport.width === 1180 ? "1180x820" : viewport.width}`;
  let captureTop =
    before.region.y < viewport.height / 2 ? 0 : before.region.y - 180;
  let dialogCaptureTop = 0;
  async function capture(phase: "before" | "after") {
    if (!captureDirectory) return;
    const scrollTop = await page.evaluate(() => scrollY);
    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: "instant" }),
      captureTop,
    );
    const dialogBody = page.locator(".staff-modal > section").first();
    const dialogScroll = (await dialogBody.count())
      ? await dialogBody.evaluate((element) => element.scrollTop)
      : undefined;
    if (phase === "before") {
      captureTop = await page.evaluate(() => scrollY);
      if (dialogScroll !== undefined) {
        const visual = await skeleton.elementHandle();
        dialogCaptureTop = await dialogBody.evaluate((element, target) => {
          element.scrollTop +=
            target.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
            120;
          return element.scrollTop;
        }, visual);
        await visual.dispose();
      }
    } else if (dialogScroll !== undefined) {
      await dialogBody.evaluate((element, y) => {
        element.scrollTop = y;
      }, dialogCaptureTop);
    }
    await page.screenshot({ path: `${captureDirectory}/${stem}-${phase}.png` });
    if (dialogScroll !== undefined) {
      await dialogBody.evaluate((element, y) => {
        element.scrollTop = y;
      }, dialogScroll);
    }
    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: "instant" }),
      scrollTop,
    );
    await frames(page);
  }
  if (captureDirectory) await mkdir(captureDirectory, { recursive: true });
  await capture("before");
  const observer = await page.evaluateHandle(() => {
    const shifts: { value: number; nodes: string[] }[] = [];
    type Shift = PerformanceEntry & {
      value: number;
      sources: { node: Node | null }[];
    };
    const collect = (entries: PerformanceEntry[]) => {
      for (const { value, sources } of entries as Shift[]) {
        shifts.push({
          value,
          nodes: sources.map(({ node }) =>
            node instanceof Element
              ? node.id || node.className.toString() || node.tagName
              : "",
          ),
        });
      }
    };
    const observer = new PerformanceObserver((list) =>
      collect(list.getEntries()),
    );
    observer.observe({ type: "layout-shift" });
    return {
      stop: () => {
        collect(observer.takeRecords());
        observer.disconnect();
        return shifts;
      },
    };
  });
  release();
  await expect(skeleton).toHaveCount(0);
  const loaded = page
    .locator(scenario.loaded)
    .and(page.locator(":not(.ui-loading-reveal *)"))
    .filter({ visible: true })
    .first();
  await expect(loaded).toBeVisible();
  await frames(page);
  const shifts = await observer.evaluate((tracker) => tracker.stop());
  const shift = shifts.reduce((sum, entry) => sum + entry.value, 0);
  await observer.dispose();
  const after = {
    region: await bounds(loaded),
    landmarks: await Promise.all(
      scenario.landmarks.map((selector) =>
        bounds(page.locator(selector).first()),
      ),
    ),
    matches: await Promise.all(
      matching.map(([, selector]) => bounds(page.locator(selector).first())),
    ),
  };
  const report = { shift, shifts, variable: scenario.variable, before, after };
  await test.info().attach(stem, {
    body: JSON.stringify(report, null, 2),
    contentType: "application/json",
  });
  if (captureDirectory) {
    await capture("after");
    await writeFile(
      `${captureDirectory}/${stem}.json`,
      JSON.stringify(report, null, 2),
    );
  }
  if (baseline) return;
  expect.soft(shift, `${stem} layout shift`).toBeLessThanOrEqual(0.01);
  for (const [i, selector] of scenario.landmarks.entries()) {
    for (const axis of ["x", "y"] as const)
      expect
        .soft(
          Math.abs(after.landmarks[i][axis] - before.landmarks[i][axis]),
          `${stem} ${selector} ${axis}`,
        )
        .toBeLessThanOrEqual(2);
  }
  for (const [i, [, selector]] of matching.entries()) {
    for (const dimension of ["x", "y", "width", "height"] as const)
      expect
        .soft(
          Math.abs(after.matches[i][dimension] - before.matches[i][dimension]),
          `${stem} ${selector} ${dimension}`,
        )
        .toBeLessThanOrEqual(2);
  }
}

async function staffLogin(page: Page, origin: string) {
  const login = await page.request.post("/api/users/login", {
    headers: { Origin: origin },
    data: {
      email: local("BOOTSTRAP_EMAIL"),
      password: local("BOOTSTRAP_PASSWORD"),
    },
  });
  expect(login.ok()).toBe(true);
  return String((await login.json()).user.id);
}

async function workspace(page: Page, section: string) {
  await expect(page.locator(".workspace-head h1")).toBeVisible();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (
    (await menu.isVisible()) &&
    (await menu.getAttribute("aria-expanded")) === "false"
  )
    await menu.click();
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("link", { name: section, exact: true })
    .click();
}

const bookShareReport = {
  scope: "all",
  privateDetails: true,
  count: 0,
  offset: 0,
  summary: { books: 1246, giveaways: 132, reversed: 2 },
  byBook: [
    {
      productId: "one",
      title: { en: "An Atlas of Ferns" },
      sku: "FERNS-KM",
      quantity: 742,
    },
    {
      productId: "two",
      title: { en: "The Field Guide to Paper Kites" },
      sku: "KITES-KM",
      quantity: 504,
    },
  ],
  byRecipient: [],
  records: [],
};

for (const width of staffWidths) {
  test(`Book Share report loading layout at ${width}`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await staffLogin(page, new URL(baseURL!).origin);
    const gate = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname === "/shop-api/book-share",
      async (route) => {
        await gate.promise;
        await route.fulfill({ json: bookShareReport });
      },
    );
    try {
      await page.goto("/staff");
      await workspace(page, "Book Share");
      await page
        .getByRole("button", { name: "Book Share report", exact: true })
        .click();
      await measureSwap(
        page,
        {
          name: "book-share-report",
          label: "Loading Book Share report…",
          loaded: "[aria-label='Book Share reporting'] .staff-summary",
          landmarks: [
            ".workspace-head h1",
            ".book-share-report-head",
            ".book-share-filters",
            "[aria-label='Book Share reporting'] .staff-list-sort",
            "[aria-label='Book Share reporting'] .book-share-tabs",
          ],
          matches: [
            [
              baseline ? ".ui-skeleton-tiles > div" : ".staff-summary > div",
              ".book-share .staff-summary > div",
            ],
            [
              baseline ? ".ui-skeleton-row[data-head=true]" : "thead tr",
              ".book-share .table-wrap thead tr",
            ],
            [
              baseline ? ".ui-skeleton-row[data-head=false]" : "tbody tr",
              ".book-share .table-wrap tbody tr",
            ],
            [
              baseline
                ? ".ui-skeleton-row:nth-child(3)"
                : "tbody tr:nth-child(2)",
              ".book-share .table-wrap tbody tr:nth-child(2)",
            ],
          ],
          variable:
            "Book totals can add rows or wrap titles. Recipients and giveaway history depend on the result.",
        },
        gate.resolve,
      );
    } finally {
      gate.resolve();
    }
  });
}

type DataCase = LayoutCase & {
  path: string;
  endpoint: string | ((url: URL) => boolean);
  prepare?: (page: Page) => Promise<unknown>;
  open?: (page: Page) => Promise<void>;
  reply?: unknown;
  waitUntil?: "commit";
};

const staffHeading = [".workspace-head"];
const settingsNavigation = [".workspace-head", ".settings-content"];
const staffCases: DataCase[] = [
  {
    name: "customers",
    path: "/staff",
    endpoint: "/shop-api/customers",
    open: (page) => workspace(page, "Customers"),
    label: "Loading customers…",
    loaded: ".customer-directory .table-wrap",
    landmarks: [".workspace-head", ".customer-toolbar"],
    matches: [
      [
        baseline ? ".ui-skeleton-row[data-head=true]" : "thead tr",
        ".customer-directory thead tr",
      ],
      [
        baseline ? ".ui-skeleton-row[data-head=false]" : "tbody tr",
        ".customer-directory tbody tr",
      ],
    ],
    reply: {
      total: 30,
      customers: Array.from({ length: 30 }, (_, i) => ({
        id: `customer-${i}`,
        data: { name: `Fixture customer ${i + 1}`, phone: "+1 202 555 0100" },
        orderCount: 2,
        paidTotal: 500,
      })),
    },
    variable:
      "Page count, organization and contact lines, and longer customer names.",
  },
  {
    name: "staff-analytics",
    path: "/staff/analytics",
    endpoint: "/shop-api/analytics",
    label: "Preparing your shop analytics…",
    loaded: ".analytics-metrics",
    landmarks: [".workspace-head", ".analytics-intro", ".analytics-filters"],
    variable:
      "Report span, activity counts, comparison badges and ranked rows.",
  },
  {
    name: "staff-support-records",
    path: "/staff/support-reports",
    endpoint: "/shop-api/support-finance",
    label: "Loading support records…",
    loaded: ".support-totals",
    landmarks: [".workspace-head", ".support-actions"],
    variable:
      "Historical valuation notes, report rows, and saved monthly reports.",
  },
  {
    name: "staff-pages",
    path: "/staff",
    endpoint: "/shop-api/staff-pages",
    open: (page) => workspace(page, "Pages"),
    label: "Loading pages…",
    loaded: ".staff-page-list",
    landmarks: [".workspace-head", ".staff-pages > .actions"],
    variable: "Page count and whether a published page has a View action.",
  },
  {
    name: "staff-accounts",
    path: "/staff",
    endpoint: "/shop-api/staff-accounts",
    open: (page) => workspace(page, "Staff"),
    label: "Loading staff…",
    loaded: ".staff-accounts .staff-list",
    landmarks: [".workspace-head", ".staff-add"],
    variable:
      "Account count, disabled accounts and actions hidden on the signed-in account.",
  },
  {
    name: "staff-stock",
    path: "/staff",
    endpoint: "/shop-api/stock-movements",
    open: async (page) => {
      const response = await page.request.get("/shop-api/catalog");
      expect(response.ok()).toBe(true);
      const { products }: { products: Product[] } = await response.json();
      const book = products.find(
        (item) => item.managed && (item.available ?? 0) > 0,
      );
      expect(
        book,
        "The browser catalog needs a stocked print book.",
      ).toBeDefined();
      await workspace(page, "Catalog");
      await page
        .getByRole("searchbox", { name: "Search catalog" })
        .fill(book!.sku);
      await page
        .getByRole("button", { name: "Update stock", exact: true })
        .first()
        .click();
    },
    label: "Loading movements…",
    loaded:
      "[aria-label='Stock movements table'], .staff-modal p:text-is('No stock movements recorded yet.')",
    landmarks: [".workspace-head"],
    variable: "Movement count, multi-line reasons, and optional older history.",
  },
  {
    name: "staff-email-delivery",
    path: "/staff/settings#settings/email",
    endpoint: "/shop-api/email-delivery",
    label: "Loading email delivery settings…",
    loaded: ".email-summary",
    landmarks: settingsNavigation,
    variable: "Available providers, local mode, and advanced delivery options.",
  },
  {
    name: "staff-sponsorship-emails",
    path: "/staff/settings#settings/sponsorship-emails",
    endpoint: "/shop-api/sponsorship/emails",
    label: "Loading email defaults…",
    loaded: ".sponsorship-email-selectors",
    landmarks: settingsNavigation,
    variable: "Localized defaults may include longer text and previews.",
  },
  {
    name: "staff-ghost",
    path: "/staff/settings#settings/newsletters",
    endpoint: "/shop-api/ghost",
    label: "Loading Ghost integration…",
    loaded: ".ghost-settings .settings-status",
    landmarks: settingsNavigation,
    variable:
      "Connection state, optional newsletter mapping, and download signups.",
  },
  {
    name: "staff-contests",
    path: "/staff/settings#settings/contests",
    endpoint: "/shop-api/ghost",
    label: "Loading Ghost integration…",
    loaded: ".ghost-settings .settings-status",
    landmarks: settingsNavigation,
    variable: "Connection state, saved contests and alternate landing pages.",
  },
  {
    name: "staff-marketing",
    path: "/staff/settings#settings/advanced",
    endpoint: "/shop-api/marketing",
    open: (page) => page.getByText("Mautic (legacy)", { exact: true }).click(),
    label: "Loading marketing integration…",
    loaded: ".marketing-summary",
    landmarks: settingsNavigation,
    variable: "Connection status, list selection, and retry history.",
  },
  {
    name: "staff-finance-settings",
    path: "/staff/settings#settings/finance",
    endpoint: "/shop-api/support-finance/settings",
    label: "Loading finance settings…",
    loaded: ".settings-pane:not([hidden]) form",
    landmarks: settingsNavigation,
    variable: "Enabled delivery adds the next report month to a paragraph.",
  },
  {
    name: "staff-reseller-settings",
    path: "/staff/settings#settings/resellers",
    endpoint: "/shop-api/resellers/settings",
    label: "Loading reseller settings…",
    loaded: ".settings-pane:not([hidden]) form",
    landmarks: settingsNavigation,
    variable: "The saved toggle value fits the same form.",
  },
  {
    name: "resellers",
    path: "/staff/resellers",
    endpoint: "/shop-api/resellers",
    label: "Loading resellers…",
    loaded: ".resellers [aria-label='Consignment totals']",
    landmarks: staffHeading,
    variable: "Attention groups, account list and row count.",
  },
];

const gateCase = async (page: Page, scenario: DataCase) => {
  page.setDefaultTimeout(12_000);
  const gate = Promise.withResolvers<void>();
  const { endpoint } = scenario;
  const where =
    typeof endpoint === "string"
      ? (url: URL) => url.pathname === endpoint
      : endpoint;
  await scenario.prepare?.(page);
  let intercepted = false;
  await page.route(where, async (route) => {
    intercepted = true;
    await gate.promise;
    if (scenario.reply) await route.fulfill({ json: scenario.reply });
    else await route.continue();
  });
  try {
    await page.goto(scenario.path, {
      waitUntil: scenario.waitUntil ?? "domcontentloaded",
    });
    await scenario.open?.(page);
    await expect
      .poll(() => intercepted, {
        message: "The requested resource reached its gate",
      })
      .toBe(true);
    await measureSwap(page, scenario, gate.resolve);
    if (scenario.name === "staff-support-records") {
      const documentWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(documentWidth).toBe(page.viewportSize()!.width);
    }
  } finally {
    gate.resolve();
  }
};

for (const width of staffWidths) {
  test.describe(`Staff loading geometry at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const scenario of staffCases) {
      test(scenario.name, async ({ page, baseURL }) => {
        await staffLogin(page, new URL(baseURL!).origin);
        await gateCase(page, scenario);
      });
    }
  });
}

const chunkDirectory =
  process.env.LOADING_LAYOUT_CHUNKS ?? ".next/static/chunks";
const js = (url: URL) =>
  url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js");
let lazyChunks: Promise<[string, string][]>;
async function chunkFor(marker: string) {
  lazyChunks ??= readdir(chunkDirectory).then((files) =>
    Promise.all(
      files
        .filter((file) => file.endsWith(".js"))
        .map(async (file): Promise<[string, string]> => [
          file,
          await readFile(`${chunkDirectory}/${file}`, "utf8"),
        ]),
    ),
  );
  const filenames = (await lazyChunks)
    .filter(([, source]) => source.includes(marker))
    .map(([name]) => name);
  expect(filenames, marker).not.toHaveLength(0);
  return (url: URL) =>
    js(url) && filenames.includes(url.pathname.split("/").at(-1)!);
}

const lazyCases = [
  [
    "lazy-analytics",
    "/staff",
    "Analytics",
    "Preparing your shop analytics",
    "Loading Analytics…",
    ".analytics-filters",
  ],
  [
    "lazy-book-share",
    "/staff",
    "Book Share",
    "Draft saved in this browser for your staff account.",
    "Loading Book Share…",
    ".book-share-entry",
  ],
  [
    "lazy-resellers",
    "/staff",
    "Resellers",
    "Try another English or Khmer name.",
    "Loading Resellers…",
    ".resellers-metrics",
  ],
  [
    "lazy-sales",
    "/staff",
    "Sales reports",
    "Try All dates or change the filters to include confirmed or refunded orders.",
    "Loading Reports…",
    ".sales-report-summary",
  ],
  [
    "lazy-support",
    "/staff",
    "Support reports",
    "Loading support records",
    "Loading Support reports…",
    ".support-actions",
  ],
  [
    "lazy-email-settings",
    "/staff/settings#settings/email",
    "",
    "Loading email delivery settings…",
    "Loading Email delivery…",
    ".email-heading",
  ],
  [
    "lazy-sponsor-settings",
    "/staff/settings#settings/sponsorship-emails",
    "",
    "Loading email defaults…",
    "Loading Sponsorship emails…",
    ".sponsorship-email-settings h2",
  ],
  [
    "lazy-ghost-settings",
    "/staff/settings#settings/newsletters",
    "",
    "Loading Ghost integration…",
    "Loading Ghost newsletters & contests…",
    ".ghost-settings h2",
  ],
  [
    "lazy-marketing-settings",
    "/staff/settings#settings/advanced",
    "",
    "Loading marketing integration…",
    "Loading Mautic (legacy)…",
    ".marketing-heading",
  ],
  [
    "lazy-finance-settings",
    "/staff/settings#settings/finance",
    "",
    "Loading finance settings…",
    "Loading Finance reports…",
    ".settings-pane:not([hidden]) h2",
  ],
  [
    "lazy-reseller-settings",
    "/staff/settings#settings/resellers",
    "",
    "Saving reseller settings…",
    "Loading Resellers…",
    ".settings-pane:not([hidden]) h2",
  ],
] as const;

const order = {
  ...stabilityOrder(),
  id: "00000000-0000-4000-8000-000000000789",
};
const checkoutBook = async (page: Page, locale: "en" | "km") => {
  const response = await page.request.get("/shop-api/catalog");
  expect(response.ok()).toBe(true);
  const { products } = await response.json();
  const book = products.find(
    (item: {
      active: boolean;
      price: number;
      available: number;
      ebookOnly?: boolean;
      visible: string[];
    }) =>
      item.active &&
      item.price > 0 &&
      item.available > 0 &&
      !item.ebookOnly &&
      item.visible.includes(locale),
  );
  expect(book).toBeDefined();
  await page.addInitScript(
    ({ value: id, cartKey }) =>
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      ),
    { value: book.id, cartKey },
  );
};

for (const width of staffWidths) {
  test.describe(`Lazy Staff geometry at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const [name, path, section, marker, label, loaded] of lazyCases) {
      test(name, async ({ page, baseURL }) => {
        await staffLogin(page, new URL(baseURL!).origin);
        const endpoint = await chunkFor(marker);
        await gateCase(page, {
          name,
          path,
          endpoint,
          label,
          loaded,
          open: section
            ? (page) => workspace(page, section)
            : name === "lazy-marketing-settings"
              ? (page) =>
                  page.getByText("Mautic (legacy)", { exact: true }).click()
              : undefined,
          landmarks: staffHeading,
          variable:
            "The module can reveal its own data-loading state before the requested data arrives.",
        });
      });
    }
  });

  const locale = width === 390 ? "km" : "en";
  const shopCases: DataCase[] = [
    ...(["cart", "favorites"] as const).map((name) => ({
      name,
      path: `/${locale}/${name}`,
      endpoint: js,
      waitUntil: "commit" as const,
      label: locale === "en" ? "Loading your books…" : "កំពុងផ្ទុកសៀវភៅ…",
      loaded: ".cart-list article",
      landmarks: [".cart-page h1", ".cart-page .selection-help"],
      prepare: (page: Page) => checkoutBook(page, locale),
      variable:
        "Books saved locally, prices, quantities and sponsorship controls.",
    })),
    {
      name: "checkout",
      path: `/${locale}/checkout`,
      endpoint: js,
      waitUntil: "commit",
      label: locale === "en" ? "Loading…" : "កំពុងផ្ទុក…",
      loaded: "#checkout-form",
      landmarks: [],
      prepare: (page) => checkoutBook(page, locale),
      variable:
        "Pickup contact, saved book count, sponsorship, and quote lines.",
    },
    {
      name: "saved-orders",
      path: `/${locale}/orders`,
      endpoint: "/shop-api/orders/" + order.id,
      label: locale === "en" ? "Loading your orders…" : "កំពុងផ្ទុកការបញ្ជាទិញ…",
      loaded: ".your-orders ul",
      landmarks: [".your-orders h1", ".site-footer"],
      reply: order,
      prepare: (page) =>
        page.addInitScript(
          ({ id, reference, locale, orderHistoryKey }) => {
            localStorage.setItem(
              orderHistoryKey,
              JSON.stringify([
                {
                  id,
                  token: "fixture-token",
                  reference,
                  locale,
                  placedAt: "2026-11-19T12:00:00.000Z",
                },
              ]),
            );
          },
          { id: order.id, reference: order.reference, locale, orderHistoryKey },
        ),
      variable:
        "Unavailable records can disappear and orders awaiting bank payment can show a second action.",
    },
    {
      name: "order",
      path: `/${locale}/orders/${order.id}#fixture-token`,
      endpoint: "/shop-api/orders/" + order.id,
      label: locale === "en" ? "Loading your order…" : "កំពុងផ្ទុកព័ត៌មានបញ្ជាទិញ…",
      loaded: ".receipt-heading",
      landmarks: [],
      reply: order,
      variable:
        "Payment and handover notices, line item count, discounts and taxes.",
    },
    {
      name: "newsletter-preferences",
      path: `/${locale}/newsletter-preferences#manage.loading-layout-fixture`,
      endpoint: "/shop-api/newsletter/preferences",
      label: locale === "en" ? "Loading your preferences…" : "កំពុងផ្ទុក…",
      loaded: ".newsletter-preferences form fieldset",
      landmarks: [".newsletter-preferences h1"],
      reply: {
        email: "loading-layout@example.test",
        languages: [locale],
        status: "subscribed",
        suppression: "none",
        version: 1,
      },
      variable:
        "Subscription status text and the optional delivery-suppression notice.",
    },
  ];
  test.describe(`Storefront loading geometry at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const scenario of shopCases)
      test(scenario.name, async ({ page }) => gateCase(page, scenario));
  });

  test(`Staff receipt geometry at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gateCase(page, {
      name: "staff-receipt",
      path: "/staff/receipt/" + order.id,
      endpoint: "/shop-api/staff-receipt/" + order.id,
      label: "Loading receipt…",
      loaded: ".sales-receipt",
      landmarks: [".receipt-page-actions"],
      reply: order,
      variable:
        "Bilingual store identity, customer details, order lines and payment breakdown.",
    });
  });
}

const resellerCases: DataCase[] = [
  {
    name: "reseller-delivery-note",
    path: resellerPath + "deliveries/" + noteId,
    endpoint: resellerEndpoint + "/deliveries/" + noteId,
    reply: deliveryNote,
    label: "Loading delivery note…",
    loaded: ".resellers-note-lines",
    landmarks: [".workspace-head", ".resellers-back"],
    variable:
      "Delivery lines, recipient contact details, document and signature state.",
  },
  {
    name: "reseller-delivery-terms",
    path: resellerPath + "deliver/" + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id,
    reply: account,
    label: "Loading reseller terms…",
    loaded: ".resellers-book-fields",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    prepare: readOverview,
    open: (page) =>
      page
        .getByRole("button", { name: "Continue to books", exact: true })
        .click(),
    variable:
      "Tax and discount terms, and the books retained in a saved draft.",
  },
  {
    name: "reseller-manual-sales",
    path: resellerPath + "sales/" + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id + "/sales-review",
    label: "Loading books for manual entry…",
    loaded: ".resellers-review-summary",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    prepare: async (page) => {
      await readOverview(page);
      await page.route(
        (url) => url.pathname === resellerEndpoint + "/" + terms.id,
        (route) => route.fulfill({ json: account }),
      );
    },
    open: async (page) => {
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page
        .getByRole("button", { name: "Enter by hand", exact: true })
        .click();
    },
    reply: manualSalesReview,
    variable:
      "Books eligible for the chosen dates, rows and differences from uploaded figures.",
  },
  {
    name: "reseller-detail",
    path: resellerPath + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id,
    reply: account,
    label: "Loading reseller…",
    loaded: ".resellers-heading",
    landmarks: [".workspace-head", ".resellers-back"],
    variable:
      "Bilingual name, contact fields, holdings, transactions and activity.",
  },
  {
    name: "reseller-account",
    path: resellerPath + "payment/" + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id,
    reply: account,
    label: "Loading reseller account…",
    loaded: ".resellers-workflow-facts",
    landmarks: [
      ".workspace-head",
      ".resellers-wizard h2",
      ".resellers-wizard .resellers-actions",
    ],
    prepare: readOverview,
    variable: "Account balance and optional saved payment evidence.",
  },
  {
    name: "reseller-adjustment",
    path: resellerPath + "adjust/" + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id,
    reply: account,
    label: "Loading reseller account…",
    loaded: ".resellers-wizard .resellers-form",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    prepare: readOverview,
    variable: "Account holdings and inputs for the selected adjustment kind.",
  },
  {
    name: "reseller-return",
    path: resellerPath + "return/" + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id,
    reply: account,
    label: "Loading reseller account…",
    loaded: ".resellers-wizard .resellers-form",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    prepare: readOverview,
    variable: "Holdings and selected return lines.",
  },
  {
    name: "reseller-sale-choice",
    path: resellerPath + "sales/" + terms.id,
    endpoint: resellerEndpoint,
    reply: overview,
    label: "Loading resellers…",
    loaded: ".resellers-wizard [role=combobox]",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    variable: "Reseller choices and document-read availability.",
  },
  {
    name: "reseller-choice",
    path: resellerPath + "deliver/" + terms.id,
    endpoint: resellerEndpoint,
    reply: overview,
    label: "Loading resellers…",
    loaded: ".resellers-wizard [role=combobox]",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    variable: "Available resellers and a possible saved draft.",
  },
  {
    name: "reseller-opening",
    path: resellerPath + "opening/" + terms.id,
    endpoint: resellerEndpoint,
    reply: overview,
    label: "Loading resellers…",
    loaded: ".resellers-wizard [role=combobox]",
    landmarks: [".workspace-head", ".resellers-wizard h2"],
    variable: "Available resellers and a possible saved opening-balance draft.",
  },
  {
    name: "reseller-sheet-formats",
    path: resellerPath + terms.id,
    endpoint: resellerEndpoint + "/" + terms.id + "/import-profiles",
    label: "Loading sheet formats…",
    loaded: ".resellers-panel p:text-matches('format', 'i')",
    landmarks: [".workspace-head", ".resellers-heading"],
    prepare: (page) =>
      page.route(
        (url) => url.pathname === resellerEndpoint + "/" + terms.id,
        (route) => route.fulfill({ json: account }),
      ),
    reply: { profiles: [] },
    variable: "Number of saved formats, mode, version, and optional actions.",
  },
];

const initialTaskData = {
  actor: { id: "layout-manager", role: "manager", name: "Layout manager" },
  products: [],
  orders: [],
  stock: [],
  sessions: [],
  jobs: [],
  worklist: [],
  sponsorshipOrders: [],
  refunds: [],
  taskCounts: {
    process: 2,
    pickup: 2,
    unpaidPickup: 2,
    ship: 2,
    payment: 2,
    delivery: 2,
    exceptions: 2,
  },
};
const queueOrders = [
  order,
  { ...order, id: order.id + "-2", reference: order.reference + "-2" },
];

for (const width of staffWidths) {
  test.describe(`Reseller geometry at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const scenario of resellerCases)
      test(scenario.name, async ({ page, baseURL }) => {
        await staffLogin(page, new URL(baseURL!).origin);
        await gateCase(page, scenario);
      });

    test("reseller-recorded-balance", async ({ page, baseURL }) => {
      await staffLogin(page, new URL(baseURL!).origin);
      const detailPath = `${resellerEndpoint}/${terms.id}`;
      let recorded = false;
      await gateCase(page, {
        name: "reseller-recorded-balance",
        path: resellerPath + "payment/" + terms.id,
        endpoint: (url) => recorded && url.pathname === detailPath,
        label: "Loading new balance…",
        loaded: ".resellers-wizard > p:has(> strong)",
        landmarks: [
          ".resellers-wizard h2",
          ".resellers-wizard .resellers-actions",
        ],
        reply: { ...account, account: { ...account.account, balance: 0 } },
        prepare: async (page) => {
          await readOverview(page);
          await page.route(
            (url) => url.pathname === detailPath,
            (route) => route.fulfill({ json: account }),
          );
          await page.route(
            (url) => url.pathname === resellerEndpoint + "/payments",
            (route) => {
              recorded = true;
              return route.fulfill({
                json: {
                  id: noteId,
                  resellerId: terms.id,
                  reference: "PAY-001",
                },
              });
            },
          );
        },
        open: async (page) => {
          await page
            .getByRole("textbox", { name: "Amount received (USD)" })
            .fill("40.00");
          await page
            .getByRole("button", { name: "Record payment", exact: true })
            .click();
        },
        variable:
          "The amount and whether the resulting balance is due, settled or in credit.",
      });
    });
  });

  test(`Guided order queue loading layout at ${width}`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const id = await staffLogin(page, new URL(baseURL!).origin);
    const staff = {
      ...initialTaskData,
      actor: { ...initialTaskData.actor, id },
    };
    await page.route(
      (url) => url.pathname === "/shop-api/staff",
      (route) => route.fulfill({ json: staff }),
    );
    await gateCase(page, {
      name: "guided-queue",
      path: "/staff",
      endpoint: (url) =>
        url.pathname === "/shop-api/staff" &&
        url.searchParams.get("queue") === "process",
      label: "Loading existing orders…",
      loaded: ".guided-order-list .guided-order-card",
      landmarks: [
        ".workspace-head",
        ".guided-orders > .home-section-heading",
        ".guided-order-search",
      ],
      open: (page) =>
        page.getByRole("button", { name: /Process existing orders/ }).click(),
      reply: {
        ...staff,
        orders: queueOrders,
        orderSummary: { count: 2, net: 2800, tax: 0 },
      },
      variable:
        "The number of orders and book lines, available actions, and pagination.",
    });
  });

  test(`Sales report data layout at ${width}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    const id = await staffLogin(page, new URL(baseURL!).origin);
    const staff = {
      ...initialTaskData,
      actor: { ...initialTaskData.actor, id },
    };
    let pending = false;
    await page.route(
      (url) => url.pathname === "/shop-api/staff" && !pending,
      (route) => route.fulfill({ json: staff }),
    );
    await gateCase(page, {
      name: "staff-sales",
      path: "/staff",
      endpoint: (url) => url.pathname === "/shop-api/staff" && pending,
      label: "Loading sales for the selected filters…",
      loaded: ".sales-report-summary",
      landmarks: [
        ".workspace-head",
        ".staff-filters",
        ".staff-sales-report > p",
      ],
      open: async (page) => {
        await workspace(page, "Sales reports");
        await expect(page.locator(".sales-report-summary")).toBeVisible();
        pending = true;
        await page
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
      },
      reply: {
        ...staff,
        orderSummary: { count: 100, net: 20000, tax: 0 },
        paymentTotals: [
          { method: "payway", count: 80, net: 15000 },
          { method: "person", count: 20, net: 5000 },
        ],
      },
      variable:
        "Payment chart and method rows, empty results, and the current tax note.",
    });
  });
}

test.describe("Till geometry at 1180×820", () => {
  test.use({ viewport: { width: 1180, height: 820 } });

  test.describe("unprepared shell", () => {
    test.use({ serviceWorkers: "block" });
    test("boot shell", async ({ page }) => {
      await gateCase(page, {
        name: "pos-boot",
        path: "/pos/index.html",
        endpoint: (url) =>
          url.pathname.startsWith("/pos/assets/app.") &&
          url.pathname.endsWith(".js"),
        waitUntil: "commit",
        label: "Opening saved POS…",
        loaded: ".setup",
        landmarks: [],
        variable:
          "The saved shell decides whether setup, a saved sale, or orders open.",
      });
    });

    test("sign-in check", async ({ page }) => {
      await gateCase(page, {
        name: "pos-sign-in",
        path: "/pos/index.html",
        endpoint: "/api/users/me",
        label: "Checking your sign-in…",
        loaded: ".setup form",
        landmarks: [".setup > h2"],
        variable: "Signed-in controls and the unsigned sign-in form differ.",
      });
    });
  });

  test("existing orders", async ({ page, baseURL }) => {
    const staffId = await staffLogin(page, new URL(baseURL!).origin);
    const deviceId = crypto.randomUUID();
    await page.route("**/shop-api/pos/enroll", (route) =>
      route.fulfill({ json: { deviceId } }),
    );
    await page.route("**/shop-api/pos/catalog?*", (route) =>
      route.fulfill({
        json: {
          id: crypto.randomUUID(),
          deviceId,
          products: [],
          policy: {
            tillManagementEnabled: false,
            staffId,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            rate: 4200,
            version: "layout-fixture",
            canDiscount: false,
            cashierDiscountsEnabled: false,
            receipt: originalReceiptIdentity,
          },
          session: null,
        },
      }),
    );
    await gateCase(page, {
      name: "pos-orders",
      path: "/pos/index.html",
      endpoint: "/shop-api/pos/orders",
      open: async (page) => {
        await page
          .getByRole("button", { name: "Prepare this POS", exact: true })
          .click();
        await expect(
          page.getByLabel("Scan barcode or search books"),
        ).toBeEnabled({ timeout: 25_000 });
        await page
          .locator(".rail")
          .getByRole("button", { name: "Orders", exact: true })
          .click();
      },
      label: "Checking current orders…",
      loaded: ".pos-orders .guided-order-card",
      landmarks: [".pos-orders-heading", ".guided-order-search"],
      reply: {
        ...initialTaskData,
        orders: queueOrders,
        counts: initialTaskData.taskCounts,
        total: 2,
        offset: 0,
        policy: { rate: 4200, tillManagementEnabled: false },
      },
      variable:
        "Order counts in task controls, orders and books, and pagination.",
    });
  });
});

const resellerModules = [
  {
    name: "lazy-reseller-delivery",
    path: resellerPath + "deliver/" + terms.id,
    marker: "Pick a delivery date on or before today",
    label: "Loading Delivery wizard…",
    loaded: ".resellers-wizard",
  },
  {
    name: "lazy-reseller-note",
    path: resellerPath + "deliveries/" + noteId,
    marker: "Waive signature",
    label: "Loading Delivery note…",
    loaded: ".resellers-note-lines",
  },
  {
    name: "lazy-reseller-sales",
    path: resellerPath + "sales/" + terms.id,
    marker:
      "I understand the amount due will be added to the reseller’s balance.",
    label: "Loading Sales wizard…",
    loaded: ".resellers-wizard",
  },
  {
    name: "lazy-reseller-account",
    path: resellerPath + "payment/" + terms.id,
    marker: "Enter an amount greater than zero and a valid date received.",
    label: "Loading Reseller form…",
    loaded: ".resellers-wizard",
  },
];

for (const width of staffWidths) {
  test.describe(`Reseller lazy sections at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const scenario of resellerModules) {
      test(scenario.name, async ({ page, baseURL }) => {
        await staffLogin(page, new URL(baseURL!).origin);
        await gateCase(page, {
          ...scenario,
          endpoint: await chunkFor(scenario.marker),
          prepare: async (page) => {
            await readOverview(page);
            await page.route(
              (url) => url.pathname === resellerEndpoint + "/" + terms.id,
              (route) => route.fulfill({ json: account }),
            );
            await page.route(
              (url) =>
                url.pathname === resellerEndpoint + "/deliveries/" + noteId,
              (route) => route.fulfill({ json: deliveryNote }),
            );
          },
          landmarks: staffHeading,
          variable:
            "Wizard mode, local draft, live lookup, and the number of lines in a delivery or account.",
        });
      });
    }
  });

  test(`Sponsorship email status layout at ${width}`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const id = await staffLogin(page, new URL(baseURL!).origin);
    const request = {
      ...order,
      payment: "unpaid",
      sponsorship: {
        status: "pending",
        version: 1,
        requestedAt: order.created_at,
        lines: [
          {
            productId: order.quote.lines[0].productId,
            regularUnit: 350,
            requestedUnit: 100,
            reason: "Donated to a reading group",
            soughtElsewhere: false,
          },
        ],
        regularQuote: order.quote,
        requestedQuote: order.quote,
      },
    };
    const staff = {
      ...initialTaskData,
      actor: { ...initialTaskData.actor, id },
      sponsorshipOrders: [request],
    };
    await page.route(
      (url) => url.pathname === "/shop-api/staff",
      (route) => route.fulfill({ json: staff }),
    );
    await gateCase(page, {
      name: "sponsorship-email-status",
      path: "/staff",
      endpoint: "/shop-api/sponsorship/communication",
      label: "Loading email status…",
      loaded: ".sponsorship-email-activity",
      landmarks: [".workspace-head", ".sponsorship-communication > h3"],
      open: async (page) => {
        await workspace(page, "Sponsorship");
        await page
          .getByRole("button", { name: "Review sponsorship", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Decline sponsorship", exact: true })
          .click();
        await page.getByText("Email delivery details", { exact: true }).click();
      },
      reply: {
        recipient: "reader@example.test",
        validEmail: true,
        locale: "en",
        paused: false,
        local: true,
        messages: [
          {
            id: "one",
            stage: "offer",
            state: "pending",
            tries: 0,
            createdAt: order.created_at,
          },
        ],
      },
      variable: "Email validity, delivery status, and the number of messages.",
    });
  });
}
