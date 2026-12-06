import type { Order } from "./types";

/** Current orders that a cashier can safely handle at the shop counter. */
export function currentCounterOrder(
  order: Pick<
    Order,
    | "state"
    | "payment"
    | "exception"
    | "sponsorship"
    | "legacy"
    | "historical"
    | "reporting_excluded"
  >,
) {
  return (
    order.state === "placed" &&
    !order.legacy &&
    !order.historical &&
    !order.reporting_excluded &&
    !order.exception &&
    !["partially-refunded", "refunded"].includes(order.payment) &&
    (!order.sponsorship || order.sponsorship.status === "accepted")
  );
}
