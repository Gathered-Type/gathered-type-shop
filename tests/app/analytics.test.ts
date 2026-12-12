import { fixtureTime } from "./fixtures";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
import { withShopTax } from "../../src/domain/tax";
import {
  analyticsEventSchema,
  analyticsFiltersSchema,
  businessDay,
  changeBps,
  exactMetric,
  monthRanges,
  lastTwelveMonths,
  monthlyTotals,
  type AnalyticsEvent,
} from "../../src/domain/analytics";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "analytics-test-only-secret-no-runtime-use";
const { pool } = await import("../../src/server/db");
const analytics = await import("../../src/server/analytics");
const a = { id: "test-manager", role: "manager" as const },
  reader = { id: "test-reader", role: "reader" as const };
const p = product({
  resources: [
    {
      id: "sample",
      url: "/legacy-media/test-sample.pdf",
      format: "pdf",
      language: "km",
      kind: "sample",
      shops: ["en", "km"],
    },
  ],
});
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    p.id,
    p.sku,
    JSON.stringify(p),
  ]);
  await pool.query(
    "INSERT INTO shop.stock(product_id,on_hand) VALUES($1,1000)",
    [p.id],
  );
});
afterAll(async () => {
  await pool.end();
});
const event = (overrides: Partial<AnalyticsEvent> = {}): AnalyticsEvent => ({
  id: randomUUID(),
  visitId: randomUUID(),
  locale: "en",
  source: "direct",
  device: "desktop",
  kind: "page_view",
  page: "home",
  ...overrides,
});
it("deduplicates a lost event acknowledgement and concurrent retries without financial effects", async () => {
  const e = event();
  const replies = await Promise.all([
    analytics.collectAnalytics({ events: [e] }),
    analytics.collectAnalytics({ events: [e] }),
  ]);
  expect(replies.every((r) => r.accepted.includes(e.id))).toBe(true);
  expect(
    (
      await pool.query("SELECT * FROM shop.analytics_events WHERE id=$1", [
        e.id,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.analytics_visits WHERE id=$1", [
        e.visitId,
      ])
    ).rowCount,
  ).toBe(1);
  expect((await pool.query("SELECT * FROM shop.orders")).rowCount).toBe(0);
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock")).rows[0].on_hand,
  ).toBe(1000);
  const changed = await analytics.collectAnalytics({
    events: [{ ...e, kind: "checkout_start", page: "checkout" }],
  });
  expect(changed.accepted).toEqual([]);
});
it("accepts only published product/resource identities and server-derived download metadata", async () => {
  const e = event({
    kind: "download",
    page: "product",
    productId: p.id,
    resourceId: "sample",
  });
  expect((await analytics.collectAnalytics({ events: [e] })).accepted).toEqual([
    e.id,
  ]);
  expect(
    (
      await pool.query(
        "SELECT resource_format,resource_kind,resource_language FROM shop.analytics_events WHERE id=$1",
        [e.id],
      )
    ).rows[0],
  ).toEqual({
    resource_format: "pdf",
    resource_kind: "sample",
    resource_language: "km",
  });
  for (const patch of [
    { productId: "missing" },
    { resourceId: "missing" },
    { productId: undefined },
    { page: "content", kind: "checkout_start", resourceId: undefined },
  ]) {
    const rejected = await analytics.collectAnalytics({
      events: [{ ...e, id: randomUUID(), ...patch }],
    });
    expect(rejected.accepted).toHaveLength(0);
  }
  await expect(
    analytics.collectAnalytics({
      events: [
        {
          ...e,
          url: "https://example.test/private.pdf",
          email: "someone@example.test",
        },
      ],
    }),
  ).rejects.toThrow();
});
it("honors privacy signals, known bots, collection pause, role limits and settings version conflicts", async () => {
  for (const headers of [
    new Headers({ DNT: "1" }),
    new Headers({ "Sec-GPC": "1" }),
    new Headers({ "User-Agent": "ExampleBot/1.0" }),
  ])
    expect(
      (await analytics.collectAnalytics({ events: [event()] }, headers))
        .ignored,
    ).toBe(true);
  const s = await analytics.analyticsSettings();
  await expect(
    analytics.saveAnalyticsSettings(reader, {
      enabled: false,
      version: s.version,
      reason: "No",
    }),
  ).rejects.toThrow("Permission");
  await analytics.saveAnalyticsSettings(a, {
    enabled: false,
    version: s.version,
    reason: "Pause for review",
  });
  expect(
    (await analytics.collectAnalytics({ events: [event()] })).ignored,
  ).toBe(true);
  await expect(
    analytics.saveAnalyticsSettings(a, {
      enabled: true,
      version: s.version,
      reason: "Stale",
    }),
  ).rejects.toThrow("changed");
  await analytics.saveAnalyticsSettings(a, {
    enabled: true,
    version: s.version + 1,
    reason: "Resume",
  });
  for (const role of ["cashier", "fulfillment"] as const)
    await expect(analytics.analyticsReport({ id: role, role })).rejects.toThrow(
      "Permission",
    );
});
const quote = quoteCart(
  [p],
  [{ productId: p.id, quantity: 1 }],
  "en",
  "pickup",
);
async function order(input: {
  at: string;
  customer?: string;
  channel?: string;
  locale?: string;
  payment?: string;
  refund?: number;
  refundTax?: number;
  excluded?: boolean;
  legacy?: boolean;
  quote?: typeof quote;
  returned?: Record<string, number>;
}) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,created_at,customer_id,refunded,refunded_tax,reporting_excluded,legacy,returned) VALUES($1::uuid,$2,$1::text,'test','test',$3,$4,'{}',$5,$6,'person',$7,$8,$9,$10,$11,$12,$13)",
    [
      id,
      "TEST-" + id,
      input.channel || "web",
      input.locale || "en",
      JSON.stringify(input.quote || quote),
      input.payment || "confirmed",
      input.at,
      input.customer || null,
      input.refund || 0,
      input.refundTax || 0,
      !!input.excluded,
      input.legacy ? JSON.stringify({ site: "en", id: 1 }) : null,
      JSON.stringify(input.returned || {}),
    ],
  );
  return id;
}
it("reconciles exact paid/refund totals, profiles, history, POS and installation date boundaries", async () => {
  const old = randomUUID(),
    fresh = randomUUID();
  for (const id of [old, fresh])
    await pool.query("INSERT INTO shop.customers(id,data) VALUES($1,$2)", [
      id,
      JSON.stringify({
        name: "Private synthetic customer",
        email: "private@example.test",
      }),
    ]);
  await order({ at: "2025-12-31T03:00:00Z", customer: old, legacy: true });
  await order({ at: fixtureTime("2026-01-01", "23:59:59.999") });
  await order({
    at: fixtureTime("2026-01-02"),
    customer: old,
    payment: "partially-refunded",
    refund: 100,
    refundTax: 9,
  });
  await order({
    at: "2026-01-03T04:00:00Z",
    customer: fresh,
    channel: "pos",
    locale: "km",
  });
  await order({
    at: "2026-01-03T05:00:00Z",
    payment: "refunded",
    refund: 350,
    refundTax: quote.tax,
  });
  await order({ at: "2026-01-03T05:00:00Z", payment: "unpaid" });
  await order({ at: "2026-01-03T05:00:00Z", excluded: true });
  await order({ at: "2026-01-03T05:00:00Z", legacy: true });
  const filters = { from: "2026-01-02", to: "2026-01-03", history: "current" };
  const r = await analytics.analyticsReport(a, filters);
  expect(r.current).toMatchObject({
    paidOrders: 3,
    gross: 1050,
    refunded: 450,
    net: 600,
    tax: quote.tax * 2 - 9,
    customers: 2,
    newCustomers: 1,
    returningCustomers: 1,
    guestOrders: 1,
    units: 3,
    averageOrder: 200,
  });
  expect(r.previous.net).toBe(350);
  expect(r.series.map((r) => r.net)).toEqual([250, 350]);
  expect(r.series.reduce((n, r) => n + r.net, 0)).toBe(r.current.net);
  expect(r.products[0]).toMatchObject({ units: 3, sales: 1050, returned: 0 });
  expect(
    (await analytics.analyticsReport(a, { ...filters, channel: "pos" })).current
      .net,
  ).toBe(350);
  expect(
    (await analytics.analyticsReport(a, { ...filters, locale: "en" })).current
      .net,
  ).toBe(250);
  expect(
    (await analytics.analyticsReport(a, { ...filters, history: "include" }))
      .current.net,
  ).toBe(950);
  const withHistory = await analytics.analyticsReport(a, {
    ...filters,
    history: "include",
  });
  expect(
    withHistory.comparisonSeries.reduce((n, d) => n + d.newCustomers, 0),
  ).toBe(withHistory.previous.newCustomers);
  const redacted = JSON.stringify(
    await analytics.analyticsReport(reader, filters),
  );
  for (const text of [
    "private@example.test",
    "Private synthetic customer",
    "token_hash",
    "request_hash",
    old,
    fresh,
  ])
    expect(redacted).not.toContain(text);
});
it("groups exact book-only sales by installation calendar month without duplicating delivery or refunds across lines", async () => {
  const second = product({ id: "other-book", sku: "OTHER", price: 201 });
  const delivery = quoteCart(
    [p, second],
    [
      { productId: p.id, quantity: 2 },
      { productId: second.id, quantity: 3 },
    ],
    "en",
    "delivery",
    "web",
    { code: "TEST", type: "fixed", amount: 101, minimum: 0 },
  );
  expect(delivery.subtotal - delivery.discount).toBe(1202);
  await order({ at: "2032-01-31T16:59:59.999Z" });
  const refundedOrder = await order({
    at: fixtureTime("2032-02-01"),
    quote: delivery,
    payment: "partially-refunded",
    refund: 101,
    returned: { book: 1, "other-book": 1 },
  });
  const free = quoteCart(
    [product({ price: 0 })],
    [{ productId: p.id, quantity: 2 }],
    "en",
    "pickup",
  );
  await order({ at: "2032-02-29T16:59:59.999Z", quote: free });
  await order({ at: fixtureTime("2032-03-01"), payment: "unpaid" });
  await order({ at: "2032-02-10T00:00:00Z", legacy: true });
  await order({ at: "2032-02-10T00:00:00Z", excluded: true });
  await order({ at: "2032-04-01T00:00:00Z", channel: "pos", locale: "km" });
  const filters = { from: "2032-01-31", to: "2032-04-03", history: "current" };
  const r = await analytics.analyticsReport(reader, filters);
  expect(r.monthly.map((r) => r.month)).toEqual([
    "2032-01-01",
    "2032-02-01",
    "2032-03-01",
    "2032-04-01",
  ]);
  expect(r.monthly[0]).toMatchObject({
    from: "2032-01-31",
    to: "2032-01-31",
    units: 1,
    bookSales: 350,
  });
  expect(r.monthly[1]).toMatchObject({
    from: "2032-02-01",
    to: "2032-02-29",
    units: 7,
    returned: 2,
    orders: 2,
    bookSales: 1202,
    shipping: delivery.shipping,
    gross: delivery.total,
    refunded: 101,
    net: delivery.total - 101,
  });
  expect(r.monthly[2]).toMatchObject({
    units: 0,
    returned: 0,
    bookSales: 0,
    gross: 0,
    refunded: 0,
    net: 0,
    orders: 0,
  });
  expect(r.monthly[3]).toMatchObject({
    to: "2032-04-03",
    units: 1,
    bookSales: 350,
  });
  expect(monthlyTotals(r.monthly)).toMatchObject({
    units: r.current.units,
    gross: r.current.gross,
    refunded: r.current.refunded,
    net: r.current.net,
  });
  expect(
    (await analytics.analyticsReport(a, { ...filters, channel: "pos" }))
      .monthly[1].bookSales,
  ).toBe(0);
  expect(
    (await analytics.analyticsReport(a, { ...filters, locale: "km" }))
      .monthly[3].bookSales,
  ).toBe(350);
  expect(
    (await analytics.analyticsReport(a, { ...filters, history: "include" }))
      .monthly[1].bookSales,
  ).toBe(1552);
  await pool.query(
    "UPDATE shop.orders SET refunded=$2,payment='refunded' WHERE id=$1",
    [refundedOrder, delivery.total],
  );
  const later = await analytics.analyticsReport(a, filters);
  expect(later.monthly[1]).toMatchObject({
    bookSales: 1202,
    units: 7,
    returned: 2,
    refunded: delivery.total,
    net: 0,
  });
});

it("reports paid title copies and Book Share by month without duplicating native or unverified activity", async () => {
  const day = "2044-06-01";
  const filters = { from: "2044-05-31", to: day };
  const nativeOrder = await order({
    at: fixtureTime(day),
    payment: "partially-refunded",
    refund: 100,
    returned: { [p.id]: 1 },
  });
  await pool.query(
    "INSERT INTO shop.legacy(site,type,legacy_id,target,hash,batch) VALUES('fixture','order','existing-order',$1,'fixture','fixture')",
    [nativeOrder],
  );
  await order({
    at: fixtureTime(day),
    quote: quoteCart(
      [product({ price: 0 })],
      [{ productId: p.id, quantity: 2 }],
      "en",
      "pickup",
    ),
  });
  await order({ at: fixtureTime(day), payment: "unpaid" });
  await order({ at: fixtureTime("2044-06-02") });
  for (const [regular, copies, reversed] of [
    [500, 2, false],
    [null, 1, false],
    [900, 99, true],
  ] as const) {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO shop.book_shares(id,request_hash,given_on,recipient,actor,reversed_at,reversed_by,reversal_reason)
       VALUES($1,'fixture',$2,'Private synthetic recipient','fixture',
         CASE WHEN $3 THEN now() END,CASE WHEN $3 THEN 'fixture' END,CASE WHEN $3 THEN 'fixture' END)`,
      [id, day, reversed],
    );
    await pool.query(
      "INSERT INTO shop.book_share_lines(share_id,product_id,sku,title,quantity,regular_unit) VALUES($1,$2,$3,$4,$5,$6)",
      [id, p.id, p.sku, p.title, copies, regular],
    );
  }
  for (const row of [
    {
      id: "paid-khr",
      kind: "paid",
      released: true,
      copies: 4,
      amount: 15000,
      currency: "KHR",
      knownScope: true,
    },
    {
      id: "paid-usd",
      kind: "paid",
      released: true,
      copies: 1,
      amount: 650,
      currency: "USD",
    },
    {
      id: "quantity-unknown",
      kind: "paid",
      released: true,
      copies: null,
      amount: null,
    },
    {
      id: "existing-order",
      kind: "paid",
      released: true,
      copies: 99,
      amount: null,
    },
    {
      id: "awaiting-review",
      kind: "paid",
      released: false,
      copies: 99,
      amount: null,
    },
    {
      id: "historical-share",
      kind: "bookshare",
      released: true,
      copies: 5,
      amount: null,
    },
  ]) {
    const {
      rows: [saved],
    } = await pool.query(
      `INSERT INTO shop.historical_sales(source,source_id,occurred_on,kind,evidence_ref,facts_hash,
        disposition,released,reconciliation_ref,reconciliation_key,amount_minor,currency,locale,channel,handover)
       VALUES('fixture',$1,$2,$3,'Private synthetic evidence','fixture',
         CASE WHEN $4 THEN 'missing' ELSE 'pending' END,$4,
         CASE WHEN $4 THEN 'Private synthetic review' END,CASE WHEN $4 THEN $1 END,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        row.id,
        day,
        row.kind,
        row.released,
        row.amount,
        row.currency ?? null,
        row.knownScope ? "en" : null,
        row.knownScope ? "web" : null,
        row.knownScope ? "pickup" : null,
      ],
    );
    await pool.query(
      "INSERT INTO shop.historical_sale_lines(sale_id,source_line_id,evidence_ref,product_id,title,copies) VALUES($1,'fixture','Private synthetic evidence',$2,'Fixture book',$3)",
      [saved.id, p.id, row.copies],
    );
  }

  const current = await analytics.analyticsReport(reader, {
    ...filters,
    history: "current",
  });
  const report = await analytics.analyticsReport(reader, {
    ...filters,
    history: "include",
  });
  expect(report.current).toEqual(current.current);
  expect(report.monthly).toEqual(current.monthly);
  expect(report.current).toMatchObject({
    units: 3,
    paidOrders: 2,
    refunded: 100,
  });
  expect(current.products[0]).toMatchObject({
    paidCopies: 1,
    historicalCopies: 0,
    bookShareCopies: 3,
  });
  expect(report.products).toMatchObject([
    {
      id: p.id,
      paidCopies: 6,
      historicalCopies: 5,
      bookShareCopies: 8,
      unknownHistoricalCopies: true,
      returned: 1,
      sales: 350,
    },
  ]);
  expect(report.historicalSales).toEqual({
    records: 3,
    copies: 5,
    recordsWithUnknownCopies: 1,
    recordsWithUnknownValue: 1,
    values: [
      { currency: "KHR", amount: 15000 },
      { currency: "USD", amount: 650 },
    ],
  });
  expect(report.bookShare).toEqual({
    records: 3,
    copies: 8,
    recordsWithUnknownCopies: 0,
    recordsWithUnknownValue: 2,
    values: [{ currency: "USD", amount: 1000 }],
  });
  expect(report.copyMonths).toMatchObject([
    {
      month: "2044-05-01",
      from: "2044-05-31",
      to: "2044-05-31",
      paidCopies: 0,
      bookShareCopies: 0,
    },
    {
      month: "2044-06-01",
      from: day,
      to: day,
      paidCopies: 6,
      bookShareCopies: 8,
      unknownHistoricalCopies: true,
    },
  ]);
  expect(JSON.stringify(report)).not.toContain("Private synthetic");

  const scoped = await analytics.analyticsReport(reader, {
    ...filters,
    history: "include",
    channel: "web",
    locale: "en",
    handover: "pickup",
  });
  expect(scoped.products).toMatchObject([
    {
      id: p.id,
      paidCopies: 5,
      historicalCopies: 4,
      bookShareCopies: 0,
      unknownHistoricalCopies: false,
    },
  ]);
  expect(scoped.bookShare.records).toBe(0);
});
it("reports book sales including tax and net tax whether tax was in the price, added on top or not charged", async () => {
  // The same $11.00 book, delivered, sold under each tax setting.
  const sold = (["included", "added", "none"] as const).map((mode) =>
    quoteCart(
      [withShopTax(product({ price: 1100 }), 1000, mode)],
      [{ productId: p.id, quantity: 1 }],
      "en",
      "delivery",
    ),
  );
  expect(sold.map((q) => [q.total, q.tax])).toEqual([
    [1100 + 550, 100 + 50],
    [1100 + 110 + 550, 110 + 50],
    [1100 + 500, 0],
  ]);
  for (const [i, quote] of sold.entries())
    await order({ at: `2034-03-0${i + 1}T00:00:00Z`, quote });
  // A partial refund of the "added" order takes back its share of tax.
  await order({
    at: "2034-03-05T00:00:00Z",
    quote: sold[1],
    payment: "partially-refunded",
    refund: 1210,
    refundTax: 110,
  });
  const r = await analytics.analyticsReport(reader, {
    from: "2034-03-01",
    to: "2034-03-31",
  });
  const totals = sold[0].total + 2 * sold[1].total + sold[2].total;
  const tax = sold[0].tax + 2 * sold[1].tax + sold[2].tax;
  expect(r.monthly[0]).toMatchObject({
    // Book lines with their tax: $11.00, $12.10 (twice) and $11.00.
    bookSales: 1100 + 2 * 1210 + 1100,
    shipping: 550 + 2 * 550 + 500,
    gross: totals,
    refunded: 1210,
    net: totals - 1210,
    tax: tax - 110,
  });
  expect(r.current).toMatchObject({ net: totals - 1210, tax: tax - 110 });
  expect(r.products.find((b) => b.id === p.id)?.sales).toBe(
    1100 + 2 * 1210 + 1100,
  );
  // Book sales and delivery add up to the orders' totals in every mode.
  expect(r.monthly[0].bookSales + r.monthly[0].shipping).toBe(totals);
});
it("keeps month ranges and the 12-month shortcut exact across leap days and year boundaries", () => {
  expect(monthRanges("2024-02-15", "2024-03-01")).toEqual([
    { month: "2024-02-01", from: "2024-02-15", to: "2024-02-29" },
    { month: "2024-03-01", from: "2024-03-01", to: "2024-03-01" },
  ]);
  expect(monthRanges("9999-12-31", "9999-12-31")).toHaveLength(1);
  expect(lastTwelveMonths(new Date(fixtureTime("2026-02-01")))).toEqual({
    from: "2025-03-01",
    to: "2026-02-01",
  });
  expect(monthRanges("2025-03-01", "2026-02-01")).toHaveLength(12);
});
it("separates delivery, pickup, POS and unrecorded methods and keeps every filtered sales total reconcilable", async () => {
  const delivery = quoteCart(
    [p],
    [{ productId: p.id, quantity: 2 }],
    "en",
    "delivery",
  );
  const unknown = { ...quote, shipping: 111, total: quote.total + 111 };
  delete (unknown as Partial<typeof unknown>).method;
  await order({
    at: fixtureTime("2033-02-01"),
    quote: {
      ...delivery,
      shipping: 0,
      total: delivery.total - delivery.shipping,
    },
  });
  await order({
    at: "2033-02-02T00:00:00Z",
    quote: { ...quote, shipping: 100, total: quote.total + 100 },
    payment: "refunded",
    refund: quote.total + 100,
  });
  await order({ at: "2033-02-03T00:00:00Z", channel: "pos", locale: "km" });
  await order({ at: "2033-02-04T00:00:00Z", quote: unknown });
  await order({ at: "2033-02-05T00:00:00Z", quote: delivery, legacy: true });
  await order({ at: "2033-02-05T00:00:00Z", quote: delivery, excluded: true });
  await order({
    at: "2033-02-05T00:00:00Z",
    quote: delivery,
    payment: "unpaid",
  });
  const filters = { from: "2033-01-30", to: "2033-03-01", history: "current" };
  const all = await analytics.analyticsReport(reader, filters);
  expect(all.handover).toMatchObject([
    { kind: "delivery", orders: 1, units: 2, bookSales: 700, shipping: 0 },
    {
      kind: "pickup",
      orders: 1,
      units: 1,
      bookSales: 350,
      shipping: 100,
      refunded: 450,
      net: 0,
    },
    { kind: "pos", orders: 1, units: 1, bookSales: 350, shipping: 0 },
    { kind: "unrecorded", orders: 1, units: 1, bookSales: 350, shipping: 111 },
  ]);
  expect(monthlyTotals(all.handover)).toMatchObject({
    orders: all.current.paidOrders,
    net: all.current.net,
    gross: all.current.gross,
    units: all.current.units,
  });
  expect(all.handoverMonthly[1]).toMatchObject({
    month: "2033-02-01",
    delivery: 1,
    pickup: 1,
    pos: 1,
    unrecorded: 1,
  });
  expect(all.handoverMonthly[2]).toMatchObject({
    delivery: 0,
    pickup: 0,
    pos: 0,
    unrecorded: 0,
  });
  const filtered = await analytics.analyticsReport(a, {
    ...filters,
    handover: "delivery",
  });
  expect(filtered.current).toMatchObject({
    paidOrders: 1,
    units: 2,
    gross: 700,
    net: 700,
  });
  expect(filtered.monthly[1]).toMatchObject({
    orders: 1,
    units: 2,
    bookSales: 700,
  });
  expect(filtered.handover[1].orders).toBe(0);
  expect(
    (
      await analytics.analyticsReport(a, {
        ...filters,
        handover: "pickup",
        channel: "pos",
      })
    ).current.paidOrders,
  ).toBe(0);
  expect(
    (
      await analytics.analyticsReport(a, {
        ...filters,
        handover: "pos",
        locale: "en",
      })
    ).current.paidOrders,
  ).toBe(0);
  expect(
    (
      await analytics.analyticsReport(a, {
        ...filters,
        handover: "delivery",
        history: "include",
      })
    ).current.paidOrders,
  ).toBe(2);
  expect(
    (await analytics.analyticsReport(a, { ...filters, handover: "unrecorded" }))
      .monthly[1].shipping,
  ).toBe(111);
  await expect(
    analytics.analyticsReport(a, { ...filters, handover: "guessed" }),
  ).rejects.toThrow();
});
it("measures actual visits, pages, downloads and attributed web sessions independently of POS sales", async () => {
  const visitId = randomUUID();
  const events = [
    event({ visitId, page: "product", productId: p.id }),
    event({ visitId, kind: "selection_add", productId: p.id }),
    event({ visitId, kind: "checkout_start", page: "checkout" }),
    event({
      visitId,
      kind: "download",
      page: "product",
      productId: p.id,
      resourceId: "sample",
    }),
  ];
  await analytics.collectAnalytics({ events });
  const id = await order({ at: new Date().toISOString() });
  await analytics.attributeAnalyticsOrder(id, visitId, new Headers());
  await analytics.attributeAnalyticsOrder(id, visitId, new Headers());
  const report = await analytics.analyticsReport(a, {
    from: businessDay(),
    to: businessDay(),
  });
  expect(report.current.visits).toBeGreaterThan(0);
  expect(report.coverage.attributedOrders).toBe(1);
  expect(report.funnel.at(-1)?.count).toBe(1);
  expect(
    (
      await analytics.analyticsReport(a, {
        from: businessDay(),
        to: businessDay(),
        channel: "pos",
        handover: "delivery",
      })
    ).funnel.at(-1)?.count,
  ).toBe(1);
  expect(report.resources[0]).toMatchObject({
    kind: "sample",
    format: "pdf",
    language: "km",
  });
  const paused = await analytics.analyticsSettings();
  await analytics.saveAnalyticsSettings(a, {
    enabled: false,
    version: paused.version,
    reason: "Pause",
  });
  expect(
    (
      await analytics.analyticsReport(a, {
        from: businessDay(),
        to: businessDay(),
      })
    ).current.net,
  ).toBe(report.current.net);
  await analytics.saveAnalyticsSettings(a, {
    enabled: true,
    version: paused.version + 1,
    reason: "Resume",
  });
});
it("retains old visits, events and attribution alongside orders when the worker runs", async () => {
  const visitId = randomUUID();
  await analytics.collectAnalytics({ events: [event({ visitId })] });
  const id = await order({ at: new Date().toISOString() });
  await analytics.attributeAnalyticsOrder(id, visitId, new Headers());
  await pool.query(
    "UPDATE shop.analytics_visits SET started_at='1980-01-01',last_seen_at='1980-01-01' WHERE id=$1",
    [visitId],
  );
  await pool.query(
    "UPDATE shop.analytics_events SET created_at='1980-01-01' WHERE visit_id=$1",
    [visitId],
  );
  const { runJobs } = await import("../../src/server/jobs");
  await expect(runJobs()).resolves.toEqual([]);
  expect(
    (
      await pool.query("SELECT * FROM shop.analytics_visits WHERE id=$1", [
        visitId,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.analytics_events WHERE visit_id=$1",
        [visitId],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.analytics_order_links WHERE order_id=$1",
        [id],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (await pool.query("SELECT * FROM shop.orders WHERE id=$1", [id])).rowCount,
  ).toBe(1);
  expect((await analytics.analyticsSettings()).retentionDays).toBeNull();
});
it("rejects private event fields, invalid/huge dates and imprecise totals", () => {
  expect(
    analyticsEventSchema.safeParse({ ...event(), name: "Private name" })
      .success,
  ).toBe(false);
  expect(
    analyticsEventSchema.safeParse({
      ...event(),
      resourceId: "private@example.test",
    }).success,
  ).toBe(false);
  for (const f of [
    { from: "2026-02-30", to: "2026-03-01" },
    { from: "2026-01-02", to: "2026-01-01" },
    { from: "2020-01-01", to: "2026-01-01" },
  ])
    expect(analyticsFiltersSchema.safeParse(f).success).toBe(false);
  expect(() => exactMetric("9007199254740993")).toThrow("display limit");
  expect(changeBps(125, 100)).toBe(2500);
  expect(changeBps(1, 0)).toBeNull();
  expect(businessDay(new Date(fixtureTime("2026-01-02")))).toBe("2026-01-02");
});
it("keeps worker housekeeping independent of analytics history while expiring rate limits", async () => {
  await pool.query(
    "INSERT INTO shop.rate_limits(key,count,until) VALUES('analytics:expired-retention-test',1,now()-interval '2 days'),('analytics:active-retention-test',1,now()+interval '1 day')",
  );
  const query = vi.spyOn(pool, "query");
  try {
    const { runJobs } = await import("../../src/server/jobs");
    await expect(runJobs()).resolves.toEqual([]);
    expect(
      query.mock.calls.every(
        (call) => !String(call[0]).includes("shop.analytics_"),
      ),
    ).toBe(true);
  } finally {
    query.mockRestore();
  }
  expect(
    (
      await pool.query(
        "SELECT key FROM shop.rate_limits WHERE key IN ('analytics:expired-retention-test','analytics:active-retention-test')",
      )
    ).rows,
  ).toEqual([{ key: "analytics:active-retention-test" }]);
});

it("upgrades the former 400-day policy without losing data and neutralizes older workers", async () => {
  const visitId = randomUUID();
  await analytics.collectAnalytics({ events: [event({ visitId })] });
  const id = await order({ at: new Date().toISOString() });
  await analytics.attributeAnalyticsOrder(id, visitId, new Headers());
  await pool.query(
    "UPDATE shop.analytics_visits SET started_at='1980-01-01' WHERE id=$1",
    [visitId],
  );
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query(
      "ALTER TABLE shop.analytics_settings DROP CONSTRAINT analytics_retention_indefinite",
    );
    await db.query("UPDATE shop.analytics_settings SET retention_days=400");
    await db.query(
      "ALTER TABLE shop.analytics_settings ALTER COLUMN retention_days SET NOT NULL, ALTER COLUMN retention_days SET DEFAULT 400",
    );
    const before = (
      await db.query(
        "SELECT enabled,version FROM shop.analytics_settings WHERE id=true",
      )
    ).rows[0];
    await db.query(
      await readFile("database/013-analytics-indefinite-retention.sql", "utf8"),
    );
    expect(
      (
        await db.query(
          "SELECT enabled,version,retention_days FROM shop.analytics_settings WHERE id=true",
        )
      ).rows[0],
    ).toEqual({ ...before, version: before.version + 1, retention_days: null });
    // Exact former pruning query: NULL means no visit is eligible for deletion.
    expect(
      (
        await db.query(
          "DELETE FROM shop.analytics_visits WHERE started_at<now()-(SELECT retention_days FROM shop.analytics_settings WHERE id=true)*interval '1 day'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await db.query("SELECT * FROM shop.analytics_visits WHERE id=$1", [
          visitId,
        ])
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT * FROM shop.analytics_events WHERE visit_id=$1",
          [visitId],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT * FROM shop.analytics_order_links WHERE order_id=$1",
          [id],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (await db.query("SELECT * FROM shop.orders WHERE id=$1", [id])).rowCount,
    ).toBe(1);
    expect(
      (
        await db.query(
          "SELECT column_default,is_nullable FROM information_schema.columns WHERE table_schema='shop' AND table_name='analytics_settings' AND column_name='retention_days'",
        )
      ).rows[0],
    ).toEqual({ column_default: null, is_nullable: "YES" });
    await expect(
      db.query("UPDATE shop.analytics_settings SET retention_days=400"),
    ).rejects.toMatchObject({ constraint: "analytics_retention_indefinite" });
  } finally {
    await db.query("ROLLBACK");
    db.release();
  }
});
