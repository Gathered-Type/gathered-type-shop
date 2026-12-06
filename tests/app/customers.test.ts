import { beforeAll, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import {
  contactIdentity,
  normalizedPhone,
  customerProfileSchema,
} from "../../src/domain/customers";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Customer tests require *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "customer-test-only-secret-long-enough";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const { pool, transaction } = await import("../../src/server/db");
const mod = await import("../../src/server/customers");
const commerce = await import("../../src/server/commerce");
const manager = { id: "manager", role: "manager" as const },
  cashier = { id: "cashier", role: "cashier" as const };
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
  await pool.query(
    "INSERT INTO shop.products(id,sku,data) VALUES('book','BOOK-1',$1)",
    [JSON.stringify(product())],
  );
  await pool.query("INSERT INTO shop.stock VALUES('book',100,0,1)");
});
afterAll(() => pool.end());
const contact = {
  name: "Test customer",
  phone: "+12025550100",
  email: "person@example.test",
  organization: "Church",
};
const order = (customer = contact) =>
  commerce.placeOrder({
    items: [{ productId: "book", quantity: 1 }],
    locale: "en",
    method: "pickup",
    payment: "person",
    customer,
    key: randomUUID(),
  });
it("normalizes configured contact forms but never matches a name alone or shared family number", () => {
  expect(normalizedPhone("+១ ២០២ ៥៥៥ ០១០០")).toBe("12025550100");
  expect(normalizedPhone("+1 202-555-0100")).toBe("12025550100");
  expect(contactIdentity({ name: "Name", phone: "In store" })).toBeNull();
  expect(contactIdentity(contact)).not.toBe(
    contactIdentity({ ...contact, name: "Another person" }),
  );
});
it("concurrent orders reuse an exact contact and keep separate family members", async () => {
  const orders = await Promise.all([order(), order()]);
  expect(orders[0].order.customer_id).toBe(orders[1].order.customer_id);
  expect(
    (await order({ ...contact, name: "Other family member" })).order
      .customer_id,
  ).not.toBe(orders[0].order.customer_id);
});
it("staff edits never overwrite receipt snapshots and public checkout never overwrites curated details", async () => {
  const first = await order();
  const id = first.order.customer_id!;
  const profile = (await mod.customerDetail(manager, id)).customer;
  const data = {
    ...profile.data,
    address: "Curated address",
    staffNotes: "Private internal note",
  };
  await mod.saveCustomer(manager, {
    id,
    version: profile.version,
    data,
    archived: false,
  });
  await order();
  const current = await mod.customerDetail(manager, id);
  expect(current.customer.data.address).toBe("Curated address");
  expect(
    current.orders.find((o) => o.id === first.order.id)?.customer.address,
  ).toBeUndefined();
  expect(current.customer.data.staffNotes).toBe("Private internal note");
  const lookup = await mod.lookupCustomers(cashier, "+1 202-555-0100");
  expect(lookup.customers.find((c) => c.id === id)).not.toHaveProperty(
    "staffNotes",
  );
  expect(lookup.customers.find((c) => c.id === id)).not.toHaveProperty("data");
});
it("profile writes are idempotent, version checked, audited and manager-only", async () => {
  const id = randomUUID(),
    data = customerProfileSchema.parse({ name: "Manual", phone: "+12025550105" });
  const create = { id, version: 0, data, archived: false };
  const a = await mod.saveCustomer(manager, create);
  const retry = await mod.saveCustomer(manager, create);
  expect(retry.customer.version).toBe(1);
  const edit = {
    ...create,
    version: a.customer.version,
    data: { ...data, organization: "Changed" },
  };
  const changed = await mod.saveCustomer(manager, edit);
  expect((await mod.saveCustomer(manager, edit)).customer.version).toBe(
    changed.customer.version,
  );
  await expect(
    mod.saveCustomer(manager, {
      ...edit,
      data: { ...data, organization: "Stale" },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(mod.saveCustomer(cashier, create)).rejects.toMatchObject({
    status: 403,
  });
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM shop.audit WHERE target=$1",
        [id],
      )
    ).rows[0].n,
  ).toBe(2);
});
it("archive keeps history and lookup omits archived profiles", async () => {
  const placed = await order({ ...contact, name: "Archived person" }),
    id = placed.order.customer_id!;
  const p = (await mod.customerDetail(manager, id)).customer;
  await mod.saveCustomer(manager, {
    id,
    version: p.version,
    data: p.data,
    archived: true,
  });
  expect(
    (await mod.lookupCustomers(cashier, "Archived person")).customers,
  ).toHaveLength(0);
  expect((await mod.customerDetail(manager, id)).orders).toHaveLength(1);
});
it("anonymous guests create no profile and customer IDs cannot be injected into public order operations", async () => {
  const guest = await order({
    name: "Guest",
    phone: "In store",
    email: "",
    organization: "",
  });
  expect(guest.order.customer_id).toBeNull();
  await expect(
    commerce.placeOrder({
      items: [{ productId: "book", quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: contact,
      key: randomUUID(),
      customerId: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(mod.listCustomers(cashier)).rejects.toMatchObject({
    status: 403,
  });
});
it("stale offline selection falls back to contact matching and legacy malformed contact cannot drop a cash sale", async () => {
  const id = await transaction((db) =>
    mod.resolveOrderCustomer(
      db,
      { ...contact, name: "Offline" },
      "en",
      randomUUID(),
    ),
  );
  expect(id).toBeTruthy();
  const invalid = await transaction((db) =>
    mod.resolveOrderCustomer(
      db,
      { name: "Guest", phone: "", email: "invalid" },
      "en",
    ),
  );
  expect(invalid).toBeNull();
});
it("customer totals include partial refunds, exclude unpaid orders and search equivalent phone forms", async () => {
  const placed = await order({ ...contact, name: "Totals customer" });
  const id = placed.order.customer_id!;
  await pool.query(
    "UPDATE shop.orders SET payment='partially-refunded',refunded=100 WHERE id=$1",
    [placed.order.id],
  );
  const detail = await mod.customerDetail(manager, id);
  expect(detail.customer.paidTotal).toBe(placed.order.quote.total - 100);
  const unpaid = await order({ ...contact, name: "Totals customer" });
  expect((await mod.customerDetail(manager, id)).customer.paidTotal).toBe(
    placed.order.quote.total - 100,
  );
  expect(
    (await mod.listCustomers(manager, "+1 202-555-0100")).customers.some(
      (p) => p.id === id,
    ),
  ).toBe(true);
  await pool.query(
    "UPDATE shop.orders SET reporting_excluded=true WHERE id=$1",
    [placed.order.id],
  );
  expect((await mod.customerDetail(manager, id)).customer.paidTotal).toBe(0);
  expect((await mod.customerDetail(manager, id)).customer.orderCount).toBe(2);
});
it("concurrent profile retries create one audited profile", async () => {
  const input = {
    id: randomUUID(),
    version: 0,
    data: customerProfileSchema.parse({
      name: "Concurrent customer",
      phone: "+12025550108",
    }),
    archived: false,
  };
  const [a, b] = await Promise.all([
    mod.saveCustomer(manager, input),
    mod.saveCustomer(manager, input),
  ]);
  expect(a.customer.id).toBe(b.customer.id);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM shop.audit WHERE target=$1",
        [input.id],
      )
    ).rows[0].n,
  ).toBe(1);
});
it("history retains sponsorship state while omitting its private snapshot", async () => {
  const placed = await order({ ...contact, name: "Sponsored history" });
  await pool.query("UPDATE shop.orders SET sponsorship=$2 WHERE id=$1", [
    placed.order.id,
    JSON.stringify({
      status: "pending",
      snapshot: [{ private: "catalog" }],
      items: [],
      reviewHash: "secret",
      reviewedBy: "staff",
    }),
  ]);
  const history = await mod.customerDetail(manager, placed.order.customer_id!);
  expect(history.orders[0].sponsorship).toEqual({ status: "pending" });
});
