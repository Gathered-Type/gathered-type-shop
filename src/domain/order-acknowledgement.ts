import brand from "@/domain/brand.json";
import type { Locale, Order } from "./types";

export type OrderAcknowledgement = {
  kind: string;
  title: string;
  message: string;
  next: string;
  showPickupLocation: boolean;
};
type StatusOrder = Pick<
  Order,
  | "state"
  | "payment"
  | "method"
  | "channel"
  | "fulfillment"
  | "quote"
  | "sponsorship"
  | "exception"
  | "donation_mode"
>;
export function orderAcknowledgement(
  order: StatusOrder,
  locale: Locale,
  text = (en: string, km: string) => (locale === "km" ? km : en),
): OrderAcknowledgement | null {
  const paid = ["confirmed", "partially-refunded", "refunded"].includes(
    order.payment,
  );
  if (order.state === "cancelled")
    return {
      kind: "cancelled",
      title: text("This order was cancelled", "ការបញ្ជាទិញនេះត្រូវបានបោះបង់"),
      message: paid
        ? text(
            "A payment is recorded for this cancelled order. Please contact the shop so we can review it with you.",
            "មានការទូទាត់ដែលបានកត់ត្រាសម្រាប់ការបញ្ជាទិញដែលបានបោះបង់នេះ។ សូមទាក់ទងហាងដើម្បីពិនិត្យជាមួយយើង។",
          )
        : text(
            "No collection or delivery is scheduled for this order.",
            "មិនមានការរៀបចំមកយក ឬដឹកជញ្ជូនសម្រាប់ការបញ្ជាទិញនេះទេ។",
          ),
      next: "",
      showPickupLocation: false,
    };
  // The sponsorship component owns the request/offer/expiry instructions.
  if (order.sponsorship && order.sponsorship.status !== "accepted") return null;
  if (["refunded", "partially-refunded"].includes(order.payment))
    return {
      kind: order.payment,
      title: text(
        order.payment === "refunded"
          ? "Your payment was refunded"
          : "Part of your payment was refunded",
        order.payment === "refunded"
          ? "ប្រាក់របស់អ្នកត្រូវបានសងវិញ"
          : "ប្រាក់របស់អ្នកត្រូវបានសងមួយផ្នែកវិញ",
      ),
      message: text(
        "The refund is recorded on this order. Please contact the shop about any remaining books or delivery arrangements.",
        "ការសងប្រាក់ត្រូវបានកត់ត្រានៅលើការបញ្ជាទិញនេះ។ សូមទាក់ទងហាងអំពីសៀវភៅដែលនៅសល់ ឬការដឹកជញ្ជូន។",
      ),
      next: "",
      showPickupLocation: false,
    };
  if (order.exception)
    return {
      kind: "review",
      title: text(
        paid
          ? "Payment received — your order needs review"
          : "Your order needs review",
        paid
          ? "បានទទួលប្រាក់ — ការបញ្ជាទិញត្រូវការពិនិត្យ"
          : "ការបញ្ជាទិញរបស់អ្នកត្រូវការពិនិត្យ",
      ),
      message: text(
        "Please contact the shop and quote your order number before collecting books or arranging delivery.",
        "សូមទាក់ទងហាង និងប្រាប់លេខបញ្ជាទិញរបស់អ្នក មុនពេលមកយកសៀវភៅ ឬរៀបចំការដឹកជញ្ជូន។",
      ),
      next: "",
      showPickupLocation: false,
    };
  const free = order.quote.total === 0;
  const international=order.method==="stripe"||order.method==="paypal";
  const bank = order.method === "payway"||international;
  const counter = order.channel === "pos";
  const result: OrderAcknowledgement = {
    kind: free
      ? "free"
      : paid
        ? bank
          ? "payway-paid"
          : "paid"
        : bank
          ? "payway-pending"
          : "pay-in-person",
    title: text(
      free
        ? "Thank you — your order is confirmed"
        : paid
          ? bank
            ? "Thank you — your payment is confirmed"
            : "Thank you — payment received"
          : "Thank you — your order is saved",
      free
        ? "សូមអរគុណ — ការបញ្ជាទិញរបស់អ្នកត្រូវបានបញ្ជាក់"
        : paid
          ? bank
            ? "សូមអរគុណ — ការទូទាត់របស់អ្នកត្រូវបានបញ្ជាក់"
            : "សូមអរគុណ — បានទទួលការទូទាត់"
          : "សូមអរគុណ — ការបញ្ជាទិញរបស់អ្នកត្រូវបានរក្សាទុក",
    ),
    message: free
      ? text(
          "No payment is required for this order.",
          "មិនត្រូវការបង់ប្រាក់សម្រាប់ការបញ្ជាទិញនេះទេ។",
        )
      : paid
        ? bank && !international
          ? text(
              "ABA PayWay has confirmed your payment. Keep this order number for your records.",
              "ABA PayWay បានបញ្ជាក់ការទូទាត់របស់អ្នក។ សូមរក្សាទុកលេខបញ្ជាទិញនេះ។",
            )
          : text(
              "Your payment has been received. Keep this order number for your records.",
              "យើងបានទទួលការទូទាត់របស់អ្នក។ សូមរក្សាទុកលេខបញ្ជាទិញនេះ។",
            )
        : international ? text("We are checking payment with your provider. Keep this page open.","យើងកំពុងផ្ទៀងផ្ទាត់ការទូទាត់។ សូមទុកទំព័រនេះបើក។") : bank
          ? text(
              "Payment is not confirmed yet. If you have already paid, keep this page open while we check with ABA. It updates automatically.",
              "មិនទាន់មានការបញ្ជាក់ការទូទាត់ទេ។ ប្រសិនបើអ្នកបានបង់ប្រាក់រួច សូមទុកទំព័រនេះបើក ខណៈយើងពិនិត្យជាមួយ ABA។ ទំព័រនេះនឹងធ្វើបច្ចុប្បន្នភាពដោយស្វ័យប្រវត្តិ។",
            )
          : order.quote.requiresShipping === false
            ? text(
                "Payment is still due. Please arrange payment with the shop.",
                "មិនទាន់បានបង់ប្រាក់ទេ។ សូមរៀបចំការទូទាត់ជាមួយហាង។",
              )
            : counter
              ? text(
                  "Please pay the staff to complete your purchase.",
                  "សូមបង់ប្រាក់ជូនបុគ្គលិកដើម្បីបញ្ចប់ការទិញ។",
                )
              : order.quote.method === "delivery"
                ? text(
                    "Payment is still due. Please arrange payment with the shop before your books are sent.",
                    "មិនទាន់បានបង់ប្រាក់ទេ។ សូមរៀបចំការទូទាត់ជាមួយហាង មុនពេលផ្ញើសៀវភៅ។",
                  )
                : text(
                    "Please pay when you collect your books at the office.",
                    "សូមបង់ប្រាក់ពេលអ្នកមកយកសៀវភៅនៅការិយាល័យ។",
                  ),
    next: "",
    showPickupLocation: false,
  };
  if (order.donation_mode && !free && paid)
    result.title = text("Thank you for your donation", "សូមអរគុណសម្រាប់ការបរិច្ចាគរបស់អ្នក");
  if (order.donation_mode && !paid && !bank && counter)
    result.message = text(
      "Please make your donation with the staff.",
      "សូមផ្តល់ប្រាក់បរិច្ចាគជូនបុគ្គលិក។",
    );
  if (order.quote.requiresShipping === false) {
    result.next = text(
      "No physical collection or delivery is needed. Contact the shop if you need help with your order.",
      "មិនត្រូវការមកយក ឬដឹកជញ្ជូនសៀវភៅទេ។ សូមទាក់ទងហាង ប្រសិនបើអ្នកត្រូវការជំនួយអំពីការបញ្ជាទិញ។",
    );
  } else if (order.fulfillment === "collected") {
    result.next = order.donation_mode ? text(
      "Your books have been collected.",
      "សៀវភៅរបស់អ្នកត្រូវបានមកយករួចហើយ។",
    ) : text(
      `Your books have been collected. Thank you for shopping with ${brand.site.thanksName.en || brand.shortName}.`,
      `សៀវភៅរបស់អ្នកត្រូវបានមកយករួចហើយ។ សូមអរគុណដែលបានទិញពី ${brand.site.thanksName.km || brand.name.km}។`,
    );
  } else if (order.fulfillment === "delivered") {
    result.next = order.donation_mode ? text(
      "Your books have been delivered.",
      "សៀវភៅរបស់អ្នកត្រូវបានដឹកជញ្ជូនរួចហើយ។",
    ) : text(
      `Your books have been delivered. Thank you for shopping with ${brand.site.thanksName.en || brand.shortName}.`,
      `សៀវភៅរបស់អ្នកត្រូវបានដឹកជញ្ជូនរួចហើយ។ សូមអរគុណដែលបានទិញពី ${brand.site.thanksName.km || brand.name.km}។`,
    );
  } else if (order.quote.method === "delivery") {
    result.next =
      order.fulfillment === "dispatched"
        ? text(
            "Your books have been sent. Contact the shop if you need help with the delivery.",
            "សៀវភៅរបស់អ្នកត្រូវបានផ្ញើចេញហើយ។ សូមទាក់ទងហាង ប្រសិនបើអ្នកត្រូវការជំនួយអំពីការដឹកជញ្ជូន។",
          )
        : paid
          ? text(
              "We will prepare your books and contact you to arrange bus or tuk-tuk delivery.",
              "យើងនឹងរៀបចំសៀវភៅ និងទាក់ទងអ្នកដើម្បីរៀបចំដឹកតាមឡានក្រុង ឬតុកតុក។",
            )
          : text(
              "We will contact you to confirm payment and arrange bus or tuk-tuk delivery.",
              "យើងនឹងទាក់ទងអ្នកដើម្បីបញ្ជាក់ការទូទាត់ និងរៀបចំដឹកតាមឡានក្រុង ឬតុកតុក។",
            );
  } else if (counter) {
    result.next = paid
      ? text(
          "Please show this confirmation to the staff to collect your books.",
          "សូមបង្ហាញការបញ្ជាក់នេះដល់បុគ្គលិកដើម្បីយកសៀវភៅ។",
        )
      : text(
          "The staff will hand over your books after payment is confirmed.",
          "បុគ្គលិកនឹងប្រគល់សៀវភៅជូនអ្នក បន្ទាប់ពីការទូទាត់ត្រូវបានបញ្ជាក់។",
        );
  } else {
    result.showPickupLocation = true;
    result.next =
      order.fulfillment === "ready"
        ? text(
            "Your books are ready for pickup. Bring your order number when you visit the office.",
            "សៀវភៅរបស់អ្នករួចរាល់សម្រាប់មកយក។ សូមយកលេខបញ្ជាទិញមកជាមួយ ពេលមកការិយាល័យ។",
          )
        : text(
            "We will contact you when your books are ready for pickup. Please wait for that confirmation before visiting.",
            "យើងនឹងទាក់ទងអ្នកពេលសៀវភៅរួចរាល់សម្រាប់មកយក។ សូមរង់ចាំការបញ្ជាក់នោះ មុនពេលមកការិយាល័យ។",
          );
  }
  return result;
}
