import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { beforeAll, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { product, sampleCashRate, sampleCashSettlement as cashSettlement } from "./fixtures";
import { randomUUID } from "node:crypto";
import { generateBookCode } from "../../src/domain/book-authoring";
import { quoteCart } from "../../src/domain/quote";
import { taxIncluded } from "../../src/domain/money";
import brand from "../../src/domain/brand.json" with { type: "json" };
import type { Actor, OfflineSale } from "../../src/domain/types";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error(
    "Set TEST_DATABASE_URL to a separate *_test database. Never run transaction tests against a shop database.",
  );
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "test-only-secret-which-is-long-enough";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const mod = await import("../../src/server/commerce");
const { pool } = await import("../../src/server/db");
const a: Actor = { id: "test-manager", role: "manager" };
const cash: Actor = { id: "test-cashier", role: "cashier" };
const sampleTax = { mode: "included", rateBps: 1000 };
const { storefrontSettings } = await import("../../src/server/storefront");
const seedTax = () =>
  pool.query(
    "INSERT INTO shop.settings(key,data) VALUES('tax',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
    [JSON.stringify(sampleTax)],
  );
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  await pool.query(await readFile("database/001-shop.sql", "utf8"));
  for (const file of (await readdir("database"))
    .filter((n) => n.endsWith(".sql") && n !== "001-shop.sql")
    .sort()) {
    await pool.query(await readFile(`database/${file}`, "utf8"));
  }
  await pool.query(
    "UPDATE shop.settings SET data=data || $1::jsonb WHERE key='cash'",
    [JSON.stringify({ rate: sampleCashRate })],
  );
  await seedTax();
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    "book",
    "BOOK-1",
    JSON.stringify(product()),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,1,0,1)", ["book"]);
  await pool.query(
    "INSERT INTO shop.barcodes(code,product_id) VALUES('BOOK1','book')",
  );
});
afterAll(async () => {
  await pool.end();
});
it("two last-item orders cannot both reserve; duplicate order has one reservation", async () => {
  const input = {
    items: [{ productId: "book", quantity: 1 }],
    locale: "en" as const,
    method: "pickup" as const,
    payment: "payway" as const,
    customer: { name: "Test", phone: "+12025550100" },
    key: randomUUID(),
  };
  const r = await Promise.allSettled([
    mod.placeOrder(input),
    mod.placeOrder({ ...input, key: randomUUID() }),
  ]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const done = r.find(
    (x) => x.status === "fulfilled",
  ) as PromiseFulfilledResult<any>;
  const duplicate = await mod.placeOrder({
    ...input,
    key: done.value.order.idempotency_key,
  });
  expect(duplicate.order.id).toBe(done.value.order.id);
  expect(
    (await pool.query("SELECT reserved FROM shop.stock")).rows[0].reserved,
  ).toBe(1);
  await expect(
    mod.placeOrder({
      ...input,
      key: done.value.order.idempotency_key,
      customer: { name: "Different", phone: "123456" },
    }),
  ).rejects.toThrow("already used");
});
it("verified payment consumes stock exactly once; mismatched amounts cannot pay", async () => {
  const o = (await pool.query("SELECT * FROM shop.orders LIMIT 1")).rows[0];
  const id = "TESTPAY" + randomUUID().slice(0, 8);
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment) VALUES($1,$2,'mock',350,'USD','sandbox')",
    [id, o.id],
  );
  await expect(
    mod.confirmPayment(id, {
      amount: 1,
      currency: "USD",
      reference: id,
      status: "confirmed",
      environment: "sandbox",
    }),
  ).rejects.toThrow("does not match");
  const evidence = {
    amount: 350,
    currency: "USD",
    reference: id,
    status: "confirmed" as const,
    environment: "sandbox",
  };
  await Promise.all([
    mod.confirmPayment(id, evidence),
    mod.confirmPayment(id, evidence),
  ]);
  expect(
    (await pool.query("SELECT on_hand,reserved FROM shop.stock")).rows[0],
  ).toEqual({ on_hand: 0, reserved: 0 });
  expect((await pool.query("SELECT * FROM shop.movements")).rowCount).toBe(1);
});
it("lost acknowledgement replay makes one offline order; oversell survives as a visible exception", async () => {
  const device = await mod.enroll(cash, "test till");
  const c = await mod.posCatalog(cash, device);
  const sessionId = randomUUID();
  await mod.staffOperation(cash, "session-open", {
    id: sessionId,
    deviceId: device,
    opening: { USD: 0, KHR: 0 },
  });
  const quote = quoteCart(
    c.products,
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  const sale: OfflineSale = {
    schema: 1,
    eventId: randomUUID(),
    deviceId: device,
    catalogId: c.id,
    sessionId,
    occurredAt: new Date().toISOString(),
    staffId: cash.id,
    quote,
    cash: cashSettlement(quote.total, [{ currency: "USD", amount: 500 }]),
    customer: { name: "Guest", phone: "" },
  };
  const first = await mod.importOfflineSale(sale, cash);
  const second = await mod.importOfflineSale(
    JSON.parse(JSON.stringify(sale)),
    cash,
  );
  expect(second).toEqual(first);
  expect(first.exception).toContain("shortage");
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock")).rows[0].on_hand,
  ).toBe(-1);
  await expect(
    mod.importOfflineSale(
      { ...sale, customer: { name: "changed", phone: "" } },
      cash,
    ),
  ).rejects.toThrow("changed");
  expect((await pool.query("SELECT * FROM shop.sync_events")).rowCount).toBe(1);
});
it("cashier cannot adjust stock, refund, edit prices, or close sessions", async () => {
  for (const op of ["stock", "refund", "product", "session-close"])
    await expect(mod.staffOperation(cash, op, {})).rejects.toThrow(
      "Permission",
    );
  const stock = (await pool.query("SELECT * FROM shop.stock")).rows[0];
  await expect(
    mod.staffOperation(a, "stock", {
      productId: "book",
      quantity: 1,
      key: randomUUID(),
      reason: "count",
      expectedVersion: stock.version - 1,
    }),
  ).rejects.toThrow("Inventory changed");
});
it("cash drawer includes actual tender/change and detects a variance", async () => {
  const s = (await pool.query("SELECT * FROM shop.cash_sessions LIMIT 1"))
    .rows[0];
  const result = await mod.staffOperation(a, "session-close", {
    id: s.id,
    counted: { USD: 350, KHR: 0 },
  });
  expect(result.expected).toEqual({ USD: 350, KHR: 0 });
  expect(result.variance).toEqual({ USD: 0, KHR: 0 });
});
it("partial refunds are capped, taxed from original totals, and cannot restock by themselves", async () => {
  const o = (
    await pool.query("SELECT * FROM shop.orders WHERE channel='web' LIMIT 1")
  ).rows[0];
  const device = await mod.enroll(a, "refund till");
  const sessionId = randomUUID();
  await mod.staffOperation(a, "session-open", {
    id: sessionId,
    deviceId: device,
    opening: { USD: 10000, KHR: 0 },
  });
  const key = randomUUID();
  await mod.staffOperation(a, "refund", {
    orderId: o.id,
    key,
    amount: 100,
    reason: "test",
    externalReference: "sandbox-manual",
  });
  await mod.staffOperation(a, "refund", {
    orderId: o.id,
    key,
    amount: 100,
    reason: "test",
    externalReference: "sandbox-manual",
  });
  expect(
    (
      await pool.query(
        "SELECT refunded,refunded_tax FROM shop.orders WHERE id=$1",
        [o.id],
      )
    ).rows[0],
  ).toEqual({ refunded: 100, refunded_tax: 9 });
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock")).rows[0].on_hand,
  ).toBe(-1);
  await expect(
    mod.staffOperation(a, "refund", {
      orderId: o.id,
      key: randomUUID(),
      amount: 300,
      reason: "too much",
      externalReference: "sandbox-manual",
    }),
  ).rejects.toThrow("exceeds");
  const returnKey = randomUUID();
  await mod.staffOperation(a, "return", {
    orderId: o.id,
    key: returnKey,
    productId: "book",
    quantity: 1,
    restock: true,
    reason: "returned",
  });
  await mod.staffOperation(a, "return", {
    orderId: o.id,
    key: returnKey,
    productId: "book",
    quantity: 1,
    restock: true,
    reason: "returned",
  });
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock")).rows[0].on_hand,
  ).toBe(0);
});
it("revoked and expired offline capabilities cannot introduce another sale", async () => {
  const d = await mod.enroll(cash, "expiring till");
  const c = await mod.posCatalog(cash, d);
  const sessionId = randomUUID();
  await mod.staffOperation(cash, "session-open", {
    id: sessionId,
    deviceId: d,
    opening: { USD: 0, KHR: 0 },
  });
  const quote = quoteCart(
    c.products,
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  const sale: OfflineSale = {
    schema: 1,
    eventId: randomUUID(),
    deviceId: d,
    catalogId: c.id,
    sessionId,
    staffId: cash.id,
    occurredAt: new Date(Date.now() + 49 * 3600_000).toISOString(),
    quote,
    cash: cashSettlement(quote.total, [{ currency: "USD", amount: 500 }]),
    customer: { name: "Guest", phone: "" },
  };
  await expect(mod.importOfflineSale(sale, cash)).rejects.toThrow(
    "authorization",
  );
  await mod.staffOperation(a, "device-revoke", { id: d });
  await expect(
    mod.importOfflineSale(
      { ...sale, occurredAt: new Date().toISOString() },
      cash,
    ),
  ).rejects.toThrow("authorized");
});
it("a cashier cannot replay a manager discount under a restricted cashier catalog", async () => {
  await mod.staffOperation(a, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    cashierDiscountsEnabled: false,
    reason: "Require manager discounts in this test",
  });
  const d = await mod.enroll(cash, "restricted till");
  const c = await mod.posCatalog(cash, d);
  const sessionId = randomUUID();
  await mod.staffOperation(cash, "session-open", {
    id: sessionId,
    deviceId: d,
    opening: { USD: 0, KHR: 0 },
  });
  const discount = {
    type: "percent" as const,
    amount: 1000,
    reason: "manager discount",
  };
  const quote = quoteCart(
    c.products,
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
    {
      code: "POS: manager discount",
      type: "percent",
      amount: 1000,
      minimum: 0,
    },
  );
  await expect(
    mod.importOfflineSale(
      {
        schema: 1,
        eventId: randomUUID(),
        deviceId: d,
        catalogId: c.id,
        sessionId,
        staffId: cash.id,
        occurredAt: new Date().toISOString(),
        quote,
        discount,
        cash: cashSettlement(quote.total, [{ currency: "USD", amount: 500 }]),
        customer: { name: "Guest", phone: "" },
      },
      cash,
    ),
  ).rejects.toThrow("not authorized");
  await mod.staffOperation(a, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    cashierDiscountsEnabled: true,
    reason: "Restore cashier discounts",
  });
});
it("a lost stock-adjustment response can replay its original version safely", async () => {
  const s = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id=$1", ["book"])
  ).rows[0];
  const command = {
    productId: "book",
    quantity: 5,
    key: randomUUID(),
    reason: "replay proof",
    expectedVersion: s.version,
  };
  await mod.staffOperation(a, "stock", command);
  await mod.staffOperation(a, "stock", command);
  expect(
    (
      await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
        "book",
      ])
    ).rows[0].on_hand,
  ).toBe(s.on_hand + 5);
});
it("defaults to Favorites and restricts appearance changes to managers without touching selections", async () => {
  const { storefrontSettings } = await import("../../src/server/storefront");
  expect((await storefrontSettings()).selectionMode).toBe("favorites");
  await expect(
    mod.staffOperation(cash, "storefront-settings", { selectionMode: "cart" }),
  ).rejects.toThrow("Permission");
  await expect(
    mod.staffOperation(a, "storefront-settings", {
      selectionMode: "unsupported",
    }),
  ).rejects.toThrow("Favorites or Cart");
  await mod.staffOperation(a, "storefront-settings", { selectionMode: "cart" });
  expect((await storefrontSettings()).selectionMode).toBe("cart");
  await mod.staffOperation(a, "storefront-settings", {
    selectionMode: "favorites",
  });
  expect((await storefrontSettings()).selectionMode).toBe("favorites");
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE action='storefront-settings'",
      )
    ).rowCount,
  ).toBe(2);
});
it("validates and audits stock settings while preserving fields from older and concurrent clients", async () => {
  const { storefrontSettings } = await import("../../src/server/storefront");
  expect(await storefrontSettings()).toMatchObject({
    hideOutOfStock: true,
    lowStockThreshold: 100,
  });
  const before = await storefrontSettings();
  for (const lowStockThreshold of [-1, 1.5, "100", 1_000_001])
    await expect(
      mod.staffOperation(a, "storefront-settings", { lowStockThreshold }),
    ).rejects.toThrow("whole number");
  await expect(
    mod.staffOperation(a, "storefront-settings", { hideOutOfStock: "false" }),
  ).rejects.toThrow("whether to hide");
  await expect(
    mod.staffOperation(cash, "storefront-settings", { lowStockThreshold: 20 }),
  ).rejects.toThrow("Permission");
  expect(await storefrontSettings()).toEqual(before);
  await mod.staffOperation(a, "storefront-settings", {
    hideOutOfStock: false,
    lowStockThreshold: 25,
  });
  await mod.staffOperation(a, "storefront-settings", { selectionMode: "cart" });
  expect(await storefrontSettings()).toEqual({
    selectionMode: "cart",
    donationMode: false,
    hideOutOfStock: false,
    lowStockThreshold: 25,
    downloadSignup: true,
    khmerSearchEnabled: true,
  });
  // Check the two sequential edits before concurrent writes can retain the same threshold.
  const audit = (
    await pool.query(
      "SELECT detail FROM shop.audit WHERE action='storefront-settings' AND (detail->'after'->>'lowStockThreshold')::int=25",
    )
  ).rows;
  expect(audit).toHaveLength(2);
  expect(audit[0].detail.after.hideOutOfStock).toBe(false);
  await Promise.all([
    mod.staffOperation(a, "storefront-settings", { lowStockThreshold: 0 }),
    mod.staffOperation(a, "storefront-settings", { hideOutOfStock: true }),
  ]);
  expect(await storefrontSettings()).toEqual({
    selectionMode: "cart",
    donationMode: false,
    hideOutOfStock: true,
    lowStockThreshold: 0,
    downloadSignup: true,
    khmerSearchEnabled: true,
  });
  await mod.staffOperation(a, "storefront-settings", before);
});
it("creates an English book with one opening stock movement despite concurrent lost-response replay", async () => {
  const id = randomUUID();
  const p = product({
    id,
    sku: `NEW-${id}`,
    bookLanguage: "en",
    barcodes: [],
    title: { en: `Book ${id}`, km: "សៀវភៅ" },
    slug: { en: `book-${id}` },
    visible: ["en"],
  });
  const command = {
    product: p,
    initialStock: 24,
    stockReason: "Opening physical count",
    create: true,
  };
  await Promise.all([
    mod.staffOperation(a, "product", command),
    mod.staffOperation(a, "product", command),
  ]);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ on_hand: 24, reserved: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `initial:${id}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE target=$1 AND action='product'",
        [id],
      )
    ).rowCount,
  ).toBe(1);
  await expect(
    mod.staffOperation(a, "product", { ...command, initialStock: 25 }),
  ).rejects.toThrow("different details");
  await expect(
    mod.makeQuote([{ productId: id, quantity: 1 }], "km", "pickup"),
  ).rejects.toThrow();
  expect(
    (await mod.makeQuote([{ productId: id, quantity: 1 }], "en", "pickup"))
      .total,
  ).toBe(350);
});
it("saves generated shop codes as unique scannable identifiers and preserves them on replay", async () => {
  const id = randomUUID();
  const sku = generateBookCode();
  const p = product({
    id,
    sku,
    bookLanguage: "en",
    barcodes: [],
    title: { en: `Internal code ${id}` },
    slug: { en: `internal-${id}` },
    visible: ["en"],
  });
  const command = {
    product: p,
    create: true,
    initialStock: 3,
    stockReason: "Synthetic opening count",
  };
  await mod.staffOperation(a, "product", command);
  await mod.staffOperation(a, "product", command);
  expect(
    (await pool.query("SELECT sku FROM shop.products WHERE id=$1", [id])).rows,
  ).toEqual([{ sku }]);
  expect(
    (
      await pool.query("SELECT code FROM shop.barcodes WHERE product_id=$1", [
        id,
      ])
    ).rows,
  ).toEqual([{ code: sku.replaceAll("-", "") }]);
  const duplicateId = randomUUID();
  for (const identifiers of [
    { sku },
    {
      sku: generateBookCode(),
      barcodes: [sku.toLowerCase().replaceAll("-", " ")],
    },
  ])
    await expect(
      mod.staffOperation(a, "product", {
        ...command,
        product: {
          ...p,
          ...identifiers,
          id: duplicateId,
          slug: { en: duplicateId },
        },
      }),
    ).rejects.toThrow(/already (used|assigned)/);
  expect(
    (
      await pool.query("SELECT id FROM shop.products WHERE id=$1", [
        duplicateId,
      ])
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
        id,
      ])
    ).rows,
  ).toEqual([{ on_hand: 3 }]);
});
it("validates language, opening stock and duplicate identifiers atomically on the server", async () => {
  const id = randomUUID();
  const p = product({
    id,
    sku: `AUTH-${id}`,
    bookLanguage: "en",
    barcodes: [],
    title: { en: `Server ${id}` },
    slug: { en: `server-${id}` },
    visible: ["en"],
  });
  await expect(
    mod.staffOperation(a, "product", {
      product: { ...p, visible: ["en", "km"] },
      initialStock: 4,
      stockReason: "Count",
    }),
  ).rejects.toThrow("English shop");
  await expect(
    mod.staffOperation(a, "product", { product: p, initialStock: 4 }),
  ).rejects.toThrow("reference");
  await expect(
    mod.staffOperation(a, "product", {
      product: { ...p, bookLanguage: undefined },
    }),
  ).rejects.toThrow("language");
  await expect(
    mod.staffOperation(a, "product", {
      product: { ...p, sku: "BOOK-1" },
      initialStock: 4,
      stockReason: "Count",
    }),
  ).rejects.toThrow("SKU");
  await expect(
    mod.staffOperation(a, "product", {
      product: { ...p, barcodes: ["BOOK-1"] },
      initialStock: 4,
      stockReason: "Count",
    }),
  ).rejects.toThrow("barcode");
  // One price in every shop: a second shop price is refused, not saved.
  const policy = {
    price: p.price + 100,
    taxBps: 0,
    choices: [],
    posPrice: null,
    posChoices: [],
    posTaxBps: 0,
  };
  await expect(
    mod.staffOperation(a, "product", {
      product: { ...p, localePolicies: { en: policy } },
      initialStock: 4,
      stockReason: "Count",
    }),
  ).rejects.toThrow("one price in every shop");
  expect(
    (await pool.query("SELECT * FROM shop.products WHERE id=$1", [id]))
      .rowCount,
  ).toBe(0);
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id=$1", [id]))
      .rowCount,
  ).toBe(0);
});
it("saves drafts and normal edits without resetting inventory or overwriting a newer edit", async () => {
  const id = randomUUID();
  const p = product({
    id,
    sku: `DRAFT-${id}`,
    bookLanguage: "km",
    barcodes: [],
    title: { km: `សៀវភៅ ${id}`, en: `Draft book ${id}` },
    slug: { en: `draft-en-${id}`, km: `draft-km-${id}` },
    active: false,
  });
  for (const title of [{ km: p.title.km }, { en: p.title.en }]) {
    await expect(
      mod.staffOperation(a, "product", {
        product: { ...p, title },
        initialStock: 8,
        stockReason: "Draft book delivery",
        create: true,
      }),
    ).rejects.toThrow(title.km ? "English translation" : "Khmer title");
  }
  expect(
    (await pool.query("SELECT * FROM shop.products WHERE id=$1", [id]))
      .rowCount,
  ).toBe(0);
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id=$1", [id]))
      .rowCount,
  ).toBe(0);
  await mod.staffOperation(a, "product", {
    product: p,
    initialStock: 8,
    stockReason: "Draft book delivery",
    create: true,
  });
  const saved = (await mod.catalog()).find((x) => x.id === id)!;
  expect(saved.active).toBe(false);
  await mod.staffOperation(a, "product", {
    product: { ...saved, active: true },
  });
  await expect(
    mod.staffOperation(a, "product", { product: { ...saved, price: 999 } }),
  ).rejects.toThrow("Catalog changed");
  expect(
    (
      await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
        id,
      ])
    ).rows[0].on_hand,
  ).toBe(8);
  const published = (await mod.catalog()).find((x) => x.id === id)!;
  expect(published.publishedAt?.km).toBeTruthy();
  expect(published.publishedAt?.en).toBeTruthy();
});

it("keeps authoritative first-publication dates through product edits and republishing", async () => {
  const id = randomUUID();
  await mod.staffOperation(a, "product", {
    product: product({
      id,
      sku: `DATE-${id}`,
      barcodes: [],
      bookLanguage: "en",
      visible: ["en"],
      slug: { en: `date-${id}` },
      publishedAt: { en: "2099-01-01T00:00:00Z" },
    }),
  });
  const first = (await mod.catalog()).find((p) => p.id === id)!;
  expect(Date.parse(first.publishedAt!.en!)).toBeLessThanOrEqual(Date.now());
  await mod.staffOperation(a, "product", {
    product: {
      ...first,
      active: false,
      publishedAt: { en: "2099-01-01T00:00:00Z" },
    },
  });
  const draft = (await mod.catalog()).find((p) => p.id === id)!;
  await mod.staffOperation(a, "product", {
    product: { ...draft, active: true, publishedAt: {} },
  });
  expect((await mod.catalog()).find((p) => p.id === id)!.publishedAt).toEqual(
    first.publishedAt,
  );
});

it("persists the printed page count through the product operation and publishes it", async () => {
  const p = product({
    id: "pages-test",
    sku: "PAGES-TEST",
    barcodes: [],
    slug: { en: "pages-test", km: "pages-test" },
    bookLanguage: "km",
    managed: false,
    pages: 158,
  });
  await mod.staffOperation(a, "product", { product: p });
  let saved = (await mod.catalog()).find((x) => x.id === p.id)!;
  expect(saved.pages).toBe(158);
  expect(mod.publicProduct(saved).pages).toBe(158);
  await expect(
    mod.staffOperation(a, "product", { product: { ...saved, pages: 0 } }),
  ).rejects.toThrow();
  const cleared = { ...saved };
  delete cleared.pages;
  await mod.staffOperation(a, "product", { product: cleared });
  saved = (await mod.catalog()).find((x) => x.id === p.id)!;
  expect(saved.pages).toBeUndefined();
});

it("persists and removes file metadata through the authorized product operation without stock effects", async () => {
  const p = product({
    id: "resource-test",
    sku: "RESOURCE-TEST",
    barcodes: [],
    slug: { en: "resource-test", km: "resource-test" },
    bookLanguage: "km",
    managed: false,
    resources: [
      {
        id: "sample",
        url: "/api/media/file/sample.pdf",
        format: "pdf",
        language: "en",
        kind: "sample",
        shops: ["en", "km"],
      },
    ],
  });
  await mod.staffOperation(a, "product", { product: p });
  let saved = (await mod.catalog()).find((x) => x.id === p.id)!;
  expect(saved.resources).toEqual(p.resources);
  expect(mod.publicProduct(saved).resources).toEqual(p.resources);
  expect(saved.bookLanguage).toBe("km");
  const legacyWriter = { ...saved };
  delete legacyWriter.resources;
  await mod.staffOperation(a, "product", { product: legacyWriter });
  saved = (await mod.catalog()).find((x) => x.id === p.id)!;
  expect(saved.resources).toEqual(p.resources);
  await expect(
    mod.staffOperation(cash, "product", { product: saved }),
  ).rejects.toThrow();
  await expect(
    mod.staffOperation(a, "product", {
      product: {
        ...saved,
        resources: [
          ...saved.resources!,
          { ...saved.resources![0], id: "duplicate" },
        ],
      },
    }),
  ).rejects.toThrow();
  await mod.staffOperation(a, "product", {
    product: { ...saved, resources: [] },
  });
  saved = (await mod.catalog()).find((x) => x.id === p.id)!;
  expect(saved.resources).toEqual([]);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [p.id],
      )
    ).rows[0],
  ).toEqual({ on_hand: 0, reserved: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE product_id=$1", [
        p.id,
      ])
    ).rowCount,
  ).toBe(0);
});

it("snapshots authorized receipt identity for web, offline and retried orders without rewriting history", async () => {
  const { receiptIdentitySchema } =
    await import("../../src/domain/receipts");
  const { receiptIdentity, storeDetails, shopPickupContact } =
    await import("../../src/server/receipts");
  const initial = await receiptIdentity();
  const settings = {
    ...initial,
    displayName: "Test shop",
    legalName: "Original Legal Entity",
    address: "Test address",
    phone: "+1 202 555 0100",
    officeHoursEn: "Monday only, 9 am–noon",
    officeHoursKm: "ថ្ងៃចន្ទ ម៉ោង ៩–១២",
  };
  await expect(
    mod.staffOperation(cash, "receipt-settings", settings),
  ).rejects.toThrow("Permission denied");
  const first = receiptIdentitySchema.parse(
    await mod.staffOperation(a, "receipt-settings", settings),
  );
  expect(first.version).toBe(initial.version + 1);
  expect((await storeDetails()).officeHoursEn).toBe(settings.officeHoursEn);
  await expect(
    mod.staffOperation(a, "receipt-settings", settings),
  ).rejects.toThrow("Store details changed");
  const p = product({
    id: randomUUID(),
    sku: `RECEIPT-${randomUUID()}`,
    managed: false,
    price: 300,
    choices: [],
    posChoices: [],
    taxBps: 0,
    posTaxBps: 0,
  });
  await mod.staffOperation(a, "product", {
    product: {
      ...p,
      slug: { en: p.id, km: p.id },
      bookLanguage: "km",
      barcodes: [],
    },
    create: true,
  });
  const input = {
    items: [{ productId: p.id, quantity: 1 }],
    locale: "en" as const,
    method: "pickup" as const,
    payment: "person" as const,
    customer: {
      name: "Receipt customer",
      phone: "12345678",
      email: "receipt@example.test",
    },
    key: randomUUID(),
  };
  const web = await mod.placeOrder(input);
  expect(
    (
      await pool.query("SELECT * FROM shop.marketing_contacts WHERE email=$1", [
        input.customer.email,
      ])
    ).rowCount,
  ).toBe(0);
  expect(web.order.receipt).toEqual(first);
  expect(web.order.receipt).not.toHaveProperty("officeHoursEn");
  const deviceId = await mod.enroll(a, "receipt till");
  const snap = await mod.posCatalog(a, deviceId);
  expect(snap.policy.receipt).toEqual(first);
  const second = receiptIdentitySchema.parse(
    await mod.staffOperation(a, "receipt-settings", {
      ...first,
      legalName: "Later Legal Entity",
      logo: "",
    }),
  );
  // The legacy receipt-only write above preserves hours set by a newer client.
  expect((await storeDetails()).officeHoursKm).toBe(settings.officeHoursKm);
  expect(await shopPickupContact()).toEqual({
    address: settings.address,
    phone: settings.phone,
    hours: { en: settings.officeHoursEn, km: settings.officeHoursKm },
  });
  await expect(
    mod.staffOperation(a, "receipt-settings", {
      ...second,
      officeHoursEn: null,
    }),
  ).rejects.toThrow();
  expect(await receiptIdentity()).toEqual(second);
  expect((await mod.placeOrder(input)).order.receipt).toEqual(first);
  expect((await mod.getOrder(web.order.id, web.token)).receipt).toEqual(first);
  expect(
    (await mod.placeOrder({ ...input, key: randomUUID() })).order.receipt,
  ).toEqual(second);
  const sessionId = randomUUID();
  await mod.staffOperation(a, "session-open", {
    id: sessionId,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const q = quoteCart(snap.products, input.items, "en", "pickup", "pos");
  const sale: OfflineSale = {
    schema: 1,
    eventId: randomUUID(),
    deviceId,
    catalogId: snap.id,
    sessionId,
    staffId: a.id,
    occurredAt: new Date().toISOString(),
    quote: q,
    cash: cashSettlement(
      q.total,
      [{ currency: "USD", amount: q.total }],
      snap.policy.rate,
      "USD",
    ),
    customer: input.customer,
  };
  const result = await mod.importOfflineSale(sale, a);
  expect(
    (
      await pool.query("SELECT receipt FROM shop.orders WHERE id=$1", [
        result.orderId,
      ])
    ).rows[0].receipt,
  ).toEqual(first);
  expect((await mod.importOfflineSale(sale, a)).orderId).toBe(result.orderId);
  expect(
    (
      await pool.query(
        "SELECT dedupe,data FROM shop.outbox WHERE kind='order-email' AND data->>'orderId'=$1",
        [result.orderId],
      )
    ).rows,
  ).toEqual([
    {
      dedupe: `${result.orderId}:paid`,
      data: { orderId: result.orderId, event: "paid" },
    },
  ]);
  // Queued pre-extension catalogs remain valid and retain original identity.
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.outbox WHERE kind='staff-order-email' AND data->>'orderId'=$1",
        [result.orderId],
      )
    ).rowCount,
  ).toBe(0);
  await pool.query(
    "UPDATE shop.catalogs SET policy=policy-'receipt' WHERE id=$1",
    [snap.id],
  );
  const old = await mod.importOfflineSale(
    { ...sale, eventId: randomUUID() },
    a,
  );
  expect(
    (
      await pool.query("SELECT receipt FROM shop.orders WHERE id=$1", [
        old.orderId,
      ])
    ).rows[0].receipt,
  ).toBeNull();
  await mod.staffOperation(a, "receipt-settings", {
    ...originalReceiptIdentity,
    version: second.version,
  });
});

async function sharedStockCart(
  bundleFirst: boolean,
  onHand: number,
  backorder = false,
  bundleBackorder = true,
) {
  const suffix = randomUUID();
  const first = product({ id: `a-stock-${suffix}`, sku: `FIRST-${suffix}` });
  const book = product({
    id: `z-stock-${suffix}`,
    sku: `SHARED-${suffix}`,
    backorder,
  });
  const bundle = product({
    id: `bundle-${suffix}`,
    sku: `BUNDLE-${suffix}`,
    managed: false,
    backorder: bundleBackorder,
    components: [{ productId: book.id, quantity: 2 }],
  });
  for (const p of [first, book, bundle]) {
    await pool.query(
      "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)",
      [p.id, p.sku, JSON.stringify(p)],
    );
    await pool.query("INSERT INTO shop.stock VALUES($1,$2,0,1)", [
      p.id,
      p.id === book.id ? onHand : 5,
    ]);
  }
  const shared = [book, bundle].map((p) => ({ productId: p.id, quantity: 1 }));
  return {
    first,
    book,
    bundle,
    input: {
      items: [
        { productId: first.id, quantity: 1 },
        ...(bundleFirst ? shared.reverse() : shared),
      ],
      locale: "en" as const,
      method: "pickup" as const,
      payment: "payway" as const,
      customer: { name: "Shared stock test", phone: "+12025550100" },
      key: randomUUID(),
    },
  };
}

it.each([
  { bundleFirst: false, bundleBackorder: true, onHand: 0, required: 1 },
  { bundleFirst: true, bundleBackorder: true, onHand: 0, required: 1 },
  { bundleFirst: false, bundleBackorder: false, onHand: 2, required: 3 },
  { bundleFirst: true, bundleBackorder: false, onHand: 2, required: 3 },
])(
  "rolls back shared-stock shortages regardless of line order ($bundleFirst, $bundleBackorder)",
  async ({ bundleFirst, bundleBackorder, onHand, required }) => {
    const { first, book, bundle, input } = await sharedStockCart(
      bundleFirst,
      onHand,
      false,
      bundleBackorder,
    );
    const ids = [first.id, book.id, bundle.id];
    const before = (
      await pool.query(
        "SELECT * FROM shop.stock WHERE product_id=ANY($1::text[]) ORDER BY product_id",
        [ids],
      )
    ).rows;
    await expect(mod.placeOrder(input)).rejects.toThrow("Not enough stock");
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.stock WHERE product_id=ANY($1::text[]) ORDER BY product_id",
          [ids],
        )
      ).rows,
    ).toEqual(before);
    expect(
      (
        await pool.query("SELECT * FROM shop.orders WHERE idempotency_key=$1", [
          input.key,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.reservations WHERE product_id=ANY($1::text[])",
          [ids],
        )
      ).rowCount,
    ).toBe(0);

    // Stock must cover every contribution that cannot backorder.
    await pool.query("UPDATE shop.stock SET on_hand=$2 WHERE product_id=$1", [
      book.id,
      required,
    ]);
    const [created, replay] = await Promise.all([
      mod.placeOrder(input),
      mod.placeOrder(input),
    ]);
    expect(replay.order.id).toBe(created.order.id);
    expect(
      (
        await pool.query(
          "SELECT product_id,quantity,state FROM shop.reservations WHERE order_id=$1 ORDER BY product_id",
          [created.order.id],
        )
      ).rows,
    ).toEqual([
      { product_id: first.id, quantity: 1, state: "active" },
      { product_id: book.id, quantity: 3, state: "active" },
    ]);
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
          [book.id],
        )
      ).rows[0],
    ).toEqual({ on_hand: required, reserved: 3 });
  },
);

it.each([false, true])(
  "preserves sufficient-stock and all-backorder carts (bundle first: %s)",
  async (bundleFirst) => {
    for (const policy of [
      { onHand: 3, backorder: false },
      { onHand: 0, backorder: true },
      { onHand: -1, backorder: true },
    ]) {
      const { book, input } = await sharedStockCart(
        bundleFirst,
        policy.onHand,
        policy.backorder,
      );
      const created = await mod.placeOrder(input);
      expect((await mod.placeOrder(input)).order.id).toBe(created.order.id);
      expect(
        (
          await pool.query(
            "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
            [book.id],
          )
        ).rows[0],
      ).toEqual({ on_hand: policy.onHand, reserved: 3 });
      expect(
        (
          await pool.query(
            "SELECT quantity FROM shop.reservations WHERE order_id=$1 AND product_id=$2",
            [created.order.id, book.id],
          )
        ).rows,
      ).toEqual([{ quantity: 3 }]);
    }
  },
);

it("prices every book with the shop's one tax rate without repricing prepared tills", async () => {
  // A book imported as tax-free online, at POS and in each shop's policy.
  const p = product({
    id: "tax-book",
    sku: "TAX-BOOK",
    barcodes: [],
    price: 1100,
    taxBps: 0,
    posTaxBps: 0,
    managed: true,
    slug: { en: "tax-book", km: "tax-book" },
    localePolicies: {
      en: {
        price: 1100,
        posPrice: null,
        choices: [],
        posChoices: [],
        taxBps: 0,
        posTaxBps: 0,
      },
      km: {
        price: 1100,
        posPrice: null,
        choices: [],
        posChoices: [],
        taxBps: 0,
        posTaxBps: 0,
      },
    },
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    p.id,
    p.sku,
    JSON.stringify(p),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,5,0,1)", [p.id]);
  const priced = async () => (await mod.catalog()).find((x) => x.id === p.id)!;
  const tax = (bps: number) => taxIncluded(1100, bps);
  try {
    // A saved shop rate governs every book.
    expect(await mod.taxPolicy()).toEqual({
      mode: "included",
      rateBps: 1000,
      version: "tax-included-1000-v2",
    });
    let book = await priced();
    expect([book.taxBps, book.posTaxBps]).toEqual([1000, 1000]);
    expect(book.localePolicies?.km).toMatchObject({
      taxBps: 1000,
      posTaxBps: 1000,
    });
    for (const locale of ["en", "km"] as const) {
      const q = quoteCart([book], [{ productId: p.id, quantity: 1 }], locale);
      // Prices include tax: the customer pays the same; 10% of it is tax.
      expect([q.total, q.tax]).toEqual([1100, tax(1000)]);
    }

    // A till prepared at 10%.
    const deviceId = await mod.enroll(a, "tax till");
    const before = await mod.posCatalog(a, deviceId);
    const posQuote = quoteCart(
      before.products,
      [{ productId: p.id, quantity: 1 }],
      "en",
      "pickup",
      "pos",
    );
    expect(posQuote.tax).toBe(tax(1000));

    // Only managers and admins change it, to a whole number of basis points.
    await expect(
      mod.staffOperation(cash, "tax-policy", {
        mode: "included",
        rateBps: 750,
      }),
    ).rejects.toThrow();
    for (const rateBps of [-1, 10001, 750.5, "750", null])
      await expect(
        mod.staffOperation(a, "tax-policy", { mode: "included", rateBps }),
      ).rejects.toThrow("tax rate");
    expect((await mod.taxPolicy()).rateBps).toBe(1000);
    await mod.staffOperation(a, "tax-policy", {
      mode: "included",
      rateBps: 750,
    });
    expect(await mod.taxPolicy()).toEqual({
      mode: "included",
      rateBps: 750,
      version: "tax-included-750-v2",
    });
    const audited = (
      await pool.query(
        "SELECT * FROM shop.audit WHERE target='tax-policy' ORDER BY 6 DESC LIMIT 1",
      )
    ).rows[0];
    expect(JSON.stringify(audited)).toContain('"rateBps":1000');
    expect(JSON.stringify(audited)).toContain('"rateBps":750');

    // New quotes and newly prepared tills use 7.5%.
    book = await priced();
    expect(
      quoteCart([book], [{ productId: p.id, quantity: 1 }], "km").tax,
    ).toBe(tax(750));
    const after = await mod.posCatalog(a, deviceId);
    expect(after.products.find((x) => x.id === p.id)!.posTaxBps).toBe(750);

    // A sale queued on the till prepared at 10% still imports as sold.
    const sessionId = randomUUID();
    await mod.staffOperation(a, "session-open", {
      id: sessionId,
      deviceId,
      opening: { USD: 0, KHR: 0 },
    });
    const sale: OfflineSale = {
      schema: 1,
      eventId: randomUUID(),
      deviceId,
      catalogId: before.id,
      sessionId,
      staffId: a.id,
      occurredAt: new Date().toISOString(),
      quote: posQuote,
      cash: cashSettlement(
        posQuote.total,
        [{ currency: "USD", amount: posQuote.total }],
        before.policy.rate,
        "USD",
      ),
      customer: { name: "Guest", phone: "" },
    };
    const imported = await mod.importOfflineSale(sale, a);
    const order = (
      await pool.query("SELECT quote FROM shop.orders WHERE id=$1", [
        imported.orderId,
      ])
    ).rows[0];
    expect(order.quote.tax).toBe(tax(1000));

    // Saving a book stores the shop rate, whatever rate the client sends.
    await mod.staffOperation(a, "product", {
      product: { ...book, taxBps: 0, posTaxBps: 0 },
    });
    const stored = (
      await pool.query("SELECT data FROM shop.products WHERE id=$1", [p.id])
    ).rows[0].data;
    expect([
      stored.taxBps,
      stored.posTaxBps,
      stored.localePolicies.en.taxBps,
    ]).toEqual([750, 750, 750]);
  } finally {
    await pool.query("DELETE FROM shop.settings WHERE key='tax'");
  }
  expect(await mod.taxPolicy()).toMatchObject(brand.operations.tax);
});

it("switches between tax included, added and none without repricing prepared tills or completed sales", async () => {
  const p = product({
    id: "mode-book",
    sku: "MODE-BOOK",
    barcodes: [],
    price: 1100,
    managed: true,
    slug: { en: "mode-book", km: "mode-book" },
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    p.id,
    p.sku,
    JSON.stringify(p),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,20,0,1)", [p.id]);
  const one = [{ productId: p.id, quantity: 1 }];
  const web = () => mod.makeQuote(one, "en", "pickup");
  const setTax = (mode: unknown, rateBps = 1000) =>
    mod.staffOperation(a, "tax-policy", { mode, rateBps });
  const deviceId = await mod.enroll(a, "tax mode till");
  const sessionId = randomUUID();
  await mod.staffOperation(a, "session-open", {
    id: sessionId,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const till = async () => {
    const c = await mod.posCatalog(a, deviceId);
    return { c, quote: quoteCart(c.products, one, "en", "pickup", "pos") };
  };
  const sell = (
    c: Awaited<ReturnType<typeof mod.posCatalog>>,
    quote: ReturnType<typeof quoteCart>,
  ) =>
    mod.importOfflineSale(
      {
        schema: 1,
        eventId: randomUUID(),
        deviceId,
        catalogId: c.id,
        sessionId,
        staffId: a.id,
        occurredAt: new Date().toISOString(),
        quote,
        cash: cashSettlement(
          quote.total,
          [{ currency: "USD", amount: quote.total }],
          c.policy.rate,
          "USD",
        ),
        customer: { name: "Guest", phone: "" },
      },
      a,
    );
  const saved = async (orderId: string) =>
    (await pool.query("SELECT quote FROM shop.orders WHERE id=$1", [orderId]))
      .rows[0].quote;
  try {
    await seedTax();
    // A till prepared while prices include tax.
    const included = await till();
    expect([included.quote.total, included.quote.tax]).toEqual([1100, 100]);
    expect(included.quote).not.toHaveProperty("taxMode");

    // The mode is required and must be one of the three.
    for (const mode of [undefined, "", "exclusive", "ADDED", 1])
      await expect(setTax(mode)).rejects.toThrow(
        "Choose whether prices include tax, tax is added, or there is no tax.",
      );
    await expect(
      mod.staffOperation(cash, "tax-policy", { mode: "added", rateBps: 1000 }),
    ).rejects.toThrow();
    expect((await mod.taxPolicy()).mode).toBe("included");

    // Adding tax: customers pay the price plus 10%, online and at a till
    // prepared after the change.
    await setTax("added");
    const audited = (
      await pool.query(
        "SELECT detail FROM shop.audit WHERE target='tax-policy' ORDER BY created_at DESC LIMIT 1",
      )
    ).rows[0].detail;
    expect(audited).toEqual({
      before: { mode: "included", rateBps: 1000 },
      after: { mode: "added", rateBps: 1000 },
    });
    expect(await web()).toMatchObject({
      subtotal: 1100,
      tax: 110,
      total: 1210,
      taxMode: "added",
      taxRateBps: 1000,
    });
    expect(
      mod.publicProduct((await mod.catalog()).find((x) => x.id === p.id)!)
        .taxMode,
    ).toBe("added");
    const added = await till();
    expect(added.c.products.find((x) => x.id === p.id)!.taxMode).toBe("added");
    expect([added.quote.total, added.quote.tax]).toEqual([1210, 110]);

    // The till prepared earlier still sells at its own setting.
    const early = await sell(included.c, included.quote);
    expect(await saved(early.orderId)).toMatchObject({
      total: 1100,
      tax: 100,
    });
    expect(await saved(early.orderId)).not.toHaveProperty("taxMode");
    const late = await sell(added.c, added.quote);
    expect(await saved(late.orderId)).toMatchObject({
      total: 1210,
      tax: 110,
      taxMode: "added",
    });

    // A till that priced an "added" catalog with tax included (an outdated
    // app) is refused as a visible conflict, never repriced.
    const outdated = { ...added.quote, total: 1100, tax: 100 };
    delete (outdated as Partial<typeof outdated>).taxMode;
    delete (outdated as Partial<typeof outdated>).taxRateBps;
    outdated.lines = [{ ...added.quote.lines[0], tax: 100 }];
    outdated.version = "woo-inclusive-line-v1";
    await expect(sell(added.c, outdated)).rejects.toThrow(
      "Sale totals do not match its saved catalog",
    );

    // No tax: customers pay the price and nothing is reported as tax.
    await setTax("none");
    expect(await mod.taxPolicy()).toMatchObject({
      mode: "none",
      rateBps: 1000,
    });
    expect(await web()).toMatchObject({
      total: 1100,
      tax: 0,
      shippingTax: 0,
      taxMode: "none",
    });
    expect(await mod.makeQuote(one, "km", "delivery")).toMatchObject({
      shipping: 500,
      shippingTax: 0,
      tax: 0,
      total: 1600,
    });
    // The till prepared while tax was added still sells with tax added.
    const after = await sell(added.c, added.quote);
    expect(await saved(after.orderId)).toMatchObject({
      total: 1210,
      taxMode: "added",
    });

    // Books are stored without a mode, whatever the client sends.
    await mod.staffOperation(a, "product", {
      product: {
        ...(await mod.catalog()).find((x) => x.id === p.id)!,
        taxMode: "added",
      },
    });
    expect(
      (await pool.query("SELECT data FROM shop.products WHERE id=$1", [p.id]))
        .rows[0].data,
    ).not.toHaveProperty("taxMode");
  } finally {
    await pool.query("DELETE FROM shop.settings WHERE key='tax'");
  }
});

it("validates the Khmer module, audits changes, preserves older clients and snapshots POS policy", async () => {
  const { storefrontSettings } = await import("../../src/server/storefront");
  const before = await storefrontSettings();
  const deviceId = await mod.enroll(a, "Khmer search test");
  for (const invalid of ["false", null, 1])
    await expect(
      mod.staffOperation(a, "storefront-settings", {
        khmerSearchEnabled: invalid,
      }),
    ).rejects.toThrow("Khmer search");
  await expect(
    mod.staffOperation(cash, "storefront-settings", {
      khmerSearchEnabled: false,
    }),
  ).rejects.toThrow("Permission");
  expect(await storefrontSettings()).toEqual(before);
  try {
    await mod.staffOperation(a, "storefront-settings", {
      khmerSearchEnabled: true,
    });
    const prepared = await mod.posCatalog(a, deviceId);
    expect(prepared.policy.khmerSearchEnabled).toBe(true);
    expect(prepared.policy.khmerSearchWords).toBeInstanceOf(Array);
    await mod.staffOperation(a, "storefront-settings", {
      khmerSearchEnabled: false,
    });
    await mod.staffOperation(a, "storefront-settings", {
      selectionMode: "cart",
    });
    expect((await storefrontSettings()).khmerSearchEnabled).toBe(false);
    expect((await mod.posCatalog(a, deviceId)).policy.khmerSearchEnabled).toBe(
      false,
    );
    const stored = (
      await pool.query("SELECT policy FROM shop.catalogs WHERE id=$1", [
        prepared.id,
      ])
    ).rows[0].policy;
    expect(stored.khmerSearchEnabled).toBe(true);
    expect(stored.khmerSearchWords).toEqual(prepared.policy.khmerSearchWords);
    expect(prepared.policy.khmerSearchEnabled).toBe(true);
    const audit = (
      await pool.query(
        "SELECT detail FROM shop.audit WHERE action='storefront-settings' AND detail->'after'->>'khmerSearchEnabled'='false'",
      )
    ).rows;
    expect(
      audit.some(
        ({ detail }) =>
          detail.before.khmerSearchEnabled === true &&
          detail.after.khmerSearchEnabled === false,
      ),
    ).toBe(true);
  } finally {
    await mod.staffOperation(a, "storefront-settings", before);
  }
});

it("snapshots donation wording online and offline without changing quotes or retry identity", async () => {
  const previous = await storefrontSettings();
  const tax = await mod.taxPolicy();
  const book = product({ id: "donation-book", sku: "DONATION-BOOK", managed: false });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
  const items = [{ productId: book.id, quantity: 1 }];
  const device = await mod.enroll(cash, "Donation test till");
  const input = {
    items,
    locale: "en",
    method: "pickup",
    payment: "person",
    customer: { name: "Donation test", phone: "+12025550100" },
    key: randomUUID(),
  } as const;
  try {
    await expect(
      mod.staffOperation(cash, "storefront-settings", { donationMode: true }),
    ).rejects.toThrow("Permission");
    await expect(
      mod.staffOperation(a, "storefront-settings", { donationMode: "true" }),
    ).rejects.toThrow("enable donation mode");

    await mod.staffOperation(a, "storefront-settings", { donationMode: false });
    const regular = await mod.placeOrder(input);
    expect(regular.order.donation_mode).toBe(false);
    const oldCatalog = await mod.posCatalog(cash, device);
    expect(oldCatalog.policy.donationMode).toBe(false);

    await mod.staffOperation(a, "storefront-settings", { donationMode: true });
    await mod.staffOperation(a, "storefront-settings", { selectionMode: previous.selectionMode });
    expect((await storefrontSettings()).donationMode).toBe(true);
    expect(await mod.taxPolicy()).toEqual(tax);

    const donationInput = { ...input, key: randomUUID() };
    const donation = await mod.placeOrder(donationInput);
    expect(donation.order.donation_mode).toBe(true);
    expect(donation.order.quote).toEqual(regular.order.quote);
    const bank = await mod.placeOrder({
      ...input,
      channel: "pos",
      payment: "payway",
      key: randomUUID(),
    }, cash);
    expect(bank.order.donation_mode).toBe(true);

    const catalog = await mod.posCatalog(cash, device);
    expect(catalog.policy.donationMode).toBe(true);
    const sessionId = randomUUID();
    await mod.staffOperation(cash, "session-open", {
      id: sessionId,
      deviceId: device,
      opening: { USD: 0, KHR: 0 },
    });
    const quote = quoteCart(catalog.products, items, "en", "pickup", "pos");
    const sale: OfflineSale = {
      schema: 1,
      eventId: randomUUID(),
      deviceId: device,
      catalogId: catalog.id,
      sessionId,
      staffId: cash.id,
      occurredAt: new Date().toISOString(),
      quote,
      cash: cashSettlement(quote.total, [{ currency: "USD", amount: quote.total }], catalog.policy.rate),
      customer: { name: "Guest", phone: "" },
    };

    await mod.staffOperation(a, "storefront-settings", { donationMode: false });
    const retry = await mod.placeOrder(donationInput);
    expect(retry.order.id).toBe(donation.order.id);
    expect(retry.order.donation_mode).toBe(true);
    const synced = await mod.importOfflineSale(sale, cash);
    expect(await mod.importOfflineSale(sale, cash)).toEqual(synced);
    expect(await mod.getOrder(synced.orderId, undefined, cash)).toMatchObject({
      quote,
      donation_mode: true,
    });

    const legacy = await pool.query(
      "UPDATE shop.catalogs SET policy = policy - 'donationMode' WHERE id=$1",
      [oldCatalog.id],
    );
    expect(legacy.rowCount).toBe(1);
    const regularSync = await mod.importOfflineSale({
      ...sale,
      eventId: randomUUID(),
      catalogId: oldCatalog.id,
    }, cash);
    expect((await mod.getOrder(regularSync.orderId, undefined, cash)).donation_mode).toBe(false);
  } finally {
    await mod.staffOperation(a, "storefront-settings", previous);
  }
});

it("queues one confirmation only on explicit checkout opt-in", async () => {
  const id = randomUUID();
  const p = product({
    id,
    sku: id,
    bookLanguage: "km",
    managed: false,
    barcodes: [],
    slug: { en: id, km: id },
  });
  await mod.staffOperation(a, "product", { product: p, create: true });
  const order = {
    items: [{ productId: id, quantity: 1 }],
    locale: "en" as const,
    method: "pickup" as const,
    payment: "person" as const,
    customer: {
      name: "Reader",
      phone: "+12025550105",
      email: "optin@example.test",
    },
    key: randomUUID(),
    newsletterOptIn: true,
  };
  await mod.placeOrder(order);
  await mod.placeOrder(order);
  expect(
    (
      await pool.query(
        "SELECT status FROM shop.marketing_contacts WHERE email=$1",
        [order.customer.email],
      )
    ).rows,
  ).toEqual([{ status: "pending" }]);
  expect(
    (
      await pool.query("SELECT status FROM shop.consents WHERE email=$1", [
        order.customer.email,
      ])
    ).rows,
  ).toEqual([{ status: "pending-confirmation" }]);
});
