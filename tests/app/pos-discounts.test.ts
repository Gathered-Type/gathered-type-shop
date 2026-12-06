import { expect, it } from "vitest";
import {
  canApplyPosDiscount,
  parseDiscountInput,
} from "../../src/domain/pos-discounts";
import { quoteDraft } from "../../src/pos/quote";
import { product } from "./fixtures";

it("maps entered percentages to basis points and dollars to cents before exact quote calculation", () => {
  const percent = parseDiscountInput(
    "percent",
    "12.50",
    " Bulk purchase ",
    350,
  );
  expect(percent).toEqual({
    type: "percent",
    amount: 1250,
    reason: "Bulk purchase",
  });
  expect(
    quoteDraft([product()], [{ productId: "book", quantity: 1 }], true, percent)
      .total,
  ).toBe(306);
  const fixed = parseDiscountInput("fixed", "1.25", "Damaged copy", 350);
  expect(fixed.amount).toBe(125);
  expect(
    quoteDraft([product()], [{ productId: "book", quantity: 1 }], true, fixed)
      .total,
  ).toBe(225);
});

it.each([
  ["percent", "100.01", "Bulk"],
  ["percent", "0", "Bulk"],
  ["fixed", "3.51", "Bulk"],
  ["fixed", "-1", "Bulk"],
  ["fixed", "1.001", "Bulk"],
  ["percent", "10", "  "],
] as const)(
  "rejects invalid %s discount %s with reason %s",
  (type, amount, reason) => {
    expect(() => parseDiscountInput(type, amount, reason, 350)).toThrow();
  },
);

it("requires the selling role and current cashier preference, while managers retain permission", () => {
  for (const enabled of [true, false]) {
    expect(
      canApplyPosDiscount("cashier", { cashierDiscountsEnabled: enabled }),
    ).toBe(enabled);
    expect(
      canApplyPosDiscount("manager", { cashierDiscountsEnabled: enabled }),
    ).toBe(true);
    expect(
      canApplyPosDiscount("admin", { cashierDiscountsEnabled: enabled }),
    ).toBe(true);
    expect(
      canApplyPosDiscount("reader", { cashierDiscountsEnabled: enabled }),
    ).toBe(false);
    expect(
      canApplyPosDiscount("fulfillment", { cashierDiscountsEnabled: enabled }),
    ).toBe(false);
  }
});
