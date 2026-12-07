"use client";
import { LoadingRegion, Skeleton } from "./ui/loading";
import { SelectionSkeleton } from "./storefront-loading";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { StorefrontLink as Link, startStorefrontNavigation } from "@/components/navigation-progress";
import type { CartItem, Locale, Product, Quote } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { api, loadCart, saveCart } from "./shop";
import { useSelection } from "./selection";
import { PendingOrders } from "./your-orders";
import { words } from "./i18n";
import { donationText } from "@/domain/donation";
import {
  commerceText,
  quantityTranslations,
  translatedBook,
  type CommerceLocale,
} from "@/domain/storefront-localization";
import { SelectedPrice } from "./selected-price";
import { sponsorshipEligible } from "@/domain/sponsorship";
import { ArrowLeft, ArrowRight, Heart, ShoppingBag } from "lucide-react";
export function Cart({
  products,
  locale,
  display,
}: {
  products: Product[];
  locale: Locale;
  display?: CommerceLocale;
}) {
  const { copy: channelCopy, mode, donationMode } = useSelection(locale);
  const copy = display
    ? { ...channelCopy, ...display.messages[mode], ...display.commerce.selection[mode] }
    : channelCopy;
  const text = commerceText(locale, display);
  const donation = donationText(locale, display);
  const code = display?.code || locale;
  const w = { ...words[locale], ...display?.commerce.words },
    [items, setItems] = useState<CartItem[]>([]),
    [ready, setReady] = useState(false),
    [quote, setQuote] = useState<Quote | null>(null),
    [error, setError] = useState("");
  const checkout = donationMode ? donation("continue") : w.checkout;
  useEffect(() => {
    setItems(loadCart());
    setReady(true);
  }, []);
  useEffect(() => {
    let live = true;
    setQuote(null);
    setError("");
    if (items.some((item) => products.find((p) => p.id === item.productId)?.ebookOnly)) {
      setError(
        text(
          "A selected book is now a free eBook. Open it to download, then remove it from this order.",
          "សៀវភៅដែលបានជ្រើសរើសឥឡូវនេះជាសៀវភៅអេឡិចត្រូនិកឥតគិតថ្លៃ។ សូមបើកដើម្បីទាញយក រួចលុបចេញពីការបញ្ជាទិញនេះ។",
        ),
      );
      return;
    }
    if (items.length)
      api("quote", { items, locale, method: "pickup" })
        .then((q) => {
          if (live) setQuote(q);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [items, locale, products]);
  function edit(next: CartItem[]) {
    try {
      saveCart(next);
      setItems(next);
    } catch {
      setError(
        text(
          "Your selection could not be saved. Enable browser storage and retry.",
          "មិនអាចរក្សាទុកបានទេ។ សូមបើកការរក្សាទុកក្នុងកម្មវិធីរុករក ហើយព្យាយាមម្ដងទៀត។",
        ),
      );
    }
  }
  const Container = display ? "div" : "main";
  return (
    <Container id={display ? undefined : "main"} className="cart-page">
      <Link className="back-link" href={`/${code}#books`}>
        <ArrowLeft size={17} />
        {w.back}
      </Link>
      <h1>{copy.name}</h1>
      <p className="selection-help">{donationMode ? donation("selectionHelp") : copy.help}</p>
      {ready ? <PendingOrders locale={locale} display={display} /> : null}
      {!ready ? (
        <LoadingRegion
          label={text("Loading your books…", "កំពុងផ្ទុកសៀវភៅ…")}
          indicator={<SelectionSkeleton />}
        />
      ) : !items.length ? (
        <section className="empty">
          {mode === "favorites" ? <Heart size={34} /> : <ShoppingBag size={34} />}
          <p>{copy.empty}</p>
          <Link className="button" href={`/${code}#books`}>
            {w.back}
          </Link>
        </section>
      ) : (
        <div className="cart-layout">
          <div className="cart-list">
            {items.map((item) => {
              const p = products.find((p) => p.id === item.productId),
                name =
                  p && display
                    ? translatedBook(p, display).title
                    : { text: p ? titleOf(p, locale) : w.unavailable, lang: undefined };
              return (
                <article className="cart-item" key={item.productId}>
                  {p?.images[0] ? <img src={p.images[0]} alt="" width={100} height={100} /> : <div />}
                  <div>
                    <h2>
                      {p ? (
                        <Link
                          href={`/${code}/product/${encodeURIComponent(p.slug[locale] || "")}`}
                          lang={name.lang}
                        >
                          {name.text}
                        </Link>
                      ) : (
                        name.text
                      )}
                    </h2>
                    {p && (!donationMode || p.ebookOnly) ? (
                      <p className="cart-unit-price">
                        {p.ebookOnly ? (
                          w.freeEbook
                        ) : (
                          <>
                            {formatMoney(p.price)} {text("per book", "ក្នុងមួយក្បាល")}
                          </>
                        )}
                      </p>
                    ) : null}
                    {p?.ebookOnly ? (
                      <Link className="download-button" href={`/${code}/product/${p.slug[locale]}`}>
                        {w.getEbook}
                      </Link>
                    ) : (
                      <div className="quantity-label">
                        <span>{w.quantity}</span>
                        <QuantityStepper
                          value={item.quantity}
                          label={w.quantity}
                          locale={locale}
                          controls={quantityTranslations(display)}
                          onChange={(n) =>
                            edit(
                              items.map((x) => (x.productId === item.productId ? { ...x, quantity: n } : x)),
                            )
                          }
                        />
                      </div>
                    )}
                    {p && !p.ebookOnly ? (
                      <SelectedPrice
                        item={item}
                        product={p}
                        locale={locale}
                        display={display}
                        donationMode={donationMode}
                        onRequest={() => {
                          const href = `/${code}/checkout?sponsor=${encodeURIComponent(item.productId)}`;
                          startStorefrontNavigation(href);
                          location.href = href;
                        }}
                        onChange={(next) =>
                          edit(items.map((i) => (i.productId === next.productId ? next : i)))
                        }
                      />
                    ) : null}
                    <Button
                      variant="link"
                      size="inline"
                      className="text-button"
                      onClick={() => edit(items.filter((x) => x.productId !== item.productId))}
                    >
                      {copy.remove}
                    </Button>
                  </div>
                  <strong>
                    {p && !p.ebookOnly ? formatMoney((item.chosenPrice ?? p.price) * item.quantity) : ""}
                  </strong>
                </article>
              );
            })}
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <aside className="cart-total">
            <h2>{text("Your selection", "សៀវភៅដែលបានជ្រើសរើស")}</h2>
            <p>
              {quote?.requiresSponsorship
                ? text("Requested subtotal", "សរុបដែលបានស្នើ")
                : donationMode ? donation("booksSubtotal") : text("Books subtotal", "សរុបតម្លៃសៀវភៅ")}{" "}
              {quote || error ? (
                <strong>{quote ? formatMoney(quote.total) : "—"}</strong>
              ) : (
                <span className="cart-total-loading">
                  <LoadingRegion
                    as="span"
                    label={text("Calculating…", "កំពុងគណនា…")}
                    indicator={<Skeleton width={48} />}
                  />
                </span>
              )}
              <br />
              <small>
                {donationMode
                  ? donation("collectionHelp")
                  : text("Pickup or delivery is selected at checkout.", "ជ្រើសរើសការមកយក ឬការដឹកជញ្ជូននៅពេលទូទាត់។")}
              </small>
            </p>
            {quote ? (
              <Link className="button" href={`/${code}/checkout`}>
                {checkout}
                <ArrowRight size={17} />
              </Link>
            ) : (
              <Button variant="default" className="button" disabled>
                {checkout}
              </Button>
            )}
            {items.some((item) => products.some((p) => p.id === item.productId && sponsorshipEligible(p))) ? (
              quote ? (
                <Button asChild variant="secondary">
                  <Link href={`/${code}/checkout?sponsor=all`}>
                    {text("Request sponsorship for these books", "ស្នើសុំការឧបត្ថម្ភសម្រាប់សៀវភៅទាំងនេះ")}
                  </Link>
                </Button>
              ) : !error ? (
                <div className="cart-pending-sponsorship" aria-hidden="true">
                  <div className="ui-loading-reveal">
                    <Skeleton kind="button" />
                  </div>
                </div>
              ) : null
            ) : null}
            <Link href={`/${code}#books`}>{w.back}</Link>
          </aside>
        </div>
      )}
    </Container>
  );
}
