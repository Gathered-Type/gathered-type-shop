import { beforeAll, afterAll, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product, sampleCashRate, sampleCashSettlement as cashSettlement } from "./fixtures";
import { quoteDraft } from "../../src/pos/quote";
import { quoteCart } from "../../src/domain/quote";
import type { Actor, OfflineSale } from "../../src/domain/types";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "till-management-test-only-secret";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const { pool } = await import("../../src/server/db");
const {
  cashPolicy,
  enroll,
  posCatalog,
  importOfflineSale,
  staffOperation: op,
  placeOrder,
} = await import("../../src/server/commerce");
const manager: Actor = { id: "till-manager", role: "manager" };
const cashier: Actor = { id: "till-cashier", role: "cashier" };
const settings = (enabled: boolean) =>
  op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    tillManagementEnabled: enabled,
    reason: "Test till preference",
  });
function sale(catalog: Awaited<ReturnType<typeof posCatalog>>): OfflineSale {
  const quote = quoteCart(
    catalog.products,
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  return {
    schema: 1,
    eventId: randomUUID(),
    deviceId: catalog.deviceId,
    catalogId: catalog.id,
    occurredAt: new Date().toISOString(),
    staffId: catalog.policy.staffId,
    quote,
    cash: cashSettlement(quote.total, [
      { currency: "USD", amount: quote.total },
    ]),
    customer: { name: "Guest", phone: "" },
  };
}
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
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
    "INSERT INTO shop.stock(product_id,on_hand) VALUES('book',1000)",
  );
});
afterAll(() => pool.end());

it("defaults off for new shops and existing policy JSON; validates, authorizes and audits changes", async () => {
  expect((await cashPolicy()).tillManagementEnabled).toBe(false);
  await pool.query(
    "INSERT INTO shop.settings(key,data) VALUES('cash',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
    [JSON.stringify({ rate: 4200, offlineHours: 48 })],
  );
  expect((await cashPolicy()).tillManagementEnabled).toBe(false);
  await expect(
    op(cashier, "cash-policy", {
      rate: 4200,
      offlineHours: 48,
      tillManagementEnabled: true,
      reason: "No permission",
    }),
  ).rejects.toThrow();
  await expect(
    op(manager, "cash-policy", {
      rate: 4200,
      offlineHours: 48,
      tillManagementEnabled: "false",
      reason: "Invalid",
    }),
  ).rejects.toThrow("on or off");
  await settings(true);
  // Older clients must not reset the preference when editing the rate/duration.
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 24,
    reason: "Legacy client",
  });
  expect((await cashPolicy()).tillManagementEnabled).toBe(true);
  expect(
    (
      await pool.query(
        "SELECT detail FROM shop.audit WHERE action='cash-policy' ORDER BY created_at DESC LIMIT 1",
      )
    ).rows[0].detail.after.tillManagementEnabled,
  ).toBe(true);
  await settings(false);
});

it("imports concurrent sessionless sales exactly once, retaining their mode after enabling tills", async () => {
  const deviceId = await enroll(cashier, "Shared POS");
  const catalog = await posCatalog(cashier, deviceId);
  expect(catalog.policy.tillManagementEnabled).toBe(false);
  const events = [sale(catalog), sale(catalog)];
  const before = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'")
  ).rows[0].on_hand;
  await settings(true);
  const results = await Promise.all(
    events.flatMap((event) => [
      importOfflineSale(event, cashier),
      importOfflineSale(event, cashier),
    ]),
  );
  expect(results[0]).toEqual(results[1]);
  expect(results[2]).toEqual(results[3]);
  expect(results.every((r) => r.acknowledged)).toBe(true);
  const orders = (
    await pool.query("SELECT cash FROM shop.orders WHERE id=ANY($1::uuid[])", [
      results.map((r) => r.orderId),
    ])
  ).rows;
  expect(orders).toHaveLength(2);
  expect(orders.every((o) => !o.cash.sessionId)).toBe(true);
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(before - 2);
  const changed = {
    ...events[0],
    occurredAt: new Date(Date.now() - 1000).toISOString(),
  };
  await expect(importOfflineSale(changed, cashier)).rejects.toThrow(
    "changed sale",
  );
});

it("requires the saved enabled policy's session even after disabling tills, and rejects foreign sessions", async () => {
  const deviceId = await enroll(cashier, "Managed till");
  const catalog = await posCatalog(cashier, deviceId);
  expect(catalog.policy.tillManagementEnabled).toBe(true);
  await settings(false);
  const event = sale(catalog);
  await expect(importOfflineSale(event, cashier)).rejects.toThrow(
    "requires a cash session",
  );
  expect(
    (
      await pool.query("SELECT * FROM shop.sync_events WHERE event_id=$1", [
        event.eventId,
      ])
    ).rowCount,
  ).toBe(0);
  await expect(
    importOfflineSale({ ...event, sessionId: randomUUID() }, cashier),
  ).rejects.toThrow("not found");
  const foreignDevice = await enroll(cashier, "Another device");
  const foreignSession = randomUUID();
  await op(cashier, "session-open", {
    id: foreignSession,
    deviceId: foreignDevice,
    opening: { USD: 0, KHR: 0 },
  });
  await expect(
    importOfflineSale({ ...event, sessionId: foreignSession }, cashier),
  ).rejects.toThrow("not found");
  const sessionId = randomUUID();
  await op(cashier, "session-open", {
    id: sessionId,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const valid = { ...event, sessionId };
  expect((await importOfflineSale(valid, cashier)).acknowledged).toBe(true);
  expect(await importOfflineSale(valid, cashier)).toEqual(
    await importOfflineSale(valid, cashier),
  );
});

it("allows sessionless cash collection/refund off, keeps exact payout evidence, and requires a session on", async () => {
  const create = () =>
    placeOrder({
      items: [{ productId: "book", quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: { name: "Test cash", phone: "+12025550100" },
      key: randomUUID(),
    });
  const { order } = await create();
  const collect = {
    orderId: order.id,
    handover: "collected",
    cash: cashSettlement(order.quote.total, [
      { currency: "USD", amount: order.quote.total },
    ]),
  };
  await op(manager, "person-paid", collect);
  await op(manager, "person-paid", collect);
  const refund = {
    orderId: order.id,
    key: randomUUID(),
    amount: 100,
    cashCurrency: "KHR",
    reason: "Test sessionless payout",
  };
  await op(manager, "refund", refund);
  await op(manager, "refund", refund);
  const saved = (
    await pool.query("SELECT cash FROM shop.refunds WHERE id=$1", [refund.key])
  ).rows[0];
  expect(saved.cash.tenders).toEqual([{ currency: "KHR", amount: 4200 }]);
  expect(saved.cash).not.toHaveProperty("sessionId");
  expect(
    (
      await pool.query("SELECT * FROM shop.cash_movements WHERE id=$1", [
        refund.key,
      ])
    ).rowCount,
  ).toBe(0);
  await settings(true);
  const unpaid = (await create()).order;
  await expect(
    op(manager, "person-paid", { ...collect, orderId: unpaid.id }),
  ).rejects.toThrow("open cash session");
  await expect(
    op(manager, "refund", { ...refund, key: randomUUID() }),
  ).rejects.toThrow("open cash session");
  await settings(false);
});

it("prepares with only the device's own open cash session, omitting it when management is off", async () => {
  const original = await cashPolicy();
  const deviceId = await enroll(cashier, "PWA session lookup");
  const otherDevice = await enroll(cashier, "PWA other device");
  const ownSession = randomUUID();
  const otherSession = randomUUID();
  try {
    await settings(true);
    expect((await posCatalog(cashier, deviceId)).session).toBeNull();
    await op(cashier, "session-open", {
      id: otherSession,
      deviceId: otherDevice,
      opening: { USD: 0, KHR: 0 },
    });
    expect((await posCatalog(cashier, deviceId)).session).toBeNull();
    await op(cashier, "session-open", {
      id: ownSession,
      deviceId,
      opening: { USD: 0, KHR: 0 },
    });
    expect((await posCatalog(cashier, deviceId)).session).toMatchObject({
      id: ownSession,
      device_id: deviceId,
      staff_id: cashier.id,
    });
    await settings(false);
    expect((await posCatalog(cashier, deviceId)).session).toBeNull();
  } finally {
    await settings(original.tillManagementEnabled);
  }
});

it("audits cashier discount policy, enforces online permission and preserves issued offline authorizations", async () => {
  expect((await cashPolicy()).cashierDiscountsEnabled).toBe(true);
  const policy = (enabled: boolean) =>
    op(manager, "cash-policy", {
      rate: 4200,
      offlineHours: 48,
      tillManagementEnabled: false,
      cashierDiscountsEnabled: enabled,
      reason: "Discount policy test",
    });
  await expect(
    op(cashier, "cash-policy", {
      rate: 4200,
      offlineHours: 48,
      cashierDiscountsEnabled: true,
      reason: "Unauthorized",
    }),
  ).rejects.toThrow();
  await expect(
    op(manager, "cash-policy", {
      rate: 4200,
      offlineHours: 48,
      cashierDiscountsEnabled: "true",
      reason: "Invalid",
    }),
  ).rejects.toThrow("on or off");
  await policy(true);
  const device = await enroll(cashier, "Discount till");
  const prepared = await posCatalog(cashier, device);
  expect(prepared.policy.canDiscount).toBe(true);
  const discount = {
    type: "percent" as const,
    amount: 1250,
    reason: "Bulk purchase",
  };
  const quote = quoteDraft(
    prepared.products,
    [{ productId: "book", quantity: 1 }],
    true,
    discount,
  );
  const event = {
    ...sale(prepared),
    discount,
    quote,
    cash: cashSettlement(quote.total, [{ currency: "USD", amount: 500 }]),
  };
  const input = {
    items: [{ productId: "book", quantity: 1 }],
    locale: "en" as const,
    method: "pickup" as const,
    payment: "payway" as const,
    channel: "pos" as const,
    customer: { name: "Discount customer", phone: "+12025550100" },
    key: randomUUID(),
    discount,
  };
  const online = await placeOrder(input, cashier);
  expect(online.order.quote.total).toBe(quote.total);
  await policy(false);
  const restricted = await posCatalog(cashier, device);
  expect(restricted.policy.canDiscount).toBe(false);
  expect(restricted.policy.cashierDiscountsEnabled).toBe(false);
  const managerDevice = await enroll(manager, "Manager discount till");
  expect((await posCatalog(manager, managerDevice)).policy.canDiscount).toBe(
    true,
  );
  await expect(
    placeOrder({ ...input, key: randomUUID() }, cashier),
  ).rejects.toThrow("cannot apply discounts");
  expect(
    (await placeOrder({ ...input, key: randomUUID() }, manager)).order.quote
      .total,
  ).toBe(quote.total);
  // Replaying an already acknowledged online intent remains safe after a policy change.
  expect((await placeOrder(input, cashier)).order.id).toBe(online.order.id);
  expect((await importOfflineSale(event, cashier)).acknowledged).toBe(true);
  expect((await importOfflineSale(event, cashier)).acknowledged).toBe(true);
  await expect(
    importOfflineSale(
      { ...event, eventId: randomUUID(), catalogId: restricted.id },
      cashier,
    ),
  ).rejects.toThrow("not authorized");
  // An older settings client must not turn cashier discounts back on.
  await op(manager, "cash-policy", {
    rate: 4200,
    offlineHours: 48,
    reason: "Older settings client",
  });
  expect((await cashPolicy()).cashierDiscountsEnabled).toBe(false);
  const audit = (
    await pool.query(
      "SELECT detail FROM shop.audit WHERE action='cash-policy' ORDER BY created_at DESC LIMIT 1",
    )
  ).rows[0].detail;
  expect(audit.after.cashierDiscountsEnabled).toBe(false);
  await policy(true);
});
