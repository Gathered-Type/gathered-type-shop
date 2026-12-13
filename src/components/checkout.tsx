"use client";
import brand from "@/domain/brand.json";
import { LoadingRegion, LoadingWait } from "./ui/loading";
import { CheckoutSkeleton, ProtectedOrderSkeleton } from "./storefront-loading";
import { Form, RequiredKey } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { signupPhone } from "@/domain/download-signups";
import { fulfillmentLabel, paymentLabel } from "./order-labels";
import { gatewayNames,onlinePayment,hosted,type Gateway } from "@/domain/payment-options";
import { dismissPayWay, openPayWay } from "./payway-checkout";
import { OrderAcknowledgement } from "./order-acknowledgement";
import { keepUntilPaid, rememberOrder, settlePaid } from "./order-history";
import { SalesReceipt } from "./sales-receipt";
import { receiptDocumentKind } from "@/domain/receipts";
import { donationText } from "@/domain/donation";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { StorefrontLink as Link, startStorefrontNavigation } from "@/components/navigation-progress";
import type { CartItem, Locale, Order, Product, Quote } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { taxLabel, taxSummary } from "@/domain/tax";
import { PickupInfo } from "./pickup";
import type { PickupContact } from "@/domain/pickup";
import { useSelection } from "./selection";
import { words } from "./i18n";
import {
  commerceText,
  quantityTranslations,
  translatedBook,
  type CommerceLocale,
} from "@/domain/storefront-localization";
import { api, loadCart, saveCart } from "./shop";
import { SelectedPrice } from "./selected-price";
import { SponsorshipStatus } from "./sponsorship-status";
import { CheckoutSponsorship } from "./checkout-sponsorship";
import { useHumanCheck } from "./turnstile";
import { requestsSponsorship, sponsorshipEligible } from "@/domain/sponsorship";
import { ShoppingBag, ShieldCheck, ArrowLeft, ChevronDown, UserRound, Truck } from "lucide-react";
import { WalletCards } from "./ui/preserved-icons";
export function Checkout({
  products,
  locale,
  display,
  legacyItem,
  pickup,
}: {
  products: Product[];
  locale: Locale;
  display?: CommerceLocale;
  legacyItem?: CartItem;
  pickup: PickupContact;
}) {
  const { copy: channelCopy, mode, donationMode } = useSelection(locale);
  const copy = display
    ? { ...channelCopy, ...display.messages[mode], ...display.commerce.selection[mode] }
    : channelCopy;
  const text = commerceText(locale, display);
  const donation = donationText(locale, display);
  const code = display?.code || locale;
  const w = { ...words[locale], ...display?.commerce.words };
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  const [items, setItems] = useState<CartItem[]>([]);
  const [ready, setReady] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [method, setMethod] = useState<"pickup" | "delivery">("pickup");
  const [payment, setPayment] = useState<Gateway | "person">("person");
  const [gateways,setGateways]=useState<Gateway[]|null>(null);
  useEffect(()=>{
    let live=true;
    api("payments/options").then(({gateways:active})=>{
      if(live){setGateways(active);setPayment(active[0]??"person");}
    }).catch(()=>{if(live)setGateways([]);});
    return ()=>{live=false;};
  },[]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingQuote, setPendingQuote] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [requestProduct, setRequestProduct] = useState<string | null>(null);
  const sponsorship = requestsSponsorship(items);
  const requesting = sponsorship || !!requestProduct;
  const donationCheckout = donationMode && !requesting;
  const key = useRef("");
  const submitting = useRef(false);
  const human = useHumanCheck("checkout", locale);
  const buy = useRef(false);
  useEffect(() => {
    if (legacyItem) {
      sessionStorage.setItem(`${brand.site.namespace}-buy-now`, JSON.stringify([legacyItem]));
      const href = `/${code}/checkout?buy=1`;
      startStorefrontNavigation(href);
      location.replace(href);
      return;
    }
    buy.current = new URLSearchParams(location.search).get("buy") === "1";
    try {
      const selected: CartItem[] = buy.current
        ? JSON.parse(sessionStorage.getItem(`${brand.site.namespace}-buy-now`) || "[]")
        : loadCart();
      setItems(selected);
      const params = new URLSearchParams(location.search);
      const sponsor = params.get("sponsor");
      if (sponsor) {
        const target = selected.find(
          (item) =>
            (sponsor === "all" || item.productId === sponsor) &&
            products.some((p) => p.id === item.productId && sponsorshipEligible(p)),
        );
        if (target) {
          setRequestProduct(target.productId);
        }
        params.delete("sponsor");
        history.replaceState(history.state, "", location.pathname + (params.size ? `?${params}` : ""));
      }
      key.current = sessionStorage.getItem(`${brand.site.namespace}-order-key`) || crypto.randomUUID();
      sessionStorage.setItem(`${brand.site.namespace}-order-key`, key.current);
    } catch {
      setError(text("Enable browser storage to check out.", "Enable browser storage to check out."));
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready || !items.length) {
      setQuote(null);
      return;
    }
    const abort = new AbortController();
    setPendingQuote(true);
    setError("");
    api(
      "quote",
      {
        items,
        locale,
        method,
      },
      { signal: abort.signal },
    )
      .then((j) => {
        if (!abort.signal.aborted) setQuote(j);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          setError(e.message);
          setQuote(null);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setPendingQuote(false);
      });
    return () => abort.abort();
  }, [items, locale, method, ready]);
  function edit(next: CartItem[]) {
    if (requestProduct && !next.some((item) => item.productId === requestProduct)) setRequestProduct(null);
    setPendingQuote(true);
    setItems(next);
    if (buy.current) sessionStorage.setItem(`${brand.site.namespace}-buy-now`, JSON.stringify(next));
    else saveCart(next);
    key.current = crypto.randomUUID();
    sessionStorage.setItem(`${brand.site.namespace}-order-key`, key.current);
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!gateways || !quote || pendingQuote || busy || requestProduct || submitting.current) return;
    // Native submit events can arrive before React commits the disabled state.
    submitting.current = true;
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const customer = Object.fromEntries(
      ["name", "phone", "email", "organization", "address", "city", "notes"].map((k) => [
        k,
        String(f.get(k) || ""),
      ]),
    );
    const input = {
      items,
      locale,
      ...(display ? { displayLocale: display.code } : {}),
      method,
      payment,
      customer,
      ...(newsletterOptIn ? { newsletterOptIn: true } : {}),
      key: key.current,
    };
    try {
      if (sponsorship && !signupPhone(customer.phone))
        throw Error(
          text(brand.site.copy.sponsorshipPhone.en, brand.site.copy.sponsorshipPhone.km),
        );
      const saved = JSON.parse(sessionStorage.getItem(`${brand.site.namespace}-order-request`) || "null");
      if (saved && JSON.stringify(saved.input) !== JSON.stringify(input)) {
        key.current = crypto.randomUUID();
        input.key = key.current;
      }
      sessionStorage.setItem(`${brand.site.namespace}-order-request`, JSON.stringify({ input }));
      const { order, token } = await api("orders", {
        ...input,
        turnstile: await human.token(),
      });
      sessionStorage.removeItem(`${brand.site.namespace}-order-key`);
      sessionStorage.removeItem(`${brand.site.namespace}-order-request`);
      // This browser keeps the order's private link, so "Your orders" can
      // reopen it without the email.
      rememberOrder({
        id: order.id,
        token,
        reference: order.reference,
        locale,
        displayLocale: display?.code,
        placedAt: new Date().toISOString(),
      });
      if (buy.current) sessionStorage.removeItem(`${brand.site.namespace}-buy-now`);
      // A bank-paid order keeps its books until the provider confirms the payment.
      else if (onlinePayment(payment)) keepUntilPaid(order.id, items);
      else saveCart([]);
      // "Pay now": the order page opens hosted checkout as soon as it loads.
      if (onlinePayment(payment) && !sponsorship && quote.total > 0)
        sessionStorage.setItem(`${brand.site.namespace}-pay-now`, order.id);
      const href = `/${code}/orders/${order.id}#${token}`;
      startStorefrontNavigation(href);
      location.href = href;
    } catch (e) {
      const err = e as Error & { code?: string };
      setError(
        err.code?.startsWith("human_check") && locale === "km"
          ? "សូមបញ្ចប់ការត្រួតពិនិត្យសុវត្ថិភាព ហើយព្យាយាមម្ដងទៀត។"
          : err.message,
      );
      submitting.current = false;
      setBusy(false);
    }
  }
  if (!ready)
    return (
      <LoadingRegion label={text("Loading…", "កំពុងផ្ទុក…")} indicator={<CheckoutSkeleton locale={locale} donationMode={donationMode} display={display} />} />
    );
  if (!items.length)
    return (
      <section className="empty">
        <h1>{copy.empty}</h1>
        <Link className="button" href={`/${code}#books`}>
          {w.back}
        </Link>
      </section>
    );
  return (
    <>
      <div className="checkout-heading">
        <Link href={`/${code}/${mode === "favorites" ? "favorites" : "cart"}`} className="back-link">
          <ArrowLeft size={16} />
          {text("Your selected books", "សៀវភៅដែលអ្នកបានជ្រើសរើស")}
        </Link>
        <h1>
          {requesting
            ? text("Request sponsorship", "ស្នើសុំការឧបត្ថម្ភ")
            : donationCheckout ? donation("checkout") : w.checkout}
        </h1>
        <p>
          {donationCheckout ? donation("checkoutIntro") : text(
            "Your details, delivery and a clear order summary.",
            "ព័ត៌មានរបស់អ្នក ការដឹកជញ្ជូន និងសេចក្ដីសង្ខេបការបញ្ជាទិញ។",
          )}
        </p>
      </div>
      <CheckoutSponsorship
        products={products}
        items={items}
        locale={locale}
        editing={requestProduct}
        onEdit={setRequestProduct}
        disabled={busy}
        onQuantityChange={(id, quantity) =>
          edit(items.map((item) => (item.productId === id ? { ...item, quantity } : item)))
        }
        onSave={(next) => edit(items.map((item) => (item.productId === next.productId ? next : item)))}
      />
      <div className="checkout-grid">
        <Form
          lang={code}
          id="checkout-form"
          instructions={false}
          translateCopy={display ? text : undefined}
          onSubmit={submit}
          validate={(form) =>
            sponsorship && !signupPhone(String(new FormData(form).get("phone") || ""))
              ? [
                  {
                    name: "phone",
                    message: text(brand.site.copy.checkoutPhone.en, brand.site.copy.checkoutPhone.km),
                  },
                ]
              : []
          }
        >
          <fieldset disabled={busy}>
            <legend>
              <UserRound size={21} />
              {text("Contact details", "ព័ត៌មានទំនាក់ទំនង")}
            </legend>
            <div className="contact-fields">
              {(["name", "phone", "email", "organization"] as const).map((k) => (
                <FormLabel key={k}>
                  {k === "email" && requesting
                    ? text("Email for your sponsorship decision", "អ៊ីមែលសម្រាប់លទ្ធផលសំណើឧបត្ថម្ភ")
                    : w[k]}
                  <Input
                    name={k}
                    type={k === "email" ? "email" : k === "phone" ? "tel" : "text"}
                    required={["name", "phone"].includes(k) || (k === "email" && (requesting || newsletterOptIn))}
                    maxLength={k === "phone" ? 50 : 300}
                    autoComplete={
                      k === "name" ? "name" : k === "phone" ? "tel" : k === "email" ? "email" : "organization"
                    }
                  />
                </FormLabel>
              ))}
            </div>
            <FormLabel className="check">
              <Input type="checkbox" name="newsletterOptIn" checked={newsletterOptIn}
                onChange={(event) => setNewsletterOptIn(event.target.checked)} />
              {text("Email me book news (optional). I’ll confirm by email and can unsubscribe anytime.", "ខ្ញុំចង់ទទួលព័ត៌មានសៀវភៅតាមអ៊ីមែល (ស្រេចចិត្ត)។ ខ្ញុំនឹងបញ្ជាក់តាមអ៊ីមែល ហើយអាចឈប់ជាវបានគ្រប់ពេល។")}
            </FormLabel>
            <RequiredKey lang={code} label={text("Required", "ចាំបាច់")} />
          </fieldset>
          <fieldset disabled={busy}>
            <legend>
              <Truck size={21} />
              {w.shipping}
            </legend>
            <div className="delivery-options">
              <FormLabel className="radio">
                <Input
                  type="radio"
                  name="method"
                  checked={method === "pickup"}
                  onChange={() => setMethod("pickup")}
                />
                {w.pickup}
              </FormLabel>
              <FormLabel className="radio">
                <Input
                  type="radio"
                  name="method"
                  checked={method === "delivery"}
                  onChange={() => setMethod("delivery")}
                />
                {w.delivery}
              </FormLabel>
            </div>
            <p className="muted">{method === "pickup" ? w.pickupHelp : w.deliveryHelp}</p>
            {method === "pickup" ? <PickupInfo locale={locale} contact={pickup} display={display} /> : null}
            <div
              className="delivery-address"
              hidden={method !== "delivery" || quote?.requiresShipping === false}
            >
              <FormLabel>
                {w.address}
                <Textarea
                  name="address"
                  required={method === "delivery" && quote?.requiresShipping !== false}
                  disabled={method !== "delivery" || quote?.requiresShipping === false}
                  autoComplete="street-address"
                  maxLength={2000}
                  hint={text(
                    "Include your house or building, street, and village / commune. Add a landmark if it helps the driver.",
                    "សូមបញ្ចូលផ្ទះ ឬអគារ ផ្លូវ និងភូមិ / ឃុំ។ បន្ថែមទីតាំងសម្គាល់ ប្រសិនបើអាចជួយអ្នកដឹកជញ្ជូន។",
                  )}
                />
              </FormLabel>
              <FormLabel>
                {text("City / province", "ទីក្រុង / ខេត្ត")}
                <Input
                  name="city"
                  autoComplete="address-level2"
                  maxLength={300}
                  required={method === "delivery" && quote?.requiresShipping !== false}
                  disabled={method !== "delivery" || quote?.requiresShipping === false}
                />
              </FormLabel>
            </div>
            <FormLabel>
              {text("Notes / delivery instructions", "កំណត់ចំណាំ / ការណែនាំដឹកជញ្ជូន")}
              <Textarea
                name="notes"
                maxLength={3000}
                hint={text(
                  "Tell us about collection or delivery arrangements we should know.",
                  "សូមប្រាប់យើងអំពីការរៀបចំមកយក ឬការដឹកជញ្ជូនដែលយើងគួរដឹង។",
                )}
              />
            </FormLabel>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>
              <WalletCards size={21} />
              {requesting
                ? text("Payment after approval", "ការទូទាត់ក្រោយការអនុម័ត")
                : donationCheckout ? donation("method") : text("Payment", "ការទូទាត់")}
            </legend>
            {requesting ? (
              <div className="review-notice">
                <ShieldCheck size={23} />
                <div>
                  <strong>{text("No payment at this step", "មិនទាន់បង់ប្រាក់នៅជំហាននេះទេ")}</strong>
                  <p>
                    {text(
                      "We will review your request and email the price we can offer. You must confirm that price before payment. Offers remain open for 30 days.",
                      "យើងនឹងពិនិត្យសំណើ ហើយផ្ញើតម្លៃតាមអ៊ីមែល។ អ្នកត្រូវបញ្ជាក់តម្លៃ មុនពេលបង់ប្រាក់។ តម្លៃមានសុពលភាព ៣០ ថ្ងៃ។",
                    )}
                  </p>
                </div>
              </div>
            ) : null}
            {quote?.total === 0 && !requesting ? (
              <p>{w.free}</p>
            ) : (
              <>
                {gateways?.includes("payway") && (<FormLabel className="radio">
                  <Input
                    type="radio"
                    name="payment"
                    checked={payment==="payway"}
                    onChange={() => setPayment("payway")}
                  />
                  <span className="payment-option-copy">
                    <strong>{w.payway}</strong>
                    <small>
                      {donationCheckout
                        ? donation("bankHelp")
                        : text("Pay securely through ABA PayWay.", "បង់ប្រាក់ដោយសុវត្ថិភាពតាម ABA PayWay។")}
                    </small>
                  </span>
                  {brand.site.paymentImage && (
                    <img className="payment-brand" src={brand.site.paymentImage} width={60} height={45} alt="KHQR" />
                  )}
                </FormLabel>)}
                {gateways?.filter(hosted).map(g=><FormLabel className="radio" key={g}>
                  <Input type="radio" name="payment" checked={payment===g} onChange={()=>setPayment(g)}/>
                  <span className="payment-option-copy"><strong>{gatewayNames[g]}</strong>
                  <small>{text("Pay online in USD.","បង់ប្រាក់តាមអ៊ីនធឺណិតជាដុល្លារ។")}</small></span>
                </FormLabel>)}
                <FormLabel className="radio">
                  <Input
                    type="radio"
                    name="payment"
                    checked={payment === "person"}
                    onChange={() => setPayment("person")}
                  />
                  <span className="payment-option-copy">
                    <strong>{donationCheckout ? donation("donateInPerson") : w.person}</strong>
                    <small>
                      {donationCheckout ? donation("inPersonHelp") : text(
                        "Pay when collecting your books or as arranged with the shop.",
                        "បង់ប្រាក់ពេលមកយកសៀវភៅ ឬតាមការរៀបចំជាមួយហាង។",
                      )}
                    </small>
                  </span>
                </FormLabel>
              </>
            )}
          </fieldset>
          {human.widget}
          <p role="alert" className="error">
            {error}
          </p>
          <Button
            variant="default"
            className="button checkout-submit"
            disabled={busy || !gateways || !quote || pendingQuote || !!requestProduct}
          >
            {busy
              ? "…"
              : requesting
                ? text("Submit sponsorship request", "ផ្ញើសំណើឧបត្ថម្ភ")
                : quote?.total === 0
                  ? text("Confirm free order", "បញ្ជាក់ការបញ្ជាទិញឥតគិតថ្លៃ")
                  : onlinePayment(payment)
                    ? (donationCheckout ? donation("donateNow") : w.payNow)
                    : (donationCheckout ? donation("orderNow") : w.place)}
          </Button>
          {requestProduct ? (
            <p className="checkout-next-note" role="status">
              {text(
                "Save or close your sponsorship details above before continuing.",
                "សូមរក្សាទុក ឬបិទព័ត៌មានសំណើឧបត្ថម្ភខាងលើ មុនពេលបន្ត។",
              )}
            </p>
          ) : null}
          {!requesting && payment==="payway" && quote?.total ? (
            <p className="checkout-next-note">
              {donationCheckout ? donation("bankNext") : text(
                "Your order is saved first, then ABA PayWay opens to complete payment.",
                "យើងនឹងបង្កើតការបញ្ជាទិញសិន។ បន្ទាប់មក ABA PayWay នឹងបើកឡើង ដើម្បីបញ្ចប់ការទូទាត់។",
              )}
            </p>
          ) : null}
        </Form>
        <aside className={`order-summary ${summaryOpen ? "is-open" : ""}`}>
          <h2>
            <ShoppingBag size={23} />
            {donationCheckout ? donation("summary") : text("Order summary", "សេចក្ដីសង្ខេបការបញ្ជាទិញ")}
          </h2>
          <Button
            variant="ghost"
            type="button"
            className="order-summary-toggle hidden max-[760px]:flex"
            aria-expanded={summaryOpen}
            aria-controls="checkout-summary-details"
            onClick={() => setSummaryOpen((value) => !value)}
          >
            <span>
              {items.reduce((total, item) => total + item.quantity, 0)} {text("books", "ក្បាល")} ·{" "}
              {requestProduct
                ? text("Request details not saved", "មិនទាន់រក្សាទុកសំណើ")
                : quote
                  ? formatMoney(quote.total)
                  : "…"}
            </span>
            <span>
              {summaryOpen ? text("Hide details", "លាក់ព័ត៌មាន") : text("View details", "មើលព័ត៌មាន")}
              <ChevronDown size={17} />
            </span>
          </Button>
          <div id="checkout-summary-details" className="order-summary-content">
            {items.map((item) => {
              const p = products.find((p) => p.id === item.productId);
              const title =
                p && display
                  ? translatedBook(p, display).title
                  : { text: p ? titleOf(p, locale) : w.unavailable, lang: undefined };
              return (
                <div className="cart-row" key={item.productId}>
                  {p?.images[0] ? <img src={p.images[0]} alt="" width="64" height="86" /> : null}
                  <div>
                    <strong lang={title.lang}>{title.text}</strong>
                    <div className="quantity-label">
                      <span>{w.quantity}</span>
                      <QuantityStepper
                        value={item.quantity}
                        label={`${w.quantity}: ${title.text}`}
                        locale={locale}
                        controls={quantityTranslations(display)}
                        disabled={busy || !!requestProduct}
                        onChange={(n) =>
                          edit(items.map((i) => (i.productId === item.productId ? { ...i, quantity: n } : i)))
                        }
                      />
                    </div>
                    {p ? (
                      <SelectedPrice
                        item={item}
                        product={p}
                        locale={locale}
                        display={display}
                        donationMode={donationMode}
                        disabled={busy}
                        onRequest={() => {
                          setRequestProduct(item.productId);
                          document.getElementById("checkout-sponsorship")?.scrollIntoView({ block: "start" });
                        }}
                        onChange={(next) =>
                          edit(items.map((i) => (i.productId === next.productId ? next : i)))
                        }
                      />
                    ) : null}
                    <Button
                      variant="link"
                      size="inline"
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => edit(items.filter((l) => l.productId !== item.productId))}
                    >
                      {w.remove}
                    </Button>
                  </div>
                </div>
              );
            })}
            {requestProduct ? (
              <p role="status">
                {text(
                  "Save request details to calculate your requested total. No payment now.",
                  "សូមរក្សាទុកសំណើ ដើម្បីគណនាតម្លៃសរុបដែលបានស្នើ។ មិនត្រូវការបង់ប្រាក់ឥឡូវនេះទេ។",
                )}
              </p>
            ) : quote ? (
              <Totals quote={quote} locale={locale} display={display} donationMode={donationCheckout} />
            ) : null}
            {pendingQuote ? <LoadingWait label={text("Calculating…", "កំពុងគណនា…")} /> : null}
          </div>
        </aside>
      </div>
    </>
  );
}
export function Totals({
  quote: q,
  locale,
  display,
  donationMode = false,
}: {
  quote: Quote;
  locale: Locale;
  display?: CommerceLocale;
  donationMode?: boolean;
}) {
  const text = commerceText(locale, display);
  const w = { ...words[locale], ...display?.commerce.words };
  const donation = donationText(locale, display);
  const tax = taxLabel(q);
  return (
    <dl className="totals">
      <div>
        <dt>{donationMode ? donation("booksSubtotal") : text("Books", "សៀវភៅ")}</dt>
        <dd>{formatMoney(q.subtotal)}</dd>
      </div>
      {q.discount ? (
        <div>
          <dt>{q.coupon}</dt>
          <dd>−{formatMoney(q.discount)}</dd>
        </div>
      ) : null}
      <div>
        <dt>{w.shipping}</dt>
        <dd>{formatMoney(taxSummary(q).delivery)}</dd>
      </div>
      {tax ? (
        <div>
          <dt>{tax[locale]}</dt>
          <dd>{formatMoney(q.tax)}</dd>
        </div>
      ) : null}
      <div className="grand-total">
        <dt>
          {q.requiresSponsorship
            ? text("Requested total · subject to approval", "សរុបដែលស្នើ · រង់ចាំការអនុម័ត")
            : donationMode ? donation("total") : w.total}
        </dt>
        <dd>{formatMoney(q.total)}</dd>
      </div>
    </dl>
  );
}
export function OrderStatus({
  id,
  locale,
  display,
  pickup,
}: {
  id: string;
  locale: Locale;
  display?: CommerceLocale;
  pickup: PickupContact;
}) {
  const w = { ...words[locale], ...display?.commerce.words };
  const text = commerceText(locale, display);
  const code = display?.code || locale;
  const [order, setOrder] = useState<Order | null>(null);
  const donationMode = order?.donation_mode === true;
  const donation = donationText(locale, display);
  const [error, setError] = useState("");
  const [payment, setPayment] = useState<any>(null);
  const [paywayOpen, setPaywayOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const receiptPreview = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const requestSequence = useRef(0);
  const mounted = useRef(false);
  const currentId = useRef(id);
  currentId.current = id;
  // The quiet answer to "Check payment status" while the bank has no payment yet.
  const [note, setNote] = useState("");
  const token = useRef("");
  async function refresh(check = false, quiet = false) {
    const sequence = ++requestSequence.current;
    const requestedId = id,
      requestedToken = token.current;
    const current = () =>
      mounted.current &&
      sequence === requestSequence.current &&
      currentId.current === requestedId &&
      token.current === requestedToken;
    // Background checks keep the page as it is until they have a new answer,
    // so nothing flickers while the customer is paying.
    if (!quiet) {
      setError("");
      setNote("");
      setBusy(true);
    }
    let next = "";
    try {
      let checkError: (Error & { code?: string }) | null = null;
      if (check) {
        try {
          await api("payments/check", {
            orderId: requestedId,
            token: requestedToken,
          });
        } catch (e) {
          checkError = e as Error & { code?: string };
        }
      }
      if (!current()) return;
      const d = await api(`orders/${requestedId}`, undefined, {
        headers: { "x-order-token": requestedToken },
      });
      if (!current()) return;
      setOrder(d);
      // Opened from an email or another tab: remember it here too.
      rememberOrder({
        id: d.id,
        token: requestedToken,
        reference: d.reference,
        locale: d.locale,
        displayLocale: display?.code,
        placedAt: d.createdAt || d.created_at || new Date().toISOString(),
      });
      if (!["unpaid", "pending"].includes(d.payment)) settlePaid(d.id);
      if (checkError && ["unpaid", "pending"].includes(d.payment)) {
        // An unpaid bank payment is the normal waiting state, not an error.
        if (checkError.code === "payment_pending") {
          if (!quiet) setNote(w.unpaid);
        } else next = checkError.message;
      }
      if (!["unpaid", "pending"].includes(d.payment)) setNote("");
    } catch (e) {
      next = (e as Error).message;
    } finally {
      if (current()) {
        setError(next);
        if (!quiet) setBusy(false);
      }
    }
  }
  useEffect(() => {
    mounted.current = true;
    requestSequence.current++;
    setOrder(null);
    setPayment(null);
    setPaywayOpen(false);
    setReceiptOpen(false);
    const returnKey=brand.site.namespace+"-return-"+id;
    token.current = location.hash.slice(1) || sessionStorage.getItem(returnKey) || "";
    if (token.current && !location.hash) history.replaceState(null,"",location.pathname+"#"+token.current);
    sessionStorage.removeItem(returnKey);
    void refresh(true);
    return () => {
      mounted.current = false;
      requestSequence.current++;
      dismissPayWay();
    };
  }, [id]);
  useEffect(() => {
    if (receiptOpen) receiptPreview.current?.focus({ preventScroll: true });
  }, [receiptOpen]);
  useEffect(() => {
    if (!paywayOpen || !order || !["confirmed", "partially-refunded", "refunded"].includes(order.payment))
      return;
    dismissPayWay();
    setPaywayOpen(false);
    setPayment(null);
    document.querySelector<HTMLElement>(".order-acknowledgement")?.focus({ preventScroll: true });
  }, [order?.payment, paywayOpen]);
  // Straight after "Pay now" at checkout, open hosted checkout without another click.
  useEffect(() => {
    if (
      !order ||
      sessionStorage.getItem(`${brand.site.namespace}-pay-now`) !== order.id ||
      !onlinePayment(order.method) ||
      order.state === "cancelled" ||
      !["unpaid", "pending"].includes(order.payment)
    )
      return;
    sessionStorage.removeItem(`${brand.site.namespace}-pay-now`);
    void start();
  }, [order?.id]);
  useEffect(() => {
    if (!order) return;
    const requestOpen = ["pending", "offered"].includes(order.sponsorship?.status || "");
    const bankOpen =
      order.state !== "cancelled" &&
      onlinePayment(order.method) &&
      ["unpaid", "pending"].includes(order.payment) &&
      (!order.sponsorship || order.sponsorship.status === "accepted");
    if (!requestOpen && !bankOpen) return;
    let checking = false;
    const check = async () => {
      if (document.visibilityState !== "visible" || checking || busy) return;
      checking = true;
      try {
        await refresh(!["pending", "offered"].includes(order.sponsorship?.status || ""), true);
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(check, paywayOpen ? 3000 : 15000);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [
    id,
    order?.payment,
    order?.method,
    order?.sponsorship?.status,
    order?.sponsorship?.version,
    busy,
    paywayOpen,
  ]);
  async function start() {
    const requestedId = id,
      requestedToken = token.current;
    const current = () =>
      mounted.current && currentId.current === requestedId && token.current === requestedToken;
    setBusy(true);
    setError("");
    try {
      const d = await api("payments/start", {
        orderId: requestedId,
        token: requestedToken,
      });
      if (!current()) return;
      if(hosted(d.provider)){
        sessionStorage.setItem(brand.site.namespace+"-return-"+requestedId,requestedToken);
        location.assign(d.redirect);
        return;
      }
      setPayment(d);
      if (d.provider === "payway") {
        const mode = await openPayWay(d);
        if (current()) setPaywayOpen(mode === "window");
      }
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally {
      if (current()) setBusy(false);
    }
  }
  return (
    <section className="status-page">
      <h1>{w.status}</h1>
      {error ? (
        <div className="order-recovery" role="alert">
          <p className="error">{error}</p>
          {!order ? (
            <p>
              {text(
                "Use the complete private order link from your confirmation or email. If the connection failed, try again.",
                "សូមប្រើតំណបញ្ជាទិញពេញលេញពីទំព័របញ្ជាក់ ឬអ៊ីមែលរបស់អ្នក។ អ្នកអាចសាកល្បងម្ដងទៀត។",
              )}
            </p>
          ) : null}
          <div className="recovery-actions">
            <Button type="button" variant="outline" disabled={busy} onClick={() => refresh(true)}>
              {text("Try again", "សាកល្បងម្ដងទៀត")}
            </Button>
            {!order ? (
              <a className="secondary" href={`/${code}`}>
                {text("Back to books", "មើលសៀវភៅ")}
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
      {order ? (
        <>
          <div className="receipt-heading">
            <h2>{order.reference}</h2>
            <p>
              <strong>
                {order.payment === "confirmed"
                  ? (donationMode && order.quote.total > 0 ? donation("received") : w.paid)
                  : order.payment === "unpaid"
                    ? (donationMode && !order.sponsorship ? donation("pending") : w.unpaid)
                    : text(paymentLabel(order.payment, "en"), paymentLabel(order.payment, "km"))}
              </strong>{" "}
              · {text(fulfillmentLabel(order.fulfillment, "en"), fulfillmentLabel(order.fulfillment, "km"))}
            </p>
          </div>
          {order.sponsorship ? (
            <SponsorshipStatus
              order={order}
              locale={locale}
              busy={busy}
              onRespond={async (action) => {
                setBusy(true);
                setError("");
                try {
                  await api("sponsorship/respond", {
                    orderId: id,
                    token: token.current,
                    action,
                    version: order.sponsorship!.version,
                  });
                  await refresh(false);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          <OrderAcknowledgement order={order} locale={locale} pickup={pickup} display={display} />
          <div className="order-receipt-actions no-print">
            <Button
              type="button"
              variant={order.payment === "confirmed" ? "default" : "outline"}
              onClick={() => {
                if (typeof window.print === "function") window.print();
                else setReceiptOpen(true);
              }}
            >
              {w.print}
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-expanded={receiptOpen}
              aria-controls="order-receipt"
              onClick={() => setReceiptOpen(!receiptOpen)}
            >
              {receiptOpen ? text("Hide receipt", "លាក់បង្កាន់ដៃ") : text("View receipt", "មើលបង្កាន់ដៃ")}
            </Button>
          </div>
          <div
            id="order-receipt"
            ref={receiptPreview}
            className={`order-print ${receiptOpen ? "order-receipt-preview" : "print-only"}`}
            tabIndex={-1}
            role="region"
            aria-label={text("Receipt preview", "មើលបង្កាន់ដៃជាមុន")}
          >
            <p className="no-print order-receipt-help">
              {text(
                "Print or save a copy using your browser’s Print or Share menu. If you opened this page inside another app, open it in Safari or Chrome to print.",
                "បោះពុម្ព ឬរក្សាទុកច្បាប់ចម្លងតាមម៉ឺនុយបោះពុម្ព ឬចែករំលែករបស់កម្មវិធីរុករក។ បើទំព័រនេះបើកក្នុងកម្មវិធីផ្សេង សូមបើកវាក្នុង Safari ឬ Chrome ដើម្បីបោះពុម្ព។",
              )}
            </p>
            <SalesReceipt
              identity={order.receipt}
              donationMode={donationMode}
              reference={order.reference}
              date={order.created_at}
              customer={order.customer}
              quote={order.quote}
              cash={order.cash}
              method={order.method}
              externalPaymentLabel={order.external_payment?.label}
              documentKind={receiptDocumentKind(order)}
              paid={["confirmed", "partially-refunded", "refunded"].includes(order.payment)}
              cancelled={order.state === "cancelled"}
              refunded={order.refunded}
              locale={display ? order.locale : locale}
              display={
                display?.localizedDocuments && order.display_locale === display.code ? display : undefined
              }
            />
          </div>
          <div className="receipt-lines">
            {order.quote.lines.map((l) => (
              <div key={l.productId}>
                <span>
                  {l.quantity} × {l.title}
                </span>
                <strong>{formatMoney(l.gross - l.discount)}</strong>
              </div>
            ))}
          </div>
          <Totals quote={order.quote} locale={locale} display={display} donationMode={donationMode && !order.sponsorship} />
          {order.exception ? <p role="alert">{order.exception}</p> : null}
          <div className="no-print actions">
            {order.channel === "pos" && order.payment === "confirmed" && order.fulfillment !== "collected" ? (
              <Button
                variant="default"
                className="button"
                onClick={async () => {
                  try {
                    await api("operations", {
                      op: "fulfillment",
                      data: { orderId: order.id, state: "collected" },
                    });
                    await refresh();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Confirm books handed over
              </Button>
            ) : null}
            {onlinePayment(order.method) &&
            (!order.sponsorship || order.sponsorship.status === "accepted") &&
            order.state !== "cancelled" &&
            ["unpaid", "pending"].includes(order.payment) ? (
              <Button variant="default" className="button" disabled={busy} onClick={start}>
                {donationMode ? donation("donateNow") : w.payNow}
              </Button>
            ) : null}
            <Button variant="secondary" className="secondary" disabled={busy} onClick={() => refresh(true)}>
              {order.sponsorship && order.sponsorship.status !== "accepted"
                ? text("Refresh request", "ផ្ទុកសំណើឡើងវិញ")
                : onlinePayment(order.method) && ["unpaid", "pending"].includes(order.payment)
                  ? w.refresh
                  : text("Refresh order", "ផ្ទុកការបញ្ជាទិញឡើងវិញ")}
            </Button>
          </div>
          {onlinePayment(order.method) && ["unpaid", "pending"].includes(order.payment) ? (
            // Always present, so a result appearing here never moves the page.
            <p className="payment-note no-print" role="status">
              {note}
            </p>
          ) : null}
          {payment?.provider === "mock" && ["unpaid", "pending"].includes(order.payment) ? (
            <div className="test-payment no-print">
              <h2>{text("Test payment provider", "Test payment provider")}</h2>
              <p>
                {text(
                  "This simulates ABA outcomes without contacting a bank.",
                  "This simulates ABA outcomes without contacting a bank.",
                )}
              </p>
              <Button
                variant="default"
                className="button"
                onClick={async () => {
                  await api("mock-payment", {
                    attemptId: payment.attemptId,
                    token: token.current,
                    outcome: "approved",
                  });
                  await refresh();
                }}
              >
                {text("Simulate approved payment", "Simulate approved payment")}
              </Button>
              <Button
                variant="secondary"
                className="secondary"
                onClick={async () => {
                  await api("mock-payment", {
                    attemptId: payment.attemptId,
                    token: token.current,
                    outcome: "cancelled",
                  });
                  setPayment(null);
                }}
              >
                {text("Simulate cancellation", "Simulate cancellation")}
              </Button>
            </div>
          ) : null}
          <p>{w.support}</p>
          <Link className="no-print" href={`/${code}`}>
            {donationMode ? donation("browse") : w.continue}
          </Link>
        </>
      ) : !error ? (
        <LoadingRegion
          label={text("Loading your order…", "កំពុងផ្ទុកព័ត៌មានបញ្ជាទិញ…")}
          indicator={<ProtectedOrderSkeleton locale={locale} />}
        />
      ) : null}
    </section>
  );
}
