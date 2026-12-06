import brand from "./brand.json" with { type: "json" };
import { z } from "zod";
import type { BookResource } from "./book-resources";

/** Samples stay open; full books, audio and unconfirmed downloads ask for a signup. */
export function signupGated(resource: Pick<BookResource, "kind">) {
  return resource.kind !== "sample";
}

/**
 * The marketing connector's phone rule, so every signup number also
 * syncs there: local numbers may start with 0 or the configured calling code.
 */
export function signupPhone(value: string, countryCode = brand.operations.signupCountryCode): string | null {
  const v = value
    .replace(/[០-៩]/g, (c) => String(c.charCodeAt(0) - 0x17e0))
    .trim();
  if (!/^\+?[0-9 ()\-.]+$/.test(v)) return null;
  let digits = v.replace(/\D/g, "");
  if (!v.startsWith("+")) {
    if (!countryCode) return null;
    if (/^0[1-9][0-9]{7,8}$/.test(digits)) digits = countryCode + digits.slice(1);
    else if (!digits.startsWith(countryCode)) return null;
  }
  return /^[1-9][0-9]{7,14}$/.test(digits) ? "+" + digits : null;
}

const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export type SignupProblem = "name" | "contact" | "phone" | "email";
export type SignupContact = { name: string; phone: string; email: string };
/** Name plus a phone, an email or both; returns stored (normalized) values. */
export function signupContact(input: {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
}): { contact: SignupContact } | { problem: SignupProblem } {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(input.name).replace(/\s+/g, " "),
    rawPhone = text(input.phone),
    address = text(input.email).toLowerCase();
  if (!name || name.length > 191) return { problem: "name" };
  if (!rawPhone && !address) return { problem: "contact" };
  const phone = rawPhone ? signupPhone(rawPhone) : "";
  if (phone === null || rawPhone.length > 50) return { problem: "phone" };
  if (address && (address.length > 191 || !email.test(address)))
    return { problem: "email" };
  return { contact: { name, phone, email: address } };
}

export const downloadSignupRequest = z
  .object({
    id: z.uuid(),
    productId: z.string().min(1).max(100),
    resourceId: z.string().min(1).max(100),
    locale: z.enum(["en", "km"]),
    name: z.string().max(400),
    phone: z.string().max(100).default(""),
    email: z.string().max(400).default(""),
    consent: z.literal(true),
    // Honeypot: people never see or fill this field.
    website: z.string().max(200).default(""),
    turnstile: z.string().max(2048).optional(),
  })
  .strict();

/** Device-local memory that this browser already signed up. */
export const DOWNLOAD_ACCESS_KEY = `${brand.site.namespace}-download-access`;
export const DOWNLOAD_ACCESS_DAYS = 365;
export function downloadAccessValid(stored: string | null, now = Date.now()) {
  try {
    const at = Number(JSON.parse(stored || "null")?.at);
    return (
      Number.isFinite(at) &&
      at <= now + 60_000 &&
      now - at < DOWNLOAD_ACCESS_DAYS * 86_400_000
    );
  } catch {
    return false;
  }
}

export const signupWords = {
  en: {
    note: "Free. Sign up once with your phone number or email to download.",
    title: "Sign up to download",
    intro: `Get free books from ${brand.shortName}. Enter your name and a phone number, an email, or both.`,
    name: "Your name",
    phone: "Phone number",
    email: "Email",
    either: "Phone or email. At least one is required.",
    consent: `Send me news about ${brand.shortName} books. I can unsubscribe later.`,
    emailNote:
      "If you give an email, we will send a link to confirm your subscription.",
    submit: "Continue to download",
    sending: "Saving…",
    cancel: "Cancel",
    ready: "Thank you! Your download is ready.",
    readyEmail:
      "Check your email and confirm your subscription to receive book news.",
    open: "Open download",
    problems: {
      name: "Enter your name.",
      contact: "Enter a phone number or an email.",
      phone: brand.site.copy.signupPhone.en,
      email: "Enter a valid email address, or leave it blank.",
      consent: "Tick the box to sign up for book news.",
      failed: "Your details could not be saved. Check them and try again.",
      busy: "Too many attempts. Wait a few minutes and try again.",
    },
  },
  km: {
    note: "ឥតគិតថ្លៃ។ ចុះឈ្មោះម្តងដោយប្រើលេខទូរស័ព្ទ ឬអ៊ីមែល ដើម្បីទាញយក។",
    title: "ចុះឈ្មោះដើម្បីទាញយក",
    intro: `ទទួលសៀវភៅឥតគិតថ្លៃពី ${brand.shortName}។ សូមបញ្ចូលឈ្មោះ និងលេខទូរស័ព្ទ អ៊ីមែល ឬទាំងពីរ។`,
    name: "ឈ្មោះរបស់អ្នក",
    phone: "លេខទូរស័ព្ទ",
    email: "អ៊ីមែល",
    either: "លេខទូរស័ព្ទ ឬអ៊ីមែល។ ត្រូវការយ៉ាងហោចណាស់មួយ។",
    consent: `ផ្ញើព័ត៌មានអំពីសៀវភៅ ${brand.shortName} មកខ្ញុំ។ ខ្ញុំអាចឈប់ទទួលបានពេលក្រោយ។`,
    emailNote: "ប្រសិនបើអ្នកផ្តល់អ៊ីមែល យើងនឹងផ្ញើតំណដើម្បីបញ្ជាក់ការជាវរបស់អ្នក។",
    submit: "បន្តទៅការទាញយក",
    sending: "កំពុងរក្សាទុក…",
    cancel: "បោះបង់",
    ready: "សូមអរគុណ! ការទាញយករបស់អ្នករួចរាល់ហើយ។",
    readyEmail: "សូមពិនិត្យអ៊ីមែល ហើយបញ្ជាក់ការជាវ ដើម្បីទទួលព័ត៌មានសៀវភៅ។",
    open: "បើកការទាញយក",
    problems: {
      name: "សូមបញ្ចូលឈ្មោះរបស់អ្នក។",
      contact: "សូមបញ្ចូលលេខទូរស័ព្ទ ឬអ៊ីមែល។",
      phone: brand.site.copy.signupPhone.km,
      email: "សូមបញ្ចូលអ៊ីមែលឲ្យបានត្រឹមត្រូវ ឬទុកវាឲ្យនៅទទេ។",
      consent: "សូមធីកប្រអប់ ដើម្បីចុះឈ្មោះទទួលព័ត៌មានសៀវភៅ។",
      failed: "មិនអាចរក្សាទុកព័ត៌មានរបស់អ្នកបានទេ។ សូមពិនិត្យ ហើយព្យាយាមម្តងទៀត។",
      busy: "ព្យាយាមច្រើនដងពេក។ សូមរង់ចាំបន្តិច ហើយព្យាយាមម្តងទៀត។",
    },
  },
} as const;
