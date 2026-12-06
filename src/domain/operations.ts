import type { Order } from "./types";

export const paidStates = ["confirmed", "partially-refunded", "refunded"];
export const isPaid = (order: Pick<Order, "payment">) =>
  paidStates.includes(order.payment);

export function orderNextStep(order: Order): string {
  if (order.exception) return "Review exception";
  if (order.state === "cancelled") return "View cancelled order";
  if (order.historical || order.legacy) return "View historical order";
  if (order.sponsorship && order.sponsorship.status !== "accepted")
    return "Review sponsorship";
  if (["refunded", "partially-refunded"].includes(order.payment))
    return "Review refund / return";
  if (["collected", "delivered"].includes(order.fulfillment))
    return "Completed";
  if (order.payment !== "confirmed")
    return order.method === "person"
      ? "Collect payment"
      : "Awaiting ABA payment";
  if (order.fulfillment === "dispatched") return "Mark delivered";
  if (order.quote.method === "delivery") return "Mark shipped";
  return "Mark picked up";
}

export function fulfillmentOptions(
  order: Pick<Order, "state" | "payment" | "fulfillment" | "quote">,
): string[] {
  if (order.state !== "placed" || order.payment === "refunded") return [];
  const sequence =
    order.quote.method === "delivery"
      ? ["unfulfilled", "preparing", "dispatched", "delivered"]
      : ["unfulfilled", "preparing", "ready", "collected"];
  const current = sequence.indexOf(order.fulfillment);
  if (current < 0) return [];
  return sequence
    .slice(current + 1)
    .filter(
      (state) =>
        !["dispatched", "collected", "delivered"].includes(state) ||
        order.payment === "confirmed",
    );
}

export function csv(rows: unknown[][]): string {
  return rows
    .map((row) =>
      row
        .map((value) => {
          let text = String(value ?? "");
          if (
            typeof value === "string" &&
            /^[\s\u0000-\u001f]*[=+@-]/.test(text)
          )
            text = "'" + text;
          return '"' + text.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}
