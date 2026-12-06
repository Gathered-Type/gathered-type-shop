import { bookShareSortFields, listSortSchema } from "./list-sorting";
import { z } from "zod";
import type { Product } from "./types";

export const bookShareDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const date = new Date(s + "T00:00:00Z");
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === s &&
      s >= "0001-01-01"
    );
  }, "Enter a valid date");
export const bookShareDraftSchema = z
  .object({
    key: z.uuid(),
    givenOn: z.union([bookShareDay, z.literal("")]),
    recipient: z.string().trim().max(300),
    reference: z.string().trim().max(300).default(""),
    notes: z.string().trim().max(2000).default(""),
    items: z
      .array(
        z
          .object({
            productId: z.string().min(1).max(100),
            quantity: z.number().int().min(1).max(1000),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export const bookShareSchema = bookShareDraftSchema
  .extend({
    givenOn: bookShareDay,
    recipient: z
      .string()
      .trim()
      .min(1, "Enter the recipient ministry or organization")
      .max(300),
    items: bookShareDraftSchema.shape.items.min(1, "Add at least one book"),
  })
  .refine(
    (d) => new Set(d.items.map((i) => i.productId)).size === d.items.length,
    "Each book must appear once; change its quantity instead",
  );
export const reverseBookShareSchema = z
  .object({
    id: z.uuid(),
    reason: z.string().trim().min(1, "Enter a reversal reason").max(1000),
    stockReturned: z.literal(true, {
      error: "Confirm all books are physically back in stock",
    }),
  })
  .strict();
export const bookShareFiltersSchema = z
  .object({
    from: bookShareDay.optional(),
    to: bookShareDay.optional(),
    q: z.string().trim().max(200).default(""),
    status: z.enum(["all", "recorded", "reversed"]).default("all"),
    sort: listSortSchema(bookShareSortFields, "date:desc"),
    offset: z.coerce.number().int().min(0).max(100_000_000).default(0),
  })
  .refine(
    (d) => !d.from || !d.to || d.from <= d.to,
    "From must be on or before To",
  );
export type BookShareInput = z.infer<typeof bookShareSchema>;
export type BookShareFilters = z.infer<typeof bookShareFiltersSchema>;
export function bookShareEligible(p: Product) {
  return (
    p.active &&
    !p.ebookOnly &&
    p.managed &&
    !p.virtual &&
    p.components.length === 0
  );
}
export type BookShareLine = {
  productId: string;
  sku: string;
  title: Product["title"];
  quantity: number;
};
export type BookShareRecord = {
  id: string;
  givenOn: string;
  recipient?: string;
  reference?: string;
  notes?: string;
  actor?: string;
  recordedAt: string;
  status: "recorded" | "reversed";
  reversedAt: string | null;
  reversalReason?: string;
  lines: BookShareLine[];
};
export type BookShareReport = {
  scope: "all" | "own";
  privateDetails: boolean;
  count: number;
  offset: number;
  summary: { giveaways: number; books: number; reversed: number };
  byBook: {
    productId: string;
    sku: string;
    title: Product["title"];
    quantity: number;
  }[];
  byRecipient: { recipient: string; giveaways: number; quantity: number }[];
  records: BookShareRecord[];
};
