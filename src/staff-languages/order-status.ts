import { fulfillmentLabel, paymentLabel } from "@/components/order-labels";
import type { Order } from "@/domain/types";

export function staffOrderStatus(
  order: Pick<Order, "state" | "exception" | "payment" | "fulfillment">,
  t: (source: string) => string,
) {
  if (order.state === "cancelled") return t("Cancelled");
  if (order.exception) return t("Needs review");
  return `${t(paymentLabel(order.payment))} · ${t(fulfillmentLabel(order.fulfillment))}`;
}
