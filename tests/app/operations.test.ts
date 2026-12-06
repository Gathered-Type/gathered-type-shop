import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product, fixtureTime, sampleCashRate, sampleCashSettlement as cashSettlement } from "./fixtures";
import { translatedBook } from "../../src/domain/storefront-localization";
import { csv } from "../../src/domain/operations";
import type { Actor } from "../../src/domain/types";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "operations-test-secret-not-for-any-environment";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const { pool } = await import("../../src/server/db");
const {
  staffOperation: op,
  catalog,
  publicProduct,
  placeOrder,
  enroll,
  posCatalog,
  confirmPayment,
  importOfflineSale,
  expireReservations,
  orderToken,
} = await import("../../src/server/commerce");
const { startPayment } = await import("../../src/server/payway");
const {
  staffOrders,
  cashSessionDetails,
  stockMovements,
  salesExport,
  orderFilters,
} = await import("../../src/server/staff-queries");
const manager: Actor = { id: "operations-manager", role: "manager" };
const cashier: Actor = { id: "operations-cashier", role: "cashier" };
const reader: Actor = { id: "operations-reader", role: "reader" };
let sessionId: string;
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((s) => s.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${f}`, "utf8"));
  await pool.query(
    "UPDATE shop.settings SET data=data || $1::jsonb WHERE key='cash'",
    [JSON.stringify({ rate: sampleCashRate })],
  );
  await pool.query(
    "INSERT INTO shop.products(id,sku,data) VALUES('book','BOOK-1',$1)",
    [JSON.stringify(product())],
  );
  await pool.query(
    "INSERT INTO shop.stock(product_id,on_hand) VALUES('book',100000)",
  );
  const deviceId = await enroll(manager, "Operations test till");
  sessionId = randomUUID();
  await op(manager, "session-open", {
    id: sessionId,
    deviceId,
    opening: { USD: 100000, KHR: 100000 },
  });
});
afterAll(async () => {
  await pool.end();
});
async function order(
  payment: "person" | "payway" = "person",
  method: "pickup" | "delivery" = "pickup",
) {
  return (
    await placeOrder({
      items: [{ productId: "book", quantity: 1 }],
      locale: "en",
      method,
      payment,
      customer: {
        name: "Operations test",
        phone: "+12025550100",
        address: "Test address",
        city: "Example Borough",
      },
      key: randomUUID(),
    })
  ).order;
}
async function paid() {
  const o = await order();
  await op(manager, "person-paid", {
    orderId: o.id,
    sessionId,
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
  });
  return o;
}
it("holds unpaid stock for seven days and extends only active historical holds when migrating", async () => {
  const o = await order();
  const remaining = async (id: string) =>
    Number(
      (
        await pool.query(
          "SELECT extract(epoch FROM expires_at-now()) AS seconds FROM shop.reservations WHERE order_id=$1",
          [id],
        )
      ).rows[0].seconds,
    );
  expect(await remaining(o.id)).toBeGreaterThan(7 * 86400 - 5);
  expect(await remaining(o.id)).toBeLessThanOrEqual(7 * 86400);
  await expireReservations();
  expect(
    (
      await pool.query(
        "SELECT state FROM shop.reservations WHERE order_id=$1",
        [o.id],
      )
    ).rows[0].state,
  ).toBe("active");
  const expired = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
    [expired.id],
  );
  await expireReservations();
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()+interval '30 minutes' WHERE order_id=$1",
    [o.id],
  );
  await pool.query(
    await readFile("database/017-seven-day-reservations.sql", "utf8"),
  );
  expect(await remaining(o.id)).toBeGreaterThan(7 * 86400 - 5);
  expect(
    (
      await pool.query(
        "SELECT state FROM shop.reservations WHERE order_id=$1",
        [expired.id],
      )
    ).rows[0].state,
  ).toBe("expired");
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id='book'"))
      .rows[0],
  ).toEqual(before);
  const hold = (
    await pool.query(
      "SELECT expires_at FROM shop.reservations WHERE order_id=$1",
      [o.id],
    )
  ).rows[0];
  await pool.query(
    await readFile("database/017-seven-day-reservations.sql", "utf8"),
  );
  expect(
    (
      await pool.query(
        "SELECT expires_at FROM shop.reservations WHERE order_id=$1",
        [o.id],
      )
    ).rows[0],
  ).toEqual(hold);
});

it("does not expire a renewed hold after waiting for the order lock", async () => {
  const o = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
    [o.id],
  );
  const before = (
    await pool.query(
      "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
    )
  ).rows[0];
  const lock = await pool.connect();
  let worker: Promise<number | null> | undefined;
  try {
    await lock.query("BEGIN");
    await lock.query("SELECT id FROM shop.orders WHERE id=$1 FOR UPDATE", [
      o.id,
    ]);
    worker = expireReservations();
    // Wait for the real worker to select the expired order and block on its
    // lock, then model the office renewal committing before it resumes.
    let waiting = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      waiting =
        (
          await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query=$1",
            ["SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE"],
          )
        ).rowCount! > 0;
      if (waiting) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(waiting).toBe(true);
    await lock.query(
      "UPDATE shop.reservations SET expires_at=now()+interval '7 days' WHERE order_id=$1",
      [o.id],
    );
    await lock.query("COMMIT");
    await worker;
    expect(
      (
        await pool.query(
          "SELECT state FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].state,
    ).toBe("active");
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
        )
      ).rows[0],
    ).toEqual(before);
  } finally {
    await lock.query("ROLLBACK");
    lock.release();
    if (worker) await worker;
  }
});

it("collects a later office ABA payment on the same saved order, renewing stock once and emailing only after verification", async () => {
  const o = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 day' WHERE order_id=$1",
    [o.id],
  );
  await expireReservations();
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  const links = await Promise.all([
    op(manager, "office-payway", { orderId: o.id }),
    op(manager, "office-payway", { orderId: o.id }),
  ]);
  expect(links[0]).toEqual(links[1]);
  expect(links[0]).toMatchObject({
    paymentUrl: expect.stringContaining(
      `/en/orders/${o.id}#${orderToken(o.id)}`,
    ),
  });
  expect(
    (
      await pool.query(
        "SELECT method,payment,quote,reference FROM shop.orders WHERE id=$1",
        [o.id],
      )
    ).rows[0],
  ).toEqual({
    method: "payway",
    payment: "unpaid",
    quote: o.quote,
    reference: o.reference,
  });
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
      )
    ).rows[0],
  ).toEqual({ on_hand: before.on_hand, reserved: before.reserved + 1 });
  expect(
    Number(
      (
        await pool.query(
          "SELECT extract(epoch FROM expires_at-now()) AS seconds FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].seconds,
    ),
  ).toBeGreaterThan(7 * 86400 - 5);
  expect(
    (await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [o.id]))
      .rowCount,
  ).toBe(0);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${o.id}:paid`,
      ])
    ).rowCount,
  ).toBe(0);
  const attempt = await startPayment(o.id, orderToken(o.id));
  expect(attempt.provider).toBe("mock");
  const evidence = {
    reference: attempt.attemptId,
    amount: o.quote.total,
    currency: "USD",
    environment: "sandbox",
    status: "confirmed" as const,
  };
  await expect(
    confirmPayment(attempt.attemptId, {
      ...evidence,
      amount: o.quote.total + 1,
    }),
  ).rejects.toThrow("does not match");
  expect(
    (await pool.query("SELECT payment FROM shop.orders WHERE id=$1", [o.id]))
      .rows[0].payment,
  ).toBe("unpaid");
  await Promise.all([
    confirmPayment(attempt.attemptId, evidence),
    confirmPayment(attempt.attemptId, evidence),
  ]);
  expect(
    (
      await pool.query(
        "SELECT payment,exception FROM shop.orders WHERE id=$1",
        [o.id],
      )
    ).rows[0],
  ).toEqual({ payment: "confirmed", exception: null });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${o.id}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${o.id}:paid`,
      ])
    ).rowCount,
  ).toBe(1);
  await expect(op(manager, "office-payway", { orderId: o.id })).rejects.toThrow(
    "Review",
  );
});

it("leaves an existing potentially payable ABA attempt unchanged and prevents a second cash collection", async () => {
  const o = await order("payway");
  const attempt = await startPayment(o.id, orderToken(o.id));
  await pool.query(
    "UPDATE shop.attempts SET created_at=now()-interval '1 hour' WHERE id=$1",
    [attempt.attemptId],
  );
  const before = (
    await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
      o.id,
    ])
  ).rows;
  await op(manager, "office-payway", { orderId: o.id });
  expect(
    (
      await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
        o.id,
      ])
    ).rows,
  ).toEqual(before);
  await expect(startPayment(o.id, orderToken(o.id))).rejects.toThrow("expired");
  await expect(
    op(manager, "person-paid", {
      orderId: o.id,
      sessionId,
      cash: cashSettlement(o.quote.total, [
        { currency: "USD", amount: o.quote.total },
      ]),
    }),
  ).rejects.toThrow("again");
  expect(
    (await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [o.id]))
      .rows,
  ).toHaveLength(1);
});

it("rejects office ABA preparation for unavailable stock without changing payment method, stock or invoice", async () => {
  const o = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 day' WHERE order_id=$1",
    [o.id],
  );
  await expireReservations();
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  await pool.query(
    "UPDATE shop.stock SET on_hand=reserved WHERE product_id='book'",
  );
  try {
    await expect(
      op(manager, "office-payway", { orderId: o.id }),
    ).rejects.toThrow("Not enough stock");
    expect(
      (
        await pool.query("SELECT method,payment FROM shop.orders WHERE id=$1", [
          o.id,
        ])
      ).rows[0],
    ).toEqual({ method: "person", payment: "unpaid" });
    expect(
      (
        await pool.query(
          "SELECT state FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].state,
    ).toBe("expired");
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE action='office-payway' AND target=$1",
          [o.id],
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    await pool.query(
      "UPDATE shop.stock SET on_hand=$1 WHERE product_id='book'",
      [before.on_hand],
    );
  }
});

it("restricts office ABA preparation to counter payment roles and active eligible unpaid web orders", async () => {
  const o = await order();
  for (const actor of [
    reader,
    { id: "fulfillment", role: "fulfillment" as const },
  ])
    await expect(
      op(actor, "office-payway", { orderId: o.id }),
    ).rejects.toThrow();
  for (const patch of [
    { state: "cancelled" },
    { legacy: { id: 1 } },
    { exception: "Review stock" },
    { fulfillment: "collected" },
    { channel: "pos" },
    { payment: "confirmed" },
    { sponsorship: { status: "offered" } },
  ]) {
    const current = await order();
    for (const [field, value] of Object.entries(patch)) {
      // Field names are a fixed test list, never request input.
      await pool.query(`UPDATE shop.orders SET ${field}=$2 WHERE id=$1`, [
        current.id,
        typeof value === "object" ? JSON.stringify(value) : value,
      ]);
    }
    await expect(
      op(manager, "office-payway", { orderId: current.id }),
    ).rejects.toThrow();
  }
});

it("serializes a cash collection racing with an office ABA switch without recording two payments", async () => {
  const o = await order();
  const results = await Promise.allSettled([
    op(manager, "office-payway", { orderId: o.id }),
    op(manager, "person-paid", {
      orderId: o.id,
      sessionId,
      cash: cashSettlement(o.quote.total, [
        { currency: "USD", amount: o.quote.total },
      ]),
    }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const current = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(["person:confirmed", "payway:unpaid"]).toContain(
    `${current.method}:${current.payment}`,
  );
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${o.id}:paid`,
      ])
    ).rowCount,
  ).toBe(current.payment === "confirmed" ? 1 : 0);
});
it("replays a full refund once, rejects changed evidence, and records actual KHR payout", async () => {
  const o = await paid();
  const command = {
    orderId: o.id,
    key: randomUUID(),
    amount: o.quote.total,
    reason: "Customer refund",
    sessionId,
    cashCurrency: "KHR",
  };
  await Promise.all([
    op(manager, "refund", command),
    op(manager, "refund", command),
  ]);
  await op(manager, "refund", command);
  const r = (
    await pool.query("SELECT * FROM shop.refunds WHERE id=$1", [command.key])
  ).rows[0];
  const expectedRiel = (o.quote.total * sampleCashRate) / 100;
  expect(r.cash.tenders).toEqual([{ currency: "KHR", amount: expectedRiel }]);
  expect(
    (
      await pool.query("SELECT * FROM shop.cash_movements WHERE id=$1", [
        command.key,
      ])
    ).rows,
  ).toMatchObject([{ currency: "KHR", amount: -expectedRiel }]);
  expect(
    (
      await pool.query("SELECT refunded,payment FROM shop.orders WHERE id=$1", [
        o.id,
      ])
    ).rows[0],
  ).toEqual({ refunded: 350, payment: "refunded" });
  const report = await staffOrders(manager, { q: o.reference });
  expect(report.tenderTotals).toEqual({ USD: 350, KHR: -expectedRiel });
  expect(report.orderSummary.net).toBe(0);
  for (const change of [
    { reason: "Changed" },
    { cashCurrency: "USD" },
    { sessionId: randomUUID() },
  ])
    await expect(
      op(manager, "refund", { ...command, ...change }),
    ).rejects.toThrow("already used");
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM shop.movements WHERE operation_id=$1",
        [`sale:${o.id}`],
      )
    ).rows[0].count,
  ).toBe(1);
});
it("rejects fractional KHR refund and rolls the entire operation back", async () => {
  await op(manager, "cash-policy", {
    rate: 4201,
    offlineHours: 48,
    reason: "Test exactness",
  });
  const o = await order("payway");
  // Confirmed cash sale fixture uses the public domain operation after resetting rate.
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    reason: "Restore",
  });
  const cashOrder = await paid();
  await op(manager, "cash-policy", {
    rate: 4201,
    offlineHours: 48,
    reason: "Test exactness",
  });
  const key = randomUUID();
  await expect(
    op(manager, "refund", {
      orderId: cashOrder.id,
      key,
      amount: 1,
      reason: "Exact",
      sessionId,
      cashCurrency: "KHR",
    }),
  ).rejects.toThrow("exactly");
  expect(
    (await pool.query("SELECT * FROM shop.refunds WHERE id=$1", [key]))
      .rowCount,
  ).toBe(0);
  expect(
    (await pool.query("SELECT * FROM shop.cash_movements WHERE id=$1", [key]))
      .rowCount,
  ).toBe(0);
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    reason: "Restore",
  });
  await op(manager, "cancel", { orderId: o.id });
});
it("prevents unpaid returns, changed dispositions and duplicate restocking", async () => {
  const unpaid = await order();
  const command = {
    orderId: unpaid.id,
    key: randomUUID(),
    productId: "book",
    quantity: 1,
    restock: true,
    reason: "Saleable return",
  };
  const before = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'")
  ).rows[0].on_hand;
  await expect(op(manager, "return", command)).rejects.toThrow("unpaid");
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(before);
  const o = await paid();
  const next = { ...command, orderId: o.id };
  await Promise.all([op(manager, "return", next), op(manager, "return", next)]);
  await expect(
    op(manager, "return", { ...next, restock: false }),
  ).rejects.toThrow("already used");
  await expect(
    op(manager, "return", { ...next, restock: "false", key: randomUUID() }),
  ).rejects.toThrow();
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `return:${next.key}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (await pool.query("SELECT refunded FROM shop.orders WHERE id=$1", [o.id]))
      .rows[0].refunded,
  ).toBe(0);
});
it("protects cancelled orders and method-specific forward fulfillment", async () => {
  const o = await order();
  const before = (
    await pool.query("SELECT version FROM shop.stock WHERE product_id='book'")
  ).rows[0].version;
  await op(manager, "cancel", { orderId: o.id });
  expect(
    (await pool.query("SELECT version FROM shop.stock WHERE product_id='book'"))
      .rows[0].version,
  ).toBeGreaterThan(before);
  await expect(
    op(manager, "fulfillment", { orderId: o.id, state: "preparing" }),
  ).rejects.toThrow("unavailable");
  await expect(
    op(manager, "person-paid", {
      orderId: o.id,
      sessionId,
      cash: cashSettlement(350, [{ currency: "USD", amount: 350 }]),
    }),
  ).rejects.toThrow("inactive");
  const p = await paid();
  await expect(
    op(manager, "fulfillment", { orderId: p.id, state: "dispatched" }),
  ).rejects.toThrow("unavailable");
  await op(manager, "fulfillment", { orderId: p.id, state: "ready" });
  await op(manager, "fulfillment", { orderId: p.id, state: "ready" });
  await expect(
    op(manager, "fulfillment", { orderId: p.id, state: "preparing" }),
  ).rejects.toThrow("unavailable");
  await op(manager, "fulfillment", { orderId: p.id, state: "collected" });
  const d = await order("person", "delivery");
  await expect(
    op(manager, "fulfillment", { orderId: d.id, state: "ready" }),
  ).rejects.toThrow("unavailable");
  await expect(
    op(manager, "fulfillment", { orderId: d.id, state: "dispatched" }),
  ).rejects.toThrow("Collect payment");
});
it("records payment and pickup atomically, including concurrent and lost-ack retries", async () => {
  const o = await order();
  const command = {
    orderId: o.id,
    sessionId,
    handover: "collected",
    cash: cashSettlement(o.quote.total, [{ currency: "USD", amount: 500 }]),
  };
  await Promise.all([
    op(manager, "person-paid", command),
    op(manager, "person-paid", command),
  ]);
  await op(manager, "person-paid", command);
  const saved = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(saved).toMatchObject({
    payment: "confirmed",
    fulfillment: "collected",
    state: "placed",
  });
  expect(saved.cash.change).toEqual([{ currency: "USD", amount: 150 }]);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${o.id}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE target=$1 AND action='person-paid'",
        [o.id],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE target=$1 AND action='fulfillment'",
        [o.id],
      )
    ).rowCount,
  ).toBe(1);
  await expect(
    op(manager, "person-paid", { ...command, sessionId: randomUUID() }),
  ).rejects.toThrow();
});
it("rejects unsafe combined pickup without collecting money or consuming stock", async () => {
  for (const [payment, method] of [
    ["person", "delivery"],
    ["payway", "pickup"],
  ] as const) {
    const o = await order(payment, method);
    const command = {
      orderId: o.id,
      sessionId,
      handover: "collected",
      cash: cashSettlement(o.quote.total, [
        { currency: "USD", amount: o.quote.total },
      ]),
    };
    await expect(op(manager, "person-paid", command)).rejects.toThrow();
    expect(
      (
        await pool.query(
          "SELECT payment,cash,fulfillment FROM shop.orders WHERE id=$1",
          [o.id],
        )
      ).rows[0],
    ).toEqual({ payment: "unpaid", cash: null, fulfillment: "unfulfilled" });
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.id}`,
        ])
      ).rowCount,
    ).toBe(0);
  }
  const o = await order();
  const command = {
    orderId: o.id,
    sessionId,
    handover: "collected",
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
  };
  for (const actor of [
    cashier,
    reader,
    { id: "fulfillment", role: "fulfillment" } as Actor,
  ])
    await expect(op(actor, "person-paid", command)).rejects.toThrow();
  await expect(
    op(manager, "person-paid", { ...command, sessionId: randomUUID() }),
  ).rejects.toThrow("open cash session");
  await expect(
    op(manager, "person-paid", { ...command, handover: "dispatched" }),
  ).rejects.toThrow();
  await expect(
    op(manager, "person-paid", {
      ...command,
      cash: { ...command.cash, tenders: [{ currency: "USD", amount: 1 }] },
    }),
  ).rejects.toThrow("reconcile");
  await pool.query(
    "UPDATE shop.orders SET exception='Stock review' WHERE id=$1",
    [o.id],
  );
  await expect(op(manager, "person-paid", command)).rejects.toThrow("Review");
  expect(
    (
      await pool.query(
        "SELECT payment,cash,fulfillment FROM shop.orders WHERE id=$1",
        [o.id],
      )
    ).rows[0],
  ).toEqual({ payment: "unpaid", cash: null, fulfillment: "unfulfilled" });
});
it("rolls back cash, stock and handover if saving pickup fails after payment", async () => {
  const o = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
    [o.id],
  );
  await expireReservations();
  const before = (
    await pool.query(
      "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
    )
  ).rows[0];
  await pool.query(`CREATE FUNCTION shop.fail_pickup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${o.id}'::uuid AND NEW.fulfillment='collected' THEN RAISE EXCEPTION 'Injected pickup failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fail_pickup BEFORE UPDATE ON shop.orders FOR EACH ROW EXECUTE FUNCTION shop.fail_pickup()`);
  const command = {
    orderId: o.id,
    sessionId,
    handover: "collected",
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
  };
  try {
    await expect(op(manager, "person-paid", command)).rejects.toThrow(
      "Injected pickup failure",
    );
    expect(
      (
        await pool.query(
          "SELECT payment,cash,fulfillment FROM shop.orders WHERE id=$1",
          [o.id],
        )
      ).rows[0],
    ).toEqual({ payment: "unpaid", cash: null, fulfillment: "unfulfilled" });
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
        )
      ).rows[0],
    ).toEqual(before);
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.id}`,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT state FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].state,
    ).toBe("expired");
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE target=$1 AND action='reservation-renewed'",
          [o.id],
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    await pool.query(
      "DROP TRIGGER fail_pickup ON shop.orders; DROP FUNCTION shop.fail_pickup()",
    );
  }
  await op(manager, "person-paid", command);
});
it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "completes expired cash orders with stock after cleanup=%s, immediate pickup=%s",
  async (cleanup, pickup) => {
    const o = await order();
    await pool.query(
      "UPDATE shop.orders SET created_at=now()-interval '8 days' WHERE id=$1",
      [o.id],
    );
    await pool.query(
      "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
      [o.id],
    );
    if (cleanup) await expireReservations();
    const stock = (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
      )
    ).rows[0];
    const command = {
      orderId: o.id,
      sessionId,
      ...(pickup ? { handover: "collected" } : {}),
      cash: cashSettlement(o.quote.total, [
        { currency: "USD", amount: o.quote.total },
      ]),
    };
    await Promise.all([
      op(manager, "person-paid", command),
      op(manager, "person-paid", command),
    ]);
    expect(
      (
        await pool.query(
          "SELECT payment,exception,fulfillment,reference,quote FROM shop.orders WHERE id=$1",
          [o.id],
        )
      ).rows[0],
    ).toMatchObject({
      payment: "confirmed",
      exception: null,
      fulfillment: pickup ? "collected" : "unfulfilled",
      reference: o.reference,
      quote: o.quote,
    });
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
        )
      ).rows[0],
    ).toEqual({
      on_hand: stock.on_hand - 1,
      reserved: stock.reserved - (cleanup ? 0 : 1),
    });
    expect(
      (
        await pool.query(
          "SELECT state FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].state,
    ).toBe("consumed");
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.id}`,
        ])
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
          `${o.id}:paid`,
        ])
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE target=$1 AND action='reservation-renewed'",
          [o.id],
        )
      ).rowCount,
    ).toBe(1);
    if (!pickup)
      await op(manager, "fulfillment", { orderId: o.id, state: "collected" });
  },
);
it("rolls back expired office cash and ABA renewals when another customer holds the remaining stock", async () => {
  const id = `zz-office-${randomUUID()}`;
  const p = product({ id, sku: id, barcodes: [] });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$1,$2)", [
    id,
    JSON.stringify(p),
  ]);
  await pool.query("INSERT INTO shop.stock(product_id,on_hand) VALUES($1,1)", [
    id,
  ]);
  const place = async (items: { productId: string; quantity: number }[]) =>
    (
      await placeOrder({
        items,
        locale: "en",
        method: "pickup",
        payment: "person",
        key: randomUUID(),
        customer: { name: "Expired stock test", phone: "+12025550100" },
      })
    ).order;
  const o = await place([
    { productId: "book", quantity: 1 },
    { productId: id, quantity: 1 },
  ]);
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
    [o.id],
  );
  await expireReservations();
  const other = await place([{ productId: id, quantity: 1 }]);
  const inventory = async () =>
    (
      await pool.query(
        "SELECT * FROM shop.stock WHERE product_id=ANY($1::text[]) ORDER BY product_id",
        [["book", id]],
      )
    ).rows;
  const before = await inventory();
  for (const operation of ["person-paid", "office-payway"]) {
    await expect(
      op(manager, operation, {
        orderId: o.id,
        sessionId,
        cash: cashSettlement(o.quote.total, [
          { currency: "USD", amount: o.quote.total },
        ]),
      }),
    ).rejects.toThrow("Not enough stock");
    expect(await inventory()).toEqual(before);
    expect(
      (
        await pool.query(
          "SELECT payment,method,cash FROM shop.orders WHERE id=$1",
          [o.id],
        )
      ).rows[0],
    ).toEqual({ payment: "unpaid", method: "person", cash: null });
    expect(
      (
        await pool.query(
          "SELECT state FROM shop.reservations WHERE order_id=$1",
          [o.id],
        )
      ).rows.map((r) => r.state),
    ).toEqual(["expired", "expired"]);
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.id}`,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
          `${o.id}:paid`,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE target=$1 AND action='reservation-renewed'",
          [o.id],
        )
      ).rowCount,
    ).toBe(0);
  }
  expect(
    (
      await pool.query(
        "SELECT state FROM shop.reservations WHERE order_id=$1",
        [other.id],
      )
    ).rows[0].state,
  ).toBe("active");
});
it("acknowledges combined pickup retries after a cash session has closed without another tender", async () => {
  const deviceId = await enroll(manager, "Combined pickup replay till");
  const id = randomUUID();
  await op(manager, "session-open", {
    id,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const o = await order();
  const command = {
    orderId: o.id,
    sessionId: id,
    handover: "collected",
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
  };
  await op(manager, "person-paid", command);
  await op(manager, "session-close", {
    id,
    counted: { USD: o.quote.total, KHR: 0 },
  });
  await op(manager, "person-paid", command);
  const session = (await cashSessionDetails(manager)).find((s) => s.id === id)!;
  expect(session.expected).toEqual({ USD: o.quote.total, KHR: 0 });
  expect(session.lateDifference).toEqual({ USD: 0, KHR: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${o.id}`,
      ])
    ).rowCount,
  ).toBe(1);
});
it("keeps cancellation and payment-pickup mutually exclusive under concurrent requests", async () => {
  const o = await order();
  const results = await Promise.allSettled([
    op(manager, "cancel", { orderId: o.id }),
    op(manager, "person-paid", {
      orderId: o.id,
      sessionId,
      handover: "collected",
      cash: cashSettlement(o.quote.total, [
        { currency: "USD", amount: o.quote.total },
      ]),
    }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const saved = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(
    saved.state === "cancelled"
      ? saved.payment === "unpaid" && saved.fulfillment === "unfulfilled"
      : saved.payment === "confirmed" && saved.fulfillment === "collected",
  ).toBe(true);
  expect(
    (await staffOrders(manager, { scope: "current", q: o.reference })).orders,
  ).toHaveLength(saved.state === "cancelled" ? 0 : 1);
  expect(
    (await staffOrders(manager, { scope: "all", q: o.reference })).orders,
  ).toHaveLength(1);
});
it("keeps payment-only separate from pickup and blocks handover when a new exception arrives", async () => {
  const o = await paid();
  expect(
    (
      await pool.query("SELECT fulfillment FROM shop.orders WHERE id=$1", [
        o.id,
      ])
    ).rows[0].fulfillment,
  ).toBe("unfulfilled");
  await pool.query(
    "UPDATE shop.orders SET exception='Needs review' WHERE id=$1",
    [o.id],
  );
  await expect(
    op(manager, "fulfillment", { orderId: o.id, state: "collected" }),
  ).rejects.toThrow("exception");
  await op(manager, "exception-resolve", {
    orderId: o.id,
    expectedException: "Needs review",
    reason: "Reviewed synthetic stock",
  });
  await op(manager, "fulfillment", { orderId: o.id, state: "collected" });
});
it("keeps cash-movement retries safe after closing and rejects a changed closing count", async () => {
  const deviceId = await enroll(manager, "Replay till");
  const id = randomUUID();
  await op(manager, "session-open", {
    id,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const movement = {
    id: randomUUID(),
    sessionId: id,
    currency: "KHR",
    amount: 4000,
    reason: "Float",
  };
  await op(manager, "cash-movement", movement);
  await op(manager, "session-close", { id, counted: { USD: 0, KHR: 4000 } });
  await op(manager, "cash-movement", movement);
  await expect(
    op(manager, "cash-movement", { ...movement, amount: 5000 }),
  ).rejects.toThrow("different input");
  await expect(
    op(manager, "session-close", { id, counted: { USD: 0, KHR: 5000 } }),
  ).rejects.toThrow("different count");
  expect(
    (await cashSessionDetails(manager)).find((s) => s.id === id).expected,
  ).toEqual({ USD: 0, KHR: 4000 });
});
it("requires reviewed exception evidence and corrected stock, then preserves resolution in audit", async () => {
  const o = await paid();
  await pool.query(
    "UPDATE shop.orders SET exception='Offline stock shortage: book' WHERE id=$1",
    [o.id],
  );
  await pool.query("UPDATE shop.stock SET on_hand=-1 WHERE product_id='book'");
  const command = {
    orderId: o.id,
    expectedException: "Offline stock shortage: book",
    reason: "Received replacement; checked drawer",
  };
  await expect(op(manager, "exception-resolve", command)).rejects.toThrow(
    "Correct the stock",
  );
  await expect(op(cashier, "exception-resolve", command)).rejects.toThrow(
    "Permission",
  );
  await pool.query(
    "UPDATE shop.stock SET on_hand=100000 WHERE product_id='book'",
  );
  await expect(
    op(manager, "exception-resolve", {
      ...command,
      expectedException: "stale",
    }),
  ).rejects.toThrow("changed");
  await op(manager, "exception-resolve", command);
  expect(
    (await pool.query("SELECT exception FROM shop.orders WHERE id=$1", [o.id]))
      .rows[0].exception,
  ).toBeNull();
  expect(
    (
      await pool.query(
        "SELECT detail FROM shop.audit WHERE action='exception-resolve' AND target=$1",
        [o.id],
      )
    ).rows[0].detail,
  ).toMatchObject(command);
});
it("paginates stock history without duplicates even when timestamps tie, and enforces roles", async () => {
  await pool.query(
    "INSERT INTO shop.movements(id,product_id,quantity,reason,operation_id,actor,created_at) SELECT gen_random_uuid(),'book',0,'History fixture','history:'||i,'test','2026-01-01 00:00:00.123456Z'::timestamptz + (i%3)*interval '1 microsecond' FROM generate_series(1,55) i",
  );
  const ids: string[] = [];
  let before: string | undefined;
  do {
    const page = await stockMovements(reader, "book", before);
    expect(page.movements.length).toBeLessThanOrEqual(50);
    ids.push(...page.movements.map((m) => m.id));
    before = page.next || undefined;
  } while (before);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBeGreaterThanOrEqual(55);
  expect(ids.length).toBe(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM shop.movements WHERE product_id='book'",
      )
    ).rows[0].count,
  );
  await expect(stockMovements(cashier, "book")).rejects.toThrow("Permission");
});
it("renews an expired till online, bounds catalog expiry, and retains old authorizations and revocation", async () => {
  const id = await enroll(cashier, "Renewal till");
  const first = await posCatalog(cashier, id);
  await pool.query(
    "UPDATE shop.devices SET expires_at=now()-interval '1 day' WHERE id=$1",
    [id],
  );
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 168,
    reason: "Maximum expiry",
  });
  const next = await posCatalog(cashier, id);
  const device = (
    await pool.query("SELECT * FROM shop.devices WHERE id=$1", [id])
  ).rows[0];
  expect(Date.parse(next.policy.expiresAt)).toBeLessThanOrEqual(
    new Date(device.expires_at).getTime(),
  );
  expect(
    (await pool.query("SELECT * FROM shop.catalogs WHERE id=$1", [first.id]))
      .rowCount,
  ).toBe(1);
  await op(manager, "device-revoke", { id });
  await expect(posCatalog(cashier, id)).rejects.toThrow("enrollment");
  await expect(posCatalog(reader, id)).rejects.toThrow("Permission");
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    reason: "Restore",
  });
});
it("retains a late bank payment on a cancelled order until a manager chooses refund or fulfillment", async () => {
  const o = await order("payway");
  const stockBefore = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'")
  ).rows[0].on_hand;
  const attemptId = "OPS" + randomUUID();
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment) VALUES($1,$2,'mock',$3,'USD','sandbox')",
    [attemptId, o.id, o.quote.total],
  );
  await op(manager, "cancel", { orderId: o.id });
  await confirmPayment(attemptId, {
    reference: attemptId,
    amount: o.quote.total,
    currency: "USD",
    status: "confirmed",
    environment: "sandbox",
  });
  const before = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(before.state).toBe("cancelled");
  expect(before.payment).toBe("confirmed");
  expect(before.exception).toContain("Late payment");
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(stockBefore);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${o.id}`,
      ])
    ).rowCount,
  ).toBe(0);
  await expect(
    op(manager, "return", {
      orderId: o.id,
      key: randomUUID(),
      productId: "book",
      quantity: 1,
      restock: true,
      reason: "A late payment did not hand over these books",
    }),
  ).rejects.toThrow("no consumed stock");
  const command = {
    orderId: o.id,
    expectedException: before.exception,
    reason: "Payment and stock checked",
  };
  await expect(op(manager, "exception-resolve", command)).rejects.toThrow(
    "explicitly reopen",
  );
  await op(manager, "exception-resolve", {
    ...command,
    resumeFulfillment: true,
  });
  await op(manager, "fulfillment", { orderId: o.id, state: "ready" });
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(stockBefore - 1);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${o.id}`,
      ])
    ).rowCount,
  ).toBe(1);
});
it("allows managers to retry failed jobs with evidence without running them", async () => {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO shop.outbox(id,dedupe,kind,data,state,tries,error) VALUES($1,$2,'order-email','{}','failed',10,'Delivery failed')",
    [id, id],
  );
  await expect(
    op(cashier, "job-retry", { id, reason: "Checked config" }),
  ).rejects.toThrow("Permission");
  await op(manager, "job-retry", { id, reason: "Checked local configuration" });
  expect(
    (
      await pool.query(
        "SELECT state,tries,error FROM shop.outbox WHERE id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ state: "pending", tries: 0, error: null });
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE action='job-retry' AND target=$1",
        [id],
      )
    ).rowCount,
  ).toBe(1);
});
it("shows late offline cash separately while preserving the original closing count", async () => {
  const deviceId = await enroll(cashier, "Late cash test");
  const catalog = await posCatalog(cashier, deviceId);
  const id = randomUUID();
  await op(cashier, "session-open", {
    id,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  await op(manager, "session-close", { id, counted: { USD: 0, KHR: 0 } });
  const { quoteCart } = await import("../../src/domain/quote");
  const quote = quoteCart(
    catalog.products,
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  const result = await importOfflineSale(
    {
      schema: 1,
      eventId: randomUUID(),
      deviceId,
      sessionId: id,
      catalogId: catalog.id,
      staffId: cashier.id,
      occurredAt: new Date().toISOString(),
      quote,
      cash: cashSettlement(quote.total, [
        { currency: "USD", amount: quote.total },
      ]),
      customer: { name: "Synthetic late sale", phone: "" },
    },
    cashier,
  );
  expect(result.exception).toContain("after cash session close");
  const session = (await cashSessionDetails(manager)).find((s) => s.id === id);
  expect(session.closing.expected).toEqual({ USD: 0, KHR: 0 });
  expect(session.expected).toEqual({ USD: 350, KHR: 0 });
  expect(session.lateDifference).toEqual({ USD: 350, KHR: 0 });
});
it("filters installation days, totals and exports beyond 10,000 orders without leaking staff list tokens", async () => {
  await pool.query(`INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,created_at)
    SELECT gen_random_uuid(),'BULK-'||i,'bulk-'||i,'private-request','private-token','web','en','{"name":"Bulk private contact","phone":"123456"}',
    '{"total":10,"tax":1,"method":"pickup","lines":[]}', 'confirmed','payway',$1::timestamptz
    FROM generate_series(1,10051) i`, [fixtureTime("2026-01-02", "00:30:00")]);
  const f = { q: "BULK-", from: "2026-01-02", to: "2026-01-02" };
  const first = await staffOrders(manager, f);
  expect(first.orders).toHaveLength(50);
  expect(first.orderSummary).toMatchObject({
    count: 10051,
    net: 100510,
    tax: 10051,
  });
  const second = await staffOrders(manager, { ...f, offset: 50 });
  expect(
    new Set([...first.orders, ...second.orders].map((o) => o.id)).size,
  ).toBe(100);
  expect(
    (await staffOrders(manager, { ...f, to: "2026-01-01", from: "2026-01-01" }))
      .orders,
  ).toHaveLength(0);
  expect(first.orders[0]).not.toHaveProperty("token_hash");
  expect(first.orders[0]).not.toHaveProperty("request_hash");
  await pool.query("UPDATE shop.orders SET sponsorship=$2 WHERE id=$1", [
    first.orders[0].id,
    JSON.stringify({
      status: "pending",
      lines: [{ reason: "Private sponsorship explanation" }],
    }),
  ]);
  const redacted = await staffOrders(reader, f);
  expect(redacted.orders[0]).not.toHaveProperty("customer");
  expect(redacted.orders[0]).not.toHaveProperty("customer_id");
  expect(redacted.orders[0].sponsorship).toBeNull();
  expect((await staffOrders(cashier, f)).orders).toHaveLength(0);
  const output = await salesExport(reader, f);
  expect(output.split("\r\n")).toHaveLength(10052);
  expect(output).not.toContain("Bulk private contact");
  await expect(salesExport(cashier, f)).rejects.toThrow("Permission");
});
it("exports how each order was taxed, with amounts before tax", async () => {
  const sold: Record<string, Awaited<ReturnType<typeof paid>>> = {};
  try {
    for (const mode of ["added", "none", "included"] as const) {
      await op(manager, "tax-policy", { mode, rateBps: 1000 });
      sold[mode] = await paid();
    }
  } finally {
    await pool.query("DELETE FROM shop.settings WHERE key='tax'");
  }
  const row = async (reference: string) => {
    const [head, line] = (
      await salesExport(reader, { q: reference, dateScope: "all" })
    )
      .split("\r\n")
      .map((l) => l.slice(1, -1).split('","'));
    return Object.fromEntries(head.map((h, i) => [h, line[i]]));
  };
  // A $3.50 book at 10%: tax on top, no tax, and tax in the price.
  expect(await row(sold.added.reference)).toMatchObject({
    total_usd_cents: "385",
    tax_usd_cents: "35",
    net_paid_usd_cents: "385",
    tax_treatment: "added",
    total_before_tax_usd_cents: "350",
    net_paid_before_tax_usd_cents: "350",
  });
  expect(await row(sold.none.reference)).toMatchObject({
    total_usd_cents: "350",
    tax_usd_cents: "0",
    tax_treatment: "none",
    total_before_tax_usd_cents: "350",
    net_paid_before_tax_usd_cents: "350",
  });
  expect(await row(sold.included.reference)).toMatchObject({
    total_usd_cents: "350",
    tax_usd_cents: "32",
    tax_treatment: "included",
    total_before_tax_usd_cents: "318",
    net_paid_before_tax_usd_cents: "318",
  });
});
it("rejects invalid filter dates and prevents CSV formula execution with whitespace prefixes", () => {
  for (const f of [
    { from: "2026-02-30" },
    { from: "2026-02-02", to: "2026-01-01" },
    { payment: "paid-or-1=1" },
  ])
    expect(orderFilters.safeParse(f).success).toBe(false);
  expect(csv([["\t =1+1", 'a"b', -42]])).toBe('"\'\t =1+1","a""b","-42"');
});

it("dashboard task counts match complete queues, exclude blocked orders and preserve cashier scope", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 55; i++) ids.push((await order("person", "delivery")).id);
  // Isolated fixture state, not a production transition: exercise query boundaries.
  await pool.query(
    "UPDATE shop.orders SET payment='confirmed',created_at=now()-interval '90 days' WHERE id=ANY($1::uuid[])",
    [ids],
  );
  const blocked = ids.slice(0, 5);
  await pool.query("UPDATE shop.orders SET state='cancelled' WHERE id=$1", [
    blocked[0],
  ]);
  await pool.query(
    "UPDATE shop.orders SET exception='Test stock conflict' WHERE id=$1",
    [blocked[1]],
  );
  await pool.query(
    "UPDATE shop.orders SET reporting_excluded=true WHERE id=$1",
    [blocked[2]],
  );
  await pool.query("UPDATE shop.orders SET legacy='{}'::jsonb WHERE id=$1", [
    blocked[3],
  ]);
  await pool.query(
    "UPDATE shop.orders SET sponsorship=jsonb_build_object('status','pending') WHERE id=$1",
    [blocked[4]],
  );
  const unpaid = await order("person", "delivery");
  const all = await staffOrders(manager, { queue: "ship" });
  expect(all.orderSummary.count).toBe(all.taskCounts.ship);
  expect(all.orders).toHaveLength(Math.min(50, all.orderSummary.count));
  expect(
    all.orders.some((o) => blocked.includes(o.id) || o.id === unpaid.id),
  ).toBe(false);
  expect(all.orderSummary.count).toBeGreaterThanOrEqual(50);
  const cashierQueue = await staffOrders(cashier, { queue: "ship" });
  expect(cashierQueue.orderSummary.count).toBe(cashierQueue.taskCounts.ship);
  expect(
    cashierQueue.orders.every((o) => o.channel === "pos" && !o.customer),
  ).toBe(true);
  for (const queue of [
    "process",
    "pickup",
    "unpaidPickup",
    "payment",
    "delivery",
    "exceptions",
  ] as const) {
    const view = await staffOrders(manager, { queue });
    expect(view.orderSummary.count, queue).toBe(view.taskCounts[queue]);
  }
  expect(orderFilters.safeParse({ queue: "unrestricted" }).success).toBe(false);
});

async function undoState(id: string) {
  return (await pool.query("SELECT * FROM shop.orders WHERE id=$1", [id]))
    .rows[0];
}
async function paidForRecovery(
  method: "pickup" | "delivery" = "pickup",
  handover = false,
) {
  const o = await order("person", method);
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    tillManagementEnabled: false,
    reason: "Recovery test sessionless policy",
  });
  const result = await op(manager, "person-paid", {
    orderId: o.id,
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
    ...(handover ? { handover: "collected" } : {}),
  });
  return { order: o, result: result as any };
}
it("fulfillment undo is durable, authenticated, idempotent and changes no payment/stock effects", async () => {
  const { order: o } = await paidForRecovery();
  const before = await undoState(o.id);
  const stockBefore = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  const key = randomUUID();
  const saved = (await op(manager, "fulfillment", {
    orderId: o.id,
    state: "collected",
    key,
  })) as any;
  expect(saved.undo).toMatchObject({
    before: "unfulfilled",
    after: "collected",
    orderId: o.id,
    actionId: key,
  });
  expect(
    await op(manager, "fulfillment", {
      orderId: o.id,
      state: "collected",
      key,
    }),
  ).toMatchObject(saved);
  const listing = await staffOrders(manager, { q: o.reference });
  expect(listing.orders[0].fulfillmentUndo).toEqual(saved.undo);
  expect(listing.orders[0]).not.toHaveProperty("row_version");
  const command = {
    orderId: o.id,
    actionId: key,
    reason: "Clicked the wrong customer",
    mistakenStatusConfirmed: true,
  };
  await expect(
    op(manager, "fulfillment-undo", {
      ...command,
      mistakenStatusConfirmed: false,
    }),
  ).rejects.toThrow("mistaken status");
  await expect(op(reader, "fulfillment-undo", command)).rejects.toThrow(
    "Permission",
  );
  await expect(op(cashier, "fulfillment-undo", command)).rejects.toThrow(
    "staff member who made",
  );
  await Promise.all([
    op(manager, "fulfillment-undo", command),
    op(manager, "fulfillment-undo", command),
  ]);
  expect(await undoState(o.id)).toEqual(before);
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id='book'"))
      .rows[0],
  ).toEqual(stockBefore);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.audit WHERE action='fulfillment-undo' AND target=$1",
        [o.id],
      )
    ).rows[0].n,
  ).toBe(1);
  // A late retry of the forward command acknowledges it without replaying it.
  expect(
    await op(manager, "fulfillment", {
      orderId: o.id,
      state: "collected",
      key,
    }),
  ).toMatchObject({ ok: true, undo: null });
  expect((await undoState(o.id)).fulfillment).toBe("unfulfilled");
  await expect(
    op(manager, "fulfillment", { orderId: o.id, state: "collected" }),
  ).rejects.toThrow("Refresh the staff workspace");
  await expect(
    op(manager, "fulfillment", { orderId: o.id, state: "ready", key }),
  ).rejects.toThrow("different details");
});
it("undo refuses intervening changes including an ABA return to the same status, expired tokens and other staff", async () => {
  const o = await order();
  const worker: Actor = { id: "recovery-fulfillment", role: "fulfillment" };
  const first = (await op(worker, "fulfillment", {
    orderId: o.id,
    state: "preparing",
    key: randomUUID(),
  })) as any;
  const command = {
    orderId: o.id,
    actionId: first.undo.actionId,
    reason: "Mistake",
  };
  await expect(
    op(
      { id: "other-worker", role: "fulfillment" },
      "fulfillment-undo",
      command,
    ),
  ).rejects.toThrow("staff member");
  const next = (await op(manager, "fulfillment", {
    orderId: o.id,
    state: "ready",
    key: randomUUID(),
  })) as any;
  await op(manager, "fulfillment-undo", {
    orderId: o.id,
    actionId: next.undo.actionId,
    reason: "Not ready yet",
  });
  expect((await undoState(o.id)).fulfillment).toBe("preparing");
  await expect(op(worker, "fulfillment-undo", command)).rejects.toThrow(
    "order changed",
  );
  const fresh = (await op(worker, "fulfillment", {
    orderId: o.id,
    state: "ready",
    key: randomUUID(),
  })) as any;
  await pool.query(
    "UPDATE shop.orders SET customer=jsonb_set(customer,'{notes}','\"new instruction\"') WHERE id=$1",
    [o.id],
  );
  await expect(
    op(worker, "fulfillment-undo", {
      orderId: o.id,
      actionId: fresh.undo.actionId,
      reason: "Mistake",
    }),
  ).rejects.toThrow("order changed");
  const expiryOrder = await order();
  const expiring = (await op(worker, "fulfillment", {
    orderId: expiryOrder.id,
    state: "preparing",
    key: randomUUID(),
  })) as any;
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 60_000);
  try {
    await expect(
      op(worker, "fulfillment-undo", {
        orderId: expiryOrder.id,
        actionId: expiring.undo.actionId,
        reason: "Mistake",
      }),
    ).rejects.toThrow("undo window");
  } finally {
    clock.mockRestore();
  }
  // Changing saved metadata invalidates its server signature rather than granting authority.
  await pool.query(
    "UPDATE shop.audit SET detail=jsonb_set(detail,'{undoExpiresAt}','\"2000-01-01T00:00:00.000Z\"') WHERE id=$1",
    [fresh.undo.actionId],
  );
  await expect(
    op(manager, "fulfillment-undo", {
      orderId: o.id,
      actionId: fresh.undo.actionId,
      reason: "Mistake",
    }),
  ).rejects.toThrow("cannot be undone");
});
it("undo of combined cash/pickup preserves collected cash and consumed inventory", async () => {
  const { order: o, result } = await paidForRecovery("pickup", true);
  expect(result.undo).toMatchObject({
    before: "unfulfilled",
    after: "collected",
  });
  const before = await undoState(o.id);
  const stockBefore = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  await op(manager, "fulfillment-undo", {
    orderId: o.id,
    actionId: result.undo.actionId,
    reason: "Customer has not taken books",
    mistakenStatusConfirmed: true,
  });
  expect(await undoState(o.id)).toEqual({
    ...before,
    fulfillment: "unfulfilled",
  });
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id='book'"))
      .rows[0],
  ).toEqual(stockBefore);
});
it("undo rolls back the status if audit persistence fails", async () => {
  const o = await order();
  const saved = (await op(manager, "fulfillment", {
    orderId: o.id,
    state: "preparing",
    key: randomUUID(),
  })) as any;
  await pool.query(
    "CREATE FUNCTION shop.fail_undo_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='fulfillment-undo' THEN RAISE EXCEPTION 'test undo audit failure'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER fail_undo_audit BEFORE INSERT ON shop.audit FOR EACH ROW EXECUTE FUNCTION shop.fail_undo_audit()",
  );
  try {
    await expect(
      op(manager, "fulfillment-undo", {
        orderId: o.id,
        actionId: saved.undo.actionId,
        reason: "Mistake",
      }),
    ).rejects.toThrow("test undo audit failure");
    expect((await undoState(o.id)).fulfillment).toBe("preparing");
  } finally {
    await pool.query("DROP TRIGGER fail_undo_audit ON shop.audit");
    await pool.query("DROP FUNCTION shop.fail_undo_audit()");
  }
});
it("unpaid cancellation can be reopened once at saved prices and shortages leave it cancelled", async () => {
  const o = await order();
  const original = await undoState(o.id);
  await op(manager, "cancel", { orderId: o.id });
  const data = {
    orderId: o.id,
    key: randomUUID(),
    reason: "Accidental cancellation",
  };
  await expect(
    op({ id: "fulfill", role: "fulfillment" }, "reopen-unpaid", data),
  ).rejects.toThrow("Permission");
  await Promise.all([
    op(manager, "reopen-unpaid", data),
    op(manager, "reopen-unpaid", data),
  ]);
  expect(await undoState(o.id)).toEqual(original);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.audit WHERE action='reopen-unpaid' AND target=$1",
        [o.id],
      )
    ).rows[0].n,
  ).toBe(1);
  await op(manager, "cancel", { orderId: o.id });
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  await pool.query(
    "UPDATE shop.stock SET on_hand=reserved WHERE product_id='book'",
  );
  try {
    await expect(
      op(manager, "reopen-unpaid", { ...data, key: randomUUID() }),
    ).rejects.toThrow("Not enough stock");
    expect((await undoState(o.id)).state).toBe("cancelled");
  } finally {
    await pool.query(
      "UPDATE shop.stock SET on_hand=$1 WHERE product_id='book'",
      [before.on_hand],
    );
  }
});
it("paid cancellation requires complete refund and never implies a physical return", async () => {
  const { order: o } = await paidForRecovery();
  await expect(op(manager, "cancel", { orderId: o.id })).rejects.toThrow(
    "complete refund",
  );
  await op(manager, "refund", {
    orderId: o.id,
    key: randomUUID(),
    amount: 1,
    reason: "Partial test refund",
    cashCurrency: "USD",
  });
  await expect(op(manager, "cancel", { orderId: o.id })).rejects.toThrow(
    "complete refund",
  );
  await op(manager, "refund", {
    orderId: o.id,
    key: randomUUID(),
    amount: o.quote.total - 1,
    reason: "Remaining test refund",
    cashCurrency: "USD",
  });
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  // Accepted sponsorship returns must remain accessible until dispositions are recorded.
  await pool.query("UPDATE shop.orders SET sponsorship=$2 WHERE id=$1", [
    o.id,
    JSON.stringify({
      status: "accepted",
      acceptedAt: new Date().toISOString(),
    }),
  ]);
  await expect(op(manager, "cancel", { orderId: o.id })).rejects.toThrow(
    "return disposition",
  );
  await pool.query("UPDATE shop.orders SET sponsorship=NULL WHERE id=$1", [
    o.id,
  ]);
  await op(manager, "cancel", { orderId: o.id });
  expect(await undoState(o.id)).toMatchObject({
    state: "cancelled",
    payment: "refunded",
    returned: {},
  });
  expect(
    (await pool.query("SELECT * FROM shop.stock WHERE product_id='book'"))
      .rows[0],
  ).toEqual(before);
  await expect(
    op(manager, "reopen-unpaid", {
      orderId: o.id,
      key: randomUUID(),
      reason: "Mistake",
    }),
  ).rejects.toThrow("unpaid");
});

it("a free confirmed order can be cancelled without inventing a refund or return", async () => {
  const saved = (
    await pool.query("SELECT data FROM shop.products WHERE id='book'")
  ).rows[0].data;
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','0') WHERE id='book'",
  );
  try {
    const o = await order();
    expect(o).toMatchObject({ payment: "confirmed", quote: { total: 0 } });
    const before = (
      await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
    ).rows[0];
    await op(manager, "cancel", { orderId: o.id });
    expect(await undoState(o.id)).toMatchObject({
      state: "cancelled",
      payment: "confirmed",
      refunded: 0,
      returned: {},
    });
    expect(
      (await pool.query("SELECT * FROM shop.stock WHERE product_id='book'"))
        .rows[0],
    ).toEqual(before);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM shop.refunds WHERE order_id=$1",
          [o.id],
        )
      ).rows[0].n,
    ).toBe(0);
  } finally {
    await pool.query("UPDATE shop.products SET data=$1 WHERE id='book'", [
      saved,
    ]);
  }
});

it("shipping and delivery status corrections preserve verified payment and do not replay an earlier handover", async () => {
  const { order: o } = await paidForRecovery("delivery");
  const shipped = (await op(manager, "fulfillment", {
    orderId: o.id,
    state: "dispatched",
    key: randomUUID(),
  })) as any;
  const delivered = (await op(manager, "fulfillment", {
    orderId: o.id,
    state: "delivered",
    key: randomUUID(),
  })) as any;
  const before = await undoState(o.id);
  await op(manager, "fulfillment-undo", {
    orderId: o.id,
    actionId: delivered.undo.actionId,
    reason: "Driver has not delivered it yet",
    mistakenStatusConfirmed: true,
  });
  expect(await undoState(o.id)).toEqual({
    ...before,
    fulfillment: "dispatched",
  });
  await expect(
    op(manager, "fulfillment-undo", {
      orderId: o.id,
      actionId: shipped.undo.actionId,
      reason: "Old action",
      mistakenStatusConfirmed: true,
    }),
  ).rejects.toThrow("order changed");
});

it("counter search spans all dates and pages with a minimal customer projection and matching unpaid-pickup counts", async () => {
  const { counterOrders } = await import("../../src/server/counter-orders");
  const marker = "Counter test " + randomUUID();
  const ids = [];
  for (let i = 0; i < 56; i++) {
    const o = await order(i === 0 ? "payway" : "person");
    ids.push(o.id);
    await pool.query(
      "UPDATE shop.orders SET customer=$2,created_at=now()-interval '100 days' WHERE id=$1",
      [
        o.id,
        JSON.stringify({
          name: marker,
          phone: "+12025550104",
          email: "private@example.test",
          notes: "Delivery instructions",
        }),
      ],
    );
  }
  const blocked = ids.pop()!;
  await pool.query(
    "UPDATE shop.orders SET exception='Review stock' WHERE id=$1",
    [blocked],
  );
  const all = await counterOrders(cashier, cashier.id, {
    queue: "unpaidPickup",
  });
  expect(all.total).toBe(all.counts.unpaidPickup);
  const first = await counterOrders(cashier, cashier.id, {
    queue: "unpaidPickup",
    q: marker,
  });
  const second = await counterOrders(cashier, cashier.id, {
    queue: "unpaidPickup",
    q: marker,
    offset: 50,
  });
  expect(first.total).toBe(55);
  expect(first.orders).toHaveLength(50);
  expect(second.orders).toHaveLength(5);
  expect(
    new Set([...first.orders, ...second.orders].map((o) => o.id)).size,
  ).toBe(55);
  expect(first.orders[0].customer.name).toBe(marker);
  for (const o of first.orders)
    for (const key of [
      "token_hash",
      "request_hash",
      "idempotency_key",
      "staffNotes",
      "legacy",
      "receipt",
    ])
      expect(o).not.toHaveProperty(key);
  expect(first.orders[0].customer).not.toHaveProperty("email");
  expect(first.orders.some((o) => o.id === blocked)).toBe(false);
  const staff = await staffOrders(cashier, { q: marker });
  expect(staff.orders).toHaveLength(0); // broader counter access does not broaden the legacy Staff list
});

it("cashiers settle current web pickup once, with their own till, preserving price and independent fulfillment", async () => {
  const { counterOperation } = await import("../../src/server/counter-orders");
  const o = await order();
  const deviceId = await enroll(cashier, "Counter cashier");
  const ownSession = randomUUID();
  await op(cashier, "session-open", {
    id: ownSession,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id='book'")
  ).rows[0];
  const data = {
    orderId: o.id,
    sessionId,
    cash: cashSettlement(o.quote.total, [
      { currency: "USD", amount: o.quote.total },
    ]),
    handover: "collected",
  };
  await expect(
    counterOperation(cashier, { staffId: cashier.id, op: "person-paid", data }),
  ).rejects.toThrow("own open cash session");
  data.sessionId = ownSession;
  const result = await counterOperation(cashier, {
    staffId: cashier.id,
    op: "person-paid",
    data,
  });
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "person-paid",
    data,
  });
  const saved = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(saved.quote).toEqual(o.quote);
  expect(saved.payment).toBe("confirmed");
  expect(saved.fulfillment).toBe("collected");
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(before.on_hand - 1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.movements WHERE operation_id='sale:'||$1::text",
        [o.id],
      )
    ).rowCount,
  ).toBe(1);
  expect(result.undo).toBeTruthy();
  const other = { id: "other-cashier", role: "cashier" } as Actor;
  await expect(
    counterOperation(other, {
      staffId: other.id,
      op: "fulfillment-undo",
      data: {
        orderId: o.id,
        actionId: result.undo.actionId,
        reason: "wrong",
        mistakenStatusConfirmed: true,
      },
    }),
  ).rejects.toThrow();
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "fulfillment-undo",
    data: {
      orderId: o.id,
      actionId: result.undo.actionId,
      reason: "Accidental pickup click",
      mistakenStatusConfirmed: true,
    },
  });
  const undone = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(undone.payment).toBe("confirmed");
  expect(undone.fulfillment).toBe("unfulfilled");
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.movements WHERE operation_id='sale:'||$1::text",
        [o.id],
      )
    ).rowCount,
  ).toBe(1);
});

it("counter permissions reject account mismatch, non-payment commands, blocked history and unpaid shipping", async () => {
  const { counterOperation, counterOrders } =
    await import("../../src/server/counter-orders");
  const o = await order("person", "delivery");
  await expect(counterOrders(cashier, manager.id, {})).rejects.toThrow(
    "online account differs",
  );
  await expect(counterOrders(reader, reader.id, {})).rejects.toThrow(
    "Permission",
  );
  await expect(
    counterOperation(cashier, {
      staffId: cashier.id,
      op: "refund",
      data: { orderId: o.id },
    }),
  ).rejects.toThrow();
  await expect(
    counterOperation(cashier, {
      staffId: cashier.id,
      op: "fulfillment",
      data: { orderId: o.id, state: "dispatched", key: randomUUID() },
    }),
  ).rejects.toThrow("Collect payment");
  for (const patch of [
    { state: "cancelled" },
    { legacy: {} },
    { exception: "Stock shortage" },
    { reporting_excluded: true },
    { payment: "refunded" },
    { sponsorship: { status: "offered" } },
  ]) {
    const blocked = await order();
    for (const [key, value] of Object.entries(patch))
      await pool.query(`UPDATE shop.orders SET ${key}=$2 WHERE id=$1`, [
        blocked.id,
        typeof value === "object" ? JSON.stringify(value) : value,
      ]);
    for (const actor of [cashier, manager])
      await expect(
        counterOperation(actor, {
          staffId: actor.id,
          op: "person-paid",
          data: {
            orderId: blocked.id,
            cash: cashSettlement(blocked.quote.total, [
              { currency: "USD", amount: blocked.quote.total },
            ]),
          },
        }),
      ).rejects.toThrow("manager");
  }
});

it("cashiers switch to one ABA attempt at the saved price and cannot collect cash while it is unresolved", async () => {
  const { counterOperation } = await import("../../src/server/counter-orders");
  const o = await order();
  const switched = await counterOperation(cashier, {
    staffId: cashier.id,
    op: "office-payway",
    data: { orderId: o.id },
  });
  expect(switched.paymentUrl).toContain(o.id);
  const attempt = await startPayment(o.id, orderToken(o.id));
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "office-payway",
    data: { orderId: o.id },
  });
  await expect(
    counterOperation(cashier, {
      staffId: cashier.id,
      op: "person-paid",
      data: {
        orderId: o.id,
        cash: cashSettlement(o.quote.total, [
          { currency: "USD", amount: o.quote.total },
        ]),
      },
    }),
  ).rejects.toThrow("cannot be collected again");
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "check-payment",
    data: { orderId: o.id },
  });
  expect(
    (await pool.query("SELECT payment FROM shop.orders WHERE id=$1", [o.id]))
      .rows[0].payment,
  ).not.toBe("confirmed");
  expect(
    (await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [o.id]))
      .rowCount,
  ).toBe(1);
  await confirmPayment(attempt.attemptId, {
    amount: o.quote.total,
    currency: "USD",
    reference: attempt.attemptId,
    status: "confirmed",
    environment: "sandbox",
  });
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "fulfillment",
    data: { orderId: o.id, state: "collected", key: randomUUID() },
  });
  expect(
    (
      await pool.query(
        "SELECT quote,fulfillment FROM shop.orders WHERE id=$1",
        [o.id],
      )
    ).rows[0],
  ).toMatchObject({ quote: o.quote, fulfillment: "collected" });
});

it("switches a fresh unpaid ABA order to cash but blocks any unresolved ABA attempt, including races", async () => {
  const { counterOperation } = await import("../../src/server/counter-orders");
  const fresh = await order("payway");
  await counterOperation(cashier, {
    staffId: cashier.id,
    op: "office-cash",
    data: { orderId: fresh.id },
  });
  expect(
    (
      await pool.query("SELECT method,quote FROM shop.orders WHERE id=$1", [
        fresh.id,
      ])
    ).rows[0],
  ).toEqual({ method: "person", quote: fresh.quote });
  const pending = await order("payway");
  await startPayment(pending.id, orderToken(pending.id));
  await expect(
    counterOperation(cashier, {
      staffId: cashier.id,
      op: "office-cash",
      data: { orderId: pending.id },
    }),
  ).rejects.toThrow("may still receive money");
  for (let i = 0; i < 3; i++) {
    const racing = await order("payway");
    await Promise.allSettled([
      startPayment(racing.id, orderToken(racing.id)),
      counterOperation(cashier, {
        staffId: cashier.id,
        op: "office-cash",
        data: { orderId: racing.id },
      }),
    ]);
    const row = (
      await pool.query("SELECT method FROM shop.orders WHERE id=$1", [
        racing.id,
      ])
    ).rows[0];
    const attempts = (
      await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [
        racing.id,
      ])
    ).rows;
    expect(
      row.method === "person" ? attempts.length === 0 : attempts.length === 1,
    ).toBe(true);
  }
});

it("authors alternate storefront copy through the staff catalog operation", async () => {
  const id = "localized-staff-book";
  const book = product({
    id,
    sku: "STAFF-LOCALIZED-1",
    bookLanguage: "bilingual",
    slug: { en: id, km: id },
    attributes: { ISBN: "9780000000002" },
    barcodes: ["9780000000002"],
    storefrontCopy: { es: { title: "  Título editorial  ", description: "Descripción editorial" } },
  });
  const locale = {
    code: "es",
    channel: "en" as const,
    books: { [book.sku]: { title: "Título del paquete" } },
  };
  async function savedBook() {
    const saved = (await catalog()).find((entry) => entry.id === id);
    if (!saved) throw Error("Expected a saved book");
    return saved;
  }

  await op(manager, "product", { product: book, create: true });
  const created = await savedBook();
  expect(translatedBook(publicProduct(created), locale)).toEqual({
    title: { text: "Título editorial", lang: "es" },
    description: { text: "Descripción editorial", lang: "es" },
  });

  const { storefrontCopy, ...olderEditorBook } = created;
  await op(manager, "product", { product: { ...olderEditorBook, author: "Updated author" } });
  const preserved = await savedBook();
  expect(preserved.storefrontCopy).toEqual(storefrontCopy);

  const edited = {
    ...preserved,
    storefrontCopy: { es: { title: "  ", description: "Descripción revisada" } },
  };
  await expect(op(reader, "product", { product: edited })).rejects.toThrow();
  await op(manager, "product", { product: edited });
  const updated = await savedBook();
  expect(translatedBook(publicProduct(updated), locale)).toEqual({
    title: { text: "Título del paquete", lang: "es" },
    description: { text: "Descripción revisada", lang: "es" },
  });

  await op(manager, "product", {
    product: { ...updated, storefrontCopy: { es: { title: "", description: "  " } } },
  });
  const cleared = await savedBook();
  expect(translatedBook(publicProduct(cleared), locale)).toEqual({
    title: { text: "Título del paquete", lang: "es" },
    description: { text: book.description.en, lang: "en" },
  });
  expect(cleared).toMatchObject({
    author: "Updated author",
    attributes: book.attributes,
    barcodes: book.barcodes,
    description: book.description,
    price: book.price,
    slug: book.slug,
    title: book.title,
    visible: book.visible,
    available: 0,
  });
});
