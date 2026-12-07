"use client";
import brand from "@/domain/brand.json";
import { startStorefrontNavigation } from "@/components/navigation-progress";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Plus, Check } from "lucide-react";
import { sponsorshipEligible } from "@/domain/sponsorship";
import { useSelection } from "./selection";
import { loadCart, saveCart } from "./selection-store";
import { titleOf, type Locale, type Product } from "@/domain/types";
import { isOrderable } from "@/domain/catalog";
import { formatMoney } from "@/domain/money";
import { words } from "./i18n";
import { BookResources } from "./book-resources";
import { bookResources } from "@/domain/book-resources";
import { donationText } from "@/domain/donation";
export function ProductForm({
  product: p,
  locale,
  downloadSignup = false,
}: {
  product: Product;
  locale: Locale;
  downloadSignup?: boolean;
}) {
  const w = words[locale],
    km = locale === "km";
  const { mode, copy, donationMode } = useSelection(locale);
  const donation = donationText(locale);
  const [quantity, setQuantity] = useState(1),
    [added, setAdded] = useState(false),
    [error, setError] = useState("");
  const unavailable = !isOrderable(p);
  if (p.ebookOnly)
    return (
      <div className="ebook-access" data-analytics-product={p.id}>
        <p className="ebook-format">{w.ebookOnly}</p>
        <p className="product-price">{w.freeEbook}</p>
        <p className="ebook-help">{w.ebookHelp}</p>
        <BookResources
          resources={bookResources(p)}
          locale={locale}
          productId={p.id}
          signup={downloadSignup}
        />
      </div>
    );
  function add(buy = false, sponsor = false) {
    try {
      const item = {
        productId: p.id,
        quantity,
      };
      if (buy) {
        sessionStorage.setItem(`${brand.site.namespace}-buy-now`, JSON.stringify([item]));
        const href = `/${locale}/checkout?buy=1${sponsor ? `&sponsor=${encodeURIComponent(p.id)}` : ""}`;
        startStorefrontNavigation(href);
        location.href = href;
        return;
      }
      const cart = loadCart(),
        old = cart.find((l) => l.productId === p.id);
      if (old) {
        const qty = mode === "favorites" ? quantity : old.quantity + quantity;
        Object.assign(old, item, { quantity: qty });
        delete old.chosenPrice;
        delete old.sponsorship;
      } else cart.push(item);
      saveCart(cart);
      setAdded(true);
    } catch {
      setError(
        km
          ? "មិនអាចរក្សាទុកបានទេ។ សូមព្យាយាមម្ដងទៀត។"
          : "Your selection could not be saved. Enable browser storage and retry.",
      );
    }
  }
  return (
    <div className="product-form" data-analytics-product={p.id}>
      <p className="product-price">
        {p.price === 0 ? w.free : (
          <>
            {donationMode ? `${donation("perBook")} · ` : ""}
            {formatMoney(p.price)}
          </>
        )}
      </p>
      <div className="product-actions">
        <div className="quantity-label">
          <span>{w.quantity}</span>
          <QuantityStepper
            value={quantity}
            onChange={setQuantity}
            label={w.quantity}
            locale={locale}
            disabled={unavailable}
          />
        </div>
        <Button
          variant="default"
          disabled={unavailable}
          className="button"
          onClick={() => add(true)}
        >
          {unavailable ? w.unavailable : donationMode ? donation("orderNow") : w.buy}
        </Button>
        <Button
          variant="secondary"
          disabled={unavailable}
          className="secondary"
          onClick={() => add()}
        >
          {added ? <Check size={18} /> : <Plus size={18} />}{" "}
          {added ? copy.saved : copy.add}
        </Button>
      </div>
      {unavailable ||
      p.stockStatus === "onbackorder" ||
      (p.backorder && (p.available ?? 0) < 1) ? (
        <p className="stock-note">
          {unavailable
            ? w.unavailable
            : km
              ? "អាចបញ្ជាទិញទុកជាមុន"
              : "Available on backorder"}
        </p>
      ) : null}
      {sponsorshipEligible(p) ? (
        <section className="sponsorship-entry">
          <p>
            {donationMode
              ? km
                ? "ត្រូវការជំនួយជាមួយការបរិច្ចាគសម្រាប់សៀវភៅនេះ?"
                : "Need help with the donation amount for this book?"
              : km
              ? "ត្រូវការជំនួយសម្រាប់ទិញសៀវភៅនេះ?"
              : "Need help with the cost of this book?"}
          </p>
          <Button
            variant="secondary"
            type="button"
            disabled={unavailable}
            onClick={() => add(true, true)}
          >
            {km ? "ស្នើសុំការឧបត្ថម្ភ" : "Request sponsorship"}
          </Button>
        </section>
      ) : null}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
