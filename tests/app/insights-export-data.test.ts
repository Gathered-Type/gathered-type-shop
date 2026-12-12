import { fixtureTime } from "./fixtures";
import brand from "../../src/server/installation.json";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "insights-export-test-only-secret-no-runtime-use";
const { pool } = await import("../../src/server/db");
const { insightsExport } = await import("../../src/server/insights-export");
const analytics = await import("../../src/server/analytics");
const p = product();
const quote = quoteCart([p], [{ productId: p.id, quantity: 2 }], "en", "pickup");
const range = new URLSearchParams({ from: "2026-11-10", to: "2026-11-11" });
const ids: string[] = [];
async function order(at: string, overrides: { channel?: string; payment?: string; refund?: number; excluded?: boolean; legacy?: boolean; customer?: string } = {}) {
  const id = randomUUID();
  ids.push(id);
  await pool.query(
    "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,created_at,customer_id,refunded,reporting_excluded,legacy) VALUES($1::uuid,$2,$1::text,'test','test',$3,'en',$4,$5,$6,'person',$7,$8,$9,$10,$11)",
    [id, "TEST-" + id, overrides.channel || "web", JSON.stringify({ name: "Private Person", email: "private@example.com" }), JSON.stringify(quote), overrides.payment || "confirmed", at, overrides.customer || null, overrides.refund || 0, !!overrides.excluded, overrides.legacy ? JSON.stringify({ site: "km", id: 1 }) : null],
  );
}
async function visit(at: string, source: string, device: string, events: { kind: string; page: string; product?: boolean }[]) {
  const id = randomUUID();
  ids.push(id);
  await pool.query("INSERT INTO shop.analytics_visits(id,locale,source,device,started_at,last_seen_at) VALUES($1,'en',$2,$3,$4,$4)", [id, source, device, at]);
  for (const e of events)
    await pool.query("INSERT INTO shop.analytics_events(id,visit_id,kind,page,product_id,created_at) VALUES($1,$2,$3,$4,$5,$6)", [randomUUID(), id, e.kind, e.page, e.product ? p.id : null, at]);
}
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database")).filter((f) => f.endsWith(".sql")).sort())
    await pool.query(await readFile("database/" + f, "utf8"));
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [p.id, p.sku, JSON.stringify(p)]);
  // The first order follows midnight in the configured shop zone.
  await order(fixtureTime("2026-11-10", "00:30:00"));
  await order("2026-11-10T05:00:00Z", { channel: "pos", refund: 150, payment: "partially-refunded" });
  await order("2026-11-11T03:00:00Z");
  // None of these may count: outside the range, unpaid, excluded from reporting, imported history.
  await order(fixtureTime("2026-11-09", "23:59:00"));
  await order(fixtureTime("2026-11-12"));
  await order("2026-11-10T06:00:00Z", { payment: "pending" });
  await order("2026-11-10T06:00:00Z", { excluded: true });
  await order("2026-11-10T06:00:00Z", { legacy: true });
  await visit("2026-11-10T02:00:00Z", "search", "mobile", [
    { kind: "page_view", page: "home" },
    { kind: "page_view", page: "product", product: true },
    { kind: "download", page: "product", product: true },
    { kind: "selection_add", page: "product", product: true },
  ]);
  await visit("2026-11-10T09:00:00Z", "direct", "desktop", [
    { kind: "page_view", page: "product", product: true },
    { kind: "checkout_start", page: "checkout" },
  ]);
  await visit("2026-11-11T09:00:00Z", "social", "mobile", [{ kind: "page_view", page: "home" }]);
  await visit("2026-11-12T09:00:00Z", "social", "mobile", [{ kind: "page_view", page: "home" }]);
});
afterAll(async () => {
  await pool.end();
});
it("reports each configured business day with paid current orders only", async () => {
  const result = await insightsExport(range);
  expect(result).toMatchObject({ from: "2026-11-10", to: "2026-11-11", timeZone: brand.operations.timeZone, currency: "USD", minorUnit: 100 });
  const [first, second] = result.days;
  expect(first).toMatchObject({
    date: "2026-11-10",
    orders: 2,
    units: 4,
    gross: quote.total * 2,
    refunded: 150,
    net: quote.total * 2 - 150,
    visits: 2,
    pageViews: 3,
    productViews: 2,
    downloads: 1,
    selectionAdds: 1,
    checkoutStarts: 1,
    channels: { web: { orders: 1, net: quote.total }, pos: { orders: 1, net: quote.total - 150 } },
    sources: { search: 1, direct: 1 },
    devices: { mobile: 1, desktop: 1 },
  });
  expect(first.products).toHaveLength(1);
  expect(first.products[0]).toMatchObject({ id: p.id, units: 4, views: 2, downloads: 1 });
  expect(first.products[0].sales).toBeGreaterThan(0);
  expect(second).toMatchObject({ date: "2026-11-11", orders: 1, units: 2, net: quote.total, visits: 1, pageViews: 1, downloads: 0 });
});
it("adds up to current-shop staff analytics for the same days", async () => {
  const result = await insightsExport(range);
  const report = await analytics.analyticsReport({ id: "test-reader", role: "reader" }, { from: "2026-11-10", to: "2026-11-11", history: "current" });
  const total = (key: "orders" | "net" | "gross" | "refunded" | "units" | "visits" | "pageViews" | "downloads") =>
    result.days.reduce((sum, day) => sum + day[key], 0);
  expect(total("orders")).toBe(report.current.paidOrders);
  expect(total("net")).toBe(report.current.net);
  expect(total("gross")).toBe(report.current.gross);
  expect(total("refunded")).toBe(report.current.refunded);
  expect(total("units")).toBe(report.current.units);
  expect(total("visits")).toBe(report.current.visits);
  expect(total("pageViews")).toBe(report.current.pageViews);
  expect(total("downloads")).toBe(report.current.downloads);
  expect(result.days[0].products[0].sales + result.days[1].products[0].sales).toBe(report.products[0].sales);
});
it("returns counts only: no order, customer or visit identity", async () => {
  const text = JSON.stringify(await insightsExport(range));
  for (const id of ids) expect(text).not.toContain(id);
  expect(text).not.toContain("private@example.com");
  expect(text).not.toContain("Private Person");
  expect(text).not.toContain("TEST-");
});
it("reads inside a read-only transaction and reports quiet days as zeros", async () => {
  const quiet = await insightsExport(new URLSearchParams({ from: "2026-01-01", to: "2026-01-02" }));
  expect(quiet.days).toHaveLength(2);
  expect(quiet.days[0]).toMatchObject({ orders: 0, net: 0, visits: 0, products: [], channels: {}, sources: {} });
  const source = await readFile("src/server/insights-export.ts", "utf8");
  expect(source).toContain("READ ONLY");
  expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
});
