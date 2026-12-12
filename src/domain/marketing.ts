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
export type MarketingPreferences = {
  email: string;
  status: string;
  languages: ("en" | "km")[];
  suppression: string;
  version: number;
};
