import brand from "../../src/server/installation.json";
import { beforeAll, afterAll, beforeEach, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("PayWay tests require a separate *_test database");
process.env.DATABASE_URL = url;
const { pool } = await import("../../src/server/db");
const commerce = await import("../../src/server/commerce");
const payway = await import("../../src/server/payway");
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const file of (await readdir("database"))
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${file}`, "utf8"));
  await pool.query(
    "INSERT INTO shop.products(id,sku,data) VALUES('book','BOOK-1',$1)",
    [JSON.stringify(product())],
  );
  await pool.query("INSERT INTO shop.stock VALUES('book',1000,0,1)");
});
beforeEach(() => {
  delete process.env.SHOP_KM_URL;
  delete process.env.SHOP_EN_URL;
  process.env.APP_ENV = "local";
  process.env.PAYMENT_PROVIDER = "payway";
  process.env.PAYWAY_ENV = "sandbox";
  process.env.PAYWAY_MERCHANT_ID = "fixture-merchant";
  process.env.PAYWAY_API_KEY = "fixture-key-not-a-credential";
  process.env.PAYWAY_PAYMENT_OPTION = "abapay_khqr";
  process.env.PAYLOAD_SECRET = "fixture-only-order-signing-secret-32bytes";
  process.env.APP_URL = "https://shop.test";
});
afterAll(async () => {
  await pool.end();
});
async function order(overrides: Record<string, unknown> = {}) {
  return commerce.placeOrder({
    items: [{ productId: "book", quantity: 1 }],
    locale: "en",
    method: "pickup",
    payment: "payway",
    customer: {
      name: "Test សៀវភៅ 123",
      phone: "+1 202-555-0100",
      address: "Fixture street",
      city: "Example Borough",
    },
    key: randomUUID(),
    ...overrides,
  } as any);
}
async function started(overrides: Record<string, unknown> = {}) {
  const o = await order(overrides);
  const p = await payway.startPayment(o.order.id, o.token);
  return { ...o, p };
}
function result(id: string, data: Record<string, unknown> = {}) {
  return {
    status: { code: "00", message: "Success!", tran_id: id },
    data: {
      payment_status_code: 0,
      payment_status: "APPROVED",
      original_amount: 3.5,
      payment_currency: "USD",
      apv: "123456",
      ...data,
    },
  };
}
function transport(value: unknown) {
  return vi.fn<typeof fetch>(async (_url, init) => {
    const b = JSON.parse(String(init?.body));
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(b.hash).toBe(
      payway.sign(
        b.req_time + b.merchant_id + b.tran_id,
        process.env.PAYWAY_API_KEY!,
      ),
    );
    expect(b.merchant_id).toBe("fixture-merchant");
    return Response.json(value);
  });
}
it("serializes concurrent starts into one immutable signed request with one order-summary item, a valid zero shipping field and no credentials", async () => {
  const o = await order({ method: "delivery", locale: "km" });
  const [a, b] = await Promise.all([
    payway.startPayment(o.order.id, o.token),
    payway.startPayment(o.order.id, o.token),
  ]);
  expect(a).toEqual(b);
  expect(a.attemptId).toMatch(new RegExp(`^${brand.orderReferencePrefix}[0-9a-f]{18}$`));
  expect(a.action).toBe(
    "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase",
  );
  const v = a.values as Record<string, string>;
  expect(v.amount).toBe((o.order.quote.total / 100).toFixed(2));
  // ABA rejects an empty shipping field; delivery is charged once, in amount.
  expect(v.shipping).toBe("0.00");
  // ABA's Telegram remark shows a single item's name: one item names
  // the books, the handover and the order, priced at the amount charged.
  expect(JSON.parse(Buffer.from(v.items, "base64").toString())).toEqual([
    {
      name: `1 x សៀវភៅ; ការដឹកជញ្ជូន $${(o.order.quote.shipping / 100).toFixed(2)}; ${o.order.reference}`,
      quantity: 1,
      price: v.amount,
    },
  ]);
  expect(v.hash).toBe(payway.purchaseSignature(v, process.env.PAYWAY_API_KEY!));
  expect(v.payment_option).toBe("abapay_khqr");
  expect(v.type).toBe("purchase");
  expect(v.view_type).toBe("hosted_view");
  expect(v.payment_gate).toBe("0");
  expect(v.lifetime).toBe("30");
  expect(v.firstname).toBe("Test សៀវភៅ");
  expect(v.phone).toBe("+12025550100");
  expect(Buffer.from(v.return_url, "base64").toString()).toBe(
    "https://shop.test/shop-api/payway/callback",
  );
  expect(v.cancel_url).toBe(
    `https://shop.test/km/orders/${o.order.id}#${o.token}`,
  );
  expect(v.continue_success_url).toBe(v.cancel_url);
  expect(
    JSON.parse(Buffer.from(v.custom_fields, "base64").toString()),
  ).toMatchObject({ order: o.order.reference, locale: "km", channel: "web" });
  expect(JSON.stringify(a)).not.toContain(process.env.PAYWAY_API_KEY);
  expect(
    (
      await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [
        o.order.id,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `start:${a.attemptId}`,
      ])
    ).rowCount,
  ).toBe(1);
});
it("names every book with its quantity in the one ABA remark item while preserving amounts, Unicode and the signed retry", async () => {
  const second = product({
    id: randomUUID(),
    sku: `REMARK-${randomUUID()}`,
    title: {
      en: "A second book",
      km: "សៀវភៅសម្រាប់ក្រុមជំនុំ និងគ្រួសារ ".repeat(4).trim(),
    },
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    second.id,
    second.sku,
    second,
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,1000,0,1)", [second.id]);
  for (const locale of ["en", "km"] as const) {
    const o = await started({
      locale,
      items: [
        { productId: "book", quantity: 2 },
        { productId: second.id, quantity: 1 },
      ],
    });
    const values = o.p.values as Record<string, string>;
    const items = JSON.parse(
      Buffer.from(values.items, "base64").toString("utf8"),
    );
    expect(items).toEqual([
      {
        name: `2 x ${locale === "en" ? "A book" : "សៀវភៅ"}, 1 x ${second.title[locale]}; ${locale === "en" ? "Pick up at our office" : "មកយកនៅការិយាល័យ"}; ${o.order.reference}`,
        quantity: 1,
        price: "10.50",
      },
    ]);
    expect(values.amount).toBe("10.50");
    expect(values.hash).toBe(
      payway.purchaseSignature(values, process.env.PAYWAY_API_KEY!),
    );
    if (locale === "km") expect(values.items.length).toBeGreaterThan(500);
    expect(await payway.startPayment(o.order.id, o.token)).toEqual(o.p);
    const saved = (
      await pool.query("SELECT quote FROM shop.orders WHERE id=$1", [
        o.order.id,
      ])
    ).rows[0].quote;
    expect(saved).toEqual(o.order.quote);
    expect(saved.lines.map((l: any) => l.title)).toEqual([
      locale === "en" ? "A book" : "សៀវភៅ",
      second.title[locale],
    ]);
    expect(
      (
        await pool.query("SELECT id FROM shop.attempts WHERE order_id=$1", [
          o.order.id,
        ])
      ).rowCount,
    ).toBe(1);
  }
});
it("keeps an already signed earlier bank attempt unchanged when its description uses an older format", async () => {
  const o = await started();
  const existing = structuredClone(o.p);
  const values = existing.values as Record<string, string>;
  const items = JSON.parse(
    Buffer.from(values.items, "base64").toString("utf8"),
  );
  items[0].name = "A book";
  values.items = Buffer.from(JSON.stringify(items)).toString("base64");
  values.hash = payway.purchaseSignature(values, process.env.PAYWAY_API_KEY!);
  await pool.query("UPDATE shop.attempts SET request=$2 WHERE id=$1", [
    existing.attemptId,
    existing,
  ]);
  expect(await payway.startPayment(o.order.id, o.token)).toEqual(existing);
  expect(
    (
      await pool.query("SELECT id FROM shop.attempts WHERE order_id=$1", [
        o.order.id,
      ])
    ).rowCount,
  ).toBe(1);
});
it("permits the merchant's hosted method menu but rejects unsupported token-based methods", async () => {
  process.env.PAYWAY_PAYMENT_OPTION = "";
  expect((await started()).p.values.payment_option).toBe("");
  process.env.PAYWAY_PAYMENT_OPTION = "google_pay";
  const o = await order();
  await expect(payway.startPayment(o.order.id, o.token)).rejects.toThrow(
    "Unsupported",
  );
});
it("protects order access and refuses paid or cancelled order starts", async () => {
  const o = await started();
  await expect(payway.startPayment(o.order.id, "wrong-token")).rejects.toThrow(
    "not found",
  );
  await commerce.staffOperation({ id: "manager", role: "manager" }, "cancel", {
    orderId: o.order.id,
  });
  await expect(payway.startPayment(o.order.id, o.token)).rejects.toThrow(
    "does not need",
  );
  const a = await started();
  await payway.reconcile(a.p.attemptId, transport(result(a.p.attemptId)));
  await expect(payway.startPayment(a.order.id, a.token)).rejects.toThrow(
    "does not need",
  );
});
it("records valid callbacks once, never pays from a callback, and rejects altered/unknown callbacks", async () => {
  const a = await started();
  const body = {
    tran_id: a.p.attemptId,
    status: "0",
    original_amount: 3.5,
    original_currency: "USD",
  };
  const sig = payway.sign(
    `3.5USD0${a.p.attemptId}`,
    process.env.PAYWAY_API_KEY!,
  );
  await Promise.all([payway.callback(body, sig), payway.callback(body, sig)]);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.payment_callbacks WHERE attempt_id=$1",
        [a.p.attemptId],
      )
    ).rowCount,
  ).toBe(1);
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe("unpaid");
  await expect(
    payway.callback({ ...body, original_amount: 1 }, sig),
  ).rejects.toThrow("signature");
  await expect(
    payway.callback(
      { tran_id: "unknown" },
      payway.sign("unknown", process.env.PAYWAY_API_KEY!),
    ),
  ).rejects.toThrow("Unknown");
});
it("confirms through the bank check without a callback and consumes inventory/emails only once under races", async () => {
  const a = await started();
  const before = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'")
  ).rows[0].on_hand;
  const f = transport(result(a.p.attemptId));
  await Promise.all([
    payway.reconcile(a.p.attemptId, f),
    payway.reconcile(a.p.attemptId, f),
  ]);
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe(
    "confirmed",
  );
  expect(
    (await pool.query("SELECT on_hand FROM shop.stock WHERE product_id='book'"))
      .rows[0].on_hand,
  ).toBe(before - 1);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${a.order.id}:paid`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(f.mock.calls[0][0]).toContain("/check-transaction-2");
});
it("rejects fractional cents, changed amounts, currency and transaction mismatches", async () => {
  const a = await started();
  for (const amount of [3.5001, 3.4999, 0, null, "NaN", undefined])
    await expect(
      payway.reconcile(
        a.p.attemptId,
        transport(result(a.p.attemptId, { original_amount: amount })),
      ),
    ).rejects.toThrow();
  await expect(
    payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { original_currency: "KHR" })),
    ),
  ).rejects.toThrow("currency");
  await expect(
    payway.reconcile(a.p.attemptId, transport(result("different"))),
  ).rejects.toThrow("not yet verified");
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe("unpaid");
});
it("keeps timeouts, provider errors and PRE-AUTH pending and blocks fulfillment", async () => {
  const a = await started();
  await expect(
    payway.reconcile(
      a.p.attemptId,
      vi.fn(async () => {
        throw Error("timeout");
      }) as typeof fetch,
    ),
  ).rejects.toThrow("timeout");
  await expect(
    payway.reconcile(
      a.p.attemptId,
      vi.fn(
        async () => new Response("outage", { status: 503 }),
      ) as typeof fetch,
    ),
  ).rejects.toThrow("unavailable");
  expect(
    await payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { payment_status: "PRE-AUTH" })),
    ),
  ).toEqual({ state: "pending" });
  await expect(
    commerce.staffOperation({ id: "manager", role: "manager" }, "fulfillment", {
      orderId: a.order.id,
      state: "collected",
    }),
  ).rejects.toThrow("Collect payment");
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe("unpaid");
});
it("requires bank evidence before a declined transaction can be replaced", async () => {
  const a = await started();
  expect(
    await payway.reconcile(
      a.p.attemptId,
      transport(
        result(a.p.attemptId, {
          payment_status: "DECLINED",
          payment_status_code: 3,
        }),
      ),
    ),
  ).toEqual({ state: "failed" });
  const b = await payway.startPayment(a.order.id, a.token);
  expect(b.attemptId).not.toBe(a.p.attemptId);
});
it("does not refresh expired attempts or silently switch a merchant or signing key", async () => {
  const a = await started();
  process.env.PAYWAY_MERCHANT_ID = "different";
  await expect(payway.startPayment(a.order.id, a.token)).rejects.toThrow(
    "merchant changed",
  );
  await expect(
    payway.reconcile(a.p.attemptId, transport(result(a.p.attemptId))),
  ).rejects.toThrow("mismatch");
  process.env.PAYWAY_MERCHANT_ID = "fixture-merchant";
  process.env.PAYWAY_API_KEY = "rotated";
  await expect(payway.startPayment(a.order.id, a.token)).rejects.toThrow(
    "signing key changed",
  );
  process.env.PAYWAY_API_KEY = "fixture-key-not-a-credential";
  await pool.query(
    "UPDATE shop.attempts SET created_at=now()-interval '31 minutes' WHERE id=$1",
    [a.p.attemptId],
  );
  await expect(payway.startPayment(a.order.id, a.token)).rejects.toThrow(
    "expired",
  );
  expect(
    (
      await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [
        a.order.id,
      ])
    ).rowCount,
  ).toBe(1);
});
it("cannot turn a sandbox bank attempt into a simulated approval after a provider switch", async () => {
  const a = await started();
  process.env.PAYMENT_PROVIDER = "mock";
  await expect(
    payway.mockPayment(a.p.attemptId, a.token, "approved"),
  ).rejects.toThrow("mismatch");
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe("unpaid");
});
it("verifies original USD currency when the payer used KHR", async () => {
  const a = await started();
  const f = transport(
    result(a.p.attemptId, { payment_currency: "KHR", payment_amount: 14350 }),
  );
  f.mockImplementationOnce(async () =>
    Response.json(
      result(a.p.attemptId, { payment_currency: "KHR", payment_amount: 14350 }),
    ),
  );
  f.mockImplementationOnce(async () =>
    Response.json(
      result(a.p.attemptId, {
        transaction_id: a.p.attemptId,
        original_currency: "USD",
        payment_currency: "KHR",
        payment_amount: 14350,
      }),
    ),
  );
  expect((await payway.reconcile(a.p.attemptId, f)).state).toBe("confirmed");
  expect(f.mock.calls[1][0]).toContain("/transaction-detail");
});
it("recovers transactions older than seven days with the history API and flags late stock consumption", async () => {
  const a = await started();
  await pool.query(
    "UPDATE shop.attempts SET created_at=now()-interval '8 days' WHERE id=$1",
    [a.p.attemptId],
  );
  await pool.query(
    "UPDATE shop.reservations SET expires_at=now()-interval '1 minute' WHERE order_id=$1",
    [a.order.id],
  );
  await commerce.expireReservations();
  const f = transport(
    result(a.p.attemptId, {
      transaction_id: a.p.attemptId,
      original_currency: "USD",
    }),
  );
  await payway.reconcile(a.p.attemptId, f);
  expect(f.mock.calls[0][0]).toContain("/transaction-detail");
  expect((await commerce.getOrder(a.order.id, a.token)).exception).toContain(
    "Late payment",
  );
});
it("retains duplicate-bank-payment evidence without another stock sale or paid email", async () => {
  const a = await started();
  await payway.reconcile(a.p.attemptId, transport(result(a.p.attemptId)));
  const id = "TST" + randomUUID().replaceAll("-", "").slice(0, 18);
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment,merchant_id) VALUES($1,$2,'payway',350,'USD','sandbox','fixture-merchant')",
    [id, a.order.id],
  );
  const r = await payway.reconcile(id, transport(result(id)));
  expect(r).toMatchObject({ state: "confirmed", duplicate: true });
  expect((await commerce.getOrder(a.order.id, a.token)).exception).toContain(
    "Duplicate bank payment",
  );
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.worklist WHERE id=$1", [
        `payment:${id}`,
      ])
    ).rowCount,
  ).toBe(1);
});
it("the worker can settle a missed callback from the durable start job", async () => {
  await pool.query("UPDATE shop.outbox SET state='done'");
  await pool.query(
    "UPDATE shop.attempts SET next_check_at=now()+interval '1 day'",
  );
  const a = await started();
  const f = transport(result(a.p.attemptId));
  vi.stubGlobal("fetch", f);
  try {
    const { runJobs } = await import("../../src/server/jobs");
    await runJobs();
    expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe(
      "confirmed",
    );
    expect(
      (
        await pool.query("SELECT state FROM shop.outbox WHERE dedupe=$1", [
          `start:${a.p.attemptId}`,
        ])
      ).rows[0].state,
    ).toBe("done");
    expect(f).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("retains bank-refund and mismatch observations for manager reconciliation without granting a paid order", async () => {
  const a = await started();
  await expect(
    payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { original_amount: 3.5001 })),
    ),
  ).rejects.toThrow();
  expect(
    (
      await pool.query("SELECT evidence FROM shop.attempts WHERE id=$1", [
        a.p.attemptId,
      ])
    ).rows[0].evidence.lastProviderCheck.result.data.original_amount,
  ).toBe(3.5001);
  await payway.reconcile(
    a.p.attemptId,
    transport(
      result(a.p.attemptId, {
        payment_status: "REFUNDED",
        payment_status_code: 4,
        refund_amount: 3.5,
      }),
    ),
  );
  expect((await commerce.getOrder(a.order.id, a.token)).payment).toBe("unpaid");
  expect(
    (
      await pool.query("SELECT * FROM shop.worklist WHERE id=$1", [
        `bank-refund:${a.p.attemptId}`,
      ])
    ).rowCount,
  ).toBe(1);
});

it("returns bank customers to their language host while keeping one configured callback endpoint", async () => {
  process.env.APP_ENV = "beta";
  process.env.APP_URL = "https://km.beta.test";
  process.env.SHOP_KM_URL = "https://km.beta.test";
  process.env.SHOP_EN_URL = "https://english.beta.test";
  for (const locale of ["en", "km"] as const) {
    const { order: o, token, p } = await started({ locale });
    const host =
      locale === "en" ? "https://english.beta.test" : "https://km.beta.test";
    expect(p.returnPage).toBe(`${host}/${locale}/orders/${o.id}#${token}`);
    expect(p.values?.continue_success_url).toBe(p.returnPage);
    expect(p.values?.cancel_url).toBe(p.returnPage);
    expect(Buffer.from(p.values!.return_url, "base64").toString()).toBe(
      "https://km.beta.test/shop-api/payway/callback",
    );
  }
});

const recoveryManager = {
  id: "payment-recovery-manager",
  role: "manager" as const,
};
async function sponsorshipOrder() {
  const id = randomUUID();
  const book = product({
    id,
    sku: `PAYMENT-SPONSOR-${id}`,
    bookLanguage: "km",
    choices: [350, 0],
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    id,
    book.sku,
    JSON.stringify(book),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,10,0,1)", [id]);
  return order({
    items: [
      {
        productId: id,
        quantity: 1,
        chosenPrice: 100,
        sponsorship: {
          reason: "Our ministry needs support with these books.",
          soughtElsewhere: false,
        },
      },
    ],
    customer: {
      name: "Payment recovery fixture",
      phone: "+12025550100",
      email: "recovery@example.test",
    },
  });
}
async function offerSponsorship(o: Awaited<ReturnType<typeof sponsorshipOrder>>) {
  await commerce.staffOperation(recoveryManager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "approved",
    prices: { [o.order.quote.lines[0].productId]: 200 },
    note: "Payment recovery test offer.",
  });
}
async function cancelledSponsoredPayment() {
  const o = await sponsorshipOrder();
  await offerSponsorship(o);
  await commerce.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  const accepted = await commerce.getOrder(o.order.id, o.token);
  const p = await payway.startPayment(o.order.id, o.token);
  await commerce.staffOperation(recoveryManager, "cancel", {
    orderId: o.order.id,
  });
  return { ...o, p, accepted, productId: o.order.quote.lines[0].productId };
}

it("retains verified money after cancelling an accepted sponsorship and permits an idempotent manager refund without using stock", async () => {
  const a = await cancelledSponsoredPayment();
  const stock = async () =>
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [a.productId],
      )
    ).rows[0];
  const read = () => commerce.getOrder(a.order.id, a.token);
  const cancelled = await read();
  expect(cancelled).toMatchObject({ state: "cancelled", payment: "unpaid" });
  expect(cancelled.sponsorship).toMatchObject({
    status: "cancelled",
    acceptedAt: a.accepted.sponsorship!.acceptedAt,
  });
  expect(await stock()).toEqual({ on_hand: 10, reserved: 0 });
  await expect(payway.startPayment(a.order.id, a.token)).rejects.toThrow(
    "does not need",
  );
  await expect(
    commerce.sponsorshipResponse(a.order.id, a.token, "confirm", 2),
  ).rejects.toThrow("Refresh");
  await expect(
    payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { original_amount: 1.99 })),
    ),
  ).rejects.toThrow();
  expect((await read()).payment).toBe("unpaid");
  expect(
    await payway.reconcile(
      a.p.attemptId,
      transport(
        result(a.p.attemptId, {
          original_amount: 2,
          payment_status: "PRE-AUTH",
        }),
      ),
    ),
  ).toEqual({ state: "pending" });
  const approve = () =>
    payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { original_amount: 2 })),
    );
  await Promise.all([approve(), approve()]);
  await approve();
  const paid = await read();
  expect(paid).toMatchObject({
    state: "cancelled",
    payment: "confirmed",
    fulfillment: "unfulfilled",
  });
  expect(paid.exception).toContain("Late payment");
  expect(paid.quote).toEqual(a.accepted.quote);
  expect(await stock()).toEqual({ on_hand: 10, reserved: 0 });
  expect(
    (
      await pool.query("SELECT state FROM shop.attempts WHERE id=$1", [
        a.p.attemptId,
      ])
    ).rows[0].state,
  ).toBe("confirmed");
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(0);
  for (const action of ["payment-confirmed", "sponsorship-confirm"])
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE target=$1 AND action=$2",
          [a.order.id, action],
        )
      ).rowCount,
    ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${a.order.id}:paid`,
      ])
    ).rowCount,
  ).toBe(1);
  for (const state of ["preparing", "collected"])
    await expect(
      commerce.staffOperation(recoveryManager, "fulfillment", {
        orderId: a.order.id,
        state,
      }),
    ).rejects.toThrow();
  const resolution = {
    orderId: a.order.id,
    expectedException: paid.exception,
    reason: "Verified the late bank payment.",
  };
  await expect(
    commerce.staffOperation(recoveryManager, "exception-resolve", resolution),
  ).rejects.toThrow("Refund this cancelled paid order");
  const refund = {
    orderId: a.order.id,
    key: randomUUID(),
    amount: 200,
    reason: "Refund late payment on cancelled order",
    externalReference: "sandbox-refund-recovery",
  };
  await expect(
    commerce.staffOperation({ id: "cashier", role: "cashier" }, "refund", refund),
  ).rejects.toThrow("Permission");
  await expect(
    commerce.staffOperation(recoveryManager, "refund", {
      ...refund,
      externalReference: "",
    }),
  ).rejects.toThrow("merchant portal");
  await Promise.all([
    commerce.staffOperation(recoveryManager, "refund", { ...refund }),
    commerce.staffOperation(recoveryManager, "refund", { ...refund }),
  ]);
  await commerce.staffOperation(recoveryManager, "refund", { ...refund });
  await commerce.staffOperation(recoveryManager, "exception-resolve", resolution);
  await approve();
  expect(await read()).toMatchObject({
    state: "cancelled",
    payment: "refunded",
    refunded: 200,
    exception: null,
    fulfillment: "unfulfilled",
  });
  expect(await stock()).toEqual({ on_hand: 10, reserved: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.refunds WHERE order_id=$1", [
        a.order.id,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT state FROM shop.reservations WHERE order_id=$1", [
        a.order.id,
      ])
    ).rows,
  ).toEqual([{ state: "released" }]);

  // A distinct bank payment is retained for reconciliation, never a second sale.
  const duplicateId = "TST" + randomUUID().replaceAll("-", "").slice(0, 18);
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment,merchant_id) VALUES($1,$2,'payway',200,'USD','sandbox','fixture-merchant')",
    [duplicateId, a.order.id],
  );
  const duplicate = () =>
    payway.reconcile(
      duplicateId,
      transport(result(duplicateId, { original_amount: 2 })),
    );
  expect(await duplicate()).toMatchObject({
    state: "confirmed",
    duplicate: true,
  });
  await duplicate();
  expect(await read()).toMatchObject({
    state: "cancelled",
    payment: "refunded",
    refunded: 200,
  });
  expect((await read()).exception).toContain("Duplicate bank payment");
  expect(await stock()).toEqual({ on_hand: 10, reserved: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.worklist WHERE id=$1", [
        `payment:${duplicateId}`,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `${a.order.id}:paid`,
      ])
    ).rowCount,
  ).toBe(1);
});

it("consumes a cancelled sponsorship's stock only on explicit manager reopening and rolls back a shortage", async () => {
  const a = await cancelledSponsoredPayment();
  const approve = () =>
    payway.reconcile(
      a.p.attemptId,
      transport(result(a.p.attemptId, { original_amount: 2 })),
    );
  await approve();
  const paid = await commerce.getOrder(a.order.id, a.token);
  const command = {
    orderId: a.order.id,
    expectedException: paid.exception,
    reason: "Bank payment checked; customer requests fulfillment.",
    resumeFulfillment: true,
  };
  await pool.query("UPDATE shop.stock SET on_hand=0 WHERE product_id=$1", [
    a.productId,
  ]);
  await expect(
    commerce.staffOperation(recoveryManager, "exception-resolve", command),
  ).rejects.toThrow("Correct the stock shortage");
  expect(await commerce.getOrder(a.order.id, a.token)).toMatchObject({
    state: "cancelled",
    payment: "confirmed",
    exception: paid.exception,
    sponsorship: { status: "cancelled" },
  });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await pool.query("SELECT state FROM shop.reservations WHERE order_id=$1", [
        a.order.id,
      ])
    ).rows,
  ).toEqual([{ state: "released" }]);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [a.productId],
      )
    ).rows[0],
  ).toEqual({ on_hand: 0, reserved: 0 });
  await pool.query("UPDATE shop.stock SET on_hand=10 WHERE product_id=$1", [
    a.productId,
  ]);
  await commerce.staffOperation(recoveryManager, "exception-resolve", command);
  expect(await commerce.getOrder(a.order.id, a.token)).toMatchObject({
    state: "placed",
    payment: "confirmed",
    exception: null,
    sponsorship: {
      status: "accepted",
      acceptedAt: a.accepted.sponsorship!.acceptedAt,
    },
  });
  await commerce.staffOperation(recoveryManager, "fulfillment", {
    orderId: a.order.id,
    state: "collected",
  });
  await approve();
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [a.productId],
      )
    ).rows[0],
  ).toEqual({ on_hand: 9, reserved: 0 });
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        `sale:${a.order.id}`,
      ])
    ).rowCount,
  ).toBe(1);
});

it.each(["pending", "offered", "cancelled"])(
  "rejects payment initiation and settlement for an unaccepted %s sponsorship",
  async (phase) => {
    const o = await sponsorshipOrder();
    if (phase !== "pending") await offerSponsorship(o);
    if (phase === "cancelled")
      await commerce.staffOperation(recoveryManager, "cancel", {
        orderId: o.order.id,
      });
    await expect(payway.startPayment(o.order.id, o.token)).rejects.toThrow(
      "does not need",
    );
    expect(
      (
        await pool.query("SELECT * FROM shop.attempts WHERE order_id=$1", [
          o.order.id,
        ])
      ).rowCount,
    ).toBe(0);
    const saved = await commerce.getOrder(o.order.id, o.token);
    expect(saved.sponsorship?.acceptedAt).toBeUndefined();
    // An inserted attempt alone must never substitute for customer acceptance.
    const id = "TST" + randomUUID().replaceAll("-", "").slice(0, 18);
    await pool.query(
      "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment,merchant_id) VALUES($1,$2,'payway',$3,'USD','sandbox','fixture-merchant')",
      [id, o.order.id, saved.quote.total],
    );
    await expect(
      payway.reconcile(
        id,
        transport(result(id, { original_amount: saved.quote.total / 100 })),
      ),
    ).rejects.toThrow("reviewed and confirmed");
    expect((await commerce.getOrder(o.order.id, o.token)).payment).toBe("unpaid");
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.order.id}`,
        ])
      ).rowCount,
    ).toBe(0);
    for (const op of ["refund", "exception-resolve"])
      await expect(
        commerce.staffOperation(recoveryManager, op, {
          orderId: o.order.id,
          key: randomUUID(),
          amount: saved.quote.total,
          reason: "Unaccepted offer cannot authorize payment recovery",
          externalReference: "sandbox-invalid",
          expectedException: "Invalid recovery",
        }),
      ).rejects.toThrow("reviewed and confirmed");
  },
);
