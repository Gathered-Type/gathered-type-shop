import { z } from "zod";
import type { Actor } from "@/domain/types";
import { currentCounterOrder } from "@/domain/counter-orders";
import { requireRole, ShopError } from "./auth";
import { pool } from "./db";
import { cashPolicy, staffOperation } from "./commerce";
import { staffOrders, cashSessionDetails } from "./staff-queries";
import { reconcile } from "./payway";

export function counterStaff(a: Actor, expectedStaffId: unknown) {
  requireRole(a, ["admin", "manager", "cashier"]);
  if (String(a.id) !== z.string().min(1).parse(expectedStaffId))
    throw new ShopError(
      "The online account differs from this prepared POS. Open Setup and sign in as the prepared staff member before handling orders.",
      409,
    );
}
export async function counterOrders(
  a: Actor,
  expectedStaffId: unknown,
  filters: unknown,
  orderId?: string,
) {
  counterStaff(a, expectedStaffId);
  const [data, policy, sessions] = await Promise.all([
    staffOrders(a, filters, { counter: true, orderId }),
    cashPolicy(),
    cashSessionDetails(a),
  ]);
  return {
    actor: a,
    orders: data.orders,
    total: data.orderSummary.count,
    offset: data.orderOffset,
    counts: data.taskCounts,
    policy,
    sessions: sessions
      .filter((s) => a.role !== "cashier" || s.staff_id === a.id)
      .map((s) => ({ id: s.id, closed_at: s.closed_at })),
  };
}
const counterCommand = z.object({
  staffId: z.string().min(1),
  op: z.enum([
    "person-paid",
    "office-payway",
    "office-cash",
    "fulfillment",
    "fulfillment-undo",
    "check-payment",
  ]),
  data: z.object({ orderId: z.uuid() }).passthrough(),
});
export async function counterOperation(a: Actor, input: unknown) {
  const command = counterCommand.parse(input);
  counterStaff(a, command.staffId);
  // Payments and handovers recheck eligibility under the order lock.
  // Managers use this same bounded counter path; exceptional work stays in Staff.
  const order = (
    await pool.query("SELECT * FROM shop.orders WHERE id=$1", [
      command.data.orderId,
    ])
  ).rows[0];
  if (!order) throw new ShopError("Order not found", 404);
  if (!currentCounterOrder(order))
    throw new ShopError(
      "Ask a manager to review this order in Staff before continuing",
      409,
    );
  if (command.op === "check-payment") {
    const attempts = await pool.query(
      "SELECT id FROM shop.attempts WHERE order_id=$1 AND state='pending' ORDER BY created_at DESC",
      [order.id],
    );
    for (const attempt of attempts.rows) {
      try {
        await reconcile(attempt.id);
      } catch (e) {
        if ((e as { code?: string }).code !== "payment_pending") throw e;
      }
    }
    return { ok: true };
  }
  return staffOperation(a, command.op, command.data, true);
}
