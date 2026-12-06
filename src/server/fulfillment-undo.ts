import { currentCounterOrder } from "@/domain/counter-orders";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Actor, Order } from "@/domain/types";
import {
  physicalHandoverStates,
  type FulfillmentUndo,
} from "@/domain/fulfillment-undo";
import { ShopError } from "./auth";

type VersionedOrder = Order & { row_version: string };
type Entry = {
  id: string;
  actor: string;
  target: string;
  action: string;
  detail: Record<string, any>;
};
const states = z.enum([
  "unfulfilled",
  "preparing",
  "ready",
  "collected",
  "dispatched",
  "delivered",
]);
const undoDetail = z.object({
  source: z.enum(["fulfillment", "person-paid"]),
  previousState: states,
  state: states,
  orderVersion: z.string().regex(/^\d+$/),
  undoExpiresAt: z.iso.datetime(),
  undoSignature: z.string().regex(/^[a-f0-9]{64}$/),
});
function signature(e: Omit<Entry, "action">) {
  const d = e.detail;
  return createHmac("sha256", process.env.PAYLOAD_SECRET!)
    .update(
      JSON.stringify([
        "fulfillment-undo-v1",
        e.id,
        e.actor,
        e.target,
        d.previousState,
        d.state,
        d.orderVersion,
        d.undoExpiresAt,
        d.source,
      ]),
    )
    .digest("hex");
}
function trusted(entry: Entry) {
  if (
    entry.action !== "fulfillment" ||
    !undoDetail.safeParse(entry.detail).success
  )
    return false;
  return timingSafeEqual(
    Buffer.from(entry.detail.undoSignature, "hex"),
    Buffer.from(signature(entry), "hex"),
  );
}
export function availableFulfillmentUndo(
  a: Actor,
  o: VersionedOrder,
  entry: Entry,
): FulfillmentUndo | null {
  if (
    !["admin", "manager", "fulfillment", "cashier"].includes(a.role) ||
    (a.role === "cashier" && o.channel !== "pos" && !currentCounterOrder(o)) ||
    (!["admin", "manager"].includes(a.role) && entry.actor !== a.id)
  )
    return null;
  if (
    !trusted(entry) ||
    entry.target !== o.id ||
    entry.detail.orderVersion !== o.row_version ||
    entry.detail.state !== o.fulfillment ||
    Date.parse(entry.detail.undoExpiresAt) <= Date.now() ||
    o.state !== "placed" ||
    o.exception ||
    o.legacy ||
    o.historical ||
    o.reporting_excluded ||
    ["partially-refunded", "refunded"].includes(o.payment) ||
    (o.sponsorship && o.sponsorship.status !== "accepted")
  )
    return null;
  return {
    actionId: entry.id,
    orderId: o.id,
    reference: o.reference,
    before: entry.detail.previousState,
    after: entry.detail.state,
    expiresAt: entry.detail.undoExpiresAt,
    customerName: ["admin", "manager", "fulfillment"].includes(a.role)
      ? o.customer?.name
      : undefined,
    books: o.quote.lines.map(({ productId, title, quantity }) => ({
      productId,
      title,
      quantity,
    })),
  };
}

export async function fulfillmentReplay(
  db: PoolClient,
  a: Actor,
  o: VersionedOrder,
  key: unknown,
  state: string,
) {
  if (!key) return null;
  const id = z.uuid().parse(key);
  const entry = (await db.query("SELECT * FROM shop.audit WHERE id=$1", [id]))
    .rows[0] as Entry | undefined;
  if (!entry) return null;
  if (
    entry.action !== "fulfillment" ||
    entry.target !== o.id ||
    entry.actor !== a.id ||
    entry.detail.state !== state ||
    !trusted(entry)
  )
    throw new ShopError(
      "This action identifier was already used for different details",
      409,
    );
  return {
    ok: true,
    replayed: true,
    undo: availableFulfillmentUndo(a, o, entry),
  };
}

export async function recordFulfillment(
  db: PoolClient,
  a: Actor,
  o: Order,
  state: string,
  key?: unknown,
  source = "fulfillment",
) {
  const id = key ? z.uuid().parse(key) : randomUUID();
  // PostgreSQL's row-version token is used only within this bounded 30-minute
  // correction window, never as an identity or a long-term transaction sequence.
  const { row_version } = (
    await db.query(
      "SELECT xmin::text AS row_version FROM shop.orders WHERE id=$1",
      [o.id],
    )
  ).rows[0];
  const detail: Record<string, any> = {
    source,
    previousState: o.fulfillment,
    state,
    orderVersion: row_version,
    undoExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  };
  const entry = {
    id,
    actor: a.id,
    target: o.id,
    action: "fulfillment",
    detail,
  };
  detail.undoSignature = signature(entry);
  await db.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'fulfillment',$3,$4)",
    [id, a.id, o.id, JSON.stringify(detail)],
  );
  return availableFulfillmentUndo(
    a,
    { ...o, fulfillment: state, row_version },
    entry,
  );
}

export async function undoFulfillment(
  db: PoolClient,
  a: Actor,
  o: VersionedOrder,
  data: Record<string, unknown>,
) {
  const command = z
    .object({
      actionId: z.uuid(),
      reason: z.string().trim().min(1).max(500),
      mistakenStatusConfirmed: z.boolean().optional(),
    })
    .parse(data);
  if (a.role === "cashier" && o.channel !== "pos" && !currentCounterOrder(o))
    throw new ShopError(
      "Ask a manager to review this order before correcting its status",
      403,
    );
  const entry = (
    await db.query("SELECT * FROM shop.audit WHERE id=$1 AND target=$2", [
      command.actionId,
      o.id,
    ])
  ).rows[0] as Entry | undefined;
  if (!entry || !trusted(entry))
    throw new ShopError(
      "This status change cannot be undone. Refresh the order.",
      409,
    );
  if (!["admin", "manager"].includes(a.role) && entry.actor !== a.id)
    throw new ShopError(
      "Only the staff member who made this change or a manager can undo it",
      403,
    );
  const previousUndo = (
    await db.query(
      "SELECT actor,detail FROM shop.audit WHERE action='fulfillment-undo' AND target=$1 AND detail->>'actionId'=$2",
      [o.id, entry.id],
    )
  ).rows[0];
  if (previousUndo) {
    if (
      previousUndo.actor !== a.id ||
      previousUndo.detail.reason !== command.reason ||
      previousUndo.detail.mistakenStatusConfirmed !==
        command.mistakenStatusConfirmed
    )
      throw new ShopError(
        "This change was already undone with different details",
        409,
      );
    return { ok: true, alreadyUndone: true };
  }
  const undo = availableFulfillmentUndo(a, o, entry);
  if (!undo)
    throw new ShopError(
      "The order changed or the 30-minute undo window ended. Refresh and review the current order; use returns for books actually handed over.",
      409,
    );
  if (
    physicalHandoverStates.includes(undo.after) &&
    !command.mistakenStatusConfirmed
  )
    throw new ShopError(
      "Confirm this was a mistaken status click. Actual handovers and returns need their own recorded process.",
      409,
    );
  await db.query("UPDATE shop.orders SET fulfillment=$2 WHERE id=$1", [
    o.id,
    undo.before,
  ]);
  await db.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'fulfillment-undo',$3,$4)",
    [
      randomUUID(),
      a.id,
      o.id,
      JSON.stringify({ ...command, before: undo.after, state: undo.before }),
    ],
  );
  // Deliberately no stock, reservation, payment, cash, email or return mutation.
  return { ok: true };
}

export async function currentFulfillmentUndo(
  db: Pick<PoolClient, "query">,
  a: Actor,
  o: VersionedOrder,
) {
  const entries = (
    await db.query(
      "SELECT * FROM shop.audit WHERE target=$1 AND action='fulfillment' AND detail->>'orderVersion'=$2",
      [o.id, o.row_version],
    )
  ).rows as Entry[];
  return (
    entries.map((e) => availableFulfillmentUndo(a, o, e)).find(Boolean) || null
  );
}
