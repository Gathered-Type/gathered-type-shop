import brand from "@/domain/brand.json";
import { z } from "zod";
export const marketingEmail = z
  .email()
  .max(254)
  .transform((s) => s.trim().toLowerCase());
export const newsletterRequestSchema = z
  .object({
    email: marketingEmail,
    locale: z.enum(["en", "km"]),
    consent: z.literal(true),
  })
  .strict();
export const newsletterPreferencesSchema = z
  .object({
    token: z.string().max(500),
    version: z.number().int().positive(),
    subscribed: z.boolean(),
    languages: z.array(z.enum(["en", "km"])).max(2),
  })
  .strict()
  .refine(
    (d) => !d.subscribed || d.languages.length > 0,
    "Choose at least one newsletter language",
  );
export const marketingFields = [
  ["ppshop_contact_id", "Shop contact ID", "text"],
  ["ppshop_name", "Shop customer name", "text"],
  ["ppshop_news_en", "Shop English newsletter", "boolean"],
  ["ppshop_news_km", "Shop Khmer newsletter", "boolean"],
  ["ppshop_customer", "Shop paid customer", "boolean"],
  ["ppshop_historical", "Shop historical contact", "boolean"],
  ["ppshop_paid_orders", "Shop paid order count", "number"],
  ["ppshop_net_usd", "Shop net paid USD", "text"],
  ["ppshop_last_order", "Shop latest paid order", "datetime"],
  ["ppshop_preferences_url", "Shop email preferences", "url"],
] as const;
export const marketingSegments = [
  {
    alias: "ppshop-news-en",
    name: `${brand.name.en} · English book news`,
    field: "ppshop_news_en",
    welcome: false,
  },
  {
    alias: "ppshop-news-km",
    name: `${brand.name.en} · Khmer book news`,
    field: "ppshop_news_km",
    welcome: false,
  },
  {
    alias: "ppshop-welcome-en",
    name: `${brand.name.en} · New English subscribers`,
    field: "ppshop_news_en",
    welcome: true,
  },
  {
    alias: "ppshop-welcome-km",
    name: `${brand.name.en} · New Khmer subscribers`,
    field: "ppshop_news_km",
    welcome: true,
  },
] as const;
export type MarketingPreferences = {
  email: string;
  status: string;
  languages: ("en" | "km")[];
  suppression: string;
  version: number;
};
