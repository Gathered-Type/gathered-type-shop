import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { businessDay } from "../../src/domain/analytics";
import { formatMoney, MAX_MONEY_MINOR } from "../../src/domain/money";
import type { Actor } from "../../src/domain/types";
import { product } from "./fixtures";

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
process.env.PAYLOAD_SECRET = "reseller-money-test-only-not-a-runtime-secret";

const { pool } = await import("../../src/server/db");
const r = await import("../../src/server/resellers");
const manager: Actor = { id: "reseller-money-manager", role: "manager" };
const today = businessDay();
const max = Number.MAX_SAFE_INTEGER;
const create = (nameEn: string) =>
  r.createReseller(manager, {
    key: randomUUID(),
    nameEn,
    taxMode: "none",
    discountBps: 0,
  });

let legacyAccount: string;
let legacyHoldings: string;
let legacyDelivery: string;
const productId = "reseller-money-book";

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  const files = (await readdir("database"))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const legacy = files.filter((name) => name < "024-");
  for (const name of legacy)
    await pool.query(await readFile(`database/${name}`, "utf8"));

  const book = product({ id: productId, sku: "MONEY-BOOK", price: 1 });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
  await pool.query("INSERT INTO shop.stock(product_id,on_hand) VALUES($1,10)", [
    book.id,
  ]);
  legacyAccount = (await create("Legacy account")).id;
  legacyHoldings = (await create("Legacy holdings")).id;

  const oldLimit = 200_000_000_000_000n;
  const nearLimit = BigInt(max - MAX_MONEY_MINOR);
  const terminalAmount = nearLimit - 45n * oldLimit;
  await pool.query(
    `WITH records AS (
       INSERT INTO shop.reseller_records(id,reseller_id,kind,reference,effective_on,notes,actor)
       SELECT gen_random_uuid(),$1,'payment','legacy-payment-'||g,$2,'','fixture'
       FROM generate_series(1,46) AS g
       RETURNING id,reseller_id,reference
     )
     INSERT INTO shop.reseller_payments(id,reseller_id,amount,method,bank_reference,payer)
     SELECT id,reseller_id,CASE WHEN reference='legacy-payment-46' THEN $3::bigint ELSE $4::bigint END,
       'cash','',''
     FROM records`,
    [legacyAccount, today, terminalAmount.toString(), oldLimit.toString()],
  );

  // Exact holding value at MAX_SAFE_INTEGER, from delivery rows legal before the new cap.
  const {
    rows: [first],
  } = await pool.query<{ id: string }>(
    `WITH lots AS (
       SELECT gen_random_uuid() AS id,g,5000 AS qty,100000000 AS unit FROM generate_series(1,18014) AS g
       UNION ALL SELECT gen_random_uuid(),18015,1992,100000000
       UNION ALL SELECT gen_random_uuid(),18016,1,54740991
     ), records AS (
       INSERT INTO shop.reseller_records(id,reseller_id,kind,reference,effective_on,notes,actor)
       SELECT id,$1,'delivery','legacy-delivery-'||g,$2,'','fixture' FROM lots
       RETURNING id,reseller_id
     ), deliveries AS (
       INSERT INTO shop.reseller_deliveries(id,reseller_id,kind,recipient,retail_total,net_total,tax_mode,tax_rate_bps,tax_version,tax,total,contents_digest)
       SELECT id,reseller_id,'opening','{}',qty::bigint*unit,qty::bigint*unit,'none',0,'fixture',0,qty::bigint*unit,repeat('a',64)
       FROM records JOIN lots USING (id)
       RETURNING id,reseller_id
     ), lines AS (
       INSERT INTO shop.reseller_delivery_lines(id,delivery_id,reseller_id,product_id,sku,title,barcodes,components,line_no,quantity,remaining,retail_unit,discount_bps,net_unit)
       SELECT gen_random_uuid(),id,reseller_id,$3,'MONEY-BOOK','{"en":"Money Book"}','[]','[]',1,qty,qty,unit,0,unit
       FROM deliveries JOIN lots USING(id)
       RETURNING delivery_id
     )
     SELECT delivery_id AS id FROM lines JOIN lots ON lots.id=lines.delivery_id WHERE g=1`,
    [legacyHoldings, today, productId],
  );
  legacyDelivery = first.id;
  for (const name of files.filter((name) => !legacy.includes(name)))
    await pool.query(await readFile(`database/${name}`, "utf8"));
});

afterAll(async () => pool.end());

const open = (resellerId: string, retailUnit: number, quantity = 1) => ({
  key: randomUUID(),
  resellerId,
  kind: "opening",
  deliveredOn: today,
  items: [{ productId, quantity, retailUnit }],
});
const pay = (resellerId: string, amount: number) => ({
  key: randomUUID(),
  resellerId,
  amount,
  method: "cash",
  receivedOn: today,
});
const conflict = {
  status: 409,
  message: "Reseller balance or totals exceed the supported limit",
};

it("keeps legacy financial rows and rejects concurrent account overflow at the exact safe integer limit", async () => {
  const commands = [
    pay(legacyAccount, MAX_MONEY_MINOR),
    pay(legacyAccount, MAX_MONEY_MINOR),
  ];
  const results = await Promise.allSettled(
    commands.map((input) => r.recordResellerPayment(manager, input)),
  );
  const rejected = results.filter((result) => result.status === "rejected");
  expect(rejected).toMatchObject([{ reason: conflict }]);
  const { account } = await r.resellerDetail(manager, legacyAccount);
  expect(account.balance).toBe(-max);
  expect(account.entries.at(-1)?.runningBalance).toBe(-max);
  expect(account.entries).toHaveLength(47);
  const overview = await r.resellerOverview(manager);
  expect(
    overview.resellers.find(({ id }) => id === legacyAccount)?.balance,
  ).toBe(-max);
  await expect(
    pool.query(
      "UPDATE shop.reseller_payments SET amount=100000001 WHERE id=ANY($1::uuid[])",
      [commands.map(({ key }) => key)],
    ),
  ).rejects.toMatchObject({
    code: "23514",
    constraint: "reseller_payments_money_limit",
  });
});

it("bounds holdings writes and voids while leaving legacy delivery acknowledgements available", async () => {
  await expect(
    r.recordResellerDelivery(manager, open(legacyHoldings, 1)),
  ).rejects.toMatchObject(conflict);
  await expect(
    r.acknowledgeResellerDelivery(manager, {
      key: randomUUID(),
      resellerId: legacyHoldings,
      id: legacyDelivery,
      contentsDigest: "a".repeat(64),
      method: "waived",
      signerName: "Legacy signer",
      reason: "Synthetic acknowledgement",
    }),
  ).resolves.toMatchObject({ id: legacyDelivery });

  // The one-copy write-off frees a 100,000,000-cent holding slot.
  const writeOff = await r.recordResellerAdjustment(manager, {
    key: randomUUID(),
    resellerId: legacyHoldings,
    kind: "write-off",
    adjustedOn: today,
    reason: "Synthetic write-off",
    items: [{ productId, quantity: 1 }],
  });
  await r.recordResellerDelivery(
    manager,
    open(legacyHoldings, MAX_MONEY_MINOR),
  );
  await expect(
    r.voidResellerAdjustment(manager, {
      key: randomUUID(),
      resellerId: legacyHoldings,
      id: writeOff.id,
      reason: "Synthetic void",
    }),
  ).rejects.toMatchObject(conflict);
  const overview = await r.resellerOverview(manager);
  expect(
    overview.resellers.find(({ id }) => id === legacyHoldings),
  ).toMatchObject({
    retailValue: max,
    netValue: max,
  });
});

it("keeps the exact displayed cent around the safe-integer limit", () => {
  expect(formatMoney(max - 1)).toBe("$90071992547409.90");
  expect(formatMoney(-(max - 1))).toBe("$-90071992547409.90");
});

it("checks added tax against the record cap before consuming legacy held copies", async () => {
  await pool.query(
    `INSERT INTO shop.settings(key,data) VALUES('tax','{"mode":"included","rateBps":1000}')
     ON CONFLICT(key) DO UPDATE SET data=EXCLUDED.data`,
  );
  await pool.query("UPDATE shop.resellers SET tax_mode='added' WHERE id=$1", [
    legacyHoldings,
  ]);
  try {
    await expect(
      r.recordResellerSalesReport(manager, {
        key: randomUUID(),
        resellerId: legacyHoldings,
        periodStart: today,
        periodEnd: today,
        items: [{ productId, quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: "A reseller record cannot exceed USD 1,000,000.00",
    });
  } finally {
    await pool.query("DELETE FROM shop.settings WHERE key='tax'");
    await pool.query("UPDATE shop.resellers SET tax_mode='none' WHERE id=$1", [
      legacyHoldings,
    ]);
  }
});

it("caps payments, adjustment amounts, unit prices, evidence and derived record totals at 100 million cents", async () => {
  const { id } = await create("New account");
  const above = MAX_MONEY_MINOR + 1;
  const adjustment = {
    key: randomUUID(),
    resellerId: id,
    kind: "credit",
    adjustedOn: today,
    amount: above,
    reason: "Synthetic correction",
  };
  const report = {
    key: randomUUID(),
    resellerId: id,
    periodStart: today,
    periodEnd: today,
    items: [{ productId, quantity: 2 }],
  };
  const invalid = { name: "ZodError" };
  await expect(
    r.recordResellerPayment(manager, pay(id, above)),
  ).rejects.toMatchObject(invalid);
  await expect(
    r.recordResellerAdjustment(manager, adjustment),
  ).rejects.toMatchObject(invalid);
  await expect(
    r.recordResellerDelivery(manager, open(id, above)),
  ).rejects.toMatchObject(invalid);
  for (const fields of [
    { printedTotal: above },
    { items: [{ ...report.items[0], printedUnit: above }] },
    { items: [{ ...report.items[0], printedAmount: above }] },
  ])
    await expect(
      r.recordResellerSalesReport(manager, { ...report, ...fields }),
    ).rejects.toMatchObject(invalid);

  const oversized = {
    status: 409,
    message: "A reseller record cannot exceed USD 1,000,000.00",
  };
  await expect(
    r.recordResellerDelivery(manager, open(id, MAX_MONEY_MINOR, 2)),
  ).rejects.toMatchObject(oversized);
  await r.recordResellerDelivery(manager, open(id, MAX_MONEY_MINOR));
  await r.recordResellerDelivery(manager, open(id, MAX_MONEY_MINOR));
  await expect(
    r.recordResellerSalesReport(manager, report),
  ).rejects.toMatchObject(oversized);
  await expect(
    r.recordResellerAdjustment(manager, {
      key: randomUUID(),
      resellerId: id,
      kind: "charge",
      adjustedOn: today,
      items: report.items,
      reason: "Synthetic missing copies",
    }),
  ).rejects.toMatchObject(oversized);
  expect((await r.resellerDetail(manager, id)).holdings[0].held).toBe(2);
});
