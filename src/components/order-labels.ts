import type { Locale } from "@/domain/types";
export function fulfillmentLabel(state: string, locale: Locale = "en") {
  const labels: Record<string, [string, string]> = {
    unfulfilled: ["Not started", "មិនទាន់រៀបចំ"],
    preparing: ["Preparing", "កំពុងរៀបចំ"],
    ready: ["Ready for pickup", "រួចរាល់សម្រាប់មកយក"],
    dispatched: ["Dispatched", "បានផ្ញើចេញ"],
    collected: ["Collected", "បានមកយក"],
    delivered: ["Delivered", "បានដឹកជញ្ជូន"],
  };
  return labels[state]?.[locale === "km" ? 1 : 0] || state;
}
export function paymentLabel(state: string, locale: Locale = "en") {
  const labels: Record<string, [string, string]> = {
    unpaid: ["Not paid", "មិនទាន់បង់ប្រាក់"],
    pending: ["Payment pending", "កំពុងរង់ចាំការទូទាត់"],
    confirmed: ["Paid", "បានបង់ប្រាក់"],
    refunded: ["Refunded", "បានសងប្រាក់វិញ"],
    "partially-refunded": ["Partially refunded", "បានសងប្រាក់មួយផ្នែកវិញ"],
  };
  return labels[state]?.[locale === "km" ? 1 : 0] || state;
}
