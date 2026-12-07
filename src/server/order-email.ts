import brand from "@/server/installation.json";
import { commerceText } from "@/domain/storefront-localization";
import { donationText } from "@/domain/donation";
import { orderDocumentLocale } from "./storefront-localization";
import {
  defaultSponsorshipEmailSettings,
  sponsorshipEmailAction,
  sponsorshipEmailFact,
  sponsorshipEmailStage,
  type SponsorshipEmailSnapshot,
} from "@/domain/sponsorship-emails";
import type { Order } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { taxLabel, taxSummary } from "@/domain/tax";
import { emailMessage } from "./email-template";
import { orderAcknowledgement } from "@/domain/order-acknowledgement";
import {
  pickupDirections,
  pickupAddress,
  pickupContact,
  withOfficeHours,
  type PickupContact,
} from "@/domain/pickup";
import { originalReceiptIdentity } from "./receipt-identity";
import { receiptDocumentKind, receiptPaymentMethod } from "@/domain/receipts";
export function orderEmail(
  o: Order,
  event: string,
  url: string,
  emailCopy?: SponsorshipEmailSnapshot,
  currentPickup?: PickupContact,
) {
  const km = o.locale === "km",
    s = o.sponsorship;
  const shop = o.receipt ?? originalReceiptIdentity;
  const pickup = currentPickup ?? pickupContact(withOfficeHours(shop));
  const directions = pickupDirections(pickup.address);
  const display = s ? undefined : orderDocumentLocale(o);
  const t = commerceText(o.locale, display);
  const donation = donationText(o.locale, display);
  const hasDonation = o.donation_mode && o.quote.total > 0;
  let title = t("Order received", "បានទទួលការបញ្ជាទិញ");
  let intro = t(
    "We received your order. Open it below to check payment and collection or delivery details.",
    "យើងបានទទួលការបញ្ជាទិញរបស់អ្នក។ សូមបើកការបញ្ជាទិញ ដើម្បីពិនិត្យព័ត៌មានការទូទាត់ និងការទទួលទំនិញ។",
  );
  let action = t("View order", "មើលការបញ្ជាទិញ");
  const stage =
    event === "paid" && (!emailCopy || !s || o.state === "cancelled" || o.payment !== "confirmed")
      ? undefined
      : sponsorshipEmailStage(event, s?.decision);
  const defaultCopy = stage ? defaultSponsorshipEmailSettings.templates[stage][o.locale] : undefined;
  const copy = stage && emailCopy?.stage === stage ? emailCopy.copy : defaultCopy;
  if (stage && copy) {
    title = copy.heading;
    intro = copy.message;
    action = sponsorshipEmailAction(stage, o.locale);
  }
  if (event === "paid" || event === "placed") {
    if (o.state === "cancelled") {
      title = t("Cancelled order — check payment details", "ការបញ្ជាទិញត្រូវបានបោះបង់ — ពិនិត្យការទូទាត់");
      intro = t(
        "This order is cancelled. Open it to check any recorded payment or refund and contact the shop if you need help.",
        "ការបញ្ជាទិញនេះត្រូវបានបោះបង់។ សូមបើកមើលការទូទាត់ ឬការបង្វិលប្រាក់ ហើយទាក់ទងហាងប្រសិនបើត្រូវការជំនួយ។",
      );
    } else if (["partially-refunded", "refunded"].includes(o.payment)) {
      title = t("Order refund update", "ព័ត៌មានការបង្វិលប្រាក់");
      intro = t(
        "A refund has been recorded for this order. Open the order for its current payment and fulfillment details.",
        "ការបង្វិលប្រាក់ត្រូវបានកត់ត្រាសម្រាប់ការបញ្ជាទិញនេះ។ សូមបើកមើលព័ត៌មានបច្ចុប្បន្ន។",
      );
    } else if (o.payment === "confirmed") {
      title =
        o.quote.total === 0
          ? t("Free order confirmed", "បានបញ្ជាក់ការបញ្ជាទិញឥតគិតថ្លៃ")
          : hasDonation ? donation("received") : t("Payment received — your receipt", "បានទទួលការទូទាត់ — បង្កាន់ដៃរបស់អ្នក");
      intro =
        o.quote.total === 0
          ? t(
              "Your free order is confirmed. No payment is required. Open your order for collection or delivery details.",
              "ការបញ្ជាទិញឥតគិតថ្លៃរបស់អ្នកត្រូវបានបញ្ជាក់។ មិនត្រូវការបង់ប្រាក់ទេ។ សូមបើកមើលព័ត៌មានការទទួលទំនិញ។",
            )
          : hasDonation ? donation("emailThanks") : t(
              "Thank you. Your payment has been recorded. Open your order for collection or delivery details.",
              "សូមអរគុណ។ ការទូទាត់របស់អ្នកត្រូវបានកត់ត្រា។ សូមបើកមើលព័ត៌មានការទទួលទំនិញ។",
            );
    } else {
      title = hasDonation ? donation("emailPending") : t("Order received — payment due", "បានទទួលការបញ្ជាទិញ — រង់ចាំការទូទាត់");
    }
  }
  if (stage === "paid" && copy) {
    title = copy.heading;
    intro = copy.message;
  }
  const category = s ? "Sponsorship" : hasDonation ? donation("donation") : display ? t("Order", "ការបញ្ជាទិញ") : "Order";
  const subject = `${km || (s && !title.toLowerCase().includes("sponsorship")) ? category + " · " : ""}${title} · ${o.reference} | ${shop.displayName}`;
  const expiry =
    event.startsWith("sponsorship-offer-") && s?.expiresAt
      ? `\n${km ? "សុពលភាពតម្លៃរហូតដល់" : "Offer valid until"}: ${new Intl.DateTimeFormat(km ? "km-KH" : "en-GB", { timeZone: brand.operations.timeZone, dateStyle: "long", timeStyle: "short" }).format(new Date(s.expiresAt))}${brand.site.copy.offerTimeZone ? ` (${brand.site.copy.offerTimeZone})` : ""}\n`
      : "";
  // Tax added on top is listed so the amounts add up to the total.
  const addedTax = o.quote.taxMode === "added" ? taxLabel(o.quote) : null;
  const kind = receiptDocumentKind(o);
  const payment =
    kind === "receipt"
      ? o.donation_mode ? donation(hasDonation ? "attachedReceipt" : "attachedFreeReceipt") : t(
          "Payment received. Balance due: $0.00. Your paid sales receipt is attached.",
          "បានទទួលការទូទាត់។ ប្រាក់នៅជំពាក់: $0.00។ បង្កាន់ដៃលក់ត្រូវបានភ្ជាប់។",
        )
      : kind === "invoice"
        ? t(
            "Not paid. Balance due: {amount}. Your invoice is attached; payment is still due.",
            "មិនទាន់បង់ប្រាក់។ ប្រាក់នៅជំពាក់: {amount}។ វិក្កយបត្រត្រូវបានភ្ជាប់។",
          ).replace("{amount}", formatMoney(o.quote.total))
        : t("Your order summary is attached.", "សេចក្តីសង្ខេបការបញ្ជាទិញត្រូវបានភ្ជាប់។");
  const details: [string, string][] = o.quote.lines.map((l) => [
    `${l.quantity} × ${l.title}`,
    `${formatMoney(l.unit)} ${t("each", "ក្នុងមួយក្បាល")}`,
  ]);
  details.push([t("Books", "សៀវភៅ"), formatMoney(o.quote.subtotal)]);
  if (o.quote.discount) details.push([t("Discount", "បញ្ចុះតម្លៃ"), `−${formatMoney(o.quote.discount)}`]);
  details.push([t("Delivery", "ការដឹកជញ្ជូន"), formatMoney(taxSummary(o.quote).delivery)]);
  if (addedTax) details.push([t(addedTax.en, addedTax.km), formatMoney(o.quote.tax)]);
  details.push([
    event === "sponsorship-requested"
      ? t("Requested total (not yet approved)", "សរុបដែលស្នើសុំ (មិនទាន់អនុម័ត)")
      : hasDonation ? donation("total") : t("Total", "សរុប"),
    formatMoney(o.quote.total),
  ]);
  if (o.refunded) details.push([t("Refund recorded", "ប្រាក់ដែលបានបង្វិល"), formatMoney(o.refunded)]);
  details.push([
    t("Payment method", "វិធីទូទាត់"),
    receiptPaymentMethod(o.method, o.cash, o.quote.total, o.locale, o.external_payment?.label, t),
  ]);
  return {
    subject,
    ...emailMessage({
      locale: o.locale,
      display: display ? { code: display.code, direction: display.direction, text: t } : undefined,
      shop,
      category,
      title,
      reference: o.reference,
      greeting: t("Hello {name},", "សួស្តី {name}។").replace("{name}", () => o.customer.name),
      paragraphs: [
        intro,
        ...(stage && copy?.message !== defaultCopy?.message ? [sponsorshipEmailFact(stage, o.locale)] : []),
        payment,
        ...(expiry ? [expiry.trim()] : []),
      ],
      ...(orderAcknowledgement(o, o.locale)?.showPickupLocation
        ? {
            pickup: {
              title: t("Pick up at our office", "មកយកនៅការិយាល័យរបស់យើង"),
              address: pickupAddress(pickup, o.locale),
              hours: pickup.hours[o.locale],
              hoursLabel: t("Office hours", "ម៉ោងធ្វើការ"),
              phone: pickup.phone,
              phoneLabel: t("Shop phone", "លេខទូរស័ព្ទហាង"),
              directions: directions ? {
                label: t("Get directions to the office", "មើលផ្លូវទៅការិយាល័យ"),
                url: directions,
              } : undefined,
            },
          }
        : {}),
      details,
      ...(event.startsWith("sponsorship-offer-") && s?.note && s.note !== copy?.message
        ? {
            note: {
              title: t("Message from the shop", "សារពីហាង"),
              text: s.note,
            },
          }
        : {}),
      action: { label: action, url },
    }),
  };
}
