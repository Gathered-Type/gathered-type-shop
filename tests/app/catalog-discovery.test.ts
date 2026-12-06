import { beforeAll, beforeEach, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
const { pool } = await import("../../src/server/db");
const { catalogDiscovery } = await import("../../src/server/catalog-discovery");
const now = new Date("2026-10-26T10:00:00Z");
const books = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((title) =>
  product({
    id: title,
    sku: title,
    title: { en: title },
    publishedAt: { en: "2026-10-01T00:00:00Z" },
  }),
);
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
  for (const p of books)
    await pool.query(
      "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)",
      [p.id, p.sku, JSON.stringify(p)],
    );
});
afterAll(async () => {
  await pool.end();
});
beforeEach(async () => {
  await pool.query("TRUNCATE shop.orders,shop.analytics_visits CASCADE");
  await pool.query("UPDATE shop.analytics_settings SET enabled=true");
});
async function order(
  productId: string,
  quantity: number,
  patch: Record<string, unknown> = {},
) {
  const id = randomUUID();
  const o = {
    id,
    reference: id,
    idempotency_key: id,
    request_hash: id,
    token_hash: id,
    channel: "web",
    locale: "en",
    customer: {},
    quote: { lines: [{ productId, quantity }] },
    payment: "confirmed",
    state: "placed",
    method: "cash",
    created_at: "2026-10-25T10:00:00Z",
    returned: {},
    reporting_excluded: false,
    legacy: null,
    ...patch,
  };
  const keys = Object.keys(o);
  await pool.query(
    `INSERT INTO shop.orders(${keys.join(",")}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(o),
  );
}
async function view(
  productId: string,
  visitId = randomUUID(),
  patch: Record<string, unknown> = {},
) {
  await pool.query(
    "INSERT INTO shop.analytics_visits(id,locale,source,device) VALUES($1,'en','direct','desktop') ON CONFLICT DO NOTHING",
    [visitId],
  );
  const e = {
    id: randomUUID(),
    visit_id: visitId,
    kind: "page_view",
    page: "product",
    product_id: productId,
    created_at: "2026-10-25T10:00:00Z",
    ...patch,
  };
  const keys = Object.keys(e);
  await pool.query(
    `INSERT INTO shop.analytics_events(${keys.join(",")}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(e),
  );
}

it("falls back to titles with no activity and returns only public ordering and New IDs", async () => {
  const result = await catalogDiscovery(books, "en", pool, now);
  expect(result.popularOrder).toEqual([
    "Alpha",
    "Beta",
    "Delta",
    "Epsilon",
    "Gamma",
  ]);
  expect(result.hotOrder).toEqual(result.popularOrder);
  expect(result.newBookIds).toHaveLength(5);
  expect(Object.keys(result).sort()).toEqual([
    "hotOrder",
    "newBookIds",
    "popularOrder",
    "titleOrder",
  ]);
  expect(await catalogDiscovery([], "en", pool, now)).toEqual({
    titleOrder: [],
    popularOrder: [],
    hotOrder: [],
    newBookIds: [],
  });
});

async function salesFixtures() {
  await order("Gamma", 20, {
    created_at: "2020-01-01T00:00:00Z",
    legacy: { source: "fixture" },
  });
  await order("Beta", 4, { channel: "pos", locale: "km" });
  await order("Alpha", 5, {
    payment: "partially-refunded",
    returned: { Alpha: 1 },
  });
  await order("Delta", 5, {
    payment: "refunded",
    returned: { Delta: 1 },
    quote: {
      lines: [
        { productId: "Delta", quantity: 2 },
        { productId: "Delta", quantity: 3 },
      ],
    },
  });
  for (const patch of [
    { payment: "pending" },
    { state: "cancelled" },
    { reporting_excluded: true },
    { created_at: "2026-10-27T00:00:00Z" },
    { payment: "refunded", returned: { Epsilon: 1000 } },
  ])
    await order("Epsilon", 1000, patch);
}

it("ranks paid units across locales, POS and imported history, subtracting returns once per order/book", async () => {
  await salesFixtures();
  const result = await catalogDiscovery(books, "en", pool, now);
  expect(result.popularOrder).toEqual([
    "Gamma",
    "Alpha",
    "Beta",
    "Delta",
    "Epsilon",
  ]);
  expect(result.hotOrder).toEqual([
    "Alpha",
    "Beta",
    "Delta",
    "Gamma",
    "Epsilon",
  ]);
});

it("weights recent units five times views, dedupes visits, and ignores stale/future/non-product events", async () => {
  await salesFixtures();
  const visit = randomUUID();
  for (let i = 0; i < 25; i++) await view("Epsilon", visit);
  await view("Gamma");
  await view("Gamma", randomUUID(), { created_at: "2026-07-26T10:00:00Z" });
  await view("Gamma", randomUUID(), { created_at: "2026-10-27T10:00:00Z" });
  await view("Gamma", randomUUID(), { kind: "selection_add" });
  await view("Gamma", randomUUID(), { page: "category" });
  // Alpha/Beta/Delta: 4 paid copies × 5; Epsilon and Gamma: one view each.
  const result = await catalogDiscovery(books, "en", pool, now);
  expect(result.hotOrder).toEqual([
    "Alpha",
    "Beta",
    "Delta",
    "Gamma",
    "Epsilon",
  ]);
  expect(result.popularOrder[0]).toBe("Gamma");
  for (let i = 0; i < 20; i++) await view("Gamma");
  expect((await catalogDiscovery(books, "en", pool, now)).hotOrder[0]).toBe(
    "Gamma",
  );
  await pool.query("UPDATE shop.analytics_settings SET enabled=false");
  expect((await catalogDiscovery(books, "en", pool, now)).hotOrder).toEqual([
    "Alpha",
    "Beta",
    "Delta",
    "Gamma",
    "Epsilon",
  ]);
  // Empty filtered sets don't leak rankings for other products.
  expect(
    (await catalogDiscovery([books[1]], "en", pool, now)).popularOrder,
  ).toEqual(["Beta"]);
});

it("uses all-time popularity to break Hot ties and order books with no recent activity", async () => {
  await order("Gamma", 100, { created_at: "2020-01-01T00:00:00Z" });
  await order("Gamma", 1, { created_at: "2026-08-26T10:00:00Z" });
  await order("Beta", 1, { created_at: "2026-08-26T10:00:00Z" });
  await order("Epsilon", 50, { created_at: "2020-01-01T00:00:00Z" });
  await order("Delta", 50, { created_at: "2020-01-01T00:00:00Z" });
  // Five distinct visits tie one recent copy, then all-time units break that tie.
  for (let i = 0; i < 5; i++)
    await view("Alpha", randomUUID(), { created_at: "2026-08-26T10:00:00Z" });
  expect((await catalogDiscovery(books, "en", pool, now)).hotOrder).toEqual([
    "Gamma",
    "Beta",
    "Alpha",
    "Delta",
    "Epsilon",
  ]);
  // An older bestseller stays behind books with recent activity; equal lifetime
  // counts use the supplied locale's title ordering, never database row order.
  const translated = books.map((p) => ({
    ...p,
    title: {
      ...p.title,
      km: p.id === "Delta" ? "Zebra" : p.id === "Epsilon" ? "Apple" : p.id,
    },
  }));
  expect(
    (await catalogDiscovery(translated, "km", pool, now)).hotOrder,
  ).toEqual(["Gamma", "Beta", "Alpha", "Epsilon", "Delta"]);
});

it.each([
  ["2026-10-26T10:00:00Z", "2026-07-26T10:00:00Z"],
  ["2026-05-31T10:00:00Z", "2026-02-28T10:00:00Z"],
  ["2024-05-31T10:00:00Z", "2024-02-29T10:00:00Z"],
  ["2026-01-31T10:00:00Z", "2025-10-31T10:00:00Z"],
])(
  "uses a three-calendar-month sales and visits window at %s",
  async (at, cutoff) => {
    const inside = new Date(Date.parse(cutoff) + 1).toISOString();
    await order("Alpha", 1, { created_at: inside });
    await order("Beta", 1, { created_at: cutoff });
    await view("Gamma", randomUUID(), { created_at: inside });
    await view("Delta", randomUUID(), { created_at: cutoff });
    await order("Epsilon", 1, {
      created_at: new Date(Date.parse(at) + 1).toISOString(),
    });
    await view("Epsilon", randomUUID(), {
      created_at: new Date(Date.parse(at) + 1).toISOString(),
    });
    // Exercise a non-UTC database timezone as well as UTC month-end clamping.
    const db = await pool.connect();
    try {
      await db.query("SET TIME ZONE 'America/Los_Angeles'");
      expect(
        (await catalogDiscovery(books, "en", db, new Date(at))).hotOrder,
      ).toEqual(["Alpha", "Gamma", "Beta", "Delta", "Epsilon"]);
    } finally {
      await db.query("RESET TIME ZONE");
      db.release();
    }
  },
);
