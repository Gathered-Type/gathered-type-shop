import brand from "../../src/server/installation.json";
import { beforeAll, afterAll, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import type { Actor } from "../../src/domain/types";
import { receiptPaymentMethod } from "../../src/domain/receipts";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "external-payments-synthetic-test-secret";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const { pool } = await import("../../src/server/db");
const {
  staffOperation: op,
  placeOrder,
  getOrder,
  expireReservations,
  confirmPayment,
} = await import("../../src/server/commerce");
const { paymentOptions } = await import("../../src/server/payment-options");
const { staffOrders, salesExport } =
  await import("../../src/server/staff-queries");
const { startPayment } = await import("../../src/server/payway");
const manager: Actor = { id: "external-manager", role: "manager" };
const { id: methodId, label: methodLabel } = brand.site.externalPayment;
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${f}`, "utf8"));
  await pool.query(
    "INSERT INTO shop.products(id,sku,data) VALUES('book','BOOK-1',$1)",
    [JSON.stringify(product())],
  );
  await pool.query(
    "INSERT INTO shop.stock(product_id,on_hand) VALUES('book',10000)",
  );
  const defaults = await paymentOptions();
  await op(manager, "payment-options", {
    ...defaults,
    methods: defaults.methods.map((method) => ({ ...method, enabled: true })),
    reason: "Set up a synthetic external payment method",
  });
});
afterAll(async () => {
  await pool.end();
});
async function order(payment: "person" | "payway" = "person") {
  return placeOrder({
    items: [{ productId: "book", quantity: 1 }],
    locale: "en",
    method: "pickup",
    payment,
    customer: { name: "Synthetic external payment", phone: "+12025550100" },
    key: randomUUID(),
  });
}
function command(o: Awaited<ReturnType<typeof order>>["order"]) {
  return {
    orderId: o.id,
    key: randomUUID(),
    methodId,
    reference: "Synthetic transfer receipt",
    expectedTotal: o.quote.total,
    confirmed: true,
  };
}
async function stock() {
  return (
    await pool.query(
      "SELECT on_hand,reserved FROM shop.stock WHERE product_id='book'",
    )
  ).rows[0];
}

it("records one full external payment, consumes stock once and preserves normal fulfillment without cash or giveaways", async () => {
  const { order: o, token } = await order();
  const before = await stock();
  const d = command(o);
  const results = await Promise.all([
    op(manager, "external-paid", d),
    op(manager, "external-paid", d),
  ]);
  expect(results.some((r: any) => r.replayed)).toBe(true);
  const saved = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [o.id])
  ).rows[0];
  expect(saved).toMatchObject({
    payment: "confirmed",
    method: "external",
    fulfillment: "unfulfilled",
    cash: null,
    external_payment: {
      methodId,
      label: methodLabel,
      reference: d.reference,
      amount: o.quote.total,
      currency: "USD",
      recordedBy: manager.id,
    },
  });
  expect(await stock()).toEqual({
    on_hand: before.on_hand - 1,
    reserved: before.reserved - 1,
  });
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.audit WHERE id=$1",
        [d.key],
      )
    ).rows[0].n,
  ).toBe(1);
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.cash_movements"))
      .rows[0].n,
  ).toBe(0);
  expect((await getOrder(o.id, token)).external_payment).not.toHaveProperty(
    "reference",
  );
  expect((await getOrder(o.id, token)).external_payment).not.toHaveProperty(
    "recordedBy",
  );
  expect(
    (await getOrder(o.id, undefined, manager)).external_payment?.reference,
  ).toBe(d.reference);
  const reader = await staffOrders(
    { id: "reader", role: "reader" },
    { q: o.reference, dateScope: "all" },
  );
  expect(reader.orders[0].external_payment).not.toHaveProperty("reference");
  expect(reader.paymentTotals).toContainEqual(
    expect.objectContaining({
      label: methodLabel,
      net: o.quote.total,
    }),
  );
  expect(reader.tenderTotals).toEqual({ USD: 0, KHR: 0 });
  expect(
    await salesExport(manager, { q: o.reference, dateScope: "all" }),
  ).toContain(methodLabel);
  expect(
    receiptPaymentMethod(
      "external",
      undefined,
      o.quote.total,
      "en",
      saved.external_payment.label,
    ),
  ).toBe(methodLabel);
  await expect(
    op(manager, "external-paid", { ...d, key: randomUUID() }),
  ).rejects.toThrow("current unpaid order");
  await expect(
    op(manager, "external-paid", { ...d, reference: "Different receipt" }),
  ).rejects.toThrow("different details");
  await op(manager, "fulfillment", {
    orderId: o.id,
    key: randomUUID(),
    state: "collected",
  });
  expect((await getOrder(o.id, token)).fulfillment).toBe("collected");
});

it("requires manager permission, an active method, explicit verification, reference and the exact full total", async () => {
  const { order: o } = await order();
  const before = await stock();
  for (const role of ["reader", "cashier", "fulfillment"] as const)
    await expect(
      op({ id: role, role }, "external-paid", command(o)),
    ).rejects.toMatchObject({ status: 403 });
  for (const change of [
    { confirmed: false },
    { reference: " " },
    { expectedTotal: o.quote.total - 1 },
    { methodId: "unknown" },
  ])
    await expect(
      op(manager, "external-paid", { ...command(o), ...change }),
    ).rejects.toBeDefined();
  expect(await stock()).toEqual(before);
  expect((await getOrder(o.id, undefined, manager)).payment).toBe("unpaid");
});

it("refuses inactive, free, imported, exception and unaccepted sponsorship orders", async () => {
  for (const update of [
    "state='cancelled'",
    "reporting_excluded=true",
    "legacy='{}'",
    "exception='Review required'",
    "quote=jsonb_set(quote,'{total}','0')",
    'sponsorship=\'{"status":"pending"}\'',
  ]) {
    const { order: o } = await order();
    await pool.query(`UPDATE shop.orders SET ${update} WHERE id=$1`, [o.id]);
    await expect(
      op(manager, "external-paid", command(o)),
    ).rejects.toBeDefined();
  }
});

it("blocks unresolved ABA attempts and preserves late duplicate bank money without a second stock sale", async () => {
  const { order: o, token } = await order("payway");
  const bank = await startPayment(o.id, token);
  await expect(op(manager, "external-paid", command(o))).rejects.toThrow(
    "unresolved ABA",
  );
  // Only the provider reconciliation domain writes failed; model that terminal decision.
  await pool.query("UPDATE shop.attempts SET state='failed' WHERE id=$1", [
    bank.attemptId,
  ]);
  await op(manager, "external-paid", command(o));
  const before = await stock();
  await confirmPayment(bank.attemptId, {
    reference: bank.attemptId,
    amount: o.quote.total,
    currency: "USD",
    environment: "sandbox",
    status: "confirmed",
  });
  expect(await stock()).toEqual(before);
  expect((await getOrder(o.id, undefined, manager)).exception).toContain(
    "Duplicate bank payment",
  );
});

it("renews expired holds at saved prices and refuses shortages without recording payment", async () => {
  const { order: o } = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 day' WHERE order_id=$1",
    [o.id],
  );
  await expireReservations();
  await op(manager, "external-paid", command(o));
  expect((await getOrder(o.id, undefined, manager)).quote.total).toBe(
    o.quote.total,
  );
  const { order: short } = await order();
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 day' WHERE order_id=$1",
    [short.id],
  );
  await expireReservations();
  const before = await stock();
  await pool.query(
    "UPDATE shop.stock SET on_hand=reserved WHERE product_id='book'",
  );
  try {
    await expect(op(manager, "external-paid", command(short))).rejects.toThrow(
      "Not enough stock",
    );
  } finally {
    await pool.query(
      "UPDATE shop.stock SET on_hand=$1 WHERE product_id='book'",
      [before.on_hand],
    );
  }
  expect((await getOrder(short.id, undefined, manager)).payment).toBe("unpaid");
});

it("records external refunds without a drawer payout and old payment retries cannot erase them", async () => {
  const { order: o } = await order();
  const d = command(o);
  await op(manager, "external-paid", d);
  await expect(op(manager, "cancel", { orderId: o.id })).rejects.toThrow(
    "complete refund",
  );
  const refund = {
    orderId: o.id,
    key: randomUUID(),
    amount: o.quote.total,
    reason: "Synthetic external refund",
  };
  await expect(op(manager, "refund", refund)).rejects.toThrow(
    "external refund",
  );
  const before = await stock();
  await op(manager, "refund", {
    ...refund,
    externalReference: "Synthetic funder refund confirmation",
  });
  const saved = (
    await pool.query("SELECT * FROM shop.refunds WHERE id=$1", [refund.key])
  ).rows[0];
  expect(saved).toMatchObject({ method: "external", cash: null });
  await op(manager, "external-paid", d);
  expect((await getOrder(o.id, undefined, manager)).payment).toBe("refunded");
  expect(await stock()).toEqual(before);
  expect(
    (await staffOrders(manager, { q: o.reference, dateScope: "all" }))
      .tenderTotals,
  ).toEqual({ USD: 0, KHR: 0 });
  await op(manager, "cancel", { orderId: o.id });
});

it("rolls back payment, stock and queued mail if its audit cannot be stored", async () => {
  const { order: o } = await order();
  const before = await stock();
  await pool.query(
    "CREATE FUNCTION shop.reject_external_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='external-paid' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_external_audit BEFORE INSERT ON shop.audit FOR EACH ROW EXECUTE FUNCTION shop.reject_external_audit()",
  );
  try {
    await expect(op(manager, "external-paid", command(o))).rejects.toThrow(
      "Synthetic audit failure",
    );
  } finally {
    await pool.query(
      "DROP TRIGGER reject_external_audit ON shop.audit; DROP FUNCTION shop.reject_external_audit()",
    );
  }
  expect(await stock()).toEqual(before);
  expect((await getOrder(o.id, undefined, manager)).payment).toBe("unpaid");
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.outbox WHERE dedupe=$1",
        [`${o.id}:paid`],
      )
    ).rows[0].n,
  ).toBe(0);
});

it("versions and audits configurable methods, preserves old labels, and disables without removing history", async () => {
  const { order: o } = await order();
  await op(manager, "external-paid", command(o));
  const before = await paymentOptions();
  await expect(
    op({ id: "cashier", role: "cashier" }, "payment-options", {
      ...before,
      reason: "No permission",
    }),
  ).rejects.toMatchObject({ status: 403 });
  const methods = before.methods.map((m) => ({
    ...m,
    label: "Renamed donation source",
    enabled: false,
  }));
  methods.push({
    id: randomUUID(),
    label: "Other ministry payment",
    enabled: true,
  });
  await op(manager, "payment-options", {
    ...before,
    methods,
    reason: "Synthetic method management",
  });
  await expect(
    op(manager, "payment-options", { ...before, methods, reason: "Stale" }),
  ).rejects.toThrow("changed");
  const saved = await paymentOptions();
  await expect(
    op(manager, "payment-options", {
      ...saved,
      methods: saved.methods.slice(1),
      reason: "Delete",
    }),
  ).rejects.toThrow("Disable");
  const { order: next } = await order();
  await expect(op(manager, "external-paid", command(next))).rejects.toThrow(
    "disabled",
  );
  expect(
    (await getOrder(o.id, undefined, manager)).external_payment?.label,
  ).toBe(methodLabel);
});

it("gates hosted checkouts, binds receipts to the saved order and reconciles retries once", async () => {
  const { startHosted } = await import("../../src/server/hosted-payments");
  const { reconcile } = await import("../../src/server/payway");
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  process.env.PAYPAL_ENV = "sandbox";
  process.env.PAYPAL_CLIENT_ID = "example";
  process.env.PAYPAL_CLIENT_SECRET = "example";
  for (const gateway of ["stripe", "paypal"] as const) {
    const request = {
      items: [{ productId: "book", quantity: 1 }],
      locale: "en" as const,
      method: "pickup" as const,
      payment: gateway,
      customer: { name: "Example", phone: "+12025550100" },
      key: randomUUID(),
    };
    await expect(placeOrder(request)).rejects.toThrow(/unavailable/);
    const saved = await paymentOptions();
    await op(manager, "payment-options", {
      ...saved,
      gateways: [gateway],
      reason: "Pilot",
    });
    const { order: o, token } = await placeOrder(request);
    let intent = "",
      valid = false,
      created = 0,
      captures = 0;
    const transport: typeof fetch = async (url, options) => {
      const path = new URL(String(url)).pathname;
      const body = String(options?.body);
      expect(body).not.toContain(token);
      const headers = new Headers(options?.headers);
      if (path === "/v1/oauth2/token")
        return Response.json({ access_token: "test" });
      if (path === "/v1/checkout/sessions") {
        created++;
        intent = new URLSearchParams(body).get("client_reference_id")!;
        expect(headers.get("Idempotency-Key")).toBe(intent);
        return Response.json({
          id: "cs_test_Session",
          url: "https://checkout.stripe.com/example",
          livemode: false,
        });
      }
      if (path === "/v1/checkout/sessions/cs_test_Session")
        return Response.json({
          id: "cs_test_Session",
          client_reference_id: intent,
          mode: "payment",
          currency: "usd",
          livemode: false,
          status: "complete",
          payment_status: "paid",
          amount_total: valid ? o.quote.total : 1,
          payment_intent: "pi_received",
        });
      if (path === "/v2/checkout/orders") {
        created++;
        intent = JSON.parse(body).purchase_units[0].reference_id;
        expect(headers.get("PayPal-Request-Id")).toBe(intent);
        return Response.json({
          id: "PAY1",
          links: [
            {
              rel: "payer-action",
              href: "https://www.sandbox.paypal.com/example",
            },
          ],
        });
      }
      if (path.endsWith("/capture")) {
        captures++;
        return Response.json({});
      }
      const amount = {
        currency_code: valid ? "USD" : "EUR",
        value: (o.quote.total / 100).toFixed(2),
      };
      return Response.json({
        id: "PAY1",
        intent: "CAPTURE",
        status: captures ? "COMPLETED" : "APPROVED",
        purchase_units: [
          {
            reference_id: intent,
            amount,
            payments: {
              captures: [{ amount, id: "cap", status: "COMPLETED" }],
            },
          },
        ],
      });
    };
    const first = await startHosted(o.id, token, transport);
    expect(first.provider).toBe(gateway);
    expect(await startHosted(o.id, token, transport)).toEqual(first);
    expect(created).toBe(1);
    await expect(reconcile(intent, transport)).rejects.toThrow(/evidence/);
    expect(captures).toBe(0);
    expect((await getOrder(o.id, token)).payment).toBe("pending");
    await op(manager, "payment-options", {
      ...(await paymentOptions()),
      gateways: ["payway"],
      reason: "Pause",
    });
    await expect(startHosted(o.id, token, transport)).rejects.toThrow(
      /unavailable/,
    );
    valid = true;
    await reconcile(intent, transport);
    await reconcile(intent, transport);
    expect(captures).toBe(gateway === "paypal" ? 1 : 0);
    expect((await getOrder(o.id, token)).payment).toBe("confirmed");
    const refund={key:randomUUID(),orderId:o.id,amount:o.quote.total,reason:"Customer request"};
    await expect(op(manager,"refund",refund)).rejects.toThrow(/merchant portal/);
    await op(manager,"refund",{...refund,externalReference:"provider-refund"});
    expect((await staffOrders(manager,{q:o.reference,dateScope:"all"})).tenderTotals).toEqual({USD:0,KHR:0});
  }
});
