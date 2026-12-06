import { afterAll, beforeAll, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
const { pool } = await import("../../src/server/db");
const { staffOrders, salesExport } =
  await import("../../src/server/staff-queries");
const { listCustomers } = await import("../../src/server/customers");
const { bookShareReport } = await import("../../src/server/book-share");
const { supportOverview } = await import("../../src/server/support-finance");
const manager = { id: "sorting-manager", role: "manager" as const };
const reader = { id: "sorting-reader", role: "reader" as const };
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const name of (await readdir("database"))
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${name}`, "utf8"));
  await pool.query(`INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,state,method,created_at)
    SELECT gen_random_uuid(),'SORT-'||lpad(n::text,3,'0'),n::text,n::text,n::text,'web','en',jsonb_build_object('name','Customer '||n),jsonb_build_object('total',n,'tax',0,'lines','[]'::jsonb),'confirmed','placed','cash','2026-01-01'::timestamptz+n*interval '1 day' FROM generate_series(1,61) n`);
  await pool.query(
    `INSERT INTO shop.customers(id,data) SELECT gen_random_uuid(),jsonb_build_object('name','Customer '||lpad(n::text,3,'0')) FROM generate_series(1,35) n`,
  );
  await pool.query(
    "INSERT INTO shop.products(id,sku,data) VALUES('sort-book','SORT-BOOK','{}')",
  );
  await pool.query(`INSERT INTO shop.book_shares(id,request_hash,given_on,recipient,reference,actor)
    SELECT gen_random_uuid(),n::text,'2026-01-01'::date+n,'Recipient '||lpad(n::text,3,'0'),n::text,'sorting-manager' FROM generate_series(1,35) n`);
  await pool.query(`INSERT INTO shop.book_share_lines(share_id,product_id,sku,title,quantity)
    SELECT id,'sort-book','SORT-BOOK','{"en":"Sort book"}',1 FROM shop.book_shares`);
  await pool.query(`INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
    SELECT gen_random_uuid(),n::text,'book-share',gen_random_uuid(),'sort-book','2026-01-01','book-share',1,n,jsonb_build_object('title','Book '||lpad(n::text,3,'0'),'sku','SORT-BOOK') FROM generate_series(1,61) n`);
});
afterAll(() => pool.end());
it("orders the full filtered order set before pagination, without changing totals, and exports that order", async () => {
  const first = await staffOrders(manager, { sort: "total:asc" });
  const next = await staffOrders(manager, { sort: "total:asc", offset: 50 });
  const descending = await staffOrders(manager, { sort: "total:desc" });
  expect(first.orders[0].quote.total).toBe(1);
  expect(next.orders[0].quote.total).toBe(51);
  expect(descending.orders[0].quote.total).toBe(61);
  expect(first.orderSummary).toEqual(descending.orderSummary);
  const exported = await salesExport(manager, { sort: "total:asc" });
  expect(exported.indexOf("SORT-001")).toBeLessThan(
    exported.indexOf("SORT-061"),
  );
  await expect(staffOrders(reader, { sort: "customer:asc" })).rejects.toThrow(
    "operational access",
  );
  await expect(
    staffOrders(manager, { sort: "date;drop:asc" }),
  ).rejects.toThrow();
});
it("sorts customers across pages while preserving search and status", async () => {
  const first = await listCustomers(manager, "Customer", 0, false, "name:asc");
  const next = await listCustomers(manager, "Customer", 30, false, "name:asc");
  expect(first.customers[0].data.name).toBe("Customer 001");
  expect(next.customers[0].data.name).toBe("Customer 031");
  expect(
    (await listCustomers(manager, "Customer", 0, false, "name:desc"))
      .customers[0].data.name,
  ).toBe("Customer 035");
  expect(
    (await listCustomers(manager, "Customer", 0, true, "name:asc")).total,
  ).toBe(0);
});
it("sorts Book Share before pagination and disallows sorting redacted recipient fields", async () => {
  const first = await bookShareReport(manager, { sort: "recipient:asc" });
  const next = await bookShareReport(manager, {
    sort: "recipient:asc",
    offset: 30,
  });
  if (typeof first === "string" || typeof next === "string")
    throw Error("Expected report");
  expect(first.records[0].recipient).toBe("Recipient 001");
  expect(next.records[0].recipient).toBe("Recipient 031");
  await expect(
    bookShareReport(reader, { sort: "recipient:asc" }),
  ).rejects.toThrow("operational access");
});
it("sorts support line items before paging, keeps totals and leaves stored reports unchanged", async () => {
  const first = await supportOverview(manager, {
    month: "2026-01",
    sort: "amount:asc",
  });
  const next = await supportOverview(manager, {
    month: "2026-01",
    sort: "amount:asc",
    offset: 50,
  });
  const descending = await supportOverview(manager, {
    month: "2026-01",
    sort: "amount:desc",
  });
  expect(first.entries[0].amount).toBe(1);
  expect(next.entries[0].amount).toBe(51);
  expect(descending.entries[0].amount).toBe(61);
  expect(first.totals).toEqual(descending.totals);
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.support_reports"))
      .rows[0].n,
  ).toBe(0);
});
