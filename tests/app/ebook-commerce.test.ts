import { beforeAll, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import { withEbookPricing } from "../../src/domain/book-authoring";
import { quoteCart } from "../../src/domain/quote";
import { cashSettlement } from "../../src/domain/money";
import type { Actor, OfflineSale } from "../../src/domain/types";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "ebook-tests-local-secret-not-for-deployment";
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
const mod = await import("../../src/server/commerce");
const { pool } = await import("../../src/server/db");
const manager: Actor = { id: "ebook-manager", role: "manager" };
const cashier: Actor = { id: "ebook-cashier", role: "cashier" };
const pdf = {
  id: "pdf",
  url: "/media/full.pdf",
  format: "pdf" as const,
  language: "en" as const,
  kind: "full" as const,
  shops: ["en" as const],
};
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const file of (await readdir("database"))
    .filter((f) => /^\d{3}-.*\.sql$/.test(f))
    .sort())
    await pool.query(await readFile(`database/${file}`, "utf8"));
});
afterAll(async () => {
  await pool.end();
});
it("enforces eBook publication, permissions, compatibility and once-only recovery of older offline sales", async () => {
  const p = product({
    id: randomUUID(),
    sku: `EBOOK-${randomUUID()}`,
    bookLanguage: "en",
    visible: ["en"],
    resources: [pdf],
  });
  const free = withEbookPricing({ ...p, ebookOnly: true });
  await expect(
    mod.staffOperation(cashier, "product", { product: free }),
  ).rejects.toThrow();
  await expect(
    mod.staffOperation(manager, "product", {
      product: { ...free, resources: [] },
    }),
  ).rejects.toThrow("full-book PDF");
  await expect(
    mod.staffOperation(manager, "product", {
      product: free,
      initialStock: 2,
      stockReason: "Invalid digital stock",
    }),
  ).rejects.toThrow("Opening stock");
  expect(
    (await pool.query("SELECT id FROM shop.products WHERE id=$1", [p.id]))
      .rowCount,
  ).toBe(0);
  await mod.staffOperation(manager, "product", {
    product: p,
    initialStock: 2,
    stockReason: "Test physical opening",
  });
  const deviceId = await mod.enroll(cashier, "eBook transition till");
  const oldCatalog = await mod.posCatalog(cashier, deviceId);
  const sessionId = randomUUID();
  await mod.staffOperation(cashier, "session-open", {
    id: sessionId,
    deviceId,
    opening: { USD: 0, KHR: 0 },
  });
  const quote = quoteCart(
    oldCatalog.products,
    [{ productId: p.id, quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  const sale: OfflineSale = {
    schema: 1,
    eventId: randomUUID(),
    deviceId,
    catalogId: oldCatalog.id,
    sessionId,
    occurredAt: new Date().toISOString(),
    staffId: cashier.id,
    quote,
    cash: cashSettlement(
      quote.total,
      [{ currency: "USD", amount: 500 }],
      oldCatalog.policy.rate,
      "USD",
    ),
    customer: { name: "Test guest", phone: "" },
  };
  const saved = () =>
    mod.catalog().then((all) => all.find((x) => x.id === p.id)!);
  const parent = product({
    id: randomUUID(),
    sku: `PARENT-${randomUUID()}`,
    barcodes: [],
    bookLanguage: "en",
    visible: ["en"],
    slug: { en: "physical-parent-bundle" },
    components: [{ productId: p.id, quantity: 1 }],
  });
  await mod.staffOperation(manager, "product", { product: parent });
  await expect(
    mod.staffOperation(manager, "product", {
      product: withEbookPricing({ ...(await saved()), ebookOnly: true }),
    }),
  ).rejects.toThrow("published physical bundles");
  const savedParent = (await mod.catalog()).find((x) => x.id === parent.id)!;
  await mod.staffOperation(manager, "product", {
    product: { ...savedParent, active: false },
  });
  await mod.staffOperation(manager, "product", {
    product: withEbookPricing({ ...(await saved()), ebookOnly: true }),
  });
  const current = await saved();
  expect(mod.publicProduct(current).ebookOnly).toBe(true);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [p.id],
      )
    ).rows[0],
  ).toEqual({ on_hand: 2, reserved: 0 });
  for (const channel of ["web", "pos"] as const)
    await expect(
      mod.makeQuote(
        [{ productId: p.id, quantity: 1 }],
        "en",
        "pickup",
        undefined,
        channel,
      ),
    ).rejects.toThrow("eBook only");
  await expect(
    mod.placeOrder({
      items: [{ productId: p.id, quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      key: randomUUID(),
      customer: { name: "Test", phone: "+12025550100" },
    }),
  ).rejects.toThrow("eBook only");
  await expect(
    mod.staffOperation(manager, "stock", {
      productId: p.id,
      key: randomUUID(),
      quantity: 1,
      reason: "Invalid digital receipt",
    }),
  ).rejects.toThrow("tracked individual book");
  const bundle = product({
    id: randomUUID(),
    sku: `SET-${randomUUID()}`,
    bookLanguage: "en",
    visible: ["en"],
    slug: { en: "ebook-test-bundle" },
    barcodes: [],
    components: [{ productId: p.id, quantity: 1 }],
  });
  await expect(
    mod.staffOperation(manager, "product", { product: bundle }),
  ).rejects.toThrow("component unavailable");
  // An older editor must not erase the format or file list by omission.
  const oldEditor = { ...current };
  delete oldEditor.ebookOnly;
  delete oldEditor.resources;
  await mod.staffOperation(manager, "product", { product: oldEditor });
  expect(await saved()).toMatchObject({ ebookOnly: true, resources: [pdf] });
  const fresh = await mod.posCatalog(cashier, deviceId);
  await expect(
    mod.importOfflineSale(
      { ...sale, eventId: randomUUID(), catalogId: fresh.id },
      cashier,
    ),
  ).rejects.toThrow("eBook only");
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.orders")).rows[0].n,
  ).toBe(0);
  const result = await mod.importOfflineSale(sale, cashier);
  expect(await mod.importOfflineSale(sale, cashier)).toEqual(result);
  expect(
    (
      await pool.query("SELECT quote FROM shop.orders WHERE id=$1", [
        result.orderId,
      ])
    ).rows[0].quote.total,
  ).toBe(quote.total);
  expect(
    (
      await pool.query(
        "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1",
        [p.id],
      )
    ).rows[0],
  ).toEqual({ on_hand: 1, reserved: 0 });
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.movements WHERE operation_id=$1",
        [`sale:${result.orderId}`],
      )
    ).rows[0].n,
  ).toBe(1);
  // Clearing the explicit flag restores the ordinary physical-book path.
  await mod.staffOperation(manager, "product", {
    product: { ...(await saved()), ebookOnly: false },
  });
  expect(
    (await mod.makeQuote([{ productId: p.id, quantity: 1 }], "en", "pickup"))
      .total,
  ).toBe(0);
});
