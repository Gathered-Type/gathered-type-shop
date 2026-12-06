"use client";
import { Button } from "@/components/ui/button";
import type { CartItem, Product, Locale } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { sponsorshipEligible } from "@/domain/sponsorship";
export function SelectedPrice({
  item,
  product: p,
  locale,
  onChange,
  onRequest,
  disabled = false,
}: {
  item: CartItem;
  product: Product;
  locale: Locale;
  onChange: (item: CartItem) => void;
  onRequest: () => void;
  disabled?: boolean;
}) {
  const km = locale === "km",
    eligible = sponsorshipEligible(p);
  return (
    <div className="selected-price">
      <p>
        {item.sponsorship
          ? km
            ? "តម្លៃដែលបានស្នើ"
            : "Requested price"
          : km
            ? "តម្លៃក្នុងមួយក្បាល"
            : "Price per copy"}
        : <strong>{formatMoney(item.chosenPrice ?? p.price)}</strong>
      </p>
      {item.sponsorship ? (
        <p className="muted">
          {km
            ? "ត្រូវការការអនុម័ត មុនពេលបង់ប្រាក់។"
            : "Requires review and approval before payment."}
        </p>
      ) : null}
      {eligible ? (
        <Button
          variant="secondary"
          type="button"
          disabled={disabled}
          onClick={onRequest}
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
      {item.sponsorship ||
      (item.chosenPrice !== undefined && item.chosenPrice !== p.price) ? (
        <Button
          variant="link"
          type="button"
          className="text-button"
          disabled={disabled}
          onClick={() =>
            onChange({ productId: item.productId, quantity: item.quantity })
          }
        >
          {km ? "ប្រើតម្លៃធម្មតា" : "Use regular price"} ({formatMoney(p.price)}
          )
        </Button>
      ) : null}
    </div>
  );
}
