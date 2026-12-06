import { z } from "zod";
import { businessDay } from "./analytics";
import { exactMetric } from "./analytics";
export const supportMonth = z
  .string()
  .regex(/^(20[0-9]{2})-(0[1-9]|1[0-2])$/, "Choose a valid month (2000–2099)");
export const supportCategories = [
  "sponsorship",
  "coupon",
  "pos-discount",
  "price-reduction",
  "book-share",
] as const;
export type SupportCategory = (typeof supportCategories)[number];
export const supportCategoryNames: Record<SupportCategory, string> = {
  sponsorship: "Reviewed sponsorship",
  coupon: "Coupon",
  "pos-discount": "POS manager discount",
  "price-reduction": "POS price reduction",
  "book-share": "Book Share",
};
export function nextSupportMonth(month: string) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
}
export const currentSupportMonth = (now = new Date()) =>
  businessDay(now).slice(0, 7);
export const supportSettingsSchema = z
  .object({
    version: z.number().int().min(1),
    enabled: z.boolean(),
    recipient: z.email().max(254),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type SupportSettings = {
  version: number;
  enabled: boolean;
  recipient: string;
  nextMonth: string;
};
export type SupportEntry = {
  id: string;
  sourceType: "order" | "book-share";
  sourceId: string;
  productId: string;
  effectiveOn: string;
  recordedAt: string;
  category: SupportCategory;
  quantity: number;
  amount: number | null;
  details: {
    reference?: string;
    name?: string;
    organization?: string;
    phone?: string;
    email?: string;
    sku: string;
    title: string;
    regularUnit?: number | null;
    chargedUnit?: number;
    reason?: string;
    adjustment?: string;
    valuation?: string;
    historical?: boolean;
  };
};
export type SupportTotals = {
  amount: number;
  unvaluedLines: number;
  entries: number;
  sponsorship: number;
  bookShare: number;
  otherDiscounts: number;
};
export function supportTotals(entries: SupportEntry[]): SupportTotals {
  const total: SupportTotals = {
    amount: 0,
    unvaluedLines: 0,
    entries: entries.length,
    sponsorship: 0,
    bookShare: 0,
    otherDiscounts: 0,
  };
  for (const e of entries) {
    if (e.amount === null) {
      total.unvaluedLines++;
      continue;
    }
    total.amount = exactMetric(total.amount + e.amount);
    const key =
      e.category === "sponsorship"
        ? "sponsorship"
        : e.category === "book-share"
          ? "bookShare"
          : "otherDiscounts";
    total[key] = exactMetric(total[key] + e.amount);
  }
  return total;
}
export type SupportSnapshot = {
  month: string;
  generatedAt: string;
  totals: SupportTotals;
  entries: SupportEntry[];
};
export type SupportReport = {
  id: string;
  month: string;
  revision: number;
  createdAt: string;
  recipient: string | null;
  sentAt: string | null;
  delivery: string;
  error: string | null;
  snapshot?: SupportSnapshot;
};
export type SupportOverview = {
  month: string;
  totals: SupportTotals;
  lifetime: SupportTotals;
  monthly: { month: string; amount: number }[];
  entries: SupportEntry[];
  count: number;
  offset: number;
  reports: SupportReport[];
  privateDetails: boolean;
};
