import { z } from "zod";
import type { Locale } from "./types";

export const sponsorshipEmailStages = [
  "requested",
  "approved",
  "declined",
  "confirmed",
  "cancelled",
  "paid",
] as const;
export type SponsorshipEmailStage = (typeof sponsorshipEmailStages)[number];
export const SPONSORSHIP_EMAIL_DEFAULTS_CHANGED =
  "Email defaults changed. Refresh the email preview before sending this decision.";
export const sponsorshipEmailLabels: Record<SponsorshipEmailStage, string> = {
  requested: "Request received",
  approved: "Sponsorship approved / another price offered",
  declined: "Sponsorship declined / regular prices offered",
  confirmed: "Customer confirms the offer",
  cancelled: "Request cancelled",
  paid: "Payment confirmed / free order receipt",
};
export const emailCopySchema = z
  .object({
    heading: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine(
        (s) => !/[\r\n\0]/.test(s),
        "Use a single line for the email heading",
      ),
    message: z
      .string()
      .trim()
      .min(1)
      .max(3000)
      .refine(
        (s) => !s.includes("\0"),
        "Remove unsupported control characters",
      ),
  })
  .strict();
export type SponsorshipEmailCopy = z.infer<typeof emailCopySchema>;
const localized = z
  .object({ en: emailCopySchema, km: emailCopySchema })
  .strict();
export const sponsorshipEmailTemplatesSchema = z
  .object({
    requested: localized,
    approved: localized,
    declined: localized,
    confirmed: localized,
    cancelled: localized,
    paid: localized,
  })
  .strict();
export type SponsorshipEmailTemplates = z.infer<
  typeof sponsorshipEmailTemplatesSchema
>;
export type SponsorshipEmailSettings = {
  version: number;
  templates: SponsorshipEmailTemplates;
};
export type SponsorshipEmailSnapshot = {
  stage: SponsorshipEmailStage;
  version: number;
  copy: SponsorshipEmailCopy;
};
export const defaultSponsorshipEmailSettings: SponsorshipEmailSettings = {
  version: 0,
  templates: {
    requested: {
      en: {
        heading: "Sponsorship request received",
        message:
          "We received your sponsorship request. Our team will review it. Payment stays unavailable until the review is complete and you confirm the offered price.",
      },
      km: {
        heading: "បានទទួលសំណើឧបត្ថម្ភ",
        message:
          "យើងបានទទួលសំណើឧបត្ថម្ភរបស់អ្នក។ សូមរង់ចាំការពិនិត្យ។ អ្នកមិនអាចបង់ប្រាក់បានទេ មុនពេលសំណើត្រូវបានអនុម័ត និងអ្នកបញ្ជាក់តម្លៃ។",
      },
    },
    approved: {
      en: {
        heading: "Sponsorship offer — confirm your price",
        message:
          "We reviewed your request. Please review the approved price below, then confirm or cancel the order. The approved amount may differ from the amount you requested.",
      },
      km: {
        heading: "តម្លៃឧបត្ថម្ភ — សូមបញ្ជាក់តម្លៃ",
        message:
          "យើងបានពិនិត្យសំណើរបស់អ្នក។ សូមពិនិត្យតម្លៃដែលបានអនុម័ត ហើយបញ្ជាក់ ឬបោះបង់ការបញ្ជាទិញ។",
      },
    },
    declined: {
      en: {
        heading: "Sponsorship declined — review regular prices",
        message:
          "We could not approve sponsorship. You can review the regular-price offer, then confirm or cancel the order.",
      },
      km: {
        heading: "សំណើឧបត្ថម្ភមិនត្រូវបានអនុម័ត — ពិនិត្យតម្លៃធម្មតា",
        message:
          "សំណើឧបត្ថម្ភមិនត្រូវបានអនុម័តទេ។ អ្នកអាចពិនិត្យតម្លៃធម្មតា ហើយបញ្ជាក់ ឬបោះបង់ការបញ្ជាទិញ។",
      },
    },
    confirmed: {
      en: {
        heading: "Sponsorship price confirmed",
        message:
          "You confirmed the offered price. Open your order to complete payment if a balance is due.",
      },
      km: {
        heading: "បានបញ្ជាក់តម្លៃឧបត្ថម្ភ",
        message:
          "អ្នកបានបញ្ជាក់តម្លៃ។ សូមបើកការបញ្ជាទិញដើម្បីបង់ប្រាក់ ប្រសិនបើមានប្រាក់ត្រូវបង់។",
      },
    },
    paid: {
      en: {
        heading: "Sponsorship order confirmed — your receipt",
        message:
          "Your sponsorship order is confirmed. Open your order for collection or delivery details.",
      },
      km: {
        heading: "បានបញ្ជាក់ការបញ្ជាទិញឧបត្ថម្ភ — បង្កាន់ដៃរបស់អ្នក",
        message:
          "ការបញ្ជាទិញឧបត្ថម្ភរបស់អ្នកត្រូវបានបញ្ជាក់។ សូមបើកមើលព័ត៌មានការទទួលទំនិញ ឬការដឹកជញ្ជូន។",
      },
    },
    cancelled: {
      en: {
        heading: "Sponsorship request cancelled",
        message: "This sponsorship request was cancelled. No payment is due.",
      },
      km: {
        heading: "សំណើឧបត្ថម្ភត្រូវបានបោះបង់",
        message: "សំណើនេះត្រូវបានបោះបង់។",
      },
    },
  },
};
export function sponsorshipEmailStage(
  event: string,
  decision?: string,
): SponsorshipEmailStage | undefined {
  if (event === "sponsorship-requested") return "requested";
  if (/^sponsorship-offer-\d+$/.test(event))
    return decision === "declined" ? "declined" : "approved";
  if (event === "sponsorship-confirmed") return "confirmed";
  if (event === "sponsorship-cancelled") return "cancelled";
  if (event === "paid") return "paid";
}
export function sponsorshipEmailAction(
  stage: SponsorshipEmailStage,
  locale: Locale,
) {
  return stage === "requested"
    ? locale === "en"
      ? "View sponsorship request"
      : "មើលសំណើឧបត្ថម្ភ"
    : ["approved", "declined"].includes(stage)
      ? locale === "en"
        ? "Review sponsorship offer"
        : "ពិនិត្យតម្លៃឧបត្ថម្ភ"
      : locale === "en"
        ? "View order"
        : "មើលការបញ្ជាទិញ";
}
export function sponsorshipEmailFact(
  stage: SponsorshipEmailStage,
  locale: Locale,
) {
  const facts = {
    requested: [
      "No payment is possible until the request is reviewed and you confirm the offered price.",
      "អ្នកមិនអាចបង់ប្រាក់បានទេ មុនពេលសំណើត្រូវបានពិនិត្យ និងអ្នកបញ្ជាក់តម្លៃ។",
    ],
    approved: [
      "Review the offered prices, then confirm or cancel. Payment stays unavailable until you confirm.",
      "សូមពិនិត្យតម្លៃដែលផ្តល់ជូន រួចបញ្ជាក់ ឬបោះបង់។ អ្នកមិនអាចបង់ប្រាក់បានទេ មុនពេលបញ្ជាក់។",
    ],
    declined: [
      "Sponsorship was declined. You can confirm the regular-price offer or cancel. No payment is possible before confirmation.",
      "សំណើឧបត្ថម្ភមិនត្រូវបានអនុម័តទេ។ អ្នកអាចបញ្ជាក់តម្លៃធម្មតា ឬបោះបង់។ អ្នកមិនអាចបង់ប្រាក់បានទេ មុនពេលបញ្ជាក់។",
    ],
    confirmed: [
      "You accepted the offered price. Open your order to check any balance and payment details.",
      "អ្នកបានទទួលយកតម្លៃដែលផ្តល់ជូន។ សូមបើកការបញ្ជាទិញដើម្បីពិនិត្យប្រាក់ដែលត្រូវបង់ និងព័ត៌មានទូទាត់។",
    ],
    paid: [
      "Your order is confirmed. Your paid receipt is attached; check the saved totals and any refund details below.",
      "ការបញ្ជាទិញរបស់អ្នកត្រូវបានបញ្ជាក់។ បង្កាន់ដៃត្រូវបានភ្ជាប់។ សូមពិនិត្យតម្លៃសរុប និងព័ត៌មានការបង្វិលប្រាក់ខាងក្រោម។",
    ],
    cancelled: [
      "This sponsorship request is cancelled. No payment is due for this request.",
      "សំណើឧបត្ថម្ភនេះត្រូវបានបោះបង់។ មិនមានប្រាក់ត្រូវបង់សម្រាប់សំណើនេះទេ។",
    ],
  };
  return facts[stage][locale === "en" ? 0 : 1];
}
export type SponsorshipEmailPreview = {
  message: string;
  subject: string;
  html: string;
  text: string;
  recipient: string;
  locale: Locale;
  stage: SponsorshipEmailStage;
  templateVersion: number;
  attachment: string;
  example: boolean;
};
