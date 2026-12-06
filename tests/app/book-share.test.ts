import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import type { Actor } from "../../src/domain/types";
import { businessDay, shiftDay } from "../../src/domain/analytics";
import {
  bookShareSchema,
  bookShareFiltersSchema,
  type BookShareReport,
} from "../../src/domain/book-share";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "book-share-test-only-not-a-runtime-secret";
process.env.APP_ENV = "local";
const { pool } = await import("../../src/server/db");
const {
  recordBookShare: give,
  reverseBookShare: reverse,
  bookShareReport,
} = await import("../../src/server/book-share");
const { hash, placeOrder, staffOperation } =
  await import("../../src/server/commerce");
const { staffOrders, stockMovements } =
  await import("../../src/server/staff-queries");
const admin: Actor = { id: "share-admin", role: "admin" };
const manager: Actor = { id: "share-manager", role: "manager" };
const cashier: Actor = { id: "share-cashier", role: "cashier" };
const fulfillment: Actor = { id: "share-fulfillment", role: "fulfillment" };
const reader: Actor = { id: "share-reader", role: "reader" };
const command = (changes = {}) => ({
  key: randomUUID(),
  givenOn: businessDay(),
  recipient: "Synthetic Ministry",
  reference: "Conference",
  notes: "Free distribution",
  items: [
    { productId: "a", quantity: 3 },
    { productId: "b", quantity: 2 },
  ],
  ...changes,
});
async function report(actor = manager, f = {}) {
  return (await bookShareReport(actor, f)) as BookShareReport;
}
async function stocks() {
  return (
    await pool.query(
      "SELECT product_id,on_hand,reserved,version FROM shop.stock ORDER BY product_id",
    )
  ).rows;
}
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((s) => s.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${f}`, "utf8"));
});
beforeEach(async () => {
  await pool.query(
    "TRUNCATE shop.book_shares,shop.products,shop.audit,shop.orders CASCADE",
  );
  for (const id of ["a", "b"]) {
    await pool.query(
      "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)",
      [
        id,
        id.toUpperCase(),
        JSON.stringify(
          product({
            id,
            sku: id.toUpperCase(),
            title: { en: `Book ${id}`, km: "សៀវភៅ" },
          }),
        ),
      ],
    );
    await pool.query(
      "INSERT INTO shop.stock(product_id,on_hand) VALUES($1,10)",
      [id],
    );
  }
});
afterAll(async () => {
  await pool.end();
});
it("records one free fund distribution, canonical stock effects and audit despite concurrent retries", async () => {
  const d = command();
  await Promise.all([
    give(cashier, d),
    give(cashier, { ...d, items: [...d.items].reverse() }),
  ]);
  await give(cashier, d);
  expect(await stocks()).toMatchObject([
    { product_id: "a", on_hand: 7, version: 2 },
    { product_id: "b", on_hand: 8, version: 2 },
  ]);
  expect(
    (
      await pool.query(
        "SELECT quantity,operation_id,reason FROM shop.movements ORDER BY product_id",
      )
    ).rows,
  ).toEqual([
    {
      quantity: -3,
      operation_id: `book-share:${d.key}`,
      reason: "Book Share giveaway",
    },
    {
      quantity: -2,
      operation_id: `book-share:${d.key}`,
      reason: "Book Share giveaway",
    },
  ]);
  expect((await pool.query("SELECT fund FROM shop.book_shares")).rows).toEqual([
    { fund: "book-share" },
  ]);
  expect(
    (await pool.query("SELECT * FROM shop.audit WHERE action='book-share'"))
      .rowCount,
  ).toBe(1);
  for (const table of [
    "orders",
    "attempts",
    "cash_movements",
    "outbox",
    "reservations",
  ])
    expect((await pool.query(`SELECT * FROM shop.${table}`)).rowCount).toBe(0);
  expect((await staffOrders(manager, {})).orderSummary.net).toBe(0);
  expect((await report(cashier)).summary).toEqual({
    giveaways: 1,
    books: 5,
    reversed: 0,
  });
});
it("replays a mixed-case giveaway with a historically sorted request digest", async () => {
  const input = command({
    items: [
      { productId: "A", quantity: 1 },
      { productId: "a", quantity: 1 },
    ],
  });
  const original = bookShareSchema.parse(input);
  original.items.sort((a, b) => a.productId.localeCompare(b.productId));
  const digest = hash({ ...original, actor: manager.id });
  await pool.query(
    "INSERT INTO shop.book_shares(id,request_hash,given_on,recipient,reference,notes,actor) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [
      original.key,
      digest,
      original.givenOn,
      original.recipient,
      original.reference,
      original.notes,
      manager.id,
    ],
  );
  await expect(give(manager, input)).resolves.toEqual({
    id: original.key,
    status: "recorded",
  });
  expect((await pool.query("SELECT * FROM shop.movements")).rowCount).toBe(0);
});
it("rejects reused IDs with changed quantities, recipient, date, or staff", async () => {
  const d = command();
  await give(manager, d);
  for (const change of [
    { recipient: "Another ministry" },
    { items: [{ productId: "a", quantity: 4 }] },
    { givenOn: shiftDay(d.givenOn, -1) },
  ])
    await expect(give(manager, { ...d, ...change })).rejects.toThrow(
      "already used",
    );
  await expect(give(cashier, d)).rejects.toThrow("already used");
  expect((await stocks())[0].on_hand).toBe(7);
});
it("respects reservations and never partially records a shortage, even with backorders allowed", async () => {
  await pool.query(
    "UPDATE shop.products SET data=jsonb_set(data,'{backorder}','true')",
  );
  await pool.query("UPDATE shop.stock SET reserved=9 WHERE product_id='b'");
  const before = await stocks(),
    d = command();
  await expect(give(manager, d)).rejects.toThrow("Not enough available stock");
  expect(await stocks()).toEqual(before);
  expect((await pool.query("SELECT * FROM shop.book_shares")).rowCount).toBe(0);
  expect((await pool.query("SELECT * FROM shop.movements")).rowCount).toBe(0);
});
it("arbitrates simultaneous last-book giveaways and competing customer reservations", async () => {
  await pool.query("UPDATE shop.stock SET on_hand=1");
  const results = await Promise.allSettled([
    give(manager, command({ items: [{ productId: "a", quantity: 1 }] })),
    placeOrder({
      key: randomUUID(),
      items: [{ productId: "a", quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: { name: "Synthetic", phone: "123456" },
    }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const s = (await stocks())[0];
  expect(s.on_hand - s.reserved).toBe(0);
  const more = await Promise.allSettled([
    give(manager, command({ items: [{ productId: "b", quantity: 1 }] })),
    give(fulfillment, command({ items: [{ productId: "b", quantity: 1 }] })),
  ]);
  expect(more.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("denies reader writes and rejects digital, untracked, inactive, bundled and missing stock items", async () => {
  await expect(give(reader, command())).rejects.toThrow("Permission");
  for (const change of [
    { virtual: true },
    { managed: false },
    { active: false },
    { components: [{ productId: "b", quantity: 1 }] },
  ]) {
    await pool.query("UPDATE shop.products SET data=$1 WHERE id='a'", [
      JSON.stringify(product({ id: "a", ...change })),
    ]);
    await expect(give(manager, command())).rejects.toThrow(
      "tracked physical books",
    );
  }
  await pool.query("UPDATE shop.products SET data=$1 WHERE id='a'", [
    JSON.stringify(product({ id: "a" })),
  ]);
  await pool.query("DELETE FROM shop.stock WHERE product_id='a'");
  await expect(give(manager, command())).rejects.toThrow("Not enough");
  expect((await pool.query("SELECT * FROM shop.book_shares")).rowCount).toBe(0);
});
it("rolls back every effect if a ledger write fails after the first book", async () => {
  await pool.query(`CREATE FUNCTION shop.fail_share() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.product_id='b' THEN RAISE EXCEPTION 'Synthetic ledger failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fail_share BEFORE INSERT ON shop.movements FOR EACH ROW EXECUTE FUNCTION shop.fail_share()`);
  const d = command(),
    before = await stocks();
  try {
    await expect(give(manager, d)).rejects.toThrow("Synthetic ledger failure");
    expect(await stocks()).toEqual(before);
    for (const table of [
      "book_shares",
      "book_share_lines",
      "movements",
      "audit",
    ])
      expect((await pool.query(`SELECT * FROM shop.${table}`)).rowCount).toBe(
        0,
      );
  } finally {
    await pool.query(
      "DROP TRIGGER fail_share ON shop.movements; DROP FUNCTION shop.fail_share()",
    );
  }
  await give(manager, d);
  expect((await report()).summary.books).toBe(5);
});
it("rolls back a failed physical reversal and permits the exact retry without partial restocking", async () => {
  const d = command();
  await give(manager, d);
  const before = await stocks();
  const reversal = {
    id: d.key,
    stockReturned: true,
    reason: "Complete return",
  };
  await pool.query(`CREATE FUNCTION shop.fail_reversal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.product_id='b' AND NEW.quantity>0 THEN RAISE EXCEPTION 'Synthetic reversal failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fail_reversal BEFORE INSERT ON shop.movements FOR EACH ROW EXECUTE FUNCTION shop.fail_reversal()`);
  try {
    await expect(reverse(manager, reversal)).rejects.toThrow(
      "Synthetic reversal failure",
    );
    expect(await stocks()).toEqual(before);
    expect((await report()).summary).toEqual({
      giveaways: 1,
      books: 5,
      reversed: 0,
    });
    expect(
      (
        await pool.query("SELECT * FROM shop.movements WHERE operation_id=$1", [
          `book-share-reversal:${d.key}`,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT * FROM shop.audit WHERE action='book-share-reverse'",
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    await pool.query(
      "DROP TRIGGER fail_reversal ON shop.movements; DROP FUNCTION shop.fail_reversal()",
    );
  }
  await reverse(manager, reversal);
  expect(await stocks()).toMatchObject([{ on_hand: 10 }, { on_hand: 10 }]);
});
it("retains snapshots and safe retry after catalog changes and after a reversal", async () => {
  const d = command();
  await give(manager, d);
  await pool.query(
    "UPDATE shop.products SET sku='NEW-SKU',data=jsonb_set(data,'{title,en}','\"Renamed book\"') WHERE id='a'",
  );
  await give(manager, d);
  expect((await report()).records[0].lines[0]).toMatchObject({
    sku: "A",
    title: { en: "Book a" },
  });
  const reversal = {
    id: d.key,
    reason: "Mistaken handover; books never left",
    stockReturned: true,
  };
  await Promise.all([reverse(manager, reversal), reverse(manager, reversal)]);
  expect(await give(manager, d)).toEqual({ id: d.key, status: "reversed" });
  expect(await stocks()).toMatchObject([
    { on_hand: 10, version: 3 },
    { on_hand: 10, version: 3 },
  ]);
  expect((await report()).summary).toEqual({
    giveaways: 0,
    books: 0,
    reversed: 1,
  });
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.audit WHERE action='book-share-reverse'",
      )
    ).rowCount,
  ).toBe(1);
  await expect(
    reverse(manager, { ...reversal, reason: "Different" }),
  ).rejects.toThrow("already reversed");
});
it("requires manager authority, an explicit physical disposition and a reason for reversal", async () => {
  const d = command();
  await give(fulfillment, d);
  const reversal = { id: d.key, reason: "Returned", stockReturned: true };
  for (const a of [cashier, fulfillment, reader])
    await expect(reverse(a, reversal)).rejects.toThrow("Permission");
  await expect(
    reverse(manager, { ...reversal, stockReturned: false }),
  ).rejects.toThrow();
  await expect(
    reverse(manager, { ...reversal, reason: " " }),
  ).rejects.toThrow();
  await expect(
    reverse(manager, { ...reversal, id: randomUUID() }),
  ).rejects.toThrow("not found");
  expect((await stocks())[0].on_hand).toBe(7);
});
it("reports complete date/recipient totals and CSV beyond the visible page with role redaction", async () => {
  await pool.query("UPDATE shop.stock SET on_hand=1000");
  for (let n = 0; n < 65; n++)
    await give(
      n % 2 ? manager : cashier,
      command({
        givenOn: "2026-01-02",
        recipient: " =Synthetic Ministry",
        notes: "Private staff note",
        items: [{ productId: "a", quantity: 1 }],
      }),
    );
  await give(
    fulfillment,
    command({ givenOn: "2026-01-03", recipient: "Other organization" }),
  );
  const r = await report(manager, { from: "2026-01-02", to: "2026-01-02" });
  expect(r.records).toHaveLength(30);
  expect(r.count).toBe(65);
  expect(r.summary.books).toBe(65);
  expect(r.byBook[0].quantity).toBe(65);
  expect(r.byRecipient[0].quantity).toBe(65);
  const second = await report(manager, {
    from: "2026-01-02",
    to: "2026-01-02",
    offset: 30,
  });
  expect(new Set([...r.records, ...second.records].map((r) => r.id)).size).toBe(
    60,
  );
  expect((await report(manager, { q: "other ORGANIZATION" })).count).toBe(1);
  const output = (await bookShareReport(
    manager,
    { from: "2026-01-02", to: "2026-01-02", offset: 30 },
    true,
  )) as string;
  expect(output.split("\r\n")).toHaveLength(66);
  expect(output).toContain("'=Synthetic Ministry");
  const redacted = await report(reader);
  expect(redacted.summary.books).toBe(70);
  expect(redacted.byRecipient).toEqual([]);
  for (const field of [
    "recipient",
    "reference",
    "notes",
    "actor",
    "reversalReason",
  ])
    expect(redacted.records[0]).not.toHaveProperty(field);
  expect(await bookShareReport(reader, {}, true)).not.toContain(
    "Private staff note",
  );
  await expect(bookShareReport(reader, { q: "Synthetic" })).rejects.toThrow(
    "operational access",
  );
  const own = await report(cashier);
  expect(own.scope).toBe("own");
  expect(own.count).toBe(33);
  expect(own.records.every((r) => r.actor === cashier.id)).toBe(true);
  expect((await report(fulfillment)).count).toBe(1);
});
it("tracks reversals without disguising them as sales or discounts in exports", async () => {
  const d = command();
  await give(manager, d);
  await reverse(manager, {
    id: d.key,
    stockReturned: true,
    reason: "Returned",
  });
  expect((await report(manager, { status: "recorded" })).count).toBe(0);
  const r = await report(manager, { status: "reversed" });
  expect(r.count).toBe(1);
  expect(r.summary.books).toBe(0);
  const output = (await bookShareReport(manager, {}, true)) as string;
  expect(output).toContain('"3","3","0"');
  expect(output).toContain('"2","2","0"');
  expect((await staffOrders(manager, {})).orderSummary.count).toBe(0);
});
it("keeps new reversal explanations private through reports, CSV and stock history while retaining evidence", async () => {
  const d = command();
  const reason = "PRIVATE-DUMMY-REVERSAL-REASON";
  const reversal = { id: d.key, stockReturned: true, reason };
  await give(cashier, d);
  await reverse(manager, reversal);
  expect(
    (
      await pool.query(
        "SELECT reversal_reason,reversed_by FROM shop.book_shares WHERE id=$1",
        [d.key],
      )
    ).rows,
  ).toEqual([{ reversal_reason: reason, reversed_by: manager.id }]);
  expect(
    (
      await pool.query(
        "SELECT actor,detail FROM shop.audit WHERE action='book-share-reverse' AND target=$1",
        [d.key],
      )
    ).rows,
  ).toEqual([{ actor: manager.id, detail: reversal }]);
  expect(
    (
      await pool.query(
        "SELECT product_id,quantity,reason,operation_id FROM shop.movements WHERE operation_id=$1 ORDER BY product_id",
        [`book-share-reversal:${d.key}`],
      )
    ).rows,
  ).toEqual(
    d.items.map((item) => ({
      product_id: item.productId,
      quantity: item.quantity,
      reason: "Book Share reversal",
      operation_id: `book-share-reversal:${d.key}`,
    })),
  );
  const redacted = await report(reader);
  expect(redacted.records).toHaveLength(1);
  expect(redacted.records[0]).not.toHaveProperty("reversalReason");
  expect(JSON.stringify(redacted)).not.toContain(reason);
  expect((await report(fulfillment)).count).toBe(0);
  for (const actor of [reader, fulfillment]) {
    expect(await bookShareReport(actor, {}, true)).not.toContain(reason);
    for (const item of d.items) {
      const history = await stockMovements(actor, item.productId);
      expect(history.movements).toHaveLength(2);
      expect(history.movements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            quantity: -item.quantity,
            operation_id: `book-share:${d.key}`,
            reason: "Book Share giveaway",
          }),
          expect.objectContaining({
            quantity: item.quantity,
            operation_id: `book-share-reversal:${d.key}`,
            reason: "Book Share reversal",
          }),
        ]),
      );
      expect(JSON.stringify(history)).not.toContain(reason);
    }
  }
  for (const actor of [admin, manager, cashier]) {
    expect((await report(actor)).records[0].reversalReason).toBe(reason);
    expect(await bookShareReport(actor, {}, true)).toContain(reason);
  }
  await expect(stockMovements(cashier, "a")).rejects.toThrow("Permission");
});
it("redacts historical reversal copies in stock history without changing stored evidence or other movements", async () => {
  const d = command();
  const reason = "PRIVATE-DUMMY-HISTORICAL-REVERSAL-REASON";
  const historicalReason = `Book Share reversal: ${reason}`;
  await give(manager, d);
  await reverse(manager, { id: d.key, stockReturned: true, reason });
  // Recreate the exact pre-fix ledger copy; reading history must not rewrite it.
  await pool.query(
    "UPDATE shop.movements SET reason=$2 WHERE operation_id=$1",
    [`book-share-reversal:${d.key}`, historicalReason],
  );
  const otherOperation = `stock-note:${randomUUID()}`;
  const otherReason = "Book Share reversal: stock count reference";
  await pool.query(
    "INSERT INTO shop.movements(id,product_id,quantity,reason,operation_id,actor) VALUES($1,'a',0,$2,$3,$4)",
    [randomUUID(), otherReason, otherOperation, manager.id],
  );
  for (const actor of [reader, fulfillment]) {
    expect(JSON.stringify(await report(actor))).not.toContain(reason);
    expect(await bookShareReport(actor, {}, true)).not.toContain(reason);
    const history = await stockMovements(actor, "a");
    expect(history.movements).toHaveLength(3);
    expect(history.movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation_id: `book-share-reversal:${d.key}`,
          quantity: 3,
          reason: "Book Share reversal",
        }),
        expect.objectContaining({
          operation_id: otherOperation,
          reason: otherReason,
        }),
      ]),
    );
    expect(JSON.stringify(history)).not.toContain(reason);
  }
  for (const actor of [admin, manager]) {
    const history = await stockMovements(actor, "a");
    expect(history.movements).toContainEqual(
      expect.objectContaining({
        operation_id: `book-share-reversal:${d.key}`,
        reason: historicalReason,
      }),
    );
    expect((await report(actor)).records[0].reversalReason).toBe(reason);
    expect(await bookShareReport(actor, {}, true)).toContain(reason);
  }
  expect(
    (
      await pool.query(
        "SELECT reason FROM shop.movements WHERE operation_id=$1",
        [`book-share-reversal:${d.key}`],
      )
    ).rows,
  ).toEqual([{ reason: historicalReason }, { reason: historicalReason }]);
  await expect(stockMovements(cashier, "a")).rejects.toThrow("Permission");
});
it("rejects malformed quantities, duplicate lines, price/payment inputs and invalid dates", async () => {
  for (const quantity of [0, -1, 0.5, 1001, "2"])
    expect(
      bookShareSchema.safeParse(
        command({ items: [{ productId: "a", quantity }] }),
      ).success,
    ).toBe(false);
  for (const change of [
    { items: [] },
    {
      items: [
        { productId: "a", quantity: 1 },
        { productId: "a", quantity: 1 },
      ],
    },
    { givenOn: "2026-02-30" },
    { price: 0 },
    { payment: "confirmed" },
    { fund: "other" },
    { recipient: " " },
  ])
    expect(bookShareSchema.safeParse(command(change)).success).toBe(false);
  for (const change of [
    { from: "2026-02-30" },
    { from: "2026-02-01", to: "2026-01-01" },
    { status: "unknown" },
  ])
    expect(bookShareFiltersSchema.safeParse(change).success).toBe(false);
  await expect(
    give(manager, command({ givenOn: shiftDay(businessDay(), 1) })),
  ).rejects.toThrow("already handed over");
});
