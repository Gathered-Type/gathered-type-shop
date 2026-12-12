import brand from "@/domain/brand.json" with { type: "json" };
import { z } from "zod";
export const analyticsEventSchema = z
  .object({
    id: z.uuid(),
    visitId: z.uuid(),
    locale: z.enum(["en", "km"]),
    source: z.enum(["direct", "search", "social", "referral", "internal"]),
    device: z.enum(["mobile", "tablet", "desktop"]),
    kind: z.enum(["page_view", "selection_add", "checkout_start", "download"]),
    page: z.enum([
      "home",
      "product",
      "category",
      "selection",
      "checkout",
      "content",
    ]),
    productId: z.string().min(1).max(100).optional(),
    resourceId: z.string().min(1).max(100).optional(),
  })
  .strict()
  .refine(
    (event) => !event.resourceId || event.kind === "download",
    "Resource IDs belong to known download events only",
  );
export type AnalyticsEvent = z.infer<typeof analyticsEventSchema>;
export const handoverKinds = [
  "delivery",
  "pickup",
  "pos",
  "unrecorded",
] as const;
export type HandoverKind = (typeof handoverKinds)[number];
export const handoverNames: Record<HandoverKind, string> = {
  delivery: "Delivery",
  pickup: "Shop pickup",
  pos: "In-store POS",
  unrecorded: "Not recorded",
};
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s + "T00:00:00Z");
    return (
      Number.isFinite(d.getTime()) &&
      d.toISOString().slice(0, 10) === s &&
      s >= "0001-01-01"
    );
  }, "Enter a valid date");
const defaultHistory = brand.operations.includeAnalyticsHistory
  ? "include"
  : "current";
export const analyticsFiltersSchema = z
  .object({
    from: day,
    to: day,
    locale: z.enum(["all", "en", "km"]).default("all"),
    channel: z.enum(["all", "web", "pos"]).default("all"),
    history: z.enum(["current", "include"]).default(defaultHistory),
    handover: z.enum(["all", ...handoverKinds]).default("all"),
  })
  .refine(
    (f) => f.from <= f.to && daysBetween(f.from, f.to) < 366,
    "Choose an ordered date range of at most 366 days",
  );
export type AnalyticsFilters = z.infer<typeof analyticsFiltersSchema>;
export const businessDay = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: brand.operations.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export function shiftDay(day: string, delta: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string) {
  return Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) /
      86400000,
  );
}
export function defaultAnalyticsFilters(now = new Date()): AnalyticsFilters {
  const to = businessDay(now);
  return {
    from: shiftDay(to, -29),
    to,
    locale: "all",
    channel: "all",
    history: defaultHistory,
    handover: "all",
  };
}
export function exactMetric(value: unknown): number {
  const n = Number(value || 0);
  if (!Number.isSafeInteger(n))
    throw Error(
      "Analytics totals exceed the display limit. Narrow the date range.",
    );
  return n;
}
export function changeBps(current: number, previous: number): number | null {
  if (!previous) return current ? null : 0;
  const diff = BigInt(current) - BigInt(previous),
    denominator = BigInt(Math.abs(previous));
  return Number((diff * 10000n) / denominator);
}
export type AnalyticsMetrics = {
  visits: number;
  pageViews: number;
  downloads: number;
  paidOrders: number;
  gross: number;
  refunded: number;
  net: number;
  tax: number;
  customers: number;
  newCustomers: number;
  returningCustomers: number;
  guestOrders: number;
  units: number;
  averageOrder: number;
};
export type AnalyticsDay = {
  day: string;
  visits: number;
  pageViews: number;
  downloads: number;
  orders: number;
  net: number;
  newCustomers: number;
};
export type AnalyticsMonth = {
  month: string;
  from: string;
  to: string;
  units: number;
  returned: number;
  bookSales: number;
  shipping: number;
  gross: number;
  refunded: number;
  net: number;
  /** Tax in net order sales, after refund tax. */
  tax: number;
  orders: number;
};
export function monthRanges(from: string, to: string) {
  const rows: { month: string; from: string; to: string }[] = [];
  for (let month = from.slice(0, 7) + "-01"; month <= to; ) {
    const endDate = new Date(month + "T00:00:00Z");
    endDate.setUTCMonth(endDate.getUTCMonth() + 1, 0);
    const end = endDate.toISOString().slice(0, 10);
    rows.push({
      month,
      from: from > month ? from : month,
      to: to < end ? to : end,
    });
    if (end >= to) break;
    month = shiftDay(end, 1);
  }
  return rows;
}
export function lastTwelveMonths(now = new Date()) {
  const to = businessDay(now),
    start = new Date(to.slice(0, 7) + "-01T00:00:00Z");
  start.setUTCMonth(start.getUTCMonth() - 11);
  return { from: start.toISOString().slice(0, 10), to };
}
export const monthlyKeys = [
  "units",
  "returned",
  "bookSales",
  "shipping",
  "gross",
  "refunded",
  "net",
  "tax",
  "orders",
] as const;
export type AnalyticsHandover = { kind: HandoverKind } & Pick<
  AnalyticsMonth,
  (typeof monthlyKeys)[number]
>;
export type HandoverMonth = Pick<AnalyticsMonth, "month" | "from" | "to"> &
  Record<HandoverKind, number>;
export function monthlyTotals(
  rows: Pick<AnalyticsMonth, (typeof monthlyKeys)[number]>[],
) {
  return Object.fromEntries(
    monthlyKeys.map((key) => [
      key,
      exactMetric(rows.reduce((sum, r) => sum + BigInt(r[key]), 0n)),
    ]),
  ) as Record<(typeof monthlyKeys)[number], number>;
}
export type AnalyticsBookActivity = {
  records: number;
  copies: number;
  recordsWithUnknownCopies: number;
  recordsWithUnknownValue: number;
  values: { currency: "USD" | "KHR"; amount: number }[];
};
export type AnalyticsCopyMonth = Pick<
  AnalyticsMonth,
  "month" | "from" | "to"
> & {
  paidCopies: number;
  historicalCopies: number;
  bookShareCopies: number;
  unknownHistoricalCopies: boolean;
  unknownBookShareCopies: boolean;
};
export type AnalyticsReport = {
  filters: AnalyticsFilters;
  comparison: { from: string; to: string };
  current: AnalyticsMetrics;
  previous: AnalyticsMetrics;
  series: AnalyticsDay[];
  comparisonSeries: AnalyticsDay[];
  monthly: AnalyticsMonth[];
  handover: AnalyticsHandover[];
  handoverMonthly: HandoverMonth[];
  settings: {
    enabled: boolean;
    version: number;
    startedAt: string;
    /** No automatic expiry for first-party visit/event/attribution history. */
    retentionDays: null;
  };
  generatedAt: string;
  sources: { name: string; count: number }[];
  devices: { name: string; count: number }[];
  channels: { name: string; count: number; net: number }[];
  languages: { name: string; count: number; net: number }[];
  funnel: { name: string; count: number }[];
  historicalSales: AnalyticsBookActivity;
  bookShare: AnalyticsBookActivity;
  copyMonths: AnalyticsCopyMonth[];
  products: {
    rowKey: string;
    id: string | null;
    sku: string | null;
    title: string | null;
    units: number;
    paidCopies: number;
    historicalCopies: number;
    bookShareCopies: number;
    unknownHistoricalCopies: boolean;
    unknownBookShareCopies: boolean;
    sales: number;
    returned: number;
    views: number;
    downloads: number;
  }[];
  resources: {
    productId: string;
    resourceId: string;
    title: string;
    format: string;
    kind: string;
    language: string;
    count: number;
    visits: number;
  }[];
  pages: { page: string; count: number; visits: number }[];
  coverage: { attributedOrders: number; webPaidOrders: number; live: number };
};
