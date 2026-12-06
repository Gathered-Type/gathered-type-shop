import { beforeAll, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
import { sponsorshipPreview } from "../../src/domain/sponsorship";
import { orderEmail } from "../../src/server/order-email";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
process.env.PAYLOAD_SECRET = "sponsorship-test-secret-only-32-bytes";
const mod = await import("../../src/server/commerce");
const payway = await import("../../src/server/payway");
const { pool } = await import("../../src/server/db");
const manager = { id: "sponsor-manager", role: "manager" as const },
  cashier = { id: "till", role: "cashier" as const };
const book = product({
  id: "sponsor-book",
  sku: "SPONSOR",
  bookLanguage: "km",
  title: { en: "A Khmer book", km: "សៀវភៅ" },
  choices: [],
  price: 500,
});
const english = product({
  id: "english-book",
  sku: "ENGLISH",
  bookLanguage: "en",
  visible: ["en"],
  choices: [1500, 0],
  price: 1500,
});
const reason = {
  reason: "Our church needs financial help for these books.",
  soughtElsewhere: false,
};
const items = [
  { productId: book.id, quantity: 2, chosenPrice: 100, sponsorship: reason },
];
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const name of (await readdir("database"))
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${name}`, "utf8"));
  for (const p of [book, english]) {
    await pool.query(
      "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)",
      [p.id, p.sku, JSON.stringify(p)],
    );
    await pool.query("INSERT INTO shop.stock VALUES($1,50,0,1)", [p.id]);
  }
});
afterAll(() => pool.end());
async function request(overrides: any = {}) {
  return mod.placeOrder({
    items,
    locale: "en",
    method: "pickup",
    payment: "payway",
    customer: {
      name: "Sponsor test",
      phone: "+12025550100",
      email: "sponsor@example.test",
    },
    key: randomUUID(),
    ...overrides,
  });
}
async function review(o: any, decision = "approved", price = 200, version = 1) {
  return mod.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version,
    decision,
    prices: decision === "declined" ? {} : { [book.id]: price },
    note: "We can help with part of the cost.",
  });
}
async function read(o: any) {
  return mod.getOrder(o.order.id, o.token);
}
it("makes a lower price a request, never an English-only price choice or an unchecked free sale", async () => {
  expect(quoteCart([book], items, "en").requiresSponsorship).toBe(true);
  for (const p of [
    english,
    { ...book, bookLanguage: undefined, visible: ["en"] as ("en" | "km")[] },
    { ...book, bookLanguage: undefined, homeHidden: ["km"] as ("en" | "km")[] },
  ])
    expect(() =>
      quoteCart(
        [p],
        [{ productId: p.id, quantity: 1, chosenPrice: 0, sponsorship: reason }],
        "en",
      ),
    ).toThrow("not available");
  expect(() =>
    quoteCart(
      [book],
      [{ productId: book.id, quantity: 1, chosenPrice: 0 }],
      "en",
    ),
  ).toThrow("Explain");
  expect(() =>
    quoteCart([book], items, "en", "pickup", "web", {
      code: "STACK",
      type: "fixed",
      amount: 100,
      minimum: 0,
    }),
  ).toThrow("cannot be combined");
  await expect(
    request({ customer: { name: "No email", phone: "+12025550100" } }),
  ).rejects.toThrow("email");
  const o = await request({ items: [{ ...items[0], chosenPrice: 0 }] });
  expect(o.order.payment).toBe("unpaid");
  expect(o.order.state).toBe("awaiting-review");
  expect(
    (
      await pool.query(
        "SELECT dedupe,kind FROM shop.outbox WHERE data->>'orderId'=$1 ORDER BY kind",
        [o.order.id],
      )
    ).rows,
  ).toEqual([
    { dedupe: `${o.order.id}:sponsorship-requested`, kind: "order-email" },
    {
      dedupe: `${o.order.id}:sponsorship-requested:staff`,
      kind: "staff-order-email",
    },
  ]);
  expect(
    (
      await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
        o.order.id,
      ])
    ).rowCount,
  ).toBe(0);
  await expect(payway.startPayment(o.order.id, o.token)).rejects.toThrow(
    "does not need",
  );
  for (const op of ["person-paid", "fulfillment"])
    await expect(
      mod.staffOperation(manager, op, {
        orderId: o.order.id,
        state: "preparing",
      }),
    ).rejects.toThrow("reviewed and confirmed");
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment) VALUES($1,$2,'mock',0,'USD','sandbox')",
    ["forged-" + o.order.id, o.order.id],
  );
  await expect(
    mod.confirmPayment("forged-" + o.order.id, {
      reference: "forged-" + o.order.id,
      amount: 0,
      currency: "USD",
      environment: "sandbox",
      status: "confirmed",
    }),
  ).rejects.toThrow("reviewed and confirmed");
});
it("restricts review to managers, creates one decision email on replay, and keeps snapshots private", async () => {
  const o = await request();
  await expect(
    mod.staffOperation(cashier, "sponsorship-review", { orderId: o.order.id }),
  ).rejects.toThrow();
  await review(o);
  await review(o);
  const saved = await read(o);
  expect(saved.sponsorship?.status).toBe("offered");
  expect(saved.quote.total).toBe(400);
  expect(saved.sponsorship).not.toHaveProperty("snapshot");
  expect(saved.sponsorship).not.toHaveProperty("items");
  expect(saved.sponsorship).not.toHaveProperty("reviewHash");
  expect(
    Date.parse(saved.sponsorship!.expiresAt!) -
      Date.parse(saved.sponsorship!.reviewedAt!),
  ).toBeGreaterThan(29.99 * 86400000);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.outbox WHERE data->>'orderId'=$1 AND data->>'event'='sponsorship-offer-2'",
        [o.order.id],
      )
    ).rowCount,
  ).toBe(1);
  const email = orderEmail(
    saved,
    "sponsorship-offer-2",
    "https://shop.test/en/orders/" + o.order.id + "#token",
  );
  expect(email.text).toContain("confirm or cancel");
  expect(email.text).toContain("$4.00");
  expect(email.text).toContain("Offer valid until");
  await expect(payway.startPayment(o.order.id, o.token)).rejects.toThrow(
    "does not need",
  );
});
it("checks tokens and offer revisions, reserves once on concurrent confirmation and then permits payment", async () => {
  const o = await request();
  await review(o);
  await expect(
    mod.sponsorshipResponse(o.order.id, "wrong", "confirm", 2),
  ).rejects.toThrow("not found");
  await expect(
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 1),
  ).rejects.toThrow("Refresh");
  await Promise.all([
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
  ]);
  const saved = await read(o);
  expect(saved.state).toBe("placed");
  expect(saved.payment).toBe("unpaid");
  expect(saved.sponsorship?.status).toBe("accepted");
  expect(
    (
      await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
        o.order.id,
      ])
    ).rows.map((r) => r.quantity),
  ).toEqual([2]);
  const bank = await payway.startPayment(o.order.id, o.token);
  expect(bank.provider).toBe("mock");
});
it("offers regular prices when declining, allows cancellation without stock effects, and emails the decision", async () => {
  const o = await request();
  await review(o, "declined");
  const saved = await read(o);
  expect(saved.quote.total).toBe(1000);
  expect(saved.sponsorship?.decision).toBe("declined");
  expect(
    orderEmail(
      saved,
      "sponsorship-offer-2",
      "https://shop.test/en/orders/test#token",
    ).text,
  ).toContain("regular-price offer");
  await mod.sponsorshipResponse(o.order.id, o.token, "cancel", 2);
  await mod.sponsorshipResponse(o.order.id, o.token, "cancel", 2);
  expect((await read(o)).state).toBe("cancelled");
  expect(
    (
      await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
        o.order.id,
      ])
    ).rowCount,
  ).toBe(0);
  await expect(
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
  ).rejects.toThrow("Refresh");
});
it("blocks expired offers, permits a new manager offer and confirms approved free copies once", async () => {
  const o = await request();
  await review(o, "approved", 0);
  await pool.query(
    "UPDATE shop.orders SET sponsorship=jsonb_set(sponsorship,'{expiresAt}',to_jsonb((now()-interval '1 minute')::text)) WHERE id=$1",
    [o.order.id],
  );
  await expect(
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
  ).rejects.toThrow("expired");
  await mod.expireReservations();
  expect((await read(o)).sponsorship?.status).toBe("expired");
  await review(o, "approved", 0, 2);
  const before = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
      book.id,
    ])
  ).rows[0].on_hand;
  await Promise.all([
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 3),
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 3),
  ]);
  expect((await read(o)).payment).toBe("confirmed");
  expect(
    (
      await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
        book.id,
      ])
    ).rows[0].on_hand,
  ).toBe(before - 2);
  expect(
    (
      await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
        "sale:" + o.order.id,
      ])
    ).rowCount,
  ).toBe(1);
});
it("rechecks stock at acceptance and cannot alter regular English lines or an already accepted offer", async () => {
  const o = await request({
    items: [...items, { productId: english.id, quantity: 1 }],
  });
  await expect(
    mod.staffOperation(manager, "sponsorship-review", {
      orderId: o.order.id,
      version: 1,
      decision: "approved",
      note: "Offer",
      prices: { [book.id]: 100, [english.id]: 0 },
    }),
  ).rejects.toThrow("Only requested");
  await review(o, "approved", 100);
  expect(
    (await read(o)).quote.lines.find((l) => l.productId === english.id)?.unit,
  ).toBe(1500);
  const stock = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
      book.id,
    ])
  ).rows[0].on_hand;
  await pool.query(
    "UPDATE shop.stock SET on_hand=reserved WHERE product_id=$1",
    [book.id],
  );
  await expect(
    mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
  ).rejects.toThrow("Not enough stock");
  expect((await read(o)).sponsorship?.status).toBe("offered");
  await pool.query("UPDATE shop.stock SET on_hand=$2 WHERE product_id=$1", [
    book.id,
    stock,
  ]);
  await mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  await expect(review(o, "approved", 0, 2)).rejects.toThrow("no longer open");
});
it("keeps delivery and inclusive tax in the offer, including approved free copies that still owe delivery", async () => {
  await pool.query(
    `INSERT INTO shop.settings(key,data) VALUES('tax','{"mode":"included","rateBps":1000}')
     ON CONFLICT(key) DO UPDATE SET data=EXCLUDED.data`,
  );
  const customer = {
    name: "Delivery fixture",
    phone: "+12025550100",
    email: "delivery@example.test",
    address: "Fixture street",
    city: "Example Borough",
  };
  const o = await request({ method: "delivery", customer });
  await review(o, "approved", 200);
  const offered = await read(o);
  expect(
    sponsorshipPreview(offered.sponsorship!, { [book.id]: 200 }).total,
  ).toBe(offered.quote.total);
  expect(() =>
    sponsorshipPreview(offered.sponsorship!, { [book.id]: 501 }),
  ).toThrow("regular price");
  expect(offered.quote.shipping).toBe(550);
  expect(offered.quote.total).toBe(950);
  expect(offered.quote.tax).toBe(86);
  await mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  expect((await read(o)).quote).toEqual(offered.quote);
  const free = await request({
    method: "delivery",
    customer,
    items: [{ ...items[0], chosenPrice: 0 }],
  });
  await review(free, "approved", 0);
  await mod.sponsorshipResponse(free.order.id, free.token, "confirm", 2);
  const saved = await read(free);
  expect(saved.quote.total).toBe(550);
  expect(saved.payment).toBe("unpaid");
  expect(saved.method).toBe("payway");
  await pool.query("DELETE FROM shop.settings WHERE key='tax'");
});

it("prices an offer with the tax setting of the request, adding tax on top when the shop adds it", async () => {
  const customer = {
    name: "Tax added fixture",
    phone: "+12025550100",
    email: "tax-added@example.test",
    address: "Fixture street",
    city: "Example Borough",
  };
  await mod.staffOperation(manager, "tax-policy", {
    mode: "added",
    rateBps: 1000,
  });
  try {
    const o = await request({ method: "delivery", customer });
    expect(o.order.sponsorship?.regularQuote).toMatchObject({
      taxMode: "added",
      // 2 × $5.00 + 10% and $5.00 delivery + 10%.
      total: 1000 + 100 + 550,
    });
    // The shop stops adding tax before the review: the offer keeps the
    // setting the customer requested under.
    await mod.staffOperation(manager, "tax-policy", {
      mode: "included",
      rateBps: 1000,
    });
    await review(o, "approved", 200);
    const offered = await read(o);
    expect(offered.quote).toMatchObject({
      subtotal: 400,
      tax: 40 + 50,
      total: 400 + 40 + 550,
      taxMode: "added",
    });
    const preview = sponsorshipPreview(offered.sponsorship!, {
      [book.id]: 200,
    });
    expect(preview).toMatchObject({ tax: 40, total: offered.quote.total });
    expect(
      sponsorshipPreview(offered.sponsorship!, { [book.id]: 333 }).tax,
    ).toBe(67);
  } finally {
    await pool.query("DELETE FROM shop.settings WHERE key='tax'");
  }
});

async function sharedStockOffer(
  bundleFirst: boolean,
  offeredPrice: number,
  backorder = true,
) {
  const suffix = randomUUID();
  const first = product({
    id: `a-sponsor-${suffix}`,
    sku: `FIRST-${suffix}`,
    price: 0,
  });
  const sponsored = product({
    ...book,
    id: `z-sponsor-${suffix}`,
    sku: `SPONSOR-${suffix}`,
    backorder,
  });
  const bundle = product({
    id: `bundle-sponsor-${suffix}`,
    sku: `BUNDLE-${suffix}`,
    price: 0,
    managed: false,
    backorder: true,
    components: [{ productId: sponsored.id, quantity: 2 }],
  });
  for (const p of [first, sponsored, bundle]) {
    await pool.query(
      "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)",
      [p.id, p.sku, JSON.stringify(p)],
    );
    await pool.query("INSERT INTO shop.stock VALUES($1,$2,0,1)", [
      p.id,
      p.id === sponsored.id ? (backorder ? 0 : 2) : 5,
    ]);
  }
  const shared = [
    {
      productId: sponsored.id,
      quantity: 2,
      chosenPrice: 0,
      sponsorship: reason,
    },
    { productId: bundle.id, quantity: 1 },
  ];
  const o = await request({
    items: [
      { productId: first.id, quantity: 1 },
      ...(bundleFirst ? shared.reverse() : shared),
    ],
  });
  await mod.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "approved",
    prices: { [sponsored.id]: offeredPrice },
    note: "Shared stock policy test offer.",
  });
  // A non-backordered request starts with enough copies; they sell after review.
  if (!backorder)
    await pool.query("UPDATE shop.stock SET on_hand=0 WHERE product_id=$1", [
      sponsored.id,
    ]);
  return { o, first, sponsored, bundle, offered: await read(o) };
}

it.each([
  { bundleFirst: false, offeredPrice: 200 },
  { bundleFirst: true, offeredPrice: 200 },
  { bundleFirst: false, offeredPrice: 0 },
  { bundleFirst: true, offeredPrice: 0 },
])(
  "uses current backorder policy without repricing and rolls back failed acceptance ($bundleFirst, $offeredPrice)",
  async ({ bundleFirst, offeredPrice }) => {
    const { o, first, sponsored, bundle, offered } = await sharedStockOffer(
      bundleFirst,
      offeredPrice,
    );
    expect(
      offered.quote.lines.find((l) => l.productId === sponsored.id)?.backorder,
    ).toBe(true);
    await pool.query(
      "UPDATE shop.products SET data=data || $2::jsonb,version=version+1 WHERE id=$1",
      [
        sponsored.id,
        JSON.stringify({
          backorder: false,
          price: 900,
          taxBps: 2000,
          weightGrams: 2000,
        }),
      ],
    );
    const ids = [first.id, sponsored.id, bundle.id];
    const before = (
      await pool.query(
        "SELECT * FROM shop.stock WHERE product_id=ANY($1::text[]) ORDER BY product_id",
        [ids],
      )
    ).rows;
    await expect(
      mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
    ).rejects.toThrow("Not enough stock");
    const failed = await read(o);
    expect(failed.state).toBe("awaiting-confirmation");
    expect(failed.payment).toBe("unpaid");
    expect(failed.sponsorship?.status).toBe("offered");
    expect(failed.sponsorship?.acceptedAt).toBeUndefined();
    expect(failed.quote).toEqual(offered.quote);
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
        await pool.query("SELECT * FROM shop.reservations WHERE order_id=$1", [
          o.order.id,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
          `${o.order.id}:sponsorship-confirmed`,
        ])
      ).rowCount,
    ).toBe(0);

    // The direct copies need stock; the bundle's two copies may backorder.
    await pool.query("UPDATE shop.stock SET on_hand=2 WHERE product_id=$1", [
      sponsored.id,
    ]);
    await Promise.all([
      mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
      mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2),
    ]);
    await mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
    const accepted = await read(o);
    expect(accepted.sponsorship?.status).toBe("accepted");
    expect(accepted.sponsorship?.acceptedAt).toBeTruthy();
    expect(accepted.state).toBe("placed");
    expect(accepted.payment).toBe(offeredPrice === 0 ? "confirmed" : "unpaid");
    expect(accepted.quote).toEqual(offered.quote);
    expect(accepted.sponsorship?.offeredQuote).toEqual(offered.quote);
    expect(
      (
        await pool.query(
          "SELECT product_id,quantity,state FROM shop.reservations WHERE order_id=$1 ORDER BY product_id",
          [o.order.id],
        )
      ).rows,
    ).toEqual([
      {
        product_id: first.id,
        quantity: 1,
        state: offeredPrice === 0 ? "consumed" : "active",
      },
      {
        product_id: sponsored.id,
        quantity: 4,
        state: offeredPrice === 0 ? "consumed" : "active",
      },
    ]);
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
          [sponsored.id],
        )
      ).rows[0],
    ).toEqual(
      offeredPrice === 0
        ? { on_hand: -2, reserved: 0 }
        : { on_hand: 2, reserved: 4 },
    );
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `sale:${o.order.id}`,
        ])
      ).rowCount,
    ).toBe(offeredPrice === 0 ? 2 : 0);
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE action='sponsorship-confirm' AND target=$1",
          [o.order.id],
        )
      ).rowCount,
    ).toBe(1);
  },
);

it("permits newly enabled backorders at acceptance while retaining the saved offer", async () => {
  const { o, sponsored, offered } = await sharedStockOffer(false, 200, false);
  expect(
    offered.quote.lines.find((l) => l.productId === sponsored.id)?.backorder,
  ).toBe(false);
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{backorder}','true'),version=version+1 WHERE id=$1",
    [sponsored.id],
  );
  await mod.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  expect((await read(o)).quote).toEqual(offered.quote);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [sponsored.id],
      )
    ).rows[0],
  ).toEqual({ on_hand: 0, reserved: 4 });
});

it("keeps an explicitly requested zero-price Khmer book unpaid and unreserved until review and acceptance", async () => {
  const free = {
    ...book,
    id: "free-khmer-sponsorship",
    sku: "FREE-KHMER",
    price: 0,
  };
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    free.id,
    free.sku,
    JSON.stringify(free),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,5,0,1)", [free.id]);
  const o = await request({
    items: [
      { productId: free.id, quantity: 1, chosenPrice: 0, sponsorship: reason },
    ],
  });
  expect(o.order.state).toBe("awaiting-review");
  expect(o.order.payment).toBe("unpaid");
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [free.id],
      )
    ).rows[0],
  ).toMatchObject({ on_hand: 5, reserved: 0 });
  await mod.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "approved",
    prices: { [free.id]: 0 },
    note: "These books are free; please confirm your request.",
  });
  expect((await read(o)).payment).toBe("unpaid");
  const offered = await read(o);
  await mod.sponsorshipResponse(
    o.order.id,
    o.token,
    "confirm",
    offered.sponsorship!.version,
  );
  expect((await read(o)).payment).toBe("confirmed");
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [free.id],
      )
    ).rows[0],
  ).toMatchObject({ on_hand: 4, reserved: 0 });
});

it("stores private attributed notes once on retries and concurrent saves without changing the request, stock or mail", async () => {
  const a = { ...manager, name: "Sponsorship reviewer" };
  const o = await request();
  const before = await read(o);
  const stock = (
    await pool.query("SELECT * FROM shop.stock ORDER BY product_id")
  ).rows;
  const mail = (
    await pool.query(
      "SELECT * FROM shop.outbox WHERE data->>'orderId'=$1 ORDER BY id",
      [o.order.id],
    )
  ).rows;
  const command = {
    orderId: o.order.id,
    key: randomUUID(),
    text: "  PRIVATE: Call the ministry before deciding.\nKeep this internal.  ",
    authorName: "Forged name",
  };
  const result = await mod.staffOperation(a, "sponsorship-note", command);
  expect(result.notes).toHaveLength(1);
  expect(result.notes[0]).toMatchObject({
    id: command.key,
    authorId: a.id,
    authorName: a.name,
    text: command.text.trim(),
  });
  expect(Number.isFinite(Date.parse(result.notes[0].createdAt))).toBe(true);
  await Promise.all([
    mod.staffOperation(a, "sponsorship-note", command),
    mod.staffOperation(a, "sponsorship-note", command),
  ]);
  const second = { ...command, key: randomUUID(), text: "Second private note" };
  await Promise.all([
    mod.staffOperation(a, "sponsorship-note", second),
    mod.staffOperation(
      { ...manager, id: "another-manager", name: "Another reviewer" },
      "sponsorship-note",
      { ...second, key: randomUUID(), text: "Another reviewer's note" },
    ),
  ]);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE action='sponsorship-note' AND target=$1",
        [o.order.id],
      )
    ).rows,
  ).toHaveLength(3);
  expect(await read(o)).toEqual(before);
  expect(
    (await pool.query("SELECT * FROM shop.stock ORDER BY product_id")).rows,
  ).toEqual(stock);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.outbox WHERE data->>'orderId'=$1 ORDER BY id",
        [o.order.id],
      )
    ).rows,
  ).toEqual(mail);
  const { staffOrders } = await import("../../src/server/staff-queries");
  const listing = await staffOrders(a, { q: o.order.reference });
  expect(
    listing.sponsorshipOrders.find((r: any) => r.id === o.order.id).staffNotes,
  ).toHaveLength(3);
  for (const role of ["reader", "cashier", "fulfillment"] as const) {
    const redacted = await staffOrders(
      { id: "limited", role },
      { q: o.order.reference },
    );
    expect(JSON.stringify(redacted)).not.toContain("PRIVATE:");
    expect(JSON.stringify(redacted)).not.toContain("staffNotes");
    await expect(
      mod.staffOperation({ id: "limited", role }, "sponsorship-note", {
        ...command,
        key: randomUUID(),
      }),
    ).rejects.toThrow("Permission");
  }
  expect(
    JSON.stringify(
      orderEmail(
        before,
        "sponsorship-requested",
        "https://shop.example.test/en/orders/" + o.order.id,
      ),
    ),
  ).not.toContain("PRIVATE:");
});

it("rejects invalid note bodies, ordinary orders and reused identities for other content, authors or requests", async () => {
  const o = await request();
  const other = await request();
  const command = {
    orderId: o.order.id,
    key: randomUUID(),
    text: "Private review note",
  };
  for (const overrides of [
    { text: "   " },
    { text: "x".repeat(3001) },
    { key: "invalid" },
  ])
    await expect(
      mod.staffOperation(manager, "sponsorship-note", {
        ...command,
        ...overrides,
      }),
    ).rejects.toThrow();
  const regular = await request({
    items: [{ productId: book.id, quantity: 1 }],
  });
  await expect(
    mod.staffOperation(manager, "sponsorship-note", {
      ...command,
      orderId: regular.order.id,
    }),
  ).rejects.toThrow("no sponsorship");
  await mod.staffOperation(manager, "sponsorship-note", command);
  await expect(
    mod.staffOperation(manager, "sponsorship-note", {
      ...command,
      text: "Different note",
    }),
  ).rejects.toThrow("identifier");
  await expect(
    mod.staffOperation(manager, "sponsorship-note", {
      ...command,
      orderId: other.order.id,
    }),
  ).rejects.toThrow("identifier");
  await expect(
    mod.staffOperation(
      { ...manager, id: "other" },
      "sponsorship-note",
      command,
    ),
  ).rejects.toThrow("identifier");
  const key = randomUUID();
  await pool.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'other-event',$3,'{}')",
    [key, manager.id, o.order.id],
  );
  await expect(
    mod.staffOperation(manager, "sponsorship-note", { ...command, key }),
  ).rejects.toThrow("identifier");
});

it("rolls back a failed note insert and permits the same retry key afterward", async () => {
  const o = await request();
  const command = {
    orderId: o.order.id,
    key: randomUUID(),
    text: "Retain this note for retry",
  };
  await pool.query(
    "CREATE FUNCTION shop.fail_staff_note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='sponsorship-note' THEN RAISE EXCEPTION 'test note storage failure'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER fail_staff_note BEFORE INSERT ON shop.audit FOR EACH ROW EXECUTE FUNCTION shop.fail_staff_note()",
  );
  try {
    await expect(
      mod.staffOperation(manager, "sponsorship-note", command),
    ).rejects.toThrow("test note storage failure");
    expect(
      (await pool.query("SELECT * FROM shop.audit WHERE id=$1", [command.key]))
        .rowCount,
    ).toBe(0);
    expect((await read(o)).sponsorship!.version).toBe(1);
  } finally {
    await pool.query("DROP TRIGGER fail_staff_note ON shop.audit");
    await pool.query("DROP FUNCTION shop.fail_staff_note()");
  }
  expect(
    (await mod.staffOperation(manager, "sponsorship-note", command)).notes,
  ).toHaveLength(1);
});

it("does not invalidate an existing price offer when adding a private note", async () => {
  const o = await request();
  await review(o);
  const before = await read(o);
  await mod.staffOperation(manager, "sponsorship-note", {
    orderId: o.order.id,
    key: randomUUID(),
    text: "Followed up with the customer by phone.",
  });
  expect(await read(o)).toEqual(before);
  await mod.sponsorshipResponse(
    o.order.id,
    o.token,
    "confirm",
    before.sponsorship!.version,
  );
  expect((await read(o)).sponsorship!.status).toBe("accepted");
});

it("checks stock without reserving it before sponsorship quoting, submission and approval; failures write nothing", async () => {
  const before = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id=$1", [book.id])
  ).rows[0];
  const counts = async () =>
    (
      await pool.query(
        "SELECT (SELECT count(*) FROM shop.orders) AS orders,(SELECT count(*) FROM shop.outbox) AS mail,(SELECT count(*) FROM shop.audit) AS audit,(SELECT count(*) FROM shop.reservations) AS reservations",
      )
    ).rows[0];
  try {
    for (const onHand of [-4, 0, 1]) {
      await pool.query(
        "UPDATE shop.stock SET on_hand=$2,reserved=0 WHERE product_id=$1",
        [book.id, onHand],
      );
      const checkpoint = await counts();
      await expect(mod.makeQuote(items, "en", "pickup")).rejects.toThrow(
        "Not enough stock",
      );
      await expect(request()).rejects.toThrow("Not enough stock");
      expect(await counts()).toEqual(checkpoint);
      expect(
        (
          await pool.query(
            "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
            [book.id],
          )
        ).rows[0],
      ).toEqual({ on_hand: onHand, reserved: 0 });
    }
    await pool.query(
      "UPDATE shop.stock SET on_hand=2,reserved=0 WHERE product_id=$1",
      [book.id],
    );
    const o = await request();
    const accepted = await counts();
    expect(
      (
        await pool.query(
          "SELECT reserved FROM shop.stock WHERE product_id=$1",
          [book.id],
        )
      ).rows[0].reserved,
    ).toBe(0);
    await pool.query("UPDATE shop.stock SET on_hand=0 WHERE product_id=$1", [
      book.id,
    ]);
    await expect(review(o)).rejects.toThrow("Not enough stock");
    expect(await counts()).toEqual(accepted);
    expect((await read(o)).sponsorship!.status).toBe("pending");
    // An unavailable request can still be declined without allocating stock.
    await review(o, "declined");
    expect((await read(o)).sponsorship!.decision).toBe("declined");
  } finally {
    await pool.query(
      "UPDATE shop.stock SET on_hand=$2,reserved=$3 WHERE product_id=$1",
      [book.id, before.on_hand, before.reserved],
    );
  }
});

it("honors explicit backorders while never holding stock for a pending request", async () => {
  const saved = (
    await pool.query("SELECT data FROM shop.products WHERE id=$1", [book.id])
  ).rows[0].data;
  const stock = (
    await pool.query("SELECT * FROM shop.stock WHERE product_id=$1", [book.id])
  ).rows[0];
  try {
    await pool.query(
      "UPDATE shop.products SET data=jsonb_set(data,'{backorder}','true') WHERE id=$1",
      [book.id],
    );
    await pool.query(
      "UPDATE shop.stock SET on_hand=-4,reserved=0 WHERE product_id=$1",
      [book.id],
    );
    const o = await request();
    await review(o);
    expect((await read(o)).sponsorship!.status).toBe("offered");
    expect(
      (
        await pool.query(
          "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
          [book.id],
        )
      ).rows[0],
    ).toEqual({ on_hand: -4, reserved: 0 });
  } finally {
    await pool.query("UPDATE shop.products SET data=$2 WHERE id=$1", [
      book.id,
      JSON.stringify(saved),
    ]);
    await pool.query(
      "UPDATE shop.stock SET on_hand=$2,reserved=$3 WHERE product_id=$1",
      [book.id, stock.on_hand, stock.reserved],
    );
  }
});
