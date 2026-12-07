import brand from "@/domain/brand.json";
import { openDB, type DBSchema } from "idb";
import type { OfflineSale, CartItem } from "../domain/types";
import type { ReceiptIdentity } from "../domain/receipts";
interface PosDB extends DBSchema {
  meta: { key: string; value: any };
  sales: {
    key: string;
    value: {
      sale: OfflineSale;
      receipt?: ReceiptIdentity;
      donationMode?: boolean;
      acknowledged: boolean;
      result?: any;
      error?: string;
    };
  };
  held: {
    key: string;
    value: {
      id: string;
      name: string;
      items: CartItem[];
      discount?: OfflineSale["discount"];
      customer?: {
        phone: string;
        organization: string;
        name?: string;
        email?: string;
        profileId?: string;
      };
    };
  };
}
export const database = () =>
  openDB<PosDB>(`${brand.site.namespace}-pos`, 1, {
    upgrade(db) {
      db.createObjectStore("meta");
      db.createObjectStore("sales", { keyPath: "sale.eventId" });
      db.createObjectStore("held", { keyPath: "id" });
    },
  });
export const workspaceKey = (key: string, workspace = "") =>
  workspace ? `workspace:${workspace}:${key}` : key;

// Publish readiness only after the complete authorization is durably committed.
// A failed refresh leaves the previous catalog and every cart/receipt untouched.
export async function savePreparation(
  workspace: string,
  snapshot: any,
  session: any,
) {
  const db = await database();
  const tx = db.transaction("meta", "readwrite", { durability: "strict" });
  try {
    for (const prefix of [workspace, ""]) {
      await tx.store.put(snapshot, workspaceKey("catalog", prefix));
      await tx.store.put(snapshot.deviceId, workspaceKey("deviceId", prefix));
      if (session) await tx.store.put(session, workspaceKey("session", prefix));
      else await tx.store.delete(workspaceKey("session", prefix));
    }
    await tx.done;
  } catch (error) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw error;
  }
}

// Move the old single cart once; a second tab must never copy the same sale.
export async function initializeWorkspace(workspace: string) {
  const db = await database();
  const tx = db.transaction("meta", "readwrite", { durability: "strict" });
  const key = (name: string) => workspaceKey(name, workspace);
  if (!(await tx.store.get(key("initialized")))) {
    for (const name of ["catalog", "deviceId", "session"])
      if (await tx.store.get(name))
        await tx.store.put(await tx.store.get(name), key(name));
    for (const name of [
      "cart",
      "customer",
      "discount",
      "checkoutId",
      "bankIntent",
      "pendingBank",
    ]) {
      const value = await tx.store.get(name);
      if (value !== undefined) {
        await tx.store.put(value, key(name));
        await tx.store.delete(name);
      }
    }
    await tx.store.put(true, key("initialized"));
  }
  await tx.done;
}

export async function updateCart(
  change: (cart: CartItem[]) => CartItem[],
  workspace = "",
) {
  const key = (name: string) => workspaceKey(name, workspace);
  const db = await database();
  const tx = db.transaction("meta", "readwrite", { durability: "strict" });
  try {
    if (await tx.store.get(key("bankIntent")))
      throw Error(
        "A bank checkout is pending. Reconnect and retry it before changing the cart.",
      );
    const next = change((await tx.store.get(key("cart"))) || []);
    await tx.store.put(next, key("cart"));
    await tx.store.put(crypto.randomUUID(), key("checkoutId"));
    await tx.done;
    return next;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}
export async function commitSale(
  sale: OfflineSale,
  receipt?: ReceiptIdentity,
  workspace = "",
  donationMode = false,
) {
  const key = (name: string) => workspaceKey(name, workspace);
  const db = await database();
  const tx = db.transaction(["sales", "meta"], "readwrite", {
    durability: "strict",
  });
  try {
    const intent = await tx.objectStore("meta").get(key("checkoutId"));
    if (intent && intent !== sale.eventId)
      throw Error("The cart changed while saving. Review it and retry.");
    await tx
      .objectStore("sales")
      .add({
        sale,
        ...(receipt ? { receipt } : {}),
        ...(donationMode ? { donationMode } : {}),
        acknowledged: false,
      });
    await tx.objectStore("meta").put([], key("cart"));
    await tx.objectStore("meta").delete(key("checkoutId"));
    await tx.objectStore("meta").delete(key("discount"));
    await tx.objectStore("meta").delete(key("customer"));
    await tx.done;
    announceChange();
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}
export function announceChange() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(`${brand.site.namespace}-pos-updates`);
  channel.postMessage("changed");
  channel.close();
}

export async function recordSyncResult(result: any) {
  const db = await database();
  const tx = db.transaction("sales", "readwrite", { durability: "strict" });
  const row = await tx.store.get(result.eventId);
  // A second tab's failed retry must never undo a durable acknowledgement.
  if (row && !row.acknowledged)
    await tx.store.put({
      ...row,
      acknowledged: result.acknowledged,
      result,
      error: result.error,
    });
  await tx.done;
  announceChange();
}
export async function exportRecovery() {
  const db = await database();
  const keys = await db.getAllKeys("meta");
  const meta = await Promise.all(
    keys.map(async (key) => [key, await db.get("meta", key)]),
  );
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    meta,
    sales: await db.getAll("sales"),
    held: await db.getAll("held"),
  };
}
export async function restoreRecovery(input: any) {
  if (
    input.version !== 1 ||
    !Array.isArray(input.sales) ||
    !Array.isArray(input.meta) ||
    !Array.isArray(input.held)
  )
    throw Error("Unsupported recovery file");
  const db = await database();
  const tx = db.transaction(["sales", "meta", "held"], "readwrite", {
    durability: "strict",
  });
  try {
    for (const row of input.sales) {
      const existing = await tx.objectStore("sales").get(row.sale.eventId);
      if (
        existing &&
        JSON.stringify(existing.sale) !== JSON.stringify(row.sale)
      )
        throw Error("Recovery would overwrite a different sale");
      if (!existing)
        await tx.objectStore("sales").add({ ...row, acknowledged: false });
    }
    const pending = await tx.objectStore("sales").getAll();
    const oldDevice = await tx.objectStore("meta").get("deviceId");
    const newDevice = input.meta.find((x: any) => x[0] === "deviceId")?.[1];
    if (oldDevice && newDevice !== oldDevice && pending.length)
      throw Error("Use an empty browser profile to recover another device");
    for (const [key, value] of input.meta)
      await tx.objectStore("meta").put(value, key);
    for (const h of input.held)
      if (!(await tx.objectStore("held").get(h.id)))
        await tx.objectStore("held").add(h);
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}

export async function holdCart(name: string, workspace = "") {
  const key = (name: string) => workspaceKey(name, workspace);
  const db = await database(),
    tx = db.transaction(["meta", "held"], "readwrite", {
      durability: "strict",
    });
  try {
    const m = tx.objectStore("meta");
    if (await m.get(key("bankIntent")))
      throw Error("Retry the pending bank checkout before holding the cart.");
    const items = await m.get(key("cart"));
    if (!items?.length) throw Error("There is no cart to hold.");
    await tx.objectStore("held").add({
      id: crypto.randomUUID(),
      name,
      items,
      discount: await m.get(key("discount")),
      customer: await m.get(key("customer")),
    });
    await m.put([], key("cart"));
    await m.delete(key("discount"));
    await m.delete(key("customer"));
    await m.put(crypto.randomUUID(), key("checkoutId"));
    await tx.done;
    announceChange();
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}
export async function resumeCart(
  id: string,
  canDiscount: boolean,
  workspace = "",
) {
  const key = (name: string) => workspaceKey(name, workspace);
  const db = await database(),
    tx = db.transaction(["meta", "held"], "readwrite", {
      durability: "strict",
    });
  try {
    const m = tx.objectStore("meta");
    if (await m.get(key("bankIntent")))
      throw Error("Retry the pending bank checkout before resuming a cart.");
    if ((await m.get(key("cart")))?.length)
      throw Error("Hold or complete the current cart first.");
    const held = await tx.objectStore("held").get(id);
    if (!held) throw Error("Held cart was already resumed.");
    if (held.discount && !canDiscount)
      throw Error("A manager must resume this discounted cart.");
    await m.put(held.items, key("cart"));
    if (held.discount) await m.put(held.discount, key("discount"));
    else await m.delete(key("discount"));
    if (held.customer) await m.put(held.customer, key("customer"));
    else await m.delete(key("customer"));
    await m.put(crypto.randomUUID(), key("checkoutId"));
    await tx.objectStore("held").delete(id);
    await tx.done;
    announceChange();
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}

/** Flush saved work and retain the payment inputs before a requested reload. */
export async function saveForReload(
  workspace: string,
  tender: { usd: string; khr: string; change: "USD" | "KHR" },
) {
  const db = await database();
  const tx = db.transaction(["meta", "sales", "held"], "readwrite", {
    durability: "strict",
  });
  const store = tx.objectStore("meta");
  const checkoutId = await store.get(workspaceKey("checkoutId", workspace));
  await store.put(
    { checkoutId, ...tender },
    workspaceKey("reloadDraft", workspace),
  );
  await tx.done;
}
