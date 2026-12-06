import { expect, it } from "vitest";
import {
  orderAcknowledgement as message,
} from "../../src/domain/order-acknowledgement";
import type { Order } from "../../src/domain/types";
const base = {
  state: "placed",
  payment: "confirmed",
  method: "payway",
  channel: "web",
  fulfillment: "unfulfilled",
  sponsorship: null,
  exception: null,
  quote: { method: "pickup", total: 450, requiresShipping: true },
} as Order;
const order = (changes: Partial<Order> = {}) => ({ ...base, ...changes });
it("thanks verified PayWay pickup customers without promising that books are ready", () => {
  const m = message(base, "en")!;
  expect(m.kind).toBe("payway-paid");
  expect(m.message).toContain("ABA PayWay has confirmed");
  expect(m.next).toContain("We will contact you");
  expect(m.showPickupLocation).toBe(true);
  expect(message(order({ fulfillment: "ready" }), "en")!.next).toContain(
    "Your books are ready",
  );
});
it("keeps bank-pending copy distinct from cash due and never thanks an unverified payment as paid", () => {
  const m = message(order({ payment: "unpaid" }), "en")!;
  expect(m.kind).toBe("payway-pending");
  expect(m.title).toContain("order is saved");
  expect(m.message).toContain("not confirmed yet");
  expect(m.message).toContain("updates automatically");
  expect(message(order({ payment: "pending" }), "en")!.kind).toBe(
    "payway-pending",
  );
  const cash = message(order({ method: "person", payment: "unpaid" }), "en")!;
  expect(cash.message).toContain("pay when you collect");
  expect(cash.message).not.toContain("ABA");
  expect(cash.showPickupLocation).toBe(true);
});
it("separates paid delivery from pay-in-person delivery without suggesting pickup or cash-on-delivery", () => {
  const d = { ...base.quote, method: "delivery" as const };
  const paid = message(order({ quote: d }), "en")!;
  expect(paid.next).toContain("prepare your books");
  expect(paid.next).toContain("bus or tuk-tuk");
  expect(paid.showPickupLocation).toBe(false);
  const due = message(
    order({ quote: d, payment: "unpaid", method: "person" }),
    "en",
  )!;
  expect(due.message).toContain("before your books are sent");
  expect(due.next).toContain("confirm payment");
  expect(due.showPickupLocation).toBe(false);
  expect(
    message(order({ quote: d, fulfillment: "dispatched" }), "en")!.next,
  ).toContain("have been sent");
  expect(
    message(order({ quote: d, fulfillment: "delivered" }), "en")!.next,
  ).toContain("have been delivered");
});
it("distinguishes cash/POS handover from a web pickup waiting for contact", () => {
  const cash = message(
    order({ method: "cash", channel: "pos", fulfillment: "collected" }),
    "en",
  )!;
  expect(cash.message).toContain("payment has been received");
  expect(cash.message).not.toContain("ABA");
  expect(cash.next).toContain("have been collected");
  expect(cash.showPickupLocation).toBe(false);
  const counter = message(order({ channel: "pos" }), "en")!;
  expect(counter.next).toContain("show this confirmation to the staff");
  expect(counter.showPickupLocation).toBe(false);
  expect(
    message(
      order({ channel: "pos", payment: "unpaid", method: "person" }),
      "en",
    )!.message,
  ).toContain("pay the staff");
});
it("uses the complete amount due, so free books with paid delivery still need payment", () => {
  const free = message(order({ quote: { ...base.quote, total: 0 } }), "en")!;
  expect(free.kind).toBe("free");
  expect(free.message).toContain("No payment is required");
  const shipping = message(
    order({
      payment: "unpaid",
      quote: {
        ...base.quote,
        method: "delivery",
        subtotal: 0,
        shipping: 500,
        total: 500,
      },
    }),
    "en",
  )!;
  expect(shipping.kind).toBe("payway-pending");
  expect(shipping.message).not.toContain("No payment");
});
it("does not send nonphysical orders to the office or promise physical delivery", () => {
  for (const method of ["person", "payway"])
    for (const payment of ["unpaid", "confirmed"]) {
      const m = message(
        order({
          method,
          payment,
          quote: { ...base.quote, requiresShipping: false, method: "delivery" },
        }),
        "en",
      )!;
      expect(m.showPickupLocation).toBe(false);
      expect(m.next).toContain("No physical collection or delivery");
      expect(m.message).not.toContain("pay when you collect");
    }
});
it("preserves cancelled, refunded, sponsorship and exception states instead of promising fulfillment", () => {
  const cancelled = message(order({ state: "cancelled" }), "en")!;
  expect(cancelled.kind).toBe("cancelled");
  expect(cancelled.message).toContain("payment is recorded");
  expect(cancelled.showPickupLocation).toBe(false);
  for (const payment of ["refunded", "partially-refunded"]) {
    const m = message(order({ payment }), "en")!;
    expect(m.kind).toBe(payment);
    expect(m.showPickupLocation).toBe(false);
  }
  for (const status of ["pending", "offered", "expired", "cancelled"] as const)
    expect(
      message(order({ sponsorship: { status } as Order["sponsorship"] }), "en"),
    ).toBeNull();
  const review = message(order({ exception: "Stock shortage" }), "en")!;
  expect(review.kind).toBe("review");
  expect(review.showPickupLocation).toBe(false);
  expect(review.message).toContain("before collecting");
});
it("provides Khmer next steps for bank, cash, free, delivery and completed handovers", () => {
  for (const variant of [
    base,
    order({ payment: "unpaid" }),
    order({ payment: "unpaid", method: "person" }),
    order({ quote: { ...base.quote, method: "delivery" } }),
    order({ quote: { ...base.quote, total: 0 } }),
    order({ fulfillment: "collected" }),
  ]) {
    const m = message(variant, "km")!;
    expect(m.title).toMatch(/[\u1780-\u17ff]/);
    expect(m.message).toMatch(/[\u1780-\u17ff]/);
    expect(m.next).toMatch(/[\u1780-\u17ff]/);
  }
});
