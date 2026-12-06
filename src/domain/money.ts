import brand from "@/domain/brand.json" with { type: "json" };
import type { Cash, Tender } from "./types";

export const MAX_MONEY_MINOR = 100_000_000;
export function integer(n: number, label = "Amount"): number {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_MONEY_MINOR)
    throw new Error(`${label} must be a nonnegative integer in minor units`);
  return n;
}
export function parseMoney(
  value: string,
  currency: "USD" | "KHR" = brand.operations.accountingCurrency as "USD",
  maximumMinor = MAX_MONEY_MINOR,
): number {
  const s = value.trim();
  const pattern = currency === "USD" ? /^\d+(\.\d{1,2})?$/ : /^\d+$/;
  if (!pattern.test(s)) throw new Error(`Enter a valid ${currency} amount`);
  const [a, b = ""] = s.split(".");
  const amount =
    BigInt(a) * BigInt(currency === "USD" ? 100 : 1) +
    BigInt(currency === "USD" ? b.padEnd(2, "0") : "0");
  if (!Number.isSafeInteger(maximumMinor) || amount > BigInt(maximumMinor))
    throw new Error("Amount must be a nonnegative integer in minor units");
  return Number(amount);
}
export function rounded(n: bigint, d: bigint): number {
  if (d <= 0n || n < 0n) throw new Error("Invalid fraction");
  return Number((n + d / 2n) / d);
}
export function taxIncluded(gross: number, bps: number): number {
  return rounded(
    BigInt(integer(gross)) * BigInt(integer(bps)),
    10000n + BigInt(bps),
  );
}
export function percent(value: number, bps: number): number {
  return rounded(BigInt(integer(value)) * BigInt(integer(bps)), 10000n);
}
export function formatMoney(
  value: number,
  currency: "USD" | "KHR" = brand.operations.accountingCurrency as "USD",
): string {
  if (currency === brand.operations.alternateCashCurrency) return `${value.toLocaleString("en-US")} ៛`;
  // Chart ticks can be fractional. Ledger amounts are exact integer cents.
  if (!Number.isSafeInteger(value)) return `$${(value / 100).toFixed(2)}`;
  const cents = BigInt(Math.abs(value));
  return `$${value < 0 ? "-" : ""}${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}
// 1 USD cent = rate/100 KHR. Keep tender comparison in this rational common unit.
export function cashSettlement(
  total: number,
  tenders: Tender[],
  rate = brand.operations.defaultCashRate,
  changeCurrency: "USD" | "KHR" = "USD",
): Cash {
  integer(total);
  if (!Number.isSafeInteger(rate) || rate < 1000 || rate > 10000)
    throw new Error("Invalid exchange rate");
  if (!tenders.length || tenders.length > 8)
    throw new Error("Enter cash received");
  const received = tenders.reduce(
    (n, t) =>
      n +
      BigInt(integer(t.amount)) * (t.currency === "USD" ? BigInt(rate) : 100n),
    0n,
  );
  const due = BigInt(total) * BigInt(rate);
  if (received < due) throw new Error("Cash received is less than the total");
  const unit = changeCurrency === "USD" ? BigInt(rate) : 100n;
  const changeAmount = Number((received - due) / unit);
  // Fractional change is never silently lost: require exact representability in the selected currency.
  if ((received - due) % unit !== 0n)
    throw new Error(
      "Change cannot be represented exactly. Change tender or use the other change currency.",
    );
  return {
    tenders,
    change: changeAmount
      ? [{ currency: changeCurrency, amount: changeAmount }]
      : [],
    rate,
    version: `fx-${rate}-v1`,
  };
}
export function verifyCash(total: number, cash: Cash) {
  const net = [
    ...cash.tenders.map((t) => ({ t, sign: 1n })),
    ...cash.change.map((t) => ({ t, sign: -1n })),
  ].reduce(
    (n, { t, sign }) =>
      n +
      sign *
        BigInt(integer(t.amount)) *
        (t.currency === "USD" ? BigInt(cash.rate) : 100n),
    0n,
  );
  if (net !== BigInt(total) * BigInt(cash.rate))
    throw new Error("Tender and change do not reconcile");
}
