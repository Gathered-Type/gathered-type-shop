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

const email = z.email().max(191);
export type SignupProblem = "name" | "contact" | "phone" | "email";
export type SignupContact = { name: string; phone: string; email: string };
/** A phone is optional and never grants newsletter access. */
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
  if (!address) return { problem: "email" };
  const phone = rawPhone ? signupPhone(rawPhone) : "";
  if (phone === null || rawPhone.length > 50) return { problem: "phone" };
  if (!email.safeParse(address).success)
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

export const signupWords = {
  en: {
    note: "Subscribe to book news to get the free download by email.",
    title: "Get the download by email",
    intro: `Get free books from ${brand.shortName}. Enter your name and email for a download link.`,
    name: "Your name",
    phone: "Phone number",
    email: "Email",
    either: "Phone number is optional.",
    consent: `Send me news about ${brand.shortName} books. I can unsubscribe later.`,
    emailNote:
      "Opening your download link also confirms your subscription.",
    submit: "Email me the link",
    sending: "Saving…",
    cancel: "Cancel",
    ready: "Check your inbox for your download link.",
    readyEmail:
      "The link confirms your subscription and opens the file. It expires in 48 hours.",
    open: "Open download",
    problems: {
      name: "Enter your name.",
      contact: "Check your name and email.",
      phone: brand.site.copy.signupPhone.en,
      email: "Enter a valid email address.",
      consent: "Tick the box to sign up for book news.",
      failed: "Your details could not be saved. Check them and try again.",
      busy: "Too many attempts. Wait a few minutes and try again.",
    },
  },
  km: {
    note: "ជាវព័ត៌មានសៀវភៅដើម្បីទទួលតំណទាញយកឥតគិតថ្លៃតាមអ៊ីមែល។",
    title: "ចុះឈ្មោះដើម្បីទាញយក",
    intro: `ទទួលសៀវភៅឥតគិតថ្លៃពី ${brand.shortName}។ សូមបញ្ចូលឈ្មោះ និងអ៊ីមែលដើម្បីទទួលតំណទាញយក។`,
    name: "ឈ្មោះរបស់អ្នក",
    phone: "លេខទូរស័ព្ទ",
    email: "អ៊ីមែល",
    either: "លេខទូរស័ព្ទមិនចាំបាច់ទេ។",
    consent: `ផ្ញើព័ត៌មានអំពីសៀវភៅ ${brand.shortName} មកខ្ញុំ។ ខ្ញុំអាចឈប់ទទួលបានពេលក្រោយ។`,
    emailNote: "ការបើកតំណទាញយកក៏បញ្ជាក់ការជាវរបស់អ្នកដែរ។",
    submit: "ផ្ញើតំណតាមអ៊ីមែល",
    sending: "កំពុងរក្សាទុក…",
    cancel: "បោះបង់",
    ready: "សូមពិនិត្យអ៊ីមែលដើម្បីទទួលតំណទាញយក។",
    readyEmail: "តំណនេះបញ្ជាក់ការជាវ និងបើកឯកសារ។ តំណមានសុពលភាព ៤៨ ម៉ោង។",
    open: "បើកការទាញយក",
    problems: {
      name: "សូមបញ្ចូលឈ្មោះរបស់អ្នក។",
      contact: "សូមពិនិត្យឈ្មោះ និងអ៊ីមែល។",
      phone: brand.site.copy.signupPhone.km,
      email: "សូមបញ្ចូលអ៊ីមែលឲ្យបានត្រឹមត្រូវ។",
      consent: "សូមធីកប្រអប់ ដើម្បីចុះឈ្មោះទទួលព័ត៌មានសៀវភៅ។",
      failed: "មិនអាចរក្សាទុកព័ត៌មានរបស់អ្នកបានទេ។ សូមពិនិត្យ ហើយព្យាយាមម្តងទៀត។",
      busy: "ព្យាយាមច្រើនដងពេក។ សូមរង់ចាំបន្តិច ហើយព្យាយាមម្តងទៀត។",
    },
  },
} as const;
