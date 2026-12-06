import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { businessDay, shiftDay } from "../../src/domain/analytics";
import {
  deriveResellerBalance,
  planResellerFifo,
  resellerNetUnit,
  resellerTaxTotals,
  RESELLER_PDF_MAX_BYTES,
  RESELLER_UPLOAD_MAX_BYTES,
  type RecordResellerDeliveryInput,
  type RecordResellerSalesReportInput,
  type RecordResellerReturnInput,
  type ResellerLedgerInput,
} from "../../src/domain/resellers";
import type { Actor, Product } from "../../src/domain/types";
import { product } from "./fixtures";
import { minimalResellerPdf } from "./reseller-pdf-fixture";

const database = new URL(
  process.env.TEST_DATABASE_URL ?? "postgres://invalid/",
);
if (
  !["127.0.0.1", "localhost"].includes(database.hostname) ||
  !database.pathname.endsWith("_test")
)
  throw Error("Use a separate loopback *_test database");
process.env.DATABASE_URL = database.toString();
process.env.APP_ENV = "local";
process.env.PAYLOAD_SECRET = "resellers-test-only-not-a-runtime-secret";

const admin: Actor = { id: "rsl-admin", role: "admin" };
const manager: Actor = { id: "rsl-manager", role: "manager" };
const cashier: Actor = { id: "rsl-cashier", role: "cashier" };
const fulfillment: Actor = { id: "rsl-fulfillment", role: "fulfillment" };
const reader: Actor = { id: "rsl-reader", role: "reader" };

vi.mock("../../src/server/auth", async (importOriginal) => {
  const auth = await importOriginal<typeof import("../../src/server/auth")>();
  return {
    ...auth,
    actor: async (headers: Headers) => {
      const staff = [admin, manager, cashier, fulfillment, reader].find(
        (a) => a.id === headers.get("x-test-staff"),
      );
      if (!staff) throw new auth.ShopError("Sign in to continue", 401);
      return staff;
    },
  };
});

const { pool } = await import("../../src/server/db");
const { placeOrder, confirmPayment } =
  await import("../../src/server/commerce");
const { sortedProductIds } = await import("../../src/server/reseller-store");
const r = await import("../../src/server/resellers");
const routes = await import("../../src/app/shop-api/[...path]/route");
const today = businessDay();
const yesterday = shiftDay(today, -1);

const create = (fields = {}) =>
  r.createReseller(manager, {
    key: randomUUID(),
    nameEn: "Synthetic Books",
    taxMode: "none",
    ...fields,
  });
function delivery(
  resellerId: string,
  fields: Partial<RecordResellerDeliveryInput> = {},
): RecordResellerDeliveryInput {
  return {
    key: randomUUID(),
    resellerId,
    kind: "delivery",
    deliveredOn: today,
    items: [{ productId: "a", quantity: 4 }],
    ...fields,
  };
}
function report(
  resellerId: string,
  fields: Partial<RecordResellerSalesReportInput> = {},
): RecordResellerSalesReportInput {
  return {
    key: randomUUID(),
    resellerId,
    periodStart: yesterday,
    periodEnd: today,
    items: [{ productId: "a", quantity: 1 }],
    ...fields,
  };
}
const payment = (resellerId: string, fields = {}) => ({
  key: randomUUID(),
  resellerId,
  receivedOn: today,
  amount: 100,
  method: "bank-transfer",
  ...fields,
});
const returning = (
  resellerId: string,
  fields: Partial<RecordResellerReturnInput> = {},
): RecordResellerReturnInput => ({
  key: randomUUID(),
  resellerId,
  returnedOn: today,
  items: [{ productId: "a", quantity: 1, disposition: "restock" }],
  ...fields,
});
const adjust = (resellerId: string, fields = {}) => ({
  key: randomUUID(),
  resellerId,
  adjustedOn: today,
  kind: "credit",
  reason: "Synthetic rounding",
  amount: 30,
  ...fields,
});
const voiding = (resellerId: string, id: string, fields = {}) => ({
  key: randomUUID(),
  resellerId,
  id,
  reason: "Synthetic correction",
  ...fields,
});
const roles = { manager, cashier, fulfillment, reader, admin };
const denied = { status: 403 };
const conflict = { status: 409 };

async function addBook(
  id: string,
  overrides: Partial<Product> = {},
  onHand: number | null = 10,
) {
  const p = product({
    id,
    title: { en: `Book ${id}`, km: "សៀវភៅ" },
    sku: id.toUpperCase(),
    price: 125,
    ...overrides,
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    id,
    p.sku,
    JSON.stringify(p),
  ]);
  if (onHand !== null)
    await pool.query(
      "INSERT INTO shop.stock(product_id,on_hand) VALUES($1,$2)",
      [id, onHand],
    );
}
async function stock(id: string) {
  const { rows } = await pool.query<{
    on_hand: number;
    reserved: number;
    version: number;
  }>("SELECT on_hand,reserved,version FROM shop.stock WHERE product_id=$1", [
    id,
  ]);
  return rows[0];
}
async function count(table: string) {
  return (await pool.query(`SELECT count(*)::int AS count FROM shop.${table}`))
    .rows[0].count;
}
async function seedPng() {
  return new Uint8Array(
    await sharp({
      create: { width: 80, height: 20, channels: 4, background: "#142a47" },
    })
      .png()
      .toBuffer(),
  );
}
function pdf(size = 0) {
  return new File([minimalResellerPdf(size)], "synthetic.pdf", {
    type: "text/plain",
  });
}
async function retry<Command extends { key: string }>(
  name: string,
  action: (a: Actor, input: unknown) => Promise<unknown>,
  a: Actor,
  command: Command,
  changed: Partial<Command>,
) {
  const result = await action(a, command);
  expect(await action(a, command), `${name} replay`).toEqual(result);
  await expect(
    action(a, { ...command, ...changed }),
    `${name} digest`,
  ).rejects.toMatchObject(conflict);
  return result;
}

function request(
  path: string,
  role?: keyof typeof roles,
  init: RequestInit = {},
) {
  const headers = new Headers(init.headers);
  if (role) headers.set("x-test-staff", roles[role].id);
  const req = new Request(`http://localhost:3210/shop-api/${path}`, {
    ...init,
    headers,
  });
  const params = {
    params: Promise.resolve({
      path: new URL(req.url).pathname.split("/").slice(2),
    }),
  };
  return init.method === "POST"
    ? routes.POST(req, params)
    : routes.GET(req, params);
}

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const name of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${name}`, "utf8"));
});
beforeEach(async () => {
  await pool.query(
    `TRUNCATE shop.resellers,shop.reseller_requests,shop.reseller_documents,shop.products,
       shop.audit,shop.orders,shop.rate_limits CASCADE`,
  );
  await pool.query("DELETE FROM shop.settings WHERE key='tax'");
  await pool.query(
    `UPDATE shop.settings SET data='{"version":1,"readDocuments":false}' WHERE key='resellers'`,
  );
  await addBook("a", { barcodes: ["SYNTH-ISBN-1"] });
  await addBook("b", { price: 300 });
});
afterAll(async () => {
  await pool.end();
});

it("rounds net per copy and applies each tax mode once to the sales total", () => {
  expect(resellerNetUnit(125, 3000)).toBe(88);
  expect(resellerNetUnit(125, 10000)).toBe(0);
  const tax = (mode: "none" | "included" | "added") =>
    resellerTaxTotals(176, { mode, rateBps: 1000, version: "synthetic" });
  expect(tax("none")).toMatchObject({
    currency: "USD",
    beforeTax: 176,
    tax: 0,
    total: 176,
  });
  expect(tax("included")).toMatchObject({
    beforeTax: 160,
    tax: 16,
    total: 176,
  });
  expect(tax("added")).toMatchObject({ beforeTax: 176, tax: 18, total: 194 });
  expect(
    resellerTaxTotals(10, { mode: "added", rateBps: 500, version: "synthetic" })
      .tax,
  ).toBe(1);
});

it("plans FIFO by delivery date, recording time, then delivery ID across repeated report rows", () => {
  const lot = (
    id: string,
    deliveryId: string,
    deliveredOn: string,
    recordedAt: string,
    netUnit: number,
  ) => ({
    id,
    deliveryId,
    deliveredOn,
    recordedAt,
    netUnit,
    productId: "a",
    remaining: 1,
  });
  const lots = [
    lot("first-line", "z", today, "2026-11-18T00:00:00.000000Z", 88),
    lot("last-line", "a", today, "2026-11-18T00:00:00.000000Z", 100),
    lot("oldest", "b", yesterday, "2026-11-18T01:00:00.000000Z", 125),
    lot("later", "0", today, "2026-11-18T00:00:00.000001Z", 110),
  ];
  const plan = planResellerFifo(lots, [
    { productId: "a", quantity: 2 },
    { productId: "a", quantity: 3 },
  ]);
  expect(
    plan.lines.map((line) => line.map((part) => part.deliveryLineId)),
  ).toEqual([
    ["oldest", "last-line"],
    ["first-line", "later"],
  ]);
  expect(plan.shortages).toEqual([{ productId: "a", quantity: 1 }]);
  expect(lots.map((l) => l.remaining)).toEqual([1, 1, 1, 1]);
});

it("takes canonical stock out once and snapshots numbers, books, barcodes and recipient", async () => {
  const reseller = await create({ address: "Synthetic first address" });
  const d = delivery(reseller.id, {
    items: [
      { productId: "b", quantity: 2 },
      { productId: "a", quantity: 3 },
    ],
  });
  const [receipt, replay] = await Promise.all([
    r.recordResellerDelivery(cashier, d),
    r.recordResellerDelivery(cashier, { ...d, items: [...d.items].reverse() }),
  ]);
  expect(replay).toEqual(receipt);
  expect(receipt.reference).toMatch(/^CDN-\d+$/);
  expect(await stock("a")).toMatchObject({ on_hand: 7, version: 2 });
  expect(await stock("b")).toMatchObject({ on_hand: 8, version: 2 });
  const { rows } = await pool.query(
    "SELECT product_id,quantity,reason FROM shop.movements ORDER BY product_id",
  );
  expect(rows).toEqual([
    { product_id: "a", quantity: -3, reason: "Reseller delivery" },
    { product_id: "b", quantity: -2, reason: "Reseller delivery" },
  ]);
  const note = (await r.resellerDeliveryDetail(manager, receipt.id)).delivery;
  expect(note).toMatchObject({
    state: "awaiting-signature",
    retailTotal: 975,
    recipient: { address: "Synthetic first address" },
    taxEstimate: { netTotal: 684, total: 684 },
    lines: [
      {
        productId: "a",
        retailUnit: 125,
        netUnit: 88,
        barcodes: ["SYNTH-ISBN-1"],
      },
      { productId: "b", retailUnit: 300, netUnit: 210 },
    ],
  });
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','500') WHERE id='a'",
  );
  await r.updateReseller(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    version: 1,
    nameEn: "Changed name",
    taxMode: "added",
  });
  expect(
    (await r.resellerDeliveryDetail(manager, receipt.id)).delivery,
  ).toEqual(note);
  for (const table of [
    "orders",
    "attempts",
    "cash_movements",
    "outbox",
    "book_shares",
  ])
    expect(await count(table)).toBe(0);
});

it("rejects shortages, including customer reservations and products that permit backorders", async () => {
  const { id } = await create();
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{backorder}','true') WHERE id='a'",
  );
  await placeOrder({
    key: randomUUID(),
    items: [{ productId: "a", quantity: 9 }],
    locale: "en",
    method: "pickup",
    payment: "person",
    customer: { name: "Synthetic", phone: "123456" },
  });
  expect(await stock("a")).toMatchObject({ reserved: 9 });
  await expect(
    r.recordResellerDelivery(manager, delivery(id)),
  ).rejects.toMatchObject(conflict);
  expect(await stock("a")).toMatchObject({ on_hand: 10, reserved: 9 });
  expect(await count("reseller_deliveries")).toBe(0);
  expect(await count("movements")).toBe(0);
});

it("rejects inactive, digital, virtual and untracked books, malformed dates and unapproved prices", async () => {
  const { id } = await create();
  for (const [productId, policy] of [
    ["inactive", { active: false }],
    ["digital", { ebookOnly: true }],
    ["virtual", { virtual: true }],
    ["untracked", { managed: false }],
  ] as const) {
    await addBook(productId, policy);
    await expect(
      r.recordResellerDelivery(
        manager,
        delivery(id, { items: [{ productId, quantity: 1 }] }),
      ),
    ).rejects.toMatchObject(conflict);
  }
  await expect(
    r.recordResellerDelivery(
      manager,
      delivery(id, { deliveredOn: shiftDay(today, 1) }),
    ),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    r.recordResellerDelivery(
      manager,
      delivery(id, { deliveredOn: "2026-02-30" }),
    ),
  ).rejects.toThrow();
  await expect(
    r.recordResellerDelivery(manager, {
      ...delivery(id),
      items: [{ productId: "a", quantity: 1, retailUnit: 1 }],
    }),
  ).rejects.toThrow();
  expect(await count("reseller_records")).toBe(0);
});

it("moves nested bundle components and reverses returns against the original component snapshot", async () => {
  const { id } = await create();
  await addBook(
    "inner",
    { managed: false, components: [{ productId: "a", quantity: 2 }] },
    null,
  );
  await addBook(
    "bundle",
    {
      managed: false,
      price: 450,
      components: [
        { productId: "inner", quantity: 2 },
        { productId: "b", quantity: 1 },
      ],
    },
    null,
  );
  const d = await r.recordResellerDelivery(
    manager,
    delivery(id, { items: [{ productId: "bundle", quantity: 2 }] }),
  );
  const note = (await r.resellerDeliveryDetail(manager, d.id)).delivery;
  expect(note.lines[0]).toMatchObject({
    netUnit: 315,
    quantity: 2,
    components: [
      { productId: "a", quantity: 4 },
      { productId: "b", quantity: 1 },
    ],
  });
  expect(await stock("a")).toMatchObject({ on_hand: 2 });
  expect(await stock("b")).toMatchObject({ on_hand: 8 });
  expect(await stock("bundle")).toBeUndefined();
  await pool.query(
    `UPDATE shop.products SET data=jsonb_set(data,'{components}','[{"productId":"b","quantity":3}]') WHERE id='bundle'`,
  );
  const returned = await r.recordResellerReturn(
    fulfillment,
    returning(id, {
      items: [{ productId: "bundle", quantity: 1, disposition: "restock" }],
    }),
  );
  expect(await stock("a")).toMatchObject({ on_hand: 6 });
  expect(await stock("b")).toMatchObject({ on_hand: 9 });
  await r.voidResellerReturn(manager, voiding(id, returned.id));
  expect(await stock("a")).toMatchObject({ on_hand: 2 });
  await r.voidResellerDelivery(
    manager,
    voiding(id, d.id, { stockReturned: true }),
  );
  expect(await stock("a")).toMatchObject({ on_hand: 10 });
  expect(await stock("b")).toMatchObject({ on_hand: 10 });
});

it("records and voids a manager's opening balance without touching shop stock", async () => {
  const { id } = await create();
  const d = delivery(id, {
    kind: "opening",
    items: [{ productId: "a", quantity: 100, retailUnit: 150 }],
  });
  await expect(r.recordResellerDelivery(cashier, d)).rejects.toMatchObject(
    denied,
  );
  const opening = await r.recordResellerDelivery(manager, d);
  expect(
    (await r.resellerDeliveryDetail(manager, opening.id)).delivery.lines[0],
  ).toMatchObject({
    quantity: 100,
    retailUnit: 150,
    netUnit: 105,
  });
  expect((await r.resellerDetail(manager, id)).holdings[0].held).toBe(100);
  await r.voidResellerDelivery(manager, voiding(id, opening.id));
  expect((await r.resellerDetail(manager, id)).holdings).toEqual([]);
  expect(await stock("a")).toMatchObject({ on_hand: 10, version: 1 });
  expect(await count("movements")).toBe(0);
});

it("arbitrates simultaneous deliveries for different resellers and against a customer reservation", async () => {
  const [first, second] = await Promise.all([create(), create()]);
  await pool.query("UPDATE shop.stock SET on_hand=1");
  const a = await Promise.allSettled(
    [first.id, second.id].map((id) =>
      r.recordResellerDelivery(
        manager,
        delivery(id, { items: [{ productId: "a", quantity: 1 }] }),
      ),
    ),
  );
  expect(a.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const b = await Promise.allSettled([
    r.recordResellerDelivery(
      cashier,
      delivery(first.id, { items: [{ productId: "b", quantity: 1 }] }),
    ),
    placeOrder({
      key: randomUUID(),
      items: [{ productId: "b", quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: { name: "Synthetic", phone: "123456" },
    }),
  ]);
  expect(b.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await stock("a")).toMatchObject({ on_hand: 0, reserved: 0 });
  const remaining = await stock("b");
  expect(remaining.on_hand - remaining.reserved).toBe(0);
});

it("orders mixed-case and Unicode stock IDs exactly like PostgreSQL", async () => {
  const ids = [
    "a",
    "A",
    "ä",
    "a\u0308",
    "é",
    "e",
    "ខ",
    "ក",
    "１",
    "1",
    "\uE000",
    "📚",
  ];
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM unnest($1::text[]) AS ids(id) ORDER BY id COLLATE "C"',
    [ids],
  );
  expect(sortedProductIds(ids)).toEqual(rows.map(({ id }) => id));
});

it("completes a two-book payment confirmation and opposite-order consignment without deadlock", async () => {
  await addBook("A", { sku: "uppercase-A" });
  const { id } = await create();
  const { order } = await placeOrder({
    key: randomUUID(),
    items: [
      { productId: "A", quantity: 1 },
      { productId: "a", quantity: 1 },
    ],
    locale: "en",
    method: "pickup",
    payment: "payway",
    customer: { name: "Synthetic", phone: "123456" },
  });
  const attemptId = randomUUID();
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,amount,currency,environment,state,provider) VALUES($1,$2,$3,'USD','sandbox','pending','payway')",
    [attemptId, order.id, order.quote.total],
  );
  const gate = await pool.connect();
  const pending: Promise<unknown>[] = [];
  async function waitForBlocked(count: number) {
    for (let i = 0; i < 100; i++) {
      const {
        rows: [{ waiting }],
      } = await pool.query<{ waiting: number }>(
        "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%shop.stock%FOR UPDATE%'",
      );
      if (waiting >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Expected stock lock wait");
  }
  try {
    await gate.query("BEGIN");
    await gate.query(
      "SELECT product_id FROM shop.stock WHERE product_id='A' FOR UPDATE",
    );
    pending.push(
      confirmPayment(attemptId, {
        reference: attemptId,
        amount: order.quote.total,
        currency: "USD",
        environment: "sandbox",
        status: "confirmed",
      }),
    );
    await waitForBlocked(1);
    pending.push(
      r.recordResellerDelivery(
        manager,
        delivery(id, {
          items: [
            { productId: "a", quantity: 1 },
            { productId: "A", quantity: 1 },
          ],
        }),
      ),
    );
    await waitForBlocked(2);
  } finally {
    await gate.query("ROLLBACK");
    gate.release();
    const results = await Promise.allSettled(pending);
    expect(results.map(({ status }) => status)).toEqual([
      "fulfilled",
      "fulfilled",
    ]);
  }
  expect(await stock("A")).toMatchObject({ on_hand: 8, reserved: 0 });
  expect(await stock("a")).toMatchObject({ on_hand: 8, reserved: 0 });
});

it("uses oldest net prices across deliveries, retains evidence and snapshots tax for the report", async () => {
  await pool.query(
    `INSERT INTO shop.settings(key,data) VALUES('tax','{"mode":"included","rateBps":1000}')
     ON CONFLICT(key) DO UPDATE SET data=EXCLUDED.data`,
  );
  const { id } = await create({ taxMode: "added" });
  const newer = await r.recordResellerDelivery(
    manager,
    delivery(id, { discountBps: 0 }),
  );
  const older = await r.recordResellerDelivery(
    manager,
    delivery(id, {
      deliveredOn: yesterday,
      items: [{ productId: "a", quantity: 2 }],
    }),
  );
  const sold = await r.recordResellerSalesReport(
    manager,
    report(id, {
      statementNumber: "Statement 1",
      printedTotal: 900,
      items: [
        {
          productId: "a",
          quantity: 3,
          printedCode: "X-1",
          printedDescription: "Original",
          printedUnit: 150,
          printedAmount: 901,
        },
      ],
      aliases: [{ code: "x 1", productId: "a" }],
    }),
  );
  await pool.query(
    `UPDATE shop.settings SET data='{"mode":"none","rateBps":500}' WHERE key='tax'`,
  );
  const detail = await r.resellerDetail(manager, id);
  expect(detail.account.balance).toBe(331);
  expect(detail.holdings[0]).toMatchObject({
    delivered: 6,
    held: 3,
    sold: 3,
    retailValue: 375,
    netValue: 375,
  });
  expect(
    detail.timeline.find((activity) => activity.id === sold.id),
  ).toMatchObject({
    statementNumber: "Statement 1",
    printedTotal: 900,
    printedDifference: 569,
    totals: {
      netTotal: 301,
      tax: 30,
      total: 331,
      policy: { mode: "added", rateBps: 1000, version: "tax-added-1000-v2" },
    },
    lines: [
      {
        netTotal: 301,
        printedDifference: 600,
        printedUnitDiffers: true,
        printedArithmeticDiffers: true,
        printed: {
          code: "X-1",
          description: "Original",
          unit: 150,
          amount: 901,
        },
        allocations: [
          { deliveryId: older.id, quantity: 2, netUnit: 88 },
          { deliveryId: newer.id, quantity: 1, netUnit: 125 },
        ],
      },
    ],
  });
  expect(
    await r.lookupResellerAliases(manager, id, { codes: [" x-1 "] }),
  ).toEqual({
    aliases: [{ code: "X1", productId: "a" }],
  });
  expect(await stock("a")).toMatchObject({ on_hand: 4 });
});

it("rejects overlapping allocations that exceed held copies and releases sales on void", async () => {
  const { id } = await create();
  const d = await r.recordResellerDelivery(manager, delivery(id));
  await expect(
    r.recordResellerSalesReport(
      manager,
      report(id, {
        items: [
          { productId: "a", quantity: 3 },
          { productId: "a", quantity: 2 },
        ],
      }),
    ),
  ).rejects.toMatchObject(conflict);
  const s = await r.recordResellerSalesReport(
    manager,
    report(id, { items: [{ productId: "a", quantity: 2 }] }),
  );
  await expect(
    r.voidResellerDelivery(manager, voiding(id, d.id, { stockReturned: true })),
  ).rejects.toMatchObject(conflict);
  await r.voidResellerSalesReport(manager, voiding(id, s.id));
  const detail = await r.resellerDetail(manager, id);
  expect(detail.holdings[0]).toMatchObject({ held: 4, sold: 0 });
  expect(detail.account.balance).toBe(0);
  expect(detail.account.entries[0].reportPayment?.status).toBe("voided");
  expect(await count("reseller_allocations")).toBe(1);
  await expect(
    r.voidResellerDelivery(manager, voiding(id, d.id)),
  ).rejects.toMatchObject({ status: 400 });
  await r.voidResellerDelivery(
    manager,
    voiding(id, d.id, { stockReturned: true }),
  );
  expect(await stock("a")).toMatchObject({ on_hand: 10 });
});

it.each(["report", "return", "adjustment"] as const)(
  "rejects backdated %s beyond eligible deliveries and restores the original lot on void",
  async (kind) => {
    const { id } = await create();
    const older = await r.recordResellerDelivery(
      manager,
      delivery(id, {
        deliveredOn: yesterday,
        items: [{ productId: "a", quantity: 1 }],
      }),
    );
    const newer = await r.recordResellerDelivery(
      manager,
      delivery(id, {
        items: [{ productId: "a", quantity: 3 }],
      }),
    );
    const record = (quantity: number) => {
      const items = [{ productId: "a", quantity }];
      if (kind === "report")
        return r.recordResellerSalesReport(
          manager,
          report(id, { periodEnd: yesterday, items }),
        );
      if (kind === "return")
        return r.recordResellerReturn(
          manager,
          returning(id, {
            returnedOn: yesterday,
            items: [{ ...items[0], disposition: "restock" }],
          }),
        );
      return r.recordResellerAdjustment(manager, {
        key: randomUUID(),
        resellerId: id,
        adjustedOn: yesterday,
        kind: "charge",
        reason: "Synthetic adjustment",
        items,
      });
    };
    const voidRecord = {
      report: r.voidResellerSalesReport,
      return: r.voidResellerReturn,
      adjustment: r.voidResellerAdjustment,
    }[kind];
    const remaining = async () => {
      const { rows } = await pool.query(
        "SELECT delivery_id,remaining FROM shop.reseller_delivery_lines WHERE reseller_id=$1",
        [id],
      );
      return Object.fromEntries(
        rows.map((row) => [row.delivery_id, row.remaining]),
      );
    };
    const unavailable = {
      status: 409,
      message: expect.stringContaining(`on ${yesterday}`),
    };
    await expect(record(2)).rejects.toMatchObject(unavailable);
    const recorded = await record(1);
    expect(await remaining()).toEqual({ [older.id]: 0, [newer.id]: 3 });
    await expect(record(1)).rejects.toMatchObject(unavailable);
    await voidRecord(manager, voiding(id, recorded.id));
    expect(await remaining()).toEqual({ [older.id]: 1, [newer.id]: 3 });
    await expect(record(1)).resolves.toMatchObject({ resellerId: id });
  },
);

it("restocks only sound copies and requires unreserved stock before voiding a return", async () => {
  const { id } = await create();
  const d = await r.recordResellerDelivery(
    manager,
    delivery(id, { items: [{ productId: "a", quantity: 10 }] }),
  );
  const entry = await r.recordResellerReturn(
    fulfillment,
    returning(id, {
      items: [
        { productId: "a", quantity: 2, disposition: "restock" },
        { productId: "a", quantity: 1, disposition: "damaged" },
      ],
    }),
  );
  expect(await stock("a")).toMatchObject({ on_hand: 2 });
  expect((await r.resellerDetail(manager, id)).holdings[0]).toMatchObject({
    held: 7,
    returned: 3,
  });
  await expect(
    r.voidResellerDelivery(manager, voiding(id, d.id, { stockReturned: true })),
  ).rejects.toMatchObject(conflict);
  await pool.query("UPDATE shop.stock SET reserved=1 WHERE product_id='a'");
  const v = voiding(id, entry.id);
  await expect(r.voidResellerReturn(manager, v)).rejects.toMatchObject(
    conflict,
  );
  expect((await r.resellerDetail(manager, id)).holdings[0].held).toBe(7);
  expect(await stock("a")).toMatchObject({ on_hand: 2, reserved: 1 });
  await pool.query("UPDATE shop.stock SET reserved=0 WHERE product_id='a'");
  await r.voidResellerReturn(manager, v);
  expect(await stock("a")).toMatchObject({ on_hand: 0, reserved: 0 });
  expect((await r.resellerDetail(manager, id)).holdings[0]).toMatchObject({
    held: 10,
    returned: 0,
  });
});

it("derives report settlement oldest-first, carries overpayments and applies reasoned balance corrections", async () => {
  const { id } = await create();
  await r.recordResellerDelivery(
    manager,
    delivery(id, {
      deliveredOn: yesterday,
      items: [{ productId: "a", quantity: 6 }],
    }),
  );
  const first = await r.recordResellerSalesReport(
    manager,
    report(id, { periodEnd: yesterday }),
  );
  const next = await r.recordResellerSalesReport(
    manager,
    report(id, {
      payment: {
        receivedOn: today,
        amount: 110,
        method: "bank-deposit",
        bankReference: "synthetic",
      },
    }),
  );
  expect(next.payment?.reference).toMatch(/^CPY-\d+$/);
  let detail = await r.resellerDetail(manager, id);
  expect(detail.account.balance).toBe(66);
  expect(
    detail.account.entries.find((entry) => entry.id === first.id)
      ?.reportPayment,
  ).toMatchObject({ status: "paid", paidAmount: 88 });
  expect(
    detail.account.entries.find((entry) => entry.id === next.id)?.reportPayment,
  ).toMatchObject({
    status: "partially-paid",
    paidAmount: 22,
    outstanding: 66,
  });
  const extra = await r.recordResellerPayment(manager, payment(id));
  expect((await r.resellerDetail(manager, id)).account.balance).toBe(-34);
  const copies = {
    resellerId: id,
    adjustedOn: today,
    reason: "Missing copy",
    items: [{ productId: "a", quantity: 1 }],
  };
  const charged = await r.recordResellerAdjustment(manager, {
    ...copies,
    key: randomUUID(),
    kind: "charge",
  });
  const written = await r.recordResellerAdjustment(manager, {
    ...copies,
    key: randomUUID(),
    kind: "write-off",
  });
  const debit = await r.recordResellerAdjustment(
    manager,
    adjust(id, { kind: "debit", amount: 40 }),
  );
  await r.recordResellerAdjustment(manager, adjust(id));
  detail = await r.resellerDetail(manager, id);
  expect(detail.account.balance).toBe(64);
  expect(detail.holdings[0]).toMatchObject({
    held: 2,
    charged: 1,
    writtenOff: 1,
  });
  await r.voidResellerAdjustment(manager, voiding(id, charged.id));
  await r.voidResellerAdjustment(manager, voiding(id, written.id));
  await r.voidResellerAdjustment(manager, voiding(id, debit.id));
  await r.voidResellerSalesReport(manager, voiding(id, next.id));
  expect((await r.resellerDetail(manager, id)).account.balance).toBe(-152);
  await r.voidResellerPayment(manager, voiding(id, extra.id));
  await r.voidResellerPayment(manager, voiding(id, next.payment!.id));
  expect((await r.resellerDetail(manager, id)).account.balance).toBe(58);
  expect(await stock("a")).toMatchObject({ on_hand: 4 });
});

it("uses credits against older debit adjustments before newer reports and keeps zero reports paid", () => {
  const record = (
    id: string,
    kind: ResellerLedgerInput["kind"],
    amount: number,
  ): ResellerLedgerInput => ({
    id,
    resellerId: "synthetic",
    reference: id,
    kind,
    amount,
    effectiveOn: today,
    recordedAt: "2026-11-18T00:00:00.000Z",
    voidedAt: null,
  });
  const balance = deriveResellerBalance([
    record("d", "credit", 40),
    record("c", "report", 0),
    record("b", "report", 50),
    record("a", "debit", 30),
  ]);
  expect(balance.balance).toBe(40);
  expect(balance.entries.map((e) => e.runningBalance)).toEqual([
    30, 80, 80, 40,
  ]);
  expect(balance.entries[1].reportPayment).toEqual({
    status: "partially-paid",
    paidAmount: 10,
    outstanding: 40,
  });
  expect(balance.entries[2].reportPayment?.status).toBe("paid");
});

it("replays every record and correction by request ID and rejects changed input", async () => {
  const { id } = await create();
  const d = delivery(id);
  await retry("delivery", r.recordResellerDelivery, cashier, d, {
    notes: "Different",
  });
  const s = report(id, {
    payment: { receivedOn: today, amount: 100, method: "cash" },
  });
  await retry("sales report", r.recordResellerSalesReport, manager, s, {
    payment: { ...s.payment!, amount: 101 },
  });
  const p = payment(id);
  await retry("payment", r.recordResellerPayment, manager, p, { amount: 101 });
  const t = returning(id);
  await retry("return", r.recordResellerReturn, fulfillment, t, {
    notes: "Different",
  });
  const j = adjust(id);
  await retry("adjustment", r.recordResellerAdjustment, manager, j, {
    reason: "Different",
  });

  for (const [entry, operation] of [
    [s, r.voidResellerSalesReport],
    [p, r.voidResellerPayment],
    [t, r.voidResellerReturn],
    [j, r.voidResellerAdjustment],
  ] as const)
    await retry("void", operation, manager, voiding(id, entry.key), {
      reason: "Different",
    });
  await retry(
    "delivery void",
    r.voidResellerDelivery,
    manager,
    voiding(id, d.key, { stockReturned: true }),
    { reason: "Different" },
  );
  await expect(r.recordResellerDelivery(manager, d)).rejects.toMatchObject(
    conflict,
  );
  expect(await r.recordResellerDelivery(cashier, d)).toMatchObject({
    id: d.key,
  });
  await expect(
    r.recordResellerPayment(manager, { ...p, key: d.key }),
  ).rejects.toMatchObject(conflict);
  expect(await count("reseller_records")).toBe(6);
  expect(await count("audit")).toBe(12);
});

it("enforces tenant-scoped record IDs and protects copy quantity bounds in PostgreSQL", async () => {
  const [reseller, other] = await Promise.all([create(), create()]);
  const d = await r.recordResellerDelivery(manager, delivery(reseller.id));
  await expect(
    r.voidResellerDelivery(
      manager,
      voiding(other.id, d.id, { stockReturned: true }),
    ),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    pool.query(
      "UPDATE shop.reseller_delivery_lines SET remaining=quantity+1 WHERE delivery_id=$1",
      [d.id],
    ),
  ).rejects.toMatchObject({ code: "23514" });
});

it("versions reseller edits and archives, protects discounts and lets staff settle existing holdings", async () => {
  const c = { key: randomUUID(), nameEn: "Synthetic", notes: "First terms" };
  await pool.query(
    `INSERT INTO shop.settings(key,data) VALUES('tax','{"mode":"added","rateBps":500}')`,
  );
  await retry("create", r.createReseller, manager, c, { nameEn: "Different" });
  const d = {
    key: randomUUID(),
    resellerId: c.key,
    version: 1,
    nameKm: "សៀវភៅ",
    taxMode: "included",
  };
  expect(await r.createReseller(manager, c)).toMatchObject({
    discountBps: 3000,
    reportingDays: 30,
    taxMode: "added",
  });
  expect(
    await retry("update", r.updateReseller, manager, d, { taxMode: "none" }),
  ).toMatchObject({
    nameEn: "Synthetic",
    notes: "First terms",
    nameKm: "សៀវភៅ",
  });
  await expect(
    r.updateReseller(manager, { ...d, key: randomUUID() }),
  ).rejects.toMatchObject(conflict);
  for (const a of [cashier, fulfillment]) {
    await expect(
      r.recordResellerDelivery(a, delivery(c.key, { discountBps: 3000 })),
    ).rejects.toMatchObject(denied);
    await expect(
      r.recordResellerDelivery(
        a,
        delivery(c.key, {
          items: [{ productId: "a", quantity: 1, discountBps: 0 }],
        }),
      ),
    ).rejects.toMatchObject(denied);
    await expect(r.updateReseller(a, d)).rejects.toMatchObject(denied);
  }
  await r.recordResellerDelivery(cashier, delivery(c.key));
  await retry(
    "archive",
    r.archiveReseller,
    manager,
    { key: randomUUID(), resellerId: c.key, version: 2, archived: true },
    { archived: false },
  );
  await expect(
    r.recordResellerDelivery(manager, delivery(c.key)),
  ).rejects.toMatchObject(conflict);
  await r.recordResellerReturn(fulfillment, returning(c.key));
  expect((await r.resellerDetail(reader, c.key)).holdings[0].held).toBe(3);
  expect(
    await r.archiveReseller(manager, {
      key: randomUUID(),
      resellerId: c.key,
      version: 3,
      archived: false,
    }),
  ).toMatchObject({ archived: false, version: 4 });
});

it("restricts report, payment, adjustment and void writes and redacts the reader projection", async () => {
  const { id } = await create({
    address: "Hidden address",
    contactPerson: "Hidden contact",
    notes: "Hidden notes",
  });
  await expect(
    r.recordResellerDelivery(reader, delivery(id)),
  ).rejects.toMatchObject(denied);
  const d = await r.recordResellerDelivery(
    fulfillment,
    delivery(id, { notes: "Hidden delivery notes" }),
  );
  const note = (await r.resellerDeliveryDetail(manager, d.id)).delivery;
  const acknowledge = {
    key: randomUUID(),
    resellerId: id,
    id: d.id,
    method: "waived",
    signerName: "Hidden signer",
    signerRole: "Hidden role",
    contentsDigest: note.contentsDigest,
    reason: "Hidden waiver",
  };
  await expect(
    r.acknowledgeResellerDelivery(cashier, acknowledge),
  ).rejects.toMatchObject(denied);
  await retry(
    "acknowledge",
    r.acknowledgeResellerDelivery,
    manager,
    acknowledge,
    { signerName: "Different" },
  );
  for (const a of [cashier, fulfillment, reader]) {
    await expect(
      r.recordResellerSalesReport(a, report(id)),
    ).rejects.toMatchObject(denied);
    await expect(r.recordResellerPayment(a, payment(id))).rejects.toMatchObject(
      denied,
    );
    await expect(
      r.recordResellerAdjustment(a, adjust(id)),
    ).rejects.toMatchObject(denied);
    await expect(
      r.voidResellerDelivery(a, voiding(id, d.id)),
    ).rejects.toMatchObject(denied);
    await expect(r.resellerAccountCsv(a, id)).rejects.toMatchObject(denied);
  }
  await r.recordResellerSalesReport(
    manager,
    report(id, {
      items: [
        {
          productId: "a",
          quantity: 1,
          printedDescription: "Hidden description",
        },
      ],
      statementNumber: "Hidden number",
      payment: {
        receivedOn: today,
        amount: 10,
        method: "cash",
        bankReference: "Hidden bank ref",
        payer: "Hidden payer",
      },
    }),
  );
  await r.recordResellerAdjustment(
    manager,
    adjust(id, { reason: "Hidden reason" }),
  );
  const readerDetail = await r.resellerDetail(reader, id);
  expect(readerDetail).not.toHaveProperty("terms");
  expect(readerDetail.holdings[0]).toMatchObject({ held: 3 });
  expect(readerDetail.account.balance).toBe(48);
  const serialized = JSON.stringify(readerDetail);
  expect(serialized).not.toMatch(
    /Hidden|documents|signerName|printedDescription|bankReference|rsl-manager|rsl-fulfillment/,
  );
  expect((await r.resellerDetail(fulfillment, id)).terms?.address).toBe(
    "Hidden address",
  );
  expect(
    (await r.resellerDeliveryDetail(reader, d.id)).delivery.recipient,
  ).toEqual({
    nameEn: "Synthetic Books",
    nameKm: "",
  });
});

it("resolves reseller aliases only within one reseller and versions the admin settings switch", async () => {
  const { id } = await create();
  const other = await create();
  const aliases = {
    key: randomUUID(),
    resellerId: id,
    aliases: [{ code: "é- 12", productId: "a" }],
  };
  await retry("alias", r.saveResellerAliases, manager, aliases, {
    aliases: [{ code: "é- 12", productId: "b" }],
  });
  expect(
    await r.lookupResellerAliases(manager, id, { codes: ["e\u0301 12"] }),
  ).toEqual({ aliases: [{ code: "É12", productId: "a" }] });
  expect(
    await r.lookupResellerAliases(manager, other.id, { codes: ["É12"] }),
  ).toEqual({ aliases: [] });
  await expect(
    r.lookupResellerAliases(cashier, id, { codes: ["É12"] }),
  ).rejects.toMatchObject(denied);
  expect(await r.resellerSettings(admin)).toEqual({
    version: 1,
    readDocuments: false,
  });
  await expect(r.resellerSettings(manager)).rejects.toMatchObject(denied);
  const s = { key: randomUUID(), version: 1, readDocuments: true };
  await expect(r.saveResellerSettings(manager, s)).rejects.toMatchObject(
    denied,
  );
  await retry("settings", r.saveResellerSettings, admin, s, {
    readDocuments: false,
  });
  await expect(
    r.saveResellerSettings(admin, { ...s, key: randomUUID() }),
  ).rejects.toMatchObject(conflict);
  expect(await r.resellerDocumentReadingEnabled()).toBe(true);
  expect(await r.resellerSettings(admin)).toEqual({
    version: 2,
    readDocuments: true,
  });
});

it("audits an optional reason sent to the reseller settings route", async () => {
  const response = await request("resellers/settings", "admin", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      key: randomUUID(),
      version: 1,
      readDocuments: true,
      reason: "  Verified on the local beta  ",
    }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ version: 2, readDocuments: true });
  const { rows } = await pool.query(
    "SELECT detail FROM shop.audit WHERE action='reseller-settings' AND target='resellers'",
  );
  expect(rows).toMatchObject([
    { detail: { input: { reason: "Verified on the local beta" } } },
  ]);
});

it("rejects bare, truncated and bogus-xref PDFs and accepts a real minimal PDF", async () => {
  const valid = minimalResellerPdf();
  const cases = [
    "%PDF-1.4\n",
    valid.slice(0, -10),
    new TextDecoder().decode(valid).replace("trailer", "garbage"),
    new TextDecoder().decode(valid).replace(/startxref\n\d+/, "startxref\n30"),
    "%PDF-1.4\n" + "garbage".repeat(30) + "\nstartxref\n10\n%%EOF\n",
  ];
  for (const contents of cases)
    await expect(
      r.uploadResellerDocument(manager, {
        key: randomUUID(),
        kind: "other",
        file: new File([contents], "invalid.pdf"),
      }),
    ).rejects.toMatchObject({ status: 415, message: "Upload a valid PDF" });

  await expect(
    r.uploadResellerDocument(manager, {
      key: randomUUID(),
      kind: "other",
      file: new File([valid], "valid.pdf"),
    }),
  ).resolves.toMatchObject({
    contentType: "application/pdf",
    size: valid.length,
  });
});

it("bounds and strips image metadata, ignores declared MIME, and validates image and PDF sizes", async () => {
  const bytes = await sharp({
    create: { width: 2600, height: 45, channels: 3, background: "#ecf0ee" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const image = await r.uploadResellerDocument(cashier, {
    key: randomUUID(),
    kind: "other",
    file: new File([new Uint8Array(bytes)], "fake.pdf", {
      type: "application/pdf",
    }),
  });
  expect(image).toMatchObject({
    contentType: "image/jpeg",
    filename: "fake.pdf",
    width: 42,
    height: 2400,
  });
  const saved = await r.readResellerDocument(cashier, image.id);
  expect(saved.reading).toBeNull();
  expect((await sharp(saved.content).metadata()).exif).toBeUndefined();
  const input = {
    key: randomUUID(),
    kind: "sales-sheet",
    file: pdf(RESELLER_PDF_MAX_BYTES),
  };
  expect(await r.uploadResellerDocument(manager, input)).toMatchObject({
    contentType: "application/pdf",
    size: RESELLER_PDF_MAX_BYTES,
  });
  await expect(
    r.uploadResellerDocument(manager, {
      ...input,
      key: randomUUID(),
      file: pdf(RESELLER_PDF_MAX_BYTES + 1),
    }),
  ).rejects.toMatchObject({ status: 413 });
  await expect(
    r.uploadResellerDocument(manager, {
      ...input,
      key: randomUUID(),
      file: pdf(RESELLER_UPLOAD_MAX_BYTES + 1),
    }),
  ).rejects.toMatchObject({ status: 413 });
  await expect(
    r.uploadResellerDocument(manager, {
      ...input,
      key: randomUUID(),
      file: new File(["<svg/>"], "wrong.png", { type: "image/png" }),
    }),
  ).rejects.toMatchObject({ status: 415 });
  await expect(
    r.uploadResellerDocument(manager, {
      ...input,
      key: randomUUID(),
      file: new File([new Uint8Array([255, 216, 255])], "broken.jpg"),
    }),
  ).rejects.toMatchObject({ status: 415 });
  await expect(
    r.uploadResellerDocument(manager, {
      ...input,
      key: randomUUID(),
      kind: "signature",
    }),
  ).rejects.toMatchObject({ status: 400 });
  expect(await count("reseller_documents")).toBe(2);
});

it("captures drawn and photo acknowledgements using the exact delivery digest and private documents", async () => {
  const { id } = await create();
  const d = await r.recordResellerDelivery(cashier, delivery(id));
  const png = await seedPng();
  const input = {
    key: randomUUID(),
    kind: "signature",
    file: new File([png], "signature.png"),
  };
  await retry("upload", r.uploadResellerDocument, cashier, input, {
    file: new File([png], "changed.png"),
  });
  const doc = await r.uploadResellerDocument(cashier, input);
  await expect(r.readResellerDocument(reader, doc.id)).rejects.toMatchObject(
    denied,
  );
  await expect(
    r.readResellerDocument(fulfillment, doc.id),
  ).rejects.toMatchObject({ status: 404 });
  const note = (await r.resellerDeliveryDetail(cashier, d.id)).delivery;
  const command = {
    key: randomUUID(),
    resellerId: id,
    id: d.id,
    method: "drawn",
    signerName: "Synthetic signer",
    contentsDigest: "0".repeat(64),
    documentIds: [doc.id],
  };
  await expect(
    r.acknowledgeResellerDelivery(cashier, command),
  ).rejects.toMatchObject(conflict);
  expect(
    (await r.readResellerDocument(cashier, doc.id)).document.recordId,
  ).toBeNull();
  await r.acknowledgeResellerDelivery(cashier, {
    ...command,
    contentsDigest: note.contentsDigest,
  });
  expect(
    (await r.resellerDeliveryDetail(manager, d.id)).delivery,
  ).toMatchObject({
    state: "acknowledged",
    documents: [{ id: doc.id }],
    acknowledgement: {
      method: "drawn",
      signerName: "Synthetic signer",
      contentsDigest: note.contentsDigest,
      documentIds: [doc.id],
    },
  });
  expect(
    (await r.readResellerDocument(fulfillment, doc.id)).document.recordId,
  ).toBe(d.id);
  const photo = await r.uploadResellerDocument(fulfillment, {
    key: randomUUID(),
    resellerId: id,
    kind: "signed-note",
    file: new File([png], "paper-note.png"),
  });
  const second = await r.recordResellerDelivery(cashier, delivery(id));
  const remainingNote = (await r.resellerDeliveryDetail(cashier, second.id))
    .delivery;
  await r.acknowledgeResellerDelivery(fulfillment, {
    ...command,
    key: randomUUID(),
    id: second.id,
    method: "photo",
    contentsDigest: remainingNote.contentsDigest,
    documentIds: [photo.id],
  });
  expect(
    (await r.resellerDeliveryDetail(manager, second.id)).delivery
      .acknowledgement?.method,
  ).toBe("photo");
  const removal = {
    key: randomUUID(),
    documentId: doc.id,
    reason: "Incorrect upload",
  };
  await retry("remove", r.removeResellerDocument, manager, removal, {
    reason: "Different",
  });
  await expect(
    r.removeResellerDocument(manager, { ...removal, documentId: randomUUID() }),
  ).rejects.toMatchObject(conflict);
  await expect(r.readResellerDocument(manager, doc.id)).rejects.toMatchObject({
    status: 404,
  });
  expect(
    (await r.resellerDeliveryDetail(manager, d.id)).delivery.documents?.[0],
  ).toMatchObject({
    removalReason: "Incorrect upload",
    removedBy: manager.id,
  });
});

it("rolls back combined report, payment, alias and evidence when one attachment fails", async () => {
  const [reseller, other] = await Promise.all([create(), create()]);
  const id = reseller.id;
  await r.recordResellerDelivery(manager, delivery(id));
  const sheet = await r.uploadResellerDocument(manager, {
    key: randomUUID(),
    kind: "sales-sheet",
    file: pdf(),
  });
  const wrongSlip = await r.uploadResellerDocument(manager, {
    key: randomUUID(),
    resellerId: other.id,
    kind: "payment-slip",
    file: pdf(),
  });
  const s = report(id, {
    documentIds: [sheet.id],
    items: [{ productId: "a", quantity: 1, printedCode: "code" }],
    aliases: [{ code: "code", productId: "a" }],
    payment: {
      receivedOn: today,
      amount: 100,
      method: "bank-deposit",
      documentIds: [wrongSlip.id],
    },
  });
  const audits = await count("audit");
  await expect(r.recordResellerSalesReport(manager, s)).rejects.toMatchObject({
    status: 404,
  });
  expect(
    (await r.readResellerDocument(manager, sheet.id)).document,
  ).toMatchObject({ recordId: null, resellerId: null });
  expect((await r.resellerDetail(manager, id)).holdings[0].held).toBe(4);
  expect(await count("audit")).toBe(audits);
  for (const table of [
    "reseller_sales_reports",
    "reseller_payments",
    "reseller_allocations",
    "reseller_code_aliases",
  ])
    expect(await count(table)).toBe(0);
  const slip = await r.uploadResellerDocument(manager, {
    key: randomUUID(),
    kind: "payment-slip",
    file: pdf(),
  });
  const recorded = await r.recordResellerSalesReport(manager, {
    ...s,
    payment: { ...s.payment!, documentIds: [slip.id] },
  });
  expect(
    (await r.readResellerDocument(manager, sheet.id)).document.recordId,
  ).toBe(recorded.id);
  expect(
    (await r.readResellerDocument(manager, slip.id)).document.recordId,
  ).toBe(recorded.payment?.id);
  const extra = await r.uploadResellerDocument(cashier, {
    key: randomUUID(),
    kind: "other",
    file: pdf(),
  });
  const attach = {
    key: randomUUID(),
    resellerId: id,
    recordId: recorded.id,
    documentId: extra.id,
  };
  await expect(r.attachResellerDocument(cashier, attach)).rejects.toMatchObject(
    denied,
  );
  await retry("attach", r.attachResellerDocument, manager, attach, {
    recordId: recorded.payment!.id,
  });
});

it("rolls back stock, ledger, evidence and audit if recording the request fails at the end", async () => {
  const { id } = await create();
  const document = await r.uploadResellerDocument(cashier, {
    key: randomUUID(),
    kind: "other",
    file: pdf(),
  });
  const d = delivery(id, {
    documentIds: [document.id],
    items: [
      { productId: "a", quantity: 1 },
      { productId: "b", quantity: 1 },
    ],
  });
  const audit = await count("audit");
  await pool.query(`CREATE FUNCTION shop.reseller_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic late failure'; END $$;
    CREATE TRIGGER reseller_test_failure BEFORE INSERT ON shop.reseller_requests
      FOR EACH ROW EXECUTE FUNCTION shop.reseller_test_failure()`);
  try {
    await expect(r.recordResellerDelivery(cashier, d)).rejects.toThrow(
      "Synthetic late failure",
    );
    expect(await stock("a")).toMatchObject({ on_hand: 10, version: 1 });
    expect(await stock("b")).toMatchObject({ on_hand: 10, version: 1 });
    expect(await count("audit")).toBe(audit);
    expect(
      (await r.readResellerDocument(cashier, document.id)).document.recordId,
    ).toBeNull();
    for (const table of [
      "reseller_records",
      "reseller_delivery_lines",
      "movements",
    ])
      expect(await count(table)).toBe(0);
  } finally {
    await pool.query(
      "DROP TRIGGER reseller_test_failure ON shop.reseller_requests; DROP FUNCTION shop.reseller_test_failure()",
    );
  }
  await r.recordResellerDelivery(cashier, d);
  expect(await stock("a")).toMatchObject({ on_hand: 9, version: 2 });
});

it("reports consistent overview, due dates, product totals and formula-safe holdings and activity CSV", async () => {
  const { id } = await create({ nameEn: "First reseller", reportingDays: 3 });
  const credit = await create({ nameEn: "Second reseller" });
  await addBook("formula", { sku: "=BOOK", title: { en: "+Synthetic" } });
  await r.recordResellerDelivery(
    manager,
    delivery(id, {
      deliveredOn: shiftDay(today, -4),
      items: [
        { productId: "formula", quantity: 1 },
        { productId: "a", quantity: 2 },
      ],
      notes: "@Private note",
    }),
  );
  await r.recordResellerDelivery(
    manager,
    delivery(credit.id, { items: [{ productId: "a", quantity: 1 }] }),
  );
  await r.recordResellerPayment(manager, payment(credit.id));
  await r.recordResellerAdjustment(
    manager,
    adjust(id, { kind: "debit", amount: 50, reason: "-Adjustment" }),
  );
  const overview = await r.resellerOverview(reader);
  expect(overview.totals).toMatchObject({
    held: 4,
    retailValue: 500,
    netValue: 352,
    amountToCollect: 50,
    reportsDue: 1,
    deliveriesAwaitingSignature: 2,
  });
  expect(overview.needsAttention.reportsDue.map((r) => r.id)).toEqual([id]);
  expect(overview.needsAttention.unpaidBalances.map((r) => r.id)).toEqual([id]);
  expect(
    await r.resellerProductHoldings(reader, { productIds: ["a", "b", "a"] }),
  ).toEqual({
    products: [
      { productId: "a", held: 3 },
      { productId: "b", held: 0 },
    ],
  });
  expect(await r.resellerHoldingsCsv(manager, id)).toContain(
    `"'=BOOK","'+Synthetic"`,
  );
  const activity = await r.resellerAccountCsv(manager, id);
  expect(activity).toContain(`"'@Private note"`);
  expect(activity).toContain(`"'-Adjustment"`);
  await expect(r.resellerHoldingsCsv(reader, id)).rejects.toMatchObject(denied);
});

it("routes staff-only multipart uploads and byte downloads with private headers and origin checks", async () => {
  expect((await request("resellers")).status).toBe(401);
  expect(
    (
      await request("resellers", "reader", {
        headers: { origin: "https://foreign.invalid" },
      })
    ).status,
  ).toBe(403);
  const form = new FormData();
  form.set("key", randomUUID());
  form.set("kind", "payment-slip");
  form.set("file", pdf());
  expect(
    (
      await request("resellers/documents", "reader", {
        method: "POST",
        body: form,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await request("resellers/documents", "cashier", {
        method: "POST",
        body: form,
        headers: { origin: "https://foreign.invalid" },
      })
    ).status,
  ).toBe(403);
  const uploaded = await request("resellers/documents", "cashier", {
    method: "POST",
    body: form,
  });
  expect(uploaded.status).toBe(200);
  const doc = await uploaded.json();
  expect(doc).toMatchObject({
    kind: "payment-slip",
    contentType: "application/pdf",
  });
  const path = `resellers/documents/${doc.id}`;
  expect((await request(path)).status).toBe(401);
  expect((await request(path, "reader")).status).toBe(403);
  expect((await request(path, "fulfillment")).status).toBe(404);
  const downloaded = await request(path, "cashier");
  expect(downloaded.status).toBe(200);
  expect(downloaded.headers.get("Cache-Control")).toBe("private, no-store");
  expect(downloaded.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(downloaded.headers.get("Content-Security-Policy")).toContain(
    "default-src 'none'",
  );
  expect(downloaded.headers.get("Content-Disposition")).toContain("attachment");
  expect(
    Buffer.from(await downloaded.arrayBuffer())
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");
  form.set("file", pdf(RESELLER_UPLOAD_MAX_BYTES + 65_000));
  expect(
    (
      await request("resellers/documents", "cashier", {
        method: "POST",
        body: form,
      })
    ).status,
  ).toBe(413);
});
