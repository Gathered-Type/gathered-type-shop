import type { Order } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { originalReceiptIdentity } from "./receipt-identity";
import { receiptPaymentMethod, } from "@/domain/receipts";
import { shopOrigins } from "./storefront-urls";
import { emailMessage } from "./email-template";

export function staffOrderEmail(o: Order, event: string) {
  const sponsor = event === "sponsorship-requested";
  const paid = o.payment === "confirmed";
  const title = sponsor
    ? "Sponsorship request — review needed"
    : paid
      ? "Paid order — check fulfillment"
      : "New order — payment pending";
  const action = sponsor
    ? "Review sponsorship request"
    : paid
      ? "Open order and check fulfillment"
      : "Review order and payment";
  const shop = o.receipt ?? originalReceiptIdentity;
  const url = `${shopOrigins().app}/staff#${sponsor ? "sponsorship" : "orders"}/${encodeURIComponent(o.reference)}`;
  const details: [string, string][] = [
    ["Customer", o.customer.name],
    ["Phone", o.customer.phone || "Not supplied"],
    ...(o.customer.email
      ? [["Email", o.customer.email] as [string, string]]
      : []),
    ...o.quote.lines.map(
      (l) =>
        [`${l.quantity} × ${l.title}`, `${formatMoney(l.unit)} each`] as [
          string,
          string,
        ],
    ),
    [
      sponsor ? "Requested total (not yet approved)" : "Order total",
      formatMoney(o.quote.total),
    ],
    [
      "Payment",
      sponsor
        ? "Not payable — awaiting review and customer confirmation"
        : paid
          ? "Confirmed"
          : "Not confirmed",
    ],
    [
      "Payment method",
      receiptPaymentMethod(
        o.method,
        o.cash,
        o.quote.total,
        "en",
        o.external_payment?.label,
      ),
    ],
    ["Handover", o.quote.method === "delivery" ? "Delivery" : "Office pickup"],
  ];
  return {
    subject: `${title} · ${o.customer.name} · ${o.reference} | ${shop.displayName}`,
    ...emailMessage({
      shop,
      category: "Staff action",
      title,
      reference: o.reference,
      paragraphs: [
        sponsor
          ? `${o.customer.name} has requested book sponsorship. Review the requested contribution and explanation, then approve a price, offer a different contribution, or decline sponsorship in the staff workspace. No payment or stock reservation has been made.`
          : paid
            ? `${o.customer.name}'s payment is confirmed. Check the order's current status before preparing the books or arranging pickup or delivery.`
            : `${o.customer.name} placed an order. Review the selected payment method and any customer instructions. Verify or collect payment through the staff workflow before handing over books.`,
        "Sign in with an authorized staff account to continue. The button opens this order; it does not change its status.",
      ],
      details,
      ...(sponsor
        ? {
            note: {
              title: "Customer request",
              text: [
                o.customer.notes?.trim()
                  ? `Customer message:\n${o.customer.notes}`
                  : "",
                ...(o.sponsorship?.lines || []).map(
                  (l) =>
                    `Reason for requesting sponsorship:\n${l.reason}\nSought sponsorship elsewhere: ${l.soughtElsewhere ? "Yes" : "No"}`,
                ),
              ]
                .filter(Boolean)
                .join("\n\n"),
            },
          }
        : {}),
      action: { label: action, url },
    }),
  };
}
