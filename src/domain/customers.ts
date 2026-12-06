import brand from "./brand.json" with { type: "json" };
import { z } from "zod";
export const customerProfileSchema = z.object({
  name: z.string().trim().min(1, "Customer name is required").max(200),
  phone: z.string().trim().max(50).default(""),
  email: z
    .string()
    .trim()
    .max(254)
    .refine(
      (value) => !value || z.email().safeParse(value).success,
      "Enter a valid email address",
    )
    .transform((value) => value.toLowerCase())
    .default(""),
  organization: z.string().trim().max(300).default(""),
  address: z.string().trim().max(2000).default(""),
  city: z.string().trim().max(300).default(""),
  staffNotes: z.string().trim().max(3000).default(""),
  locale: z.enum(["en", "km"]).default("km"),
});
export type CustomerProfileData = z.infer<typeof customerProfileSchema>;
export interface CustomerProfile {
  id: string;
  data: CustomerProfileData;
  version: number;
  archived: boolean;
  created_at: string;
  updated_at: string;
  orderCount?: number;
  paidTotal?: number;
  lastOrderAt?: string | null;
}
export interface CustomerContact {
  id: string;
  name: string;
  phone: string;
  email: string;
  organization: string;
}
export function normalizedPhone(value: string, countryCode = brand.operations.signupCountryCode) {
  const digits = value
    .replace(/[០-៩]/g, (c) => String(c.charCodeAt(0) - 0x17e0))
    .replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15 || /^0+$/.test(digits)) return "";
  return countryCode && /^0\d{8,9}$/.test(digits) ? countryCode + digits.slice(1) : digits;
}
export function contactIdentity(data: {
  name?: string;
  phone?: string;
  email?: string;
}) {
  const name = (data.name || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  const phone = normalizedPhone(data.phone || "");
  const email = (data.email || "").trim().toLowerCase();
  if (!phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  // Name + complete contact tuple, never name or a shared family phone alone.
  return JSON.stringify([name, phone, email]);
}
