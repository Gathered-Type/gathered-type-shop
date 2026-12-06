import { commerceText, type CommerceLocale } from "@/domain/storefront-localization";
import type { Locale, Order } from "@/domain/types";
import { orderAcknowledgement } from "@/domain/order-acknowledgement";
import { PickupInfo } from "./pickup";
import { StatusIcon, type StatusTone } from "./ui/status-message";
import type { PickupContact } from "@/domain/pickup";

export function OrderAcknowledgement({
  order,
  locale,
  pickup,
  display,
}: {
  order: Order;
  locale: Locale;
  pickup: PickupContact;
  display?: CommerceLocale;
}) {
  const text = commerceText(locale, display);
  const message = orderAcknowledgement(order, locale, text);
  if (!message) return null;
  const tone: StatusTone = ["free", "paid", "payway-paid"].includes(message.kind)
    ? "success"
    : message.kind === "payway-pending" || message.kind === "review"
      ? "warning"
      : "info";
  return (
    <section
      className="order-acknowledgement status-surface no-print"
      tabIndex={-1}
      aria-label={text("Order confirmation and next steps", "ការបញ្ជាក់ការបញ្ជាទិញ និងជំហានបន្ទាប់")}
      aria-live="polite"
      aria-atomic="true"
      data-kind={message.kind}
      data-tone={tone}
    >
      <h2 className="status-heading">
        <StatusIcon tone={tone} />
        <span>{message.title}</span>
      </h2>
      <p>{message.message}</p>
      {message.next ? <p className="order-next-step">{message.next}</p> : null}
      {message.showPickupLocation ? <PickupInfo locale={locale} contact={pickup} display={display} /> : null}
    </section>
  );
}
