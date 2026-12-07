import "fake-indexeddb/auto";
import { it, expect } from "vitest";
import {
  database,
  workspaceKey,
  commitSale,
  updateCart,
  exportRecovery,
  restoreRecovery,
} from "../../src/pos/storage";
import { quoteCart } from "../../src/domain/quote";
import { cashSettlement } from "../../src/domain/money";
import { product } from "./fixtures";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import type { OfflineSale } from "../../src/domain/types";
it("commits a durable sale and clears its cart atomically; duplicate event rolls back", async () => {
  const db = await database();
  await db.put("meta", [{ productId: "book", quantity: 1 }], "cart");
  const quote = quoteCart(
    [product()],
    [{ productId: "book", quantity: 1 }],
    "en",
    "pickup",
    "pos",
  );
  const sale: OfflineSale = {
    schema: 1,
    eventId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    catalogId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    staffId: "1",
    quote,
    cash: cashSettlement(350, [{ currency: "USD", amount: 500 }]),
    customer: { name: "Guest", phone: "" },
  };
  const identity = {
    ...originalReceiptIdentity,
    legalName: "Saved legal name",
  };
  await commitSale(sale, identity, "", true);
  db.close();
  const reopen = await database();
  expect((await reopen.get("sales", sale.eventId))?.sale.quote.total).toBe(350);
  expect(await reopen.get("meta", "cart")).toEqual([]);
  await reopen.put("meta", [{ productId: "book", quantity: 3 }], "cart");
  await expect(commitSale(sale)).rejects.toThrow();
  expect(await reopen.get("meta", "cart")).toEqual([
    { productId: "book", quantity: 3 },
  ]);
  const backup = await exportRecovery();
  expect(backup.sales).toHaveLength(1);
  expect(backup.sales[0].receipt).toEqual(identity);
  expect(backup.sales[0].donationMode).toBe(true);
  expect(backup.sales[0].sale).not.toHaveProperty("donationMode");
  expect(backup.sales[0].sale).not.toHaveProperty("receipt");
  expect((await reopen.get("sales", sale.eventId))?.receipt).toEqual(identity);
  await restoreRecovery(backup);
  expect(await reopen.getAll("sales")).toHaveLength(1);
});
it("does not clear a changed cart when an older checkout finishes", async () => {
  const db = await database();
  await db.put("meta", "new-intent", "checkoutId");
  await db.put("meta", [{ productId: "book", quantity: 4 }], "cart");
  const original = (await db.getAll("sales"))[0].sale;
  await expect(
    commitSale({ ...original, eventId: crypto.randomUUID() }),
  ).rejects.toThrow("cart changed");
  expect(await db.get("meta", "cart")).toEqual([
    { productId: "book", quantity: 4 },
  ]);
  expect(await db.count("sales")).toBe(1);
  await db.delete("meta", "checkoutId");
});
it("holds and restores the whole draft atomically, with bank-intent and manager guards", async () => {
  const { holdCart, resumeCart } = await import("../../src/pos/storage");
  const db = await database();
  const items = [{ productId: "book", quantity: 2 }],
    discount = { type: "percent", amount: 1000, reason: "Approved" },
    customer = { phone: "+12025550100", organization: "Example club" };
  await db.put("meta", items, "cart");
  await db.put("meta", discount, "discount");
  await db.put("meta", customer, "customer");
  await db.put("meta", { key: "pending" }, "bankIntent");
  await expect(holdCart("A")).rejects.toThrow("pending bank");
  expect(await db.get("meta", "cart")).toEqual(items);
  expect(await db.count("held")).toBe(0);
  await db.delete("meta", "bankIntent");
  await holdCart("A");
  expect(await db.get("meta", "cart")).toEqual([]);
  expect(await db.get("meta", "discount")).toBeUndefined();
  expect(await db.get("meta", "customer")).toBeUndefined();
  const h = (await db.getAll("held"))[0];
  expect(h.discount).toEqual(discount);
  expect(h.customer).toEqual(customer);
  await expect(resumeCart(h.id, false)).rejects.toThrow("manager");
  expect(await db.count("held")).toBe(1);
  await resumeCart(h.id, true);
  expect(await db.get("meta", "cart")).toEqual(items);
  expect(await db.get("meta", "discount")).toEqual(discount);
  expect(await db.get("meta", "customer")).toEqual(customer);
  expect(await db.count("held")).toBe(0);
  await expect(resumeCart(h.id, true)).rejects.toThrow();
  expect(await db.get("meta", "cart")).toEqual(items);
});

it("requires current discount authorization after changing the till login", async () => {
  const { quoteDraft } = await import("../../src/pos/quote");
  const discount = {
      type: "percent" as const,
      amount: 1000,
      reason: "Manager approval",
    },
    items = [{ productId: "book", quantity: 1 }];
  expect(() => quoteDraft([product()], items, false, discount)).toThrow(
    "manager",
  );
  expect(quoteDraft([product()], items, true, discount).total).toBe(315);
  expect(quoteDraft([product()], items, false).total).toBe(350);
});

it("serializes rapid cart scans against durable state without losing lines or repeated quantities", async () => {
  const initial = await database();
  await initial.put("meta", [], "cart");
  await initial.delete("meta", "bankIntent");
  const changes = Array.from({ length: 8 }, (_, i) =>
    updateCart((cart) => [...cart, { productId: "rapid-" + i, quantity: 1 }]),
  );
  await Promise.all(changes);
  await Promise.all(
    Array.from({ length: 5 }, () =>
      updateCart((cart) =>
        cart.map((line) =>
          line.productId === "rapid-0"
            ? { ...line, quantity: line.quantity + 1 }
            : line,
        ),
      ),
    ),
  );
  const db = await database();
  const cart = await db.get("meta", "cart");
  expect(cart).toHaveLength(8);
  expect(cart.find((line: any) => line.productId === "rapid-0").quantity).toBe(
    6,
  );
});
it("keeps cart and checkout identity intact when a cart change is locked or throws", async () => {
  const db = await database(),
    cart = [{ productId: "retained", quantity: 2 }];
  await db.put("meta", cart, "cart");
  await db.put("meta", "retained-intent", "checkoutId");
  await db.put("meta", { orderId: "pending" }, "bankIntent");
  await expect(updateCart(() => [])).rejects.toThrow(
    "bank checkout is pending",
  );
  await db.delete("meta", "bankIntent");
  await expect(
    updateCart(() => {
      throw Error("failed mutation");
    }),
  ).rejects.toThrow("failed mutation");
  expect(await db.get("meta", "cart")).toEqual(cart);
  expect(await db.get("meta", "checkoutId")).toBe("retained-intent");
});

it("keeps concurrent tab carts, customers, discounts and bank intents separate while sharing durable receipts", async () => {
  const {
    workspaceKey: key,
    initializeWorkspace,
    holdCart,
    resumeCart,
  } = await import("../../src/pos/storage");
  const db = await database();
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  await db.clear("meta");
  await db.clear("held");
  await db.put("meta", [{ productId: "legacy", quantity: 2 }], "cart");
  await db.put("meta", { name: "Original", phone: "123" }, "customer");
  await db.put(
    "meta",
    { id: "catalog", policy: { staffId: "manager" } },
    "catalog",
  );
  await Promise.all([initializeWorkspace(a), initializeWorkspace(b)]);
  expect(await db.get("meta", key("cart", a))).toEqual([
    { productId: "legacy", quantity: 2 },
  ]);
  expect(await db.get("meta", key("cart", b))).toBeUndefined();
  expect(await db.get("meta", "cart")).toBeUndefined();
  await Promise.all([
    updateCart(() => [{ productId: "book", quantity: 1 }], a),
    updateCart(() => [{ productId: "book", quantity: 3 }], b),
  ]);
  await db.put(
    "meta",
    { type: "percent", amount: 1000, reason: "Approved" },
    key("discount", a),
  );
  await holdCart("A's cart", a);
  const held = (await db.getAll("held"))[0];
  await expect(resumeCart(held.id, true, b)).rejects.toThrow("current cart");
  await resumeCart(held.id, true, a);
  await db.put("meta", { key: "uncertain-bank" }, key("bankIntent", b));
  await expect(updateCart(() => [], b)).rejects.toThrow(
    "bank checkout is pending",
  );
  await updateCart((cart) => cart.map((line) => ({ ...line, quantity: 2 })), a);
  const saved = (await db.getAll("sales"))[0].sale;
  const event = {
    ...saved,
    eventId: await db.get("meta", key("checkoutId", a)),
  };
  await commitSale(event, undefined, a);
  expect(await db.get("meta", key("cart", a))).toEqual([]);
  expect(await db.get("meta", key("customer", a))).toBeUndefined();
  expect(await db.get("meta", key("cart", b))).toEqual([
    { productId: "book", quantity: 3 },
  ]);
  expect(await db.get("meta", key("bankIntent", b))).toEqual({
    key: "uncertain-bank",
  });
  db.close();
  const reopened = await database();
  expect((await reopened.get("sales", event.eventId))?.acknowledged).toBe(
    false,
  );
  expect(await reopened.get("meta", key("cart", b))).toEqual([
    { productId: "book", quantity: 3 },
  ]);
  // Export retains every tab, not just the tab requesting recovery.
  const backup = await exportRecovery();
  expect(backup.meta.some(([k]) => k === key("cart", b))).toBe(true);
});

it("does not let another tab's failed sync retry undo an acknowledged sale", async () => {
  const { recordSyncResult } = await import("../../src/pos/storage");
  const db = await database();
  const row = (await db.getAll("sales"))[0];
  const result = {
    eventId: row.sale.eventId,
    acknowledged: true,
    orderId: "durable-server-order",
  };
  await recordSyncResult(result);
  await recordSyncResult({
    eventId: row.sale.eventId,
    acknowledged: false,
    error: "Another tab lost authentication",
  });
  const saved = await db.get("sales", row.sale.eventId);
  expect(saved?.acknowledged).toBe(true);
  expect(saved?.result).toEqual(result);
  expect(saved?.error).toBeUndefined();
});

it("publishes a prepared authorization atomically, retaining earlier data if storage fails", async () => {
  const { savePreparation, workspaceKey } =
    await import("../../src/pos/storage");
  const { vi } = await import("vitest");
  const db = await database();
  const workspace = "pwa-prepare-test";
  const original = { id: "old-catalog", deviceId: "old-device" };
  await savePreparation(workspace, original, { id: "old-session" });
  await db.put(
    "meta",
    [{ productId: "book", quantity: 2 }],
    workspaceKey("cart", workspace),
  );
  const beforeSales = await db.getAll("sales");
  const nativePut = IDBObjectStore.prototype.put;
  const spy = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      value: any,
      key?: IDBValidKey,
    ) {
      if (key === "catalog")
        throw new DOMException("Full", "QuotaExceededError");
      return nativePut.call(this, value, key);
    });
  try {
    await expect(
      savePreparation(workspace, { id: "new", deviceId: "new-device" }, null),
    ).rejects.toThrow("Full");
  } finally {
    spy.mockRestore();
  }
  expect(await db.get("meta", workspaceKey("catalog", workspace))).toEqual(
    original,
  );
  expect(await db.get("meta", "catalog")).toEqual(original);
  expect(await db.get("meta", workspaceKey("session", workspace))).toEqual({
    id: "old-session",
  });
  expect(await db.get("meta", workspaceKey("cart", workspace))).toEqual([
    { productId: "book", quantity: 2 },
  ]);
  expect(await db.getAll("sales")).toEqual(beforeSales);
  await savePreparation(workspace, { id: "new", deviceId: "new-device" }, null);
  expect(await db.get("meta", "session")).toBeUndefined();
  expect(await db.get("meta", workspaceKey("deviceId", workspace))).toBe(
    "new-device",
  );
});

it("flushes reload inputs without changing the cart, pending bank identity or saved sales", async () => {
  const { saveForReload } = await import("../../src/pos/storage");
  const db = await database();
  const workspace = "reload-draft";
  const cart = [{ productId: "book", quantity: 1 }];
  await db.put("meta", cart, workspaceKey("cart", workspace));
  await db.put("meta", "same-checkout", workspaceKey("checkoutId", workspace));
  await db.put(
    "meta",
    { key: "bank-event" },
    workspaceKey("bankIntent", workspace),
  );
  const before = await db.getAll("sales");
  await saveForReload(workspace, { usd: "5", khr: "4200", change: "KHR" });
  expect(await db.get("meta", workspaceKey("reloadDraft", workspace))).toEqual({
    checkoutId: "same-checkout",
    usd: "5",
    khr: "4200",
    change: "KHR",
  });
  expect(await db.get("meta", workspaceKey("cart", workspace))).toEqual(cart);
  expect(await db.get("meta", workspaceKey("checkoutId", workspace))).toBe(
    "same-checkout",
  );
  expect(await db.get("meta", workspaceKey("bankIntent", workspace))).toEqual({
    key: "bank-event",
  });
  expect(await db.getAll("sales")).toEqual(before);
});
