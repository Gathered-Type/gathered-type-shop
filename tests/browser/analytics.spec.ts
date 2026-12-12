import brand from "../../src/domain/brand.json" with { type: "json" };
import { brandFilename } from "../../src/domain/brand-filename";
import { browserOrigin } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { rememberDownloadSignup } from "./download-access";
import { readFile, mkdir } from "node:fs/promises";
import { Pool } from "pg";
import { product } from "../app/fixtures";
import {
  businessDay,
  defaultAnalyticsFilters,
  shiftDay,
  monthRanges,
  lastTwelveMonths,
  monthlyTotals,
  handoverKinds,
  type AnalyticsMonth,
  type AnalyticsReport,
} from "../../src/domain/analytics";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    }),
);
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };
const ua =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
await mkdir(".impeccable/review/analytics", { recursive: true });
async function login(r: APIRequestContext) {
  expect(
    (
      await r.post("/api/users/login", {
        headers,
        data: {
          email: process.env.BOOTSTRAP_EMAIL || env.BOOTSTRAP_EMAIL,
          password: process.env.BOOTSTRAP_PASSWORD || env.BOOTSTRAP_PASSWORD,
        },
      })
    ).ok(),
  ).toBe(true);
}
async function report(
  r: APIRequestContext,
  query = "",
): Promise<AnalyticsReport> {
  const response = await r.get(
    "/shop-api/analytics" + (query ? "?" + query : ""),
    { headers },
  );
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function expectRecordedAnalytics(
  r: APIRequestContext,
  productId: string,
  orderId: string,
) {
  const databaseUrl = new URL(process.env.DATABASE_URL || env.DATABASE_URL);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(databaseUrl.hostname))
    throw Error("The analytics fixture requires a local PostgreSQL database");
  const pool = new Pool({ connectionString: databaseUrl.href, max: 1 });
  try {
    await expect
      .poll(async () => {
        const { rows } = await pool.query<{ event: string }>(
          `SELECT e.kind || ':' || e.page AS event
           FROM shop.analytics_order_links l
           JOIN shop.analytics_events e ON e.visit_id=l.visit_id
           WHERE l.order_id=$1 ORDER BY event`,
          [orderId],
        );
        return rows.map(({ event }) => event);
      })
      .toEqual([
        "checkout_start:checkout",
        "download:product",
        "page_view:checkout",
        "page_view:product",
        "selection_add:product",
      ]);
    // Only move this test book's download to a day outside existing traffic.
    // The report still reads the real click and applies its normal top-ten limit.
    const fixture = await pool.query<{
      id: string;
      day: string;
      originalTime: string;
    }>(
      `WITH target AS (
         SELECT LEAST(
           date '2000-01-01',
           min((created_at AT TIME ZONE $2)::date)
         ) - 1 AS day FROM shop.analytics_events
       ), downloads AS (
         SELECT id, created_at::text AS original_time
         FROM shop.analytics_events
         WHERE product_id=$1 AND resource_id='sample' AND kind='download'
       )
       UPDATE shop.analytics_events e
       SET created_at=target.day::timestamp AT TIME ZONE $2
       FROM target, downloads WHERE e.id=downloads.id
       RETURNING e.id, target.day::text AS day, downloads.original_time AS "originalTime"`,
      [productId, brand.operations.timeZone],
    );
    try {
      expect(fixture.rows).toHaveLength(1);
      const [{ day }] = fixture.rows;
      expect((await report(r, `from=${day}&to=${day}`)).resources).toEqual([
        expect.objectContaining({ productId, resourceId: "sample", count: 1 }),
      ]);
    } finally {
      await pool.query(
        `UPDATE shop.analytics_events e SET created_at=original.time
         FROM unnest($1::uuid[], $2::timestamptz[]) AS original(id,time)
         WHERE e.id=original.id`,
        [
          fixture.rows.map((row) => row.id),
          fixture.rows.map((row) => row.originalTime),
        ],
      );
    }
  } finally {
    await pool.end();
  }
}
async function op(r: APIRequestContext, op: string, data: unknown) {
  const response = await r.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function book(r: APIRequestContext) {
  const id = crypto.randomUUID(),
    sku = "BETA-ANALYTICS-" + id;
  const p = product({
    id,
    sku,
    barcodes: [sku],
    title: { en: "Analytics test book " + id.slice(0, 8), km: "សៀវភៅសាកល្បង" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    bookLanguage: "km",
    resources: [
      {
        id: "sample",
        url: "/legacy-media/analytics-test.pdf",
        format: "pdf",
        kind: "sample",
        language: "km",
        shops: ["en", "km"],
      },
    ],
  });
  await op(r, "product", {
    product: p,
    create: true,
    initialStock: 20,
    stockReason: "Synthetic analytics fixture",
  });
  return p;
}
async function archive(r: APIRequestContext, id: string) {
  const state = await (await r.get("/shop-api/staff", { headers })).json();
  await op(r, "product", {
    product: { ...state.products.find((p: any) => p.id === id), active: false },
  });
}
function handoverFixture(monthly: AnalyticsMonth[]) {
  const entries = monthly.flatMap((month) =>
    handoverKinds.map((kind) => {
      const part = (n: number) =>
        kind === "unrecorded"
          ? 0
          : kind === "pos"
            ? n - 2 * Math.floor(n / 4)
            : Math.floor(n / 4);
      return {
        ...month,
        kind,
        units: part(month.units),
        returned: part(month.returned),
        orders: part(month.orders),
        bookSales: part(month.bookSales),
        shipping: part(month.shipping),
        gross: part(month.gross),
        refunded: part(month.refunded),
        net: part(month.gross) - part(month.refunded),
      };
    }),
  );
  return {
    handover: handoverKinds.map((kind) => ({
      kind,
      ...monthlyTotals(entries.filter((r) => r.kind === kind)),
    })),
    handoverMonthly: monthly.map(({ month, from, to }) => ({
      month,
      from,
      to,
      delivery: entries.find((r) => r.month === month && r.kind === "delivery")!
        .orders,
      pickup: entries.find((r) => r.month === month && r.kind === "pickup")!
        .orders,
      pos: entries.find((r) => r.month === month && r.kind === "pos")!.orders,
      unrecorded: 0,
    })),
  };
}
function sample(base: AnalyticsReport): AnalyticsReport {
  const filters = defaultAnalyticsFilters(),
    series = Array.from({ length: 30 }, (_, i) => ({
      day: shiftDay(filters.from, i),
      net: Math.round((140 + Math.sin(i * 0.55) * 65 + i * 4) * 100),
      orders: 8 + (i % 7),
      visits: 120 + i * 7 + (i % 4) * 13,
      pageViews: 250 + i * 9,
      downloads: 24 + (i % 11),
      newCustomers: 2 + (i % 4),
    }));
  for (let i = 0; i < 9; i++) series[i].newCustomers++;
  const old = series.map((r, i) => ({
    ...r,
    day: shiftDay(filters.from, i - 30),
    net: Math.round(r.net * 0.73),
    visits: Math.round(r.visits * 0.8),
  }));
  const current = {
    ...base.current,
    visits: series.reduce((s, r) => s + r.visits, 0),
    pageViews: series.reduce((s, r) => s + r.pageViews, 0),
    downloads: series.reduce((s, r) => s + r.downloads, 0),
    paidOrders: series.reduce((s, r) => s + r.orders, 0),
    gross: series.reduce((s, r) => s + r.net, 0) + 12400,
    refunded: 12400,
    net: series.reduce((s, r) => s + r.net, 0),
    tax: 44500,
    customers: 184,
    newCustomers: 112,
    returningCustomers: 72,
    guestOrders: 14,
    units: 638,
    averageOrder: Math.round(
      series.reduce((s, r) => s + r.net, 0) /
        series.reduce((s, r) => s + r.orders, 0),
    ),
  };
  const monthly = monthRanges(filters.from, filters.to).map(
    (range, i, ranges) => {
      const part = (n: number) =>
        ranges.length === 1
          ? n
          : i === 0
            ? Math.floor(n / 4)
            : n - Math.floor(n / 4);
      return {
        ...range,
        units: part(current.units),
        returned: 0,
        bookSales: part(current.gross),
        shipping: 0,
        gross: part(current.gross),
        refunded: part(current.refunded),
        net: part(current.gross) - part(current.refunded),
        tax: part(current.tax),
        orders: part(current.paidOrders),
      };
    },
  );
  return {
    ...base,
    filters,
    current,
    previous: {
      ...current,
      net: old.reduce((s, r) => s + r.net, 0),
      visits: old.reduce((s, r) => s + r.visits, 0),
      customers: 146,
      newCustomers: 80,
      returningCustomers: 66,
      downloads: 632,
    },
    series,
    comparisonSeries: old,
    monthly,
    bookShare: {
      records: 1,
      copies: 11,
      recordsWithUnknownCopies: 0,
      recordsWithUnknownValue: 0,
      values: [{ currency: "USD", amount: 1200 }],
    },
    copyMonths: monthly.map(({ month, from, to, units }, index) => ({
      month,
      from,
      to,
      paidCopies: units,
      historicalCopies: 0,
      bookShareCopies: index === 0 ? 11 : 0,
      unknownHistoricalCopies: false,
      unknownBookShareCopies: false,
    })),
    ...handoverFixture(monthly),
    comparison: { from: old[0].day, to: old.at(-1)!.day },
    sources: [
      { name: "direct", count: Math.round(current.visits * 0.34) },
      { name: "search", count: Math.round(current.visits * 0.3) },
      { name: "social", count: Math.round(current.visits * 0.24) },
      {
        name: "referral",
        count:
          current.visits -
          Math.round(current.visits * 0.34) -
          Math.round(current.visits * 0.3) -
          Math.round(current.visits * 0.24),
      },
    ],
    devices: [
      { name: "mobile", count: Math.round(current.visits * 0.7) },
      { name: "desktop", count: Math.round(current.visits * 0.2) },
      {
        name: "tablet",
        count:
          current.visits -
          Math.round(current.visits * 0.7) -
          Math.round(current.visits * 0.2),
      },
    ],
    channels: [
      { name: "web", count: 141, net: Math.round(current.net * 0.4) },
      {
        name: "pos",
        count: current.paidOrders - 141,
        net: current.net - Math.round(current.net * 0.4),
      },
    ],
    languages: [
      {
        name: "km",
        count: Math.round(current.paidOrders * 0.7),
        net: Math.round(current.net * 0.7),
      },
      {
        name: "en",
        count: current.paidOrders - Math.round(current.paidOrders * 0.7),
        net: current.net - Math.round(current.net * 0.7),
      },
    ],
    products: [
      {
        rowKey: "product:sample",
        id: "sample",
        sku: "SAMPLE-BOOK",
        title: "Sample Guide to Painted Marbles · សៀវភៅគំរូអំពីថ្មពណ៌",
        units: 77,
        paidCopies: 77,
        historicalCopies: 0,
        bookShareCopies: 11,
        unknownHistoricalCopies: false,
        unknownBookShareCopies: false,
        sales: 26950,
        returned: 2,
        views: 420,
        downloads: 96,
      },
    ],
    resources: [
      {
        productId: "sample",
        resourceId: "pdf",
        title: "Sample Guide to Painted Marbles",
        format: "pdf",
        kind: "sample",
        language: "km",
        count: 96,
        visits: 72,
      },
      {
        productId: "other",
        resourceId: "audio",
        title: "Sample Guide to Button Collections",
        format: "audio",
        kind: "full",
        language: "en",
        count: 63,
        visits: 48,
      },
    ],
    funnel: [
      { name: "Visits", count: current.visits },
      { name: "Viewed a book", count: 3100 },
      { name: "Saved books", count: 620 },
      { name: "Reached checkout", count: 380 },
      { name: "Paid online", count: 124 },
    ],
    coverage: { live: 7, attributedOrders: 124, webPaidOrders: 141 },
  };
}
test("anonymous storefront visits, selection, downloads and order attribution collect once without private URLs", async ({
  browser,
  request,
}) => {
  await login(request);
  const p = await book(request),
    today = businessDay();
  const baseline = await report(request, `from=${today}&to=${today}`);
  const context = await browser.newContext({
    baseURL,
    userAgent: ua,
  });
  await rememberDownloadSignup(context);
  await context.addInitScript(() => {
    if (location.pathname !== "/en/checkout") return;
    // Make the normal upload stall and model a browser that skips its unload
    // callbacks, so the shop's own navigation must hand off the pending events.
    document.addEventListener(
      "visibilitychange",
      (event) => event.stopImmediatePropagation(),
      true,
    );
    window.addEventListener(
      "pagehide",
      (event) => event.stopImmediatePropagation(),
      true,
    );
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) =>
      input === "/analytics-api/events"
        ? new Promise(() => {})
        : fetch(input, init);
  });
  const page = await context.newPage();
  const bodies: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/analytics-api/events"))
      bodies.push(r.postData() || "");
  });
  let orderId = "";
  try {
    await page.goto(`/en/product/${p.slug.en}`);
    await expect(
      page.getByRole("heading", { name: p.title.en, exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (await report(request, `from=${today}&to=${today}`)).current.visits,
      )
      .toBeGreaterThan(baseline.current.visits);
    const popup = page.waitForEvent("popup");
    await page.locator(".book-resources a").click();
    await (await popup).close();
    await expect
      .poll(
        async () =>
          (await report(request, `from=${today}&to=${today}`)).current
            .downloads,
      )
      .toBe(baseline.current.downloads + 1);
    await page
      .locator(".product-form")
      .getByRole("button", { name: /favorite|cart/i })
      .first()
      .click();
    await page.getByRole("button", { name: "Buy now", exact: true }).click();
    await page
      .getByLabel("Your name", { exact: true })
      .fill("Private analytics checkout");
    await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
    await page.getByRole("radio", { name: /Pay in person/ }).check();
    await page
      .getByRole("button", { name: "Place order", exact: true })
      .click();
    await expect(page.getByText("Not paid yet", { exact: true })).toBeVisible();
    orderId = /\/orders\/([^#]+)/.exec(page.url())![1];
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) {
      expect(b).not.toContain("Private analytics checkout");
      expect(b).not.toContain("+12025550100");
      expect(b).not.toContain("/orders/");
      expect(b).not.toContain("http:");
    }
    // Attribution is post-response and independent of the order's payment state.
    await expect
      .poll(
        async () =>
          (await report(request, `from=${today}&to=${today}`)).funnel.find(
            (s) => s.name === "Reached checkout",
          )!.count,
      )
      .toBeGreaterThan(0);
    await expectRecordedAnalytics(request, p.id, orderId);
  } finally {
    await context.close();
    if (orderId) await op(request, "cancel", { orderId });
    await archive(request, p.id);
  }
});
test("privacy preferences and browser signals stop collection while a tracking outage never blocks checkout", async ({
  browser,
  request,
}) => {
  await login(request);
  const p = await book(request);
  const context = await browser.newContext({
    baseURL,
    userAgent: ua,
  });
  const page = await context.newPage();
  let orderId = "";
  try {
    await page.goto("/en/analytics-preferences");
    await page.getByLabel("Allow shop analytics").uncheck();
    await expect(page.getByRole("status")).toContainText("disabled");
    let calls = 0;
    page.on("request", (r) => {
      if (r.url().includes("/analytics-api/events")) calls++;
    });
    await page.goto(`/en/product/${p.slug.en}`);
    await page.getByRole("button", { name: "Buy now", exact: true }).click();
    await page.waitForTimeout(350);
    expect(calls).toBe(0);
    await page.goto("/en/analytics-preferences");
    await page.getByLabel("Allow shop analytics").check();
    await page.route("**/analytics-api/events", (r) => r.abort());
    await page.goto(`/en/product/${p.slug.en}`);
    await page.getByRole("button", { name: "Buy now", exact: true }).click();
    await page
      .getByLabel("Your name", { exact: true })
      .fill("Analytics outage checkout");
    await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
    await page.getByRole("radio", { name: /Pay in person/ }).check();
    await page
      .getByRole("button", { name: "Place order", exact: true })
      .click();
    await expect(page.getByText("Not paid yet", { exact: true })).toBeVisible();
    orderId = /\/orders\/([^#]+)/.exec(page.url())![1];
    const denied = await context.request.post("/analytics-api/events", {
      headers: { ...headers, DNT: "1", "User-Agent": ua },
      data: {
        events: [
          {
            id: crypto.randomUUID(),
            visitId: crypto.randomUUID(),
            locale: "en",
            source: "direct",
            device: "desktop",
            kind: "page_view",
            page: "home",
          },
        ],
      },
    });
    expect((await denied.json()).ignored).toBe(true);
    const cross = await context.request.post("/analytics-api/events", {
      headers: { Origin: "https://other.example.test" },
      data: { events: [] },
    });
    expect(cross.status()).toBe(403);
  } finally {
    await context.close();
    if (orderId) await op(request, "cancel", { orderId });
    await archive(request, p.id);
  }
});
test("staff analytics charts, exact data, filters, export and errors work on desktop and mobile", async ({
  page,
}) => {
  await login(page.request);
  const fixture = sample(await report(page.request));
  let fail = true;
  let failFilter = false;
  let tinyAxis = false;
  await page.route("**/shop-api/analytics?*", async (r) => {
    if (fail || failFilter) {
      await r.fulfill({
        status: 503,
        json: { error: "Analytics temporarily unavailable" },
      });
    } else {
      const d = structuredClone(fixture);
      d.filters = {
        ...d.filters,
        ...Object.fromEntries(new URL(r.request().url()).searchParams),
      };
      if (d.filters.locale === "km") {
        const includesHistory = d.filters.history === "include";
        d.bookShare = {
          records: includesHistory ? 1 : 0,
          copies: 0,
          recordsWithUnknownCopies: includesHistory ? 1 : 0,
          recordsWithUnknownValue: includesHistory ? 1 : 0,
          values: [],
        };
        d.copyMonths = d.copyMonths.map((month, index) => ({
          ...month,
          bookShareCopies: 0,
          unknownBookShareCopies: includesHistory && index === 0,
        }));
      }
      if (tinyAxis) {
        d.series = d.series.map((row, i) => ({
          ...row,
          net: 12 + (i % 5) * 20,
        }));
        d.comparisonSeries = d.comparisonSeries.map((row, i) => ({
          ...row,
          net: 8 + (i % 5) * 14,
        }));
        d.current.net = d.series.reduce((sum, row) => sum + row.net, 0);
        d.previous.net = d.comparisonSeries.reduce(
          (sum, row) => sum + row.net,
          0,
        );
        d.current.gross = d.current.net + d.current.refunded;
        d.current.averageOrder = Math.round(
          d.current.net / d.current.paidOrders,
        );
        d.channels[0].net = Math.round(d.current.net * 0.4);
        d.channels[1].net = d.current.net - d.channels[0].net;
        d.languages[0].net = Math.round(d.current.net * 0.7);
        d.languages[1].net = d.current.net - d.languages[0].net;
      }
      await r.fulfill({ json: d });
    }
  });
  await page.goto("/staff/analytics");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Analytics temporarily unavailable" }),
  ).toBeVisible();
  fail = false;
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(
    page.getByText("Net sales over time", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Copies by title table" })
      .getByRole("row")
      .nth(1),
  ).toContainText("SAMPLE-BOOK");
  await expect(
    page
      .getByRole("region", {
        name: "Paid and Book Share copies by month table",
      })
      .getByRole("cell", { name: "11", exact: true }),
  ).toBeVisible();
  const bookShare = page.getByRole("region", {
    name: "Book Share",
    exact: true,
  });
  await expect(
    bookShare.getByText(/11 recorded copies distributed/),
  ).toBeVisible();
  await expect(
    bookShare.getByText(/Recorded distribution value \$12\.00/),
  ).toBeVisible();
  const bookShareChart = bookShare.getByTestId("book-share-monthly-chart");
  await expect(bookShareChart).toBeVisible();
  const bookSharePlot = bookShareChart.locator("svg[tabindex]");
  await bookSharePlot.focus();
  await expect(bookShareChart.getByText("11 recorded copies")).toBeVisible();
  await bookShare.getByRole("link", { name: "View monthly copy data" }).click();
  await expect(page).toHaveURL(/#analytics-monthly-copy-data$/);
  await page.evaluate(() => {
    const badge = document.createElement("p");
    badge.textContent =
      "Synthetic analytics fixture · layout and interaction proof";
    badge.style.cssText = "background:#fff1db;color:#704914;padding:12px";
    document.querySelector(".analytics-dashboard")!.prepend(badge);
  });
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({
      path: `.impeccable/review/analytics/dashboard-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page.getByText("Net sales over time", { exact: true }),
    ).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 1100 });
  const chart = page.locator(".analytics-trend-chart svg[tabindex]").first();
  await chart.focus();
  await chart.press("ArrowRight");
  await expect(page.locator(".analytics-tooltip").first()).toBeVisible();
  await page
    .locator('[aria-label="Trend metric"]')
    .getByRole("button", { name: "Visits", exact: true })
    .click();
  await expect(
    page.getByText("Visits over time", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Analytics language", exact: true })
    .click();
  await page.getByRole("option", { name: "Khmer", exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/analytics\?[^#]*locale=km/);
  await page.reload();
  await expect(page.locator(".analytics-loaded-scope")).toContainText("Khmer");
  if (fixture.filters.history === "include") {
    await expect(
      bookShare.getByText("Missing quantities in 1 distribution."),
    ).toBeVisible();
    await expect(
      bookShareChart.locator(".analytics-book-share-incomplete"),
    ).toHaveCount(1);
    await bookSharePlot.focus();
    await expect(bookShareChart.getByText("Copy count unknown")).toBeVisible();
    if (fixture.copyMonths.length > 1) {
      await bookSharePlot.press("ArrowRight");
      await expect(bookShareChart.getByText("0 recorded copies")).toBeVisible();
    }
  } else {
    await expect(
      bookShare.getByText("Shop Book Share is outside the selected filters."),
    ).toBeVisible();
    await expect(bookShareChart).toHaveCount(0);
  }
  await page.getByText("Explore the daily data", { exact: true }).click();
  await expect(
    page.getByRole("region", {
      name: "Analytics daily data table",
      exact: true,
    }),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export analytics", exact: true })
    .click();
  expect((await downloadPromise).suggestedFilename()).toContain(
    brandFilename("analytics-"),
  );
  // Failed scope changes remove the old results and suspend exports.
  failFilter = true;
  await page
    .getByRole("combobox", { name: "Analytics sales channel", exact: true })
    .click();
  await page.getByRole("option", { name: "In-store POS", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Retry analytics", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".analytics-results")).toHaveCount(0);
  await expect(page.locator(".analytics-loaded-scope")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export analytics", exact: true }),
  ).toBeDisabled();
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: ".impeccable/review/analytics/failed-scope-1440.png",
    fullPage: true,
    animations: "disabled",
  });
  failFilter = false;
  tinyAxis = true;
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Retry analytics", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".analytics-loaded-scope")).toHaveText(
    defaultAnalyticsFilters().history === "include"
      ? "Khmer · In-store POS · Including imported history"
      : "Khmer · In-store POS · Current shop",
  );
  await expect(
    page.getByRole("button", { name: "Export analytics", exact: true }),
  ).toBeEnabled();
  await page
    .locator('[aria-label="Trend metric"]')
    .getByRole("button", { name: "Net sales", exact: true })
    .click();
  await expect(
    page.locator(".analytics-trend").getByText("$0.25", { exact: true }),
  ).toBeVisible();
  const ticks = (
    await page
      .locator(".analytics-trend .recharts-cartesian-axis-tick-value")
      .allTextContents()
  ).filter((text) => text.startsWith("$"));
  expect(ticks.length).toBeGreaterThan(2);
  expect(new Set(ticks).size).toBe(ticks.length);
  await page.locator(".analytics-trend").screenshot({
    path: ".impeccable/review/analytics/sub-dollar-axis.png",
    animations: "disabled",
  });
  await page
    .getByText("Metric definitions and data limits", { exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByText("Metric definitions and data limits", { exact: true })
      .locator(".."),
  ).toHaveAttribute("open", "");
  await page.getByText("Manage visit collection", { exact: true }).click();
  for (const width of [1440, 390]) {
    // Leave room for the complete expanded section below the sticky Staff header.
    await page.setViewportSize({ width, height: 1800 });
    await page.locator(".analytics-methodology").screenshot({
      path: `.impeccable/review/analytics/expanded-details-${width}.png`,
      animations: "disabled",
    });
  }
});
test("monthly books and book-only USD charts, exact data and exports share the selected scope", async ({
  page,
  request,
}) => {
  await login(page.request);
  const base = sample(await report(page.request));
  let fail = false;
  let mode: "normal" | "cents" | "empty" = "normal";
  let latest = base;
  let query = new URLSearchParams();
  await page.route("**/shop-api/analytics?*", async (r) => {
    if (fail)
      return r.fulfill({
        status: 503,
        json: { error: "Monthly fixture outage" },
      });
    query = new URL(r.request().url()).searchParams;
    const filters = { ...base.filters, ...Object.fromEntries(query) };
    const monthly = monthRanges(filters.from, filters.to).map((range, i) => {
      const units = mode === "empty" ? 0 : mode === "cents" ? 1 : 120 + i * 15;
      const bookSales =
        mode === "empty" ? 0 : mode === "cents" ? 25 : 80000 + i * 13501;
      const shipping = mode === "normal" ? 550 : 0;
      const refunded = mode === "normal" ? 351 : 0;
      return {
        ...range,
        units,
        returned: mode === "normal" ? 2 : 0,
        bookSales,
        shipping,
        gross: bookSales + shipping,
        refunded,
        net: bookSales + shipping - refunded,
        tax: Math.floor((bookSales + shipping - refunded) / 11),
        orders: mode === "empty" ? 0 : 45 + i,
      };
    });
    const totals = monthlyTotals(monthly);
    latest = {
      ...base,
      filters,
      monthly,
      ...handoverFixture(monthly),
      current: {
        ...base.current,
        units: totals.units,
        gross: totals.gross,
        refunded: totals.refunded,
        net: totals.net,
        paidOrders: totals.orders,
      },
    };
    return r.fulfill({ json: latest });
  });
  await page.goto("/staff/analytics");
  await expect(
    page.getByRole("heading", { name: "Books sold per month", exact: true }),
  ).toBeVisible();
  const original = defaultAnalyticsFilters();
  expect(query.get("from")).toBe(original.from);
  expect(query.get("to")).toBe(original.to);
  await page
    .getByRole("button", { name: "View last 12 months", exact: true })
    .click();
  const twelve = lastTwelveMonths();
  await expect.poll(() => query.get("from")).toBe(twelve.from);
  await expect(page.locator(".analytics-loaded-scope")).toContainText(
    "Both languages",
  );
  expect(latest.monthly).toHaveLength(12);
  await page.getByText("Explore the monthly data", { exact: true }).click();
  const table = page.getByRole("region", {
    name: "Monthly sales table",
    exact: true,
  });
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await expect(table).toContainText("$800.00");
  await expect(table).toContainText("$5.50");
  await expect(table).toContainText("$3.51");
  await expect(table.locator("tfoot")).toContainText(
    String(monthlyTotals(latest.monthly).units.toLocaleString("en-US")),
  );
  const svg = page
    .getByTestId("monthly-bookSales-chart")
    .locator("svg[tabindex]");
  await svg.focus();
  await svg.press("ArrowRight");
  await expect(
    page.locator(".analytics-monthly .analytics-tooltip"),
  ).toContainText("$935.01");
  await mkdir(".impeccable/review/monthly-sales", { recursive: true });
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "Synthetic monthly sales fixture · layout proof only";
    p.style.cssText = "background:#fff1db;color:#704914;padding:12px";
    document.querySelector(".analytics-monthly")!.prepend(p);
  });
  // Collapsed table keeps the primary chart comparison readable in the captures.
  await page.getByText("Explore the monthly data", { exact: true }).click();
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1400 });
    await page.locator(".analytics-monthly").screenshot({
      path: `.impeccable/review/monthly-sales/monthly-${width}.png`,
      animations: "disabled",
      style: ".workspace-head,.staff>aside {visibility:hidden !important}",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1100 });
  let exportQuery = new URLSearchParams();
  await page.route("**/shop-api/analytics/monthly-export?*", async (r) => {
    exportQuery = new URL(r.request().url()).searchParams;
    return r.fulfill({
      contentType: "text/csv",
      body: "month,book_sales_usd_cents_before_refunds\n",
    });
  });
  const downloaded = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export monthly sales", exact: true })
    .click();
  expect((await downloaded).suggestedFilename()).toContain(
    brandFilename("monthly-sales-"),
  );
  expect(exportQuery.toString()).toBe(query.toString());
  fail = true;
  await page
    .getByRole("combobox", { name: "Analytics sales channel", exact: true })
    .click();
  await page.getByRole("option", { name: "In-store POS", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Retry analytics", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".analytics-results")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export monthly sales", exact: true }),
  ).toHaveCount(0);
  fail = false;
  mode = "cents";
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(page.locator(".analytics-loaded-scope")).toContainText(
    "In-store POS",
  );
  await expect(page.getByTestId("monthly-bookSales-chart")).toContainText(
    /\$0\.\d*[1-9]/,
  );
  mode = "empty";
  await page
    .getByRole("button", { name: "Refresh analytics", exact: true })
    .click();
  await expect(page.locator(".analytics-monthly")).toContainText(
    "No paid orders in this range",
  );
  await expect(page.getByTestId("monthly-units-chart")).toBeVisible();
  // Check the actual authenticated CSV route independently of intercepted display fixtures.
  await login(request);
  const realQuery =
    "from=2032-01-01&to=2032-02-29&locale=en&channel=web&history=current";
  const real = await report(request, realQuery);
  const response = await request.get(
    `/shop-api/analytics/monthly-export?${realQuery}`,
    { headers },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const body = await response.text();
  expect(body).toContain('"book_sales_usd_cents_before_refunds"');
  expect(body.split("\r\n")).toHaveLength(real.monthly.length + 1);
  for (const row of real.monthly)
    expect(body).toContain(
      `"${row.month.slice(0, 7)}","${row.from}","${row.to}","${row.units}","${row.returned}","${row.bookSales}"`,
    );
});
test("delivery, pickup and POS comparisons drill into shared monthly data and export scopes", async ({
  page,
  request,
}) => {
  await login(page.request);
  const base = sample(await report(page.request));
  let fail = false;
  let empty = false;
  let query = new URLSearchParams();
  await page.route("**/shop-api/analytics?*", async (r) => {
    if (fail)
      return r.fulfill({
        status: 503,
        json: { error: "Synthetic handover outage" },
      });
    query = new URL(r.request().url()).searchParams;
    const filters = { ...base.filters, ...Object.fromEntries(query) };
    const ranges = monthRanges(filters.from, filters.to);
    const entries = ranges
      .flatMap((range, i) =>
        handoverKinds.map((kind) => {
          const orders = empty
            ? 0
            : kind === "delivery"
              ? 12 + i
              : kind === "pickup"
                ? 8 + i
                : kind === "pos"
                  ? 20 + i
                  : i === 0
                    ? 1
                    : 0;
          const bookSales = orders * 700,
            shipping = kind === "delivery" ? orders * 100 : 0,
            refunded = orders ? 350 : 0;
          return {
            ...range,
            kind,
            orders,
            units: orders * 2,
            returned: orders ? 1 : 0,
            bookSales,
            shipping,
            gross: bookSales + shipping,
            refunded,
            net: bookSales + shipping - refunded,
            tax: Math.floor((bookSales + shipping - refunded) / 11),
          };
        }),
      )
      .filter((r) => filters.handover === "all" || r.kind === filters.handover);
    const monthly = ranges.map((range) => ({
      ...range,
      ...monthlyTotals(entries.filter((r) => r.month === range.month)),
    }));
    const totals = monthlyTotals(monthly);
    await r.fulfill({
      json: {
        ...base,
        filters,
        monthly,
        current: {
          ...base.current,
          units: totals.units,
          paidOrders: totals.orders,
          gross: totals.gross,
          refunded: totals.refunded,
          net: totals.net,
        },
        handover: handoverKinds.map((kind) => ({
          kind,
          ...monthlyTotals(entries.filter((r) => r.kind === kind)),
        })),
        handoverMonthly: ranges.map((range) => ({
          ...range,
          delivery:
            entries.find(
              (r) => r.month === range.month && r.kind === "delivery",
            )?.orders || 0,
          pickup:
            entries.find((r) => r.month === range.month && r.kind === "pickup")
              ?.orders || 0,
          pos:
            entries.find((r) => r.month === range.month && r.kind === "pos")
              ?.orders || 0,
          unrecorded:
            entries.find(
              (r) => r.month === range.month && r.kind === "unrecorded",
            )?.orders || 0,
        })),
      },
    });
  });
  await page.goto("/staff/analytics");
  await expect(
    page.getByRole("heading", { name: "Delivery vs pickup", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "View last 12 months", exact: true })
    .click();
  await expect.poll(() => query.get("from")).toBe(lastTwelveMonths().from);
  const table = page.getByRole("region", {
    name: "Delivery and pickup comparison table",
    exact: true,
  });
  await expect(table.locator("tbody tr")).toHaveCount(4);
  await expect(table).toContainText("Not recorded");
  await expect(table).toContainText("In-store POS");
  const chart = page.getByTestId("handover-comparison-chart");
  await chart.locator("svg[tabindex]").focus();
  await chart.locator("svg[tabindex]").press("ArrowRight");
  await expect(
    page.locator(".analytics-handover .analytics-tooltip").first(),
  ).toContainText("paid orders");
  await page
    .getByRole("group", { name: "Handover chart measure" })
    .getByRole("button", { name: "Book sales · USD", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Book sales · USD", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await mkdir(".impeccable/review/handover", { recursive: true });
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "Synthetic delivery/pickup fixture · layout proof only";
    p.style.cssText = "background:#fff1db;color:#704914;padding:12px";
    document.querySelector(".analytics-handover")!.prepend(p);
  });
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1600 });
    await page.locator(".analytics-handover").screenshot({
      path: `.impeccable/review/handover/handover-${width}.png`,
      animations: "disabled",
      style: ".workspace-head,.staff>aside {visibility:hidden !important}",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1100 });
  const select = page.getByRole("combobox", {
    name: "Analytics order handover",
    exact: true,
  });
  await select.click();
  await page.getByRole("option", { name: "Delivery", exact: true }).click();
  await expect.poll(() => query.get("handover")).toBe("delivery");
  await expect(page.locator(".analytics-loaded-scope")).toContainText(
    "Delivery",
  );
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.locator("tbody tr").nth(1)).toContainText("$0.00");
  await page.getByText("Explore the monthly data", { exact: true }).click();
  await expect(page.locator(".analytics-monthly-data tbody tr")).toHaveCount(
    12,
  );
  // Verify a real browser export request carries the selected handover and dates.
  const exported = page.waitForRequest((r) =>
    r.url().includes("/analytics/monthly-export?"),
  );
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export monthly sales", exact: true })
    .click();
  expect((await download).suggestedFilename()).toContain(
    brandFilename("monthly-sales-"),
  );
  expect(new URL((await exported).url()).searchParams.get("handover")).toBe(
    "delivery",
  );
  fail = true;
  await select.click();
  await page.getByRole("option", { name: "Shop pickup", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Retry analytics", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".analytics-results")).toHaveCount(0);
  await expect(page.locator(".analytics-loaded-scope")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export monthly sales", exact: true }),
  ).toHaveCount(0);
  fail = false;
  empty = true;
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(page.locator(".analytics-handover")).toContainText(
    "No paid orders in this scope",
  );
  await expect(page.locator(".analytics-loaded-scope")).toContainText(
    "Shop pickup",
  );
  await login(request);
  const real = await report(
    request,
    "from=2033-01-01&to=2033-03-01&handover=delivery",
  );
  expect(real.filters.handover).toBe("delivery");
  expect(
    real.handover
      .filter((r) => r.kind !== "delivery")
      .every((r) => r.orders === 0),
  ).toBe(true);
});
test("analytics aggregates and collection settings enforce staff roles and stale-version review", async ({
  browser,
  request,
}) => {
  await login(request);
  const contexts = [];
  const users: string[] = [];
  const start = await report(request);
  try {
    for (const role of ["reader", "cashier"]) {
      const email = `analytics-${role}-${crypto.randomUUID()}@example.test`,
        password = crypto.randomUUID() + crypto.randomUUID();
      const created = await (
        await request.post("/api/users", {
          headers,
          data: { name: "Synthetic analytics role", email, password, role },
        })
      ).json();
      users.push(created.doc.id);
      const context = await browser.newContext({
        baseURL,
        userAgent: ua,
      });
      contexts.push(context);
      await context.request.post("/api/users/login", {
        headers,
        data: { email, password },
      });
      const response = await context.request.get("/shop-api/analytics", {
        headers,
      });
      expect(response.status()).toBe(role === "reader" ? 200 : 403);
      expect(
        (
          await context.request.get("/shop-api/analytics/monthly-export", {
            headers,
          })
        ).status(),
      ).toBe(role === "reader" ? 200 : 403);
      expect(
        (
          await context.request.post("/shop-api/analytics/settings", {
            headers,
            data: {
              enabled: false,
              version: start.settings.version,
              reason: "Forbidden",
            },
          })
        ).status(),
      ).toBe(403);
      if (role === "reader") {
        const ignored = await context.request.post("/analytics-api/events", {
          headers,
          data: {
            events: [
              {
                id: crypto.randomUUID(),
                visitId: crypto.randomUUID(),
                locale: "en",
                source: "direct",
                device: "desktop",
                kind: "page_view",
                page: "home",
              },
            ],
          },
        });
        expect((await ignored.json()).ignored).toBe(true);
        const data = await response.json();
        expect(JSON.stringify(data)).not.toMatch(
          /customer_id|token_hash|staffNotes|phone_key/,
        );
        const page = await context.newPage();
        await page.goto("/staff/analytics");
        await expect(
          page.getByText("Net sales over time", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText("Manage visit collection", { exact: true }),
        ).toHaveCount(0);
      }
    }
    const response = await request.post("/shop-api/analytics/settings", {
      headers,
      data: {
        enabled: !start.settings.enabled,
        version: start.settings.version,
        reason: "Synthetic collection control test",
      },
    });
    expect(response.ok()).toBe(true);
    expect(
      (
        await request.post("/shop-api/analytics/settings", {
          headers,
          data: {
            enabled: start.settings.enabled,
            version: start.settings.version,
            reason: "Stale test",
          },
        })
      ).status(),
    ).toBe(409);
  } finally {
    const current = await report(request);
    if (current.settings.enabled !== start.settings.enabled)
      await request.post("/shop-api/analytics/settings", {
        headers,
        data: {
          enabled: start.settings.enabled,
          version: current.settings.version,
          reason: "Restore collection after synthetic test",
        },
      });
    for (const c of contexts) await c.close();
    for (const id of users)
      await request.delete(`/api/users/${id}`, { headers });
  }
});
