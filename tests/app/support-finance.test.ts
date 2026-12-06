import { fixtureTime } from "./fixtures";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product, sampleCashRate, sampleCashSettlement as cashSettlement } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
import { businessDay } from "../../src/domain/analytics";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.PAYLOAD_SECRET = "finance-test-only-secret-at-least-32-characters";
vi.mock("../../src/server/email-delivery", () => ({ sendShopEmail: vi.fn() }));
const { pool, transaction } = await import("../../src/server/db");
const commerce = await import("../../src/server/commerce");
const finance = await import("../../src/server/support-finance");
const { recordBookShare, reverseBookShare } =
  await import("../../src/server/book-share");
const { sendShopEmail } = await import("../../src/server/email-delivery");
const manager = { id: "finance-manager", role: "manager" as const },
  reader = { id: "finance-reader", role: "reader" as const },
  cashier = { id: "cashier", role: "cashier" as const };
const book = product({
  id: "finance-book",
  sku: "FINANCE",
  title: { en: "Finance test book" },
  bookLanguage: "km",
  price: 500,
  choices: [0, 100, 500],
  posChoices: [0, 100, 500],
});
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const name of (await readdir("database"))
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${name}`, "utf8"));
  await pool.query(
    "UPDATE shop.settings SET data=data || $1::jsonb WHERE key='cash'",
    [JSON.stringify({ rate: sampleCashRate })],
  );
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,1000,0,1)", [book.id]);
});
afterAll(() => pool.end());
const person = {
  name: "Finance recipient",
  organization: "Test ministry",
  phone: "+12025550100",
  email: "finance-recipient@example.test",
};
async function order(extra: any = {}) {
  return commerce.placeOrder(
    {
      items: [{ productId: book.id, quantity: 3 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: person,
      key: randomUUID(),
      ...extra,
    },
    manager,
  );
}
async function overview() {
  return finance.supportOverview(manager, { month: businessDay().slice(0, 7) });
}

it("starts with finance email paused and no recipient", async () => {
  const month = businessDay().slice(0, 7);
  const baseline = await finance.supportSettings(manager);
  expect(baseline).toMatchObject({ enabled: false, recipient: "", version: 1 });
  const before = await pool.query(
    "SELECT id FROM shop.outbox WHERE kind='support-report-email'",
  );
  await finance.scheduleSupportReports(new Date("2090-01-01T00:00:00Z"));
  await expect(
    finance.generateSupportReport(manager, { month, key: randomUUID(), send: true }),
  ).rejects.toThrow("Set the finance office email");
  await finance.generateSupportReport(manager, {
    month, key: randomUUID(), send: false,
  });
  expect(sendShopEmail).not.toHaveBeenCalled();
  const after = await pool.query(
    "SELECT id FROM shop.outbox WHERE kind='support-report-email'",
  );
  expect(after.rows).toEqual(before.rows);
  expect(await finance.supportSettings(manager)).toEqual(baseline);
});

it("requires a real phone for sponsorship in the domain boundary, before any records or reservations", async () => {
  const items = [
    {
      productId: book.id,
      quantity: 1,
      chosenPrice: 100,
      sponsorship: {
        reason: "Our ministry needs financial help.",
        soughtElsewhere: false,
      },
    },
  ];
  for (const phone of ["", "     ", "abcde", "12345"])
    await expect(
      order({ items, customer: { ...person, phone } }),
    ).rejects.toThrow("phone");
  for (const phone of ["+12025550100", "+១២០២៥៥៥០១០០", "+15551234567"])
    expect(
      (await order({ items, customer: { ...person, phone } })).order.state,
    ).toBe("awaiting-review");
  expect(
    (await pool.query("SELECT count(*) FROM shop.support_entries")).rows[0]
      .count,
  ).toBe("0");
});
it("records coupon support once on payment, snapshots baseline and allocates partial return cents cumulatively", async () => {
  await pool.query("INSERT INTO shop.coupons(code,data) VALUES('FINANCE',$1)", [
    JSON.stringify({ code: "FINANCE", type: "fixed", amount: 101, minimum: 0 }),
  ]);
  const o = await order({ coupon: "FINANCE" });
  expect((await overview()).totals.amount).toBe(0);
  // Cash collection validates exact amount.
  await commerce.staffOperation(manager, "person-paid", {
    orderId: o.order.id,
    cash: {
      tenders: [{ currency: "USD", amount: 1399 }],
      change: [],
      rate: 4200,
      version: "fx-4200-v1",
    },
  });
  await commerce.staffOperation(manager, "person-paid", {
    orderId: o.order.id,
    cash: {
      tenders: [{ currency: "USD", amount: 1399 }],
      change: [],
      rate: 4200,
      version: "fx-4200-v1",
    },
  });
  let rows = (
    await pool.query("SELECT * FROM shop.support_entries WHERE source_id=$1", [
      o.order.id,
    ])
  ).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].amount).toBe("101");
  expect(rows[0].details.regularUnit).toBe(500);
  const values = [];
  for (let n = 0; n < 3; n++) {
    const key = randomUUID();
    const input = {
      orderId: o.order.id,
      key,
      productId: book.id,
      quantity: 1,
      restock: true,
      reason: "Physical return",
    };
    await commerce.staffOperation(manager, "return", input);
    await commerce.staffOperation(manager, "return", input);
    values.push(
      (
        await pool.query(
          "SELECT amount FROM shop.support_entries WHERE dedupe=$1",
          [`return:${key}`],
        )
      ).rows[0].amount,
    );
  }
  expect(values).toEqual(["-33", "-34", "-34"]);
  expect(
    (
      await pool.query(
        "SELECT sum(amount) AS amount FROM shop.support_entries WHERE source_id=$1",
        [o.order.id],
      )
    ).rows[0].amount,
  ).toBe("0");
});
it("retains the discount after a monetary refund without a book return", async () => {
  const o = await order({
    channel: "pos",
    discount: { type: "fixed", amount: 100, reason: "Ministry discount" },
  });
  await commerce.staffOperation(manager, "person-paid", {
    orderId: o.order.id,
    cash: {
      tenders: [{ currency: "USD", amount: 1400 }],
      change: [],
      rate: 4200,
      version: "fx-4200-v1",
    },
  });
  await commerce.staffOperation(manager, "refund", {
    orderId: o.order.id,
    key: randomUUID(),
    amount: 1400,
    reason: "Goodwill refund",
    cashCurrency: "USD",
  });
  const es = (
    await pool.query("SELECT * FROM shop.support_entries WHERE source_id=$1", [
      o.order.id,
    ])
  ).rows;
  expect(es).toHaveLength(1);
  expect(es[0].amount).toBe("100");
  expect(es[0].category).toBe("pos-discount");
});
it("snapshots Book Share value and reverses it exactly once even after price changes", async () => {
  const input = {
    key: randomUUID(),
    givenOn: businessDay(),
    recipient: "=Private ministry",
    reference: "Conference",
    notes: "Private notes",
    items: [{ productId: book.id, quantity: 2 }],
  };
  await recordBookShare(manager, input);
  await recordBookShare(manager, input);
  let es = (
    await pool.query("SELECT * FROM shop.support_entries WHERE source_id=$1", [
      input.key,
    ])
  ).rows;
  expect(es).toHaveLength(1);
  expect(es[0].amount).toBe("1000");
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','900') WHERE id=$1",
    [book.id],
  );
  const reverse = {
    id: input.key,
    reason: "All books physically returned",
    stockReturned: true,
  };
  await reverseBookShare(manager, reverse);
  await reverseBookShare(manager, reverse);
  es = (
    await pool.query(
      "SELECT * FROM shop.support_entries WHERE source_id=$1 ORDER BY amount DESC",
      [input.key],
    )
  ).rows;
  expect(es.map((e) => e.amount)).toEqual(["1000", "-1000"]);
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','500') WHERE id=$1",
    [book.id],
  );
});
it("records accepted sponsorship only on settlement using original regular prices", async () => {
  const o = await order({
    items: [
      {
        productId: book.id,
        quantity: 1,
        chosenPrice: 100,
        sponsorship: {
          reason: "Our ministry needs financial help.",
          soughtElsewhere: false,
        },
      },
    ],
  });
  await commerce.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "approved",
    prices: { [book.id]: 0 },
    note: "We can cover the book.",
  });
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.support_entries WHERE source_id=$1",
        [o.order.id],
      )
    ).rows,
  ).toHaveLength(0);
  await commerce.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  const es = (
    await pool.query("SELECT * FROM shop.support_entries WHERE source_id=$1", [
      o.order.id,
    ])
  ).rows;
  expect(es).toHaveLength(1);
  expect(es[0].amount).toBe("500");
  expect(es[0].category).toBe("sponsorship");
});
it("imports offline discounts against the saved catalog without changing the quote contract or duplicating records", async () => {
  const device = await commerce.enroll(manager, "Finance offline test"),
    c = await commerce.posCatalog(manager, device);
  const q = quoteCart(
    c.products,
    [{ productId: book.id, quantity: 2, chosenPrice: 100 }],
    "en",
    "pickup",
    "pos",
  );
  const sale = {
    schema: 1 as const,
    eventId: randomUUID(),
    deviceId: device,
    occurredAt: new Date().toISOString(),
    catalogId: c.id,
    quote: q,
    cash: {
      tenders: [{ currency: "USD" as const, amount: 200 }],
      change: [],
      rate: c.policy.rate,
      version: c.policy.version,
    },
    customer: person,
    staffId: manager.id,
  };
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','800') WHERE id=$1",
    [book.id],
  );
  const result = await commerce.importOfflineSale(sale, manager);
  await commerce.importOfflineSale(sale, manager);
  const es = (
    await pool.query("SELECT * FROM shop.support_entries WHERE source_id=$1", [
      result.orderId,
    ])
  ).rows;
  expect(es).toHaveLength(1);
  expect(es[0].amount).toBe("800");
  expect(es[0].details.regularUnit).toBe(500);
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{price}','500') WHERE id=$1",
    [book.id],
  );
});
it("archives idempotent snapshots with CSV protection, reader redaction and complete exports", async () => {
  const month = businessDay().slice(0, 7),
    key = randomUUID();
  const settings = await finance.supportSettings(manager);
  await finance.saveSupportSettings(manager, {
    version: settings.version,
    enabled: false,
    recipient: "finance-test@example.test",
    reason: "Synthetic manual delivery setup",
  });
  const a = await finance.generateSupportReport(manager, {
    month,
    key,
    send: true,
  });
  expect(
    await finance.generateSupportReport(manager, { month, key, send: true }),
  ).toEqual(a);
  await expect(
    finance.generateSupportReport(manager, { month, key, send: false }),
  ).rejects.toThrow("different");
  const r = await finance.savedSupportReport(manager, a.id),
    before = r.snapshot.totals.amount;
  expect(r.recipient).toBe("finance-test@example.test");
  expect(finance.supportReportCsv(r.snapshot)).toContain("'=Private ministry");
  await recordBookShare(manager, {
    key: randomUUID(),
    givenOn: businessDay(),
    recipient: "Another ministry",
    items: [{ productId: book.id, quantity: 1 }],
  });
  expect(
    (await finance.savedSupportReport(manager, a.id)).snapshot.totals.amount,
  ).toBe(before);
  expect((await overview()).totals.amount).toBe(before + 500);
  const redacted = await finance.savedSupportReport(reader, a.id);
  expect(JSON.stringify(redacted)).not.toContain(person.email);
  expect(JSON.stringify(redacted)).not.toContain("Private ministry");
  expect(redacted.recipient).toBeNull();
  await expect(finance.supportOverview(cashier, { month })).rejects.toThrow();
  await expect(
    finance.generateSupportReport(reader, {
      month,
      key: randomUUID(),
      send: true,
    }),
  ).rejects.toThrow();
  await expect(
    finance.saveSupportSettings(reader, {
      version: 1,
      enabled: true,
      recipient: "finance@example.test",
      reason: "test",
    }),
  ).rejects.toThrow();
  expect(
    (
      await pool.query("SELECT * FROM shop.outbox WHERE dedupe=$1", [
        `support-report:${a.id}`,
      ])
    ).rows,
  ).toHaveLength(1);
});
it("catches up completed installation months once, preserves failed sends, and validates settings concurrency", async () => {
  const original = await finance.supportSettings(manager);
  await expect(
    finance.saveSupportSettings(manager, {
      ...original,
      reason: "Bad input",
      recipient: "no-email",
    }),
  ).rejects.toThrow();
  const saved = await finance.saveSupportSettings(manager, {
    version: original.version,
    enabled: true,
    recipient: "finance-test@example.test",
    reason: "Synthetic finance setup",
  });
  await expect(
    finance.saveSupportSettings(manager, {
      version: original.version,
      enabled: true,
      recipient: "finance@example.test",
      reason: "Stale save",
    }),
  ).rejects.toThrow("changed");
  await pool.query(
    "UPDATE shop.settings SET data=jsonb_set(data,'{nextMonth}','\"2026-08\"') WHERE key='support-finance'",
  );
  await Promise.all([
    finance.scheduleSupportReports(new Date(fixtureTime("2026-10-01"))),
    finance.scheduleSupportReports(new Date(fixtureTime("2026-10-01"))),
  ]);
  const settings = await finance.supportSettings(manager);
  expect(settings.nextMonth).toBe("2026-10");
  expect(settings.recipient).toBe(saved.recipient);
  const reports = (
    await pool.query(
      "SELECT * FROM shop.support_reports WHERE month IN ('2026-08','2026-09')",
    )
  ).rows;
  expect(reports).toHaveLength(2);
  const report = reports[0];
  vi.mocked(sendShopEmail).mockRejectedValueOnce(
    Error("Synthetic delivery failure"),
  );
  await expect(finance.sendSupportReport(report.id)).rejects.toThrow("failure");
  expect(
    (
      await pool.query("SELECT sent_at FROM shop.support_reports WHERE id=$1", [
        report.id,
      ])
    ).rows[0].sent_at,
  ).toBeNull();
  await finance.sendSupportReport(report.id);
  await finance.sendSupportReport(report.id);
  expect(vi.mocked(sendShopEmail)).toHaveBeenCalledTimes(2);
  expect(vi.mocked(sendShopEmail).mock.calls[1][0]).toMatchObject({
    to: "finance-test@example.test",
    attachments: expect.arrayContaining([
      expect.objectContaining({ contentType: "text/csv; charset=utf-8" }),
    ]),
  });
  await pool.query("UPDATE shop.outbox SET state='failed' WHERE dedupe=$1", [
    `support-report:${reports[1].id}`,
  ]);
  await finance.retrySupportReport(manager, reports[1].id);
  expect(
    (
      await pool.query("SELECT state FROM shop.outbox WHERE dedupe=$1", [
        `support-report:${reports[1].id}`,
      ])
    ).rows[0].state,
  ).toBe("pending");
  await finance.saveSupportSettings(manager, {
    version: settings.version,
    enabled: false,
    recipient: "new-finance@example.test",
    reason: "Rotate recipient and pause finance test",
  });
  await expect(finance.sendSupportReport(reports[1].id)).rejects.toThrow(
    "Queued recipient",
  );
  expect(vi.mocked(sendShopEmail)).toHaveBeenCalledTimes(2);
  await finance.scheduleSupportReports(new Date("2026-11-01T00:00:00Z"));
  expect((await finance.supportSettings(manager)).nextMonth).toBe("2026-10");
});
it("rolls back the handover and stock if finance persistence fails", async () => {
  const before = (
    await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
      book.id,
    ])
  ).rows[0].on_hand;
  await pool.query(
    "CREATE FUNCTION shop.reject_finance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic ledger failure'; END $$; CREATE TRIGGER reject_finance BEFORE INSERT ON shop.support_entries FOR EACH ROW EXECUTE FUNCTION shop.reject_finance()",
  );
  const key = randomUUID();
  try {
    await expect(
      recordBookShare(manager, {
        key,
        givenOn: businessDay(),
        recipient: "Rollback ministry",
        items: [{ productId: book.id, quantity: 1 }],
      }),
    ).rejects.toThrow("ledger failure");
  } finally {
    await pool.query(
      "DROP TRIGGER reject_finance ON shop.support_entries; DROP FUNCTION shop.reject_finance()",
    );
  }
  expect(
    (await pool.query("SELECT * FROM shop.book_shares WHERE id=$1", [key]))
      .rows,
  ).toHaveLength(0);
  expect(
    (
      await pool.query("SELECT on_hand FROM shop.stock WHERE product_id=$1", [
        book.id,
      ])
    ).rows[0].on_hand,
  ).toBe(before);
});
it("exports every line beyond pagination, distinguishes unknown values, and excludes reviewed historical duplicates from new views", async () => {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
 SELECT gen_random_uuid(),'pagination-'||n,'book-share',$1,'fixture',current_date,'book-share',1,CASE WHEN n=1 THEN NULL ELSE 1 END,'{"sku":"PAGES","title":"Pagination fixture"}' FROM generate_series(1,61) n`,
    [id],
  );
  const view = await overview();
  expect(view.entries).toHaveLength(50);
  expect(view.totals.unvaluedLines).toBe(1);
  const report = await finance.generateSupportReport(manager, {
    month: view.month,
    key: randomUUID(),
    send: false,
  });
  const snapshot = (await finance.savedSupportReport(manager, report.id))
    .snapshot;
  expect(snapshot.entries).toHaveLength(view.count);
  expect(
    finance.supportReportCsv(snapshot).match(/Pagination fixture/g),
  ).toHaveLength(61);
  const supportOrder = (
    await pool.query(
      "SELECT source_id FROM shop.support_entries WHERE source_type='order' AND amount>0 LIMIT 1",
    )
  ).rows[0].source_id;
  const prior = (await overview()).lifetime.amount;
  const adjustment = Number(
    (
      await pool.query(
        "SELECT sum(amount) AS n FROM shop.support_entries WHERE source_id=$1",
        [supportOrder],
      )
    ).rows[0].n,
  );
  await pool.query(
    "UPDATE shop.orders SET reporting_excluded=true WHERE id=$1",
    [supportOrder],
  );
  expect((await overview()).lifetime.amount).toBe(prior - adjustment);
  expect(
    (await finance.savedSupportReport(manager, report.id)).snapshot,
  ).toEqual(snapshot);
});
it("migration recovers historical coupons from preserved source lines, handles duplicate book lines, returns and unknown Book Share values", async () => {
  const db = await pool.connect();
  await db.query("BEGIN");
  try {
    await db.query("DROP SCHEMA shop CASCADE");
    for (const name of (await readdir("database"))
      .filter((n) => n.endsWith(".sql") && !n.startsWith("021-"))
      .sort())
      await db.query(await readFile(`database/${name}`, "utf8"));
    await db.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
      book.id,
      book.sku,
      JSON.stringify(book),
    ]);
    const id = randomUUID(),
      excluded = randomUUID(),
      share = randomUUID();
    const q = quoteCart([book], [{ productId: book.id, quantity: 1 }], "en");
    const l = { ...q.lines[0], unit: 300, gross: 300, discount: 0 };
    const raw = {
      // WordPress serialized protected properties contain actual NULs. They
      // must not prevent a financial backfill or alter the retained archive.
      serialized: "O:11:WC_DateTime:{\u0000protected-property}",
      lines: [
        {
          type: "line_item",
          meta: {
            serialized: "nested\u0000metadata",
            literal: String.raw`keep\u0000literal\\u0000escapes`,
            _line_subtotal: "4.55",
            _line_subtotal_tax: "0.45",
            _line_total: "2.73",
            _line_tax: "0.27",
          },
        },
        {
          type: "line_item",
          meta: {
            _line_subtotal: "4.55",
            _line_subtotal_tax: "0.45",
            _line_total: "2.73",
            _line_tax: "0.27",
          },
        },
      ],
    };
    for (const key of [id, excluded])
      await db.query(
        `INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,created_at,legacy,returned,reporting_excluded)
   VALUES($1::text::uuid,$1::text,$1::text,'test','test','web','en',$2,$3,'confirmed','cash','${fixtureTime("2026-09-01", "01:00:00")}',$4,$5,$6)`,
        [
          key,
          JSON.stringify(person),
          JSON.stringify({ ...q, lines: [l, l] }),
          JSON.stringify({
            encoding: "base64-json",
            data: Buffer.from(JSON.stringify(raw)).toString("base64"),
          }),
          JSON.stringify({ [book.id]: 1 }),
          key === excluded,
        ],
      );
    await db.query(
      "INSERT INTO shop.book_shares(id,request_hash,given_on,recipient,actor) VALUES($1,'old','2026-09-01','Historical ministry','old-manager')",
      [share],
    );
    await db.query(
      "INSERT INTO shop.book_share_lines(share_id,product_id,sku,title,quantity) VALUES($1,$2,$3,$4,2)",
      [share, book.id, book.sku, JSON.stringify(book.title)],
    );
    const blankTaxId = randomUUID();
    const blankRaw = {
      lines: [
        {
          type: "line_item",
          meta: {
            _line_subtotal: "5.00",
            _line_subtotal_tax: "",
            _line_total: "3.00",
            _line_tax: "",
          },
        },
      ],
    };
    await db.query(
      `INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,legacy)
      VALUES($1::text::uuid,$1::text,$1::text,'test','test','web','en',$2,$3,'confirmed','cash',$4)`,
      [
        blankTaxId,
        JSON.stringify(person),
        JSON.stringify({ ...q, lines: [l] }),
        JSON.stringify({
          encoding: "base64-json",
          data: Buffer.from(JSON.stringify(blankRaw)).toString("base64"),
        }),
      ],
    );
    await db.query(await readFile("database/021-support-finance.sql", "utf8"));
    expect(
      (
        await db.query(
          "SELECT legacy->>'data' AS data FROM shop.orders WHERE id=$1",
          [id],
        )
      ).rows[0].data,
    ).toBe(Buffer.from(JSON.stringify(raw)).toString("base64"));
    expect(
      (
        await db.query(
          "SELECT amount FROM shop.support_entries WHERE source_id=$1",
          [blankTaxId],
        )
      ).rows[0].amount,
    ).toBe("200");
    const entries = (
      await db.query(
        "SELECT * FROM shop.support_entries WHERE source_id=$1 ORDER BY amount DESC",
        [id],
      )
    ).rows;
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      amount: "400",
      quantity: 2,
      category: "coupon",
    });
    expect(entries[1].amount).toBe("-200");
    expect(
      (
        await db.query(
          "SELECT effective_on::text AS day FROM shop.support_entries WHERE source_id=$1",
          [id],
        )
      ).rows[0].day,
    ).toBe("2026-09-01");
    expect(
      (
        await db.query(
          "SELECT * FROM shop.support_entries WHERE source_id=$1",
          [excluded],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db.query(
          "SELECT amount FROM shop.support_entries WHERE source_id=$1",
          [share],
        )
      ).rows[0].amount,
    ).toBeNull();
  } finally {
    await db.query("ROLLBACK");
    db.release();
  }
});
it("includes a POS preset reduction plus manager discount exactly once", async () => {
  const o = await order({
    channel: "pos",
    items: [{ productId: book.id, quantity: 2, chosenPrice: 100 }],
    discount: { type: "fixed", amount: 100, reason: "Combined support" },
  });
  await commerce.staffOperation(manager, "person-paid", {
    orderId: o.order.id,
    cash: {
      tenders: [{ currency: "USD", amount: 100 }],
      change: [],
      rate: 4200,
      version: "fx-4200-v1",
    },
  });
  const rows = (
    await pool.query(
      "SELECT amount,category FROM shop.support_entries WHERE source_id=$1",
      [o.order.id],
    )
  ).rows;
  expect(rows).toEqual([{ amount: "900", category: "pos-discount" }]);
});
it("does not recognize a late payment on cancelled released goods until an explicit fulfillment resumption", async () => {
  const o = await order({ coupon: "FINANCE", payment: "payway" }),
    attempt = "finance-" + randomUUID();
  await pool.query(
    "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment) VALUES($1,$2,'mock',1399,'USD','sandbox')",
    [attempt, o.order.id],
  );
  await commerce.staffOperation(manager, "cancel", {
    orderId: o.order.id,
    reason: "Cancelled before payment",
  });
  await commerce.confirmPayment(attempt, {
    amount: 1399,
    currency: "USD",
    reference: attempt,
    status: "confirmed",
    environment: "sandbox",
  });
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.support_entries WHERE source_id=$1",
        [o.order.id],
      )
    ).rows,
  ).toHaveLength(0);
  const updated = (
    await pool.query("SELECT exception FROM shop.orders WHERE id=$1", [
      o.order.id,
    ])
  ).rows[0];
  await commerce.staffOperation(manager, "exception-resolve", {
    orderId: o.order.id,
    expectedException: updated.exception,
    reason: "Verified stock available for resuming fulfillment",
    resumeFulfillment: true,
  });
  expect(
    (
      await pool.query(
        "SELECT amount FROM shop.support_entries WHERE source_id=$1",
        [o.order.id],
      )
    ).rows,
  ).toEqual([{ amount: "101" }]);
});
