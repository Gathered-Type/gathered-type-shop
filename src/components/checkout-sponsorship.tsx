"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import type { CartItem, Locale, Product } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { requestsSponsorship, sponsorshipEligible } from "@/domain/sponsorship";
import { formatMoney } from "@/domain/money";
import { SponsorshipForm } from "./sponsorship-form";

export function CheckoutSponsorship({
  products,
  items,
  locale,
  editing,
  onEdit,
  onSave,
  onQuantityChange,
  disabled,
}: {
  products: Product[];
  items: CartItem[];
  locale: Locale;
  editing: string | null;
  onEdit: (id: string | null) => void;
  onSave: (item: CartItem) => void;
  onQuantityChange: (id: string, quantity: number) => void;
  disabled: boolean;
}) {
  const km = locale === "km";
  const trigger = useRef<HTMLButtonElement>(null);
  const eligible = items.flatMap((item) => {
    const product = products.find((p) => p.id === item.productId);
    return product && sponsorshipEligible(product) ? [{ item, product }] : [];
  });
  const requested = requestsSponsorship(items);
  if (!eligible.length)
    return (
      <p className="checkout-sponsorship-unavailable">
        {km
          ? "ការឧបត្ថម្ភមានសម្រាប់សៀវភៅជាភាសាខ្មែរប៉ុណ្ណោះ។"
          : "Sponsorship is available for Khmer-language books only."}
      </p>
    );

  function close() {
    onEdit(null);
    trigger.current?.focus();
  }
  return (
    <section
      className="checkout-sponsorship"
      id="checkout-sponsorship"
      aria-labelledby="checkout-sponsorship-heading"
    >
      <div className="checkout-sponsorship-intro">
        <div aria-live="polite">
          <h2 id="checkout-sponsorship-heading">
            {requested || editing
              ? km
                ? "ព័ត៌មានសំណើឧបត្ថម្ភ"
                : "Your sponsorship request"
              : km
                ? "ត្រូវការជំនួយសម្រាប់ទិញសៀវភៅ?"
                : "Need help with the cost?"}
          </h2>
          <p>
            {editing
              ? km
                ? "ជ្រើសរើសចំនួន និងតម្លៃដែលអ្នកអាចបង់ រួចរក្សាទុកសំណើ និងបំពេញព័ត៌មានទំនាក់ទំនងខាងក្រោម។"
                : "Choose quantities and contributions, save the request details, then complete your contact and delivery information below."
              : requested
                ? km
                  ? "បំពេញព័ត៌មានទំនាក់ទំនងខាងក្រោម ហើយផ្ញើសំណើ។ យើងនឹងផ្ញើតម្លៃតាមអ៊ីមែលឱ្យអ្នកបញ្ជាក់ មុនពេលបង់ប្រាក់។"
                  : "Complete your details below and submit your request. We will email an offer for you to confirm before payment."
                : km
                  ? "អ្នកអាចស្នើសុំការឧបត្ថម្ភសម្រាប់សៀវភៅជាភាសាខ្មែរ រួមទាំងស្នើសុំដោយឥតគិតថ្លៃ។ រាល់សំណើត្រូវការការពិនិត្យ និងការអនុម័ត។"
                  : "You can request sponsorship for Khmer-language books, including free copies. Every request is reviewed before payment."}
          </p>
        </div>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-expanded={!!editing}
          aria-controls="checkout-sponsorship-books"
          onClick={() =>
            editing
              ? close()
              : onEdit(
                  eligible.find(({ item }) => !item.sponsorship)?.item
                    .productId ?? eligible[0].item.productId,
                )
          }
        >
          {editing
            ? km
              ? "បិទព័ត៌មានសំណើ"
              : "Close request details"
            : requested
              ? km
                ? "កែព័ត៌មានសំណើឧបត្ថម្ភ"
                : "Edit sponsorship details"
              : km
                ? "ស្នើសុំការឧបត្ថម្ភ"
                : "Request sponsorship"}
        </Button>
      </div>
      <div id="checkout-sponsorship-books" hidden={!editing}>
        {eligible.map(({ item, product }) => (
          <div className="checkout-sponsorship-book" key={product.id}>
            <div className="checkout-sponsorship-book-heading">
              <div>
                <h3>{titleOf(product, locale)}</h3>
                <p>
                  {km ? "ចំនួន៖" : "Quantity:"} {item.quantity} ·{" "}
                  {km ? "តម្លៃធម្មតាក្នុងមួយក្បាល៖" : "Regular price per copy:"}{" "}
                  {formatMoney(product.price)}
                </p>
              </div>
              {editing !== product.id ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => onEdit(product.id)}
                >
                  {item.sponsorship
                    ? km
                      ? "កែសំណើឧបត្ថម្ភ"
                      : "Edit sponsorship request"
                    : km
                      ? "ស្នើសុំការឧបត្ថម្ភ"
                      : "Request sponsorship"}
                </Button>
              ) : null}
            </div>
            {editing === product.id ? (
              <SponsorshipForm
                key={product.id}
                autoFocus
                product={product}
                locale={locale}
                onQuantityChange={(n) => onQuantityChange(product.id, n)}
                initial={
                  item.sponsorship
                    ? item
                    : { productId: item.productId, quantity: item.quantity }
                }
                label={km ? "រក្សាទុកសំណើ" : "Save request details"}
                onSave={(next) => {
                  onSave(next);
                  close();
                }}
              />
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
