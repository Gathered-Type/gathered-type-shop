import { z } from "zod";

export type ListSortField = {
  key: string;
  label: string;
  type?: "text" | "number" | "date";
};
export type SortValue = string | number | null | undefined;
export function sortOptions(fields: readonly ListSortField[]) {
  return fields.flatMap(({ key, label, type = "text" }) =>
    (["asc", "desc"] as const).map((direction) => ({
      value: `${key}:${direction}`,
      label: `${label}: ${
        type === "date"
          ? direction === "asc"
            ? "oldest first"
            : "newest first"
          : type === "number"
            ? direction === "asc"
              ? "low to high"
              : "high to low"
            : direction === "asc"
              ? "A–Z"
              : "Z–A"
      }`,
    })),
  );
}
export function listSortSchema(
  fields: readonly ListSortField[],
  fallback: string,
) {
  const values = sortOptions(fields).map((option) => option.value);
  return z.enum(values as [string, ...string[]]).default(fallback);
}
const collator = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
});
export function sortDate(value?: string | null): number | null {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : null;
}
export function sortList<T>(
  rows: readonly T[],
  sort: string,
  values: Record<string, (row: T) => SortValue>,
): T[] {
  const [key, direction] = sort.split(":");
  const value = values[key];
  if (!value) return [...rows];
  const sign = direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a),
      y = value(b);
    const missingX =
      x == null || x === "" || (typeof x === "number" && !Number.isFinite(x));
    const missingY =
      y == null || y === "" || (typeof y === "number" && !Number.isFinite(y));
    if (missingX || missingY)
      return missingX === missingY ? 0 : missingX ? 1 : -1;
    return (
      sign *
      (typeof x === "number" && typeof y === "number"
        ? x < y
          ? -1
          : x > y
            ? 1
            : 0
        : collator.compare(String(x), String(y)))
    );
  });
}
export function listOrderBy(
  sort: string,
  columns: Record<string, string>,
  tie: string,
) {
  const [key, direction] = sort.split(":");
  if (!Object.hasOwn(columns, key) || !["asc", "desc"].includes(direction))
    throw new Error("Invalid list sort");
  return `${columns[key]} ${direction.toUpperCase()} NULLS LAST,${tie}`;
}
export const orderSortFields: readonly ListSortField[] = [
  { key: "date", label: "Date", type: "date" },
  { key: "reference", label: "Reference" },
  { key: "customer", label: "Customer" },
  { key: "total", label: "Total", type: "number" },
];
export const customerSortFields: readonly ListSortField[] = [
  { key: "activity", label: "Last activity", type: "date" },
  { key: "name", label: "Name" },
  { key: "contact", label: "Contact" },
  { key: "created", label: "Date added", type: "date" },
  { key: "orders", label: "Orders", type: "number" },
  { key: "paid", label: "Paid total", type: "number" },
];
export const bookShareSortFields: readonly ListSortField[] = [
  { key: "date", label: "Handover date", type: "date" },
  { key: "recorded", label: "Recorded date", type: "date" },
  { key: "recipient", label: "Recipient" },
  { key: "reference", label: "Reference" },
];
export const supportSortFields: readonly ListSortField[] = [
  { key: "date", label: "Date", type: "date" },
  { key: "title", label: "Book title" },
  { key: "quantity", label: "Quantity", type: "number" },
  { key: "amount", label: "Value", type: "number" },
];
