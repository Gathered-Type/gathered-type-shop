import { parseMoney } from "./money";
import type { OfflineSale, Role } from "./types";

export type PosDiscount = NonNullable<OfflineSale["discount"]>;

export function canApplyPosDiscount(
  role: Role,
  policy: { cashierDiscountsEnabled: boolean },
) {
  return (
    role === "admin" ||
    role === "manager" ||
    (role === "cashier" && policy.cashierDiscountsEnabled)
  );
}

/** Percentage values use basis points; dollars use cents. Never parse a float. */
export function parseDiscountInput(
  type: PosDiscount["type"],
  value: string,
  reason: string,
  subtotal: number,
): PosDiscount {
  const amount = parseMoney(value);
  if (amount <= 0) throw Error("Enter a discount greater than zero.");
  if (type === "percent" && amount > 10000)
    throw Error("Enter a percentage from 0.01% to 100%.");
  if (type === "fixed" && amount > subtotal)
    throw Error("The dollar discount cannot exceed the books subtotal.");
  if (!reason.trim()) throw Error("Choose or enter a reason for the discount.");
  return { type, amount, reason: reason.trim() };
}
