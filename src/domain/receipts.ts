import brand from "@/domain/brand.json" with { type: "json" };
import { z } from "zod";
import type { Cash, Locale, Order } from "./types";
import { donationText } from "./donation";
import { commerceText, type CommerceLocale } from "./storefront-localization";

export type ReceiptDocumentKind = "receipt" | "invoice" | "summary";

export function receiptDocumentKind<
  T extends Pick<Order, "payment" | "state" | "sponsorship">,
>(o: T): ReceiptDocumentKind {
  if (["confirmed", "partially-refunded", "refunded"].includes(o.payment))
    return "receipt";
  if (
    o.state === "cancelled" ||
    (o.sponsorship && o.sponsorship.status !== "accepted")
  )
    return "summary";
  return "invoice";
}

export function receiptDocumentTitle(
  kind: ReceiptDocumentKind,
  locale: Locale,
  display?: CommerceLocale,
  donationMode = false,
  total = 0,
) {
  const t = commerceText(locale, display);
  if (donationMode) {
    const donation = donationText(locale, display);
    if (kind === "receipt") return donation(total > 0 ? "receipt" : "freeReceipt");
    return donation(kind === "invoice" ? "invoice" : "summary");
  }
  if (kind === "receipt") return t("Sales receipt", "បង្កាន់ដៃលក់");
  if (kind === "invoice") return t("Invoice", "វិក្កយបត្រ");
  return t("Order summary", "សេចក្តីសង្ខេបការបញ្ជាទិញ");
}

export function receiptPaymentMethod(
  method: string | undefined,
  cash: Cash | undefined,
  total: number,
  locale: Locale = "en",
  externalLabel?: string,
  t = (en: string, km: string) => (locale === "km" ? km : en),
) {
  if (cash || method === "cash") return t("Cash", "សាច់ប្រាក់");
  if (total === 0) return t("No payment required", "មិនត្រូវការបង់ប្រាក់");
  if(method==="stripe")return "Stripe";
  if(method==="paypal")return "PayPal";
  if (method === "payway") return "ABA PayWay";
  if (method === "external")
    return externalLabel || t("External payment", "ការទូទាត់ខាងក្រៅ");
  if (method === "person")
    return t("Cash at the office", "បង់សាច់ប្រាក់នៅការិយាល័យ");
  return t("Contact the shop", "សូមទាក់ទងហាង");
}

const line = (max: number) => z.string().trim().max(max);
export const receiptIdentitySchema = z.object({
  version: z.number().int().nonnegative(),
  displayName: line(200).min(1, "Enter the shop display name"),
  legalName: line(300),
  address: line(1000),
  phone: line(100),
  email: z.union([z.literal(""), z.email().max(200)]),
  website: line(200),
  registration: line(200),
  note: line(1000),
  logo: z
    .string()
    .max(350000)
    .refine(
      (v) =>
        v === "" ||
        v === brand.logo ||
        /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(v),
      "Choose a receipt logo image",
    ),
});
export type ReceiptIdentity = z.infer<typeof receiptIdentitySchema>;
