import brand from "@/domain/brand.json";
import { commerceText, type CommerceLocale } from "@/domain/storefront-localization";
import type { Cash, Customer, Locale, Quote } from "@/domain/types";
import { receiptDocumentTitle, receiptPaymentMethod, type ReceiptDocumentKind, type ReceiptIdentity } from "@/domain/receipts";
import { donationText } from "@/domain/donation";
import { formatMoney } from "@/domain/money";
import { taxLabel, taxSummary } from "@/domain/tax";

export function SalesReceipt({
  identity,
  reference,
  date,
  customer,
  quote,
  cash,
  paid,
  method,
  externalPaymentLabel,
  documentKind,
  cancelled = false,
  refunded = 0,
  locale = "en",
  display,
  donationMode = false,
}: {
  identity?: ReceiptIdentity | null;
  reference: string;
  date: string;
  customer?: Customer;
  quote: Quote;
  cash?: Cash;
  paid: boolean;
  method?: string;
  externalPaymentLabel?: string;
  documentKind?: ReceiptDocumentKind;
  cancelled?: boolean;
  refunded?: number;
  locale?: Locale;
  display?: CommerceLocale;
  donationMode?: boolean;
}) {
  const store = identity;
  const t = commerceText(locale, display);
  const donation = donationText(locale, display);
  const hasDonation = donationMode && quote.total > 0;
  const tax = taxLabel(quote);
  const kind = documentKind ?? (paid ? "receipt" : cancelled ? "summary" : "invoice");
  return (
    <article
      className="sales-receipt"
      lang={display?.code || locale}
      dir={display?.direction || "ltr"}
      aria-label={t("Printable receipt", "បង្កាន់ដៃសម្រាប់បោះពុម្ព")}
    >
      <header className="sales-receipt-header">
        <div className="sales-receipt-business">
          {store?.logo ? (
            <img
              className="sales-receipt-logo"
              src={store.logo}
              alt={store.displayName}
              width="160"
              height="72"
            />
          ) : null}
          <h2>{store?.legalName || store?.displayName || brand.name.en}</h2>
          {store?.legalName && store.legalName !== store.displayName ? <p>{store.displayName}</p> : null}
          {store?.address ? <p className="receipt-multiline">{store.address}</p> : null}
          {[store?.phone, store?.email, store?.website].filter(Boolean).map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          {store?.registration ? (
            <p>
              {t("Tax / registration no.", "លេខពន្ធ / លេខចុះបញ្ជី")} {store.registration}
            </p>
          ) : null}
        </div>
        <div className="sales-receipt-reference">
          <h1>
            {receiptDocumentTitle(kind, locale, display, donationMode, quote.total)}
          </h1>
          <p className="receipt-reference">{reference}</p>
          <p>
            {new Date(date).toLocaleString(display?.code || (locale === "km" ? "km-KH" : "en-GB"), {
              timeZone: brand.operations.timeZone,
              dateStyle: brand.operations.receipt.dateStyle as Intl.DateTimeFormatOptions["dateStyle"],
              timeStyle: brand.operations.receipt.timeStyle as Intl.DateTimeFormatOptions["timeStyle"],
            })}
          </p>
          <strong>
            {cancelled
              ? t("Cancelled", "បានលុបចោល")
              : paid
                ? t("Paid", "បានបង់ប្រាក់")
                : t("Not paid", "មិនទាន់បង់ប្រាក់")}
          </strong>
        </div>
      </header>
      {customer && [customer.name, customer.phone, customer.organization, customer.address].some(Boolean) ? (
        <section className="sales-receipt-customer">
          <h3>{hasDonation ? donation("donor") : t("Customer", "អតិថិជន")}</h3>
          {[customer.name, customer.organization, customer.phone, customer.address, customer.city]
            .filter(Boolean)
            .map((v, i) => (
              <p key={i}>{v}</p>
            ))}
        </section>
      ) : null}
      <table className="sales-receipt-table">
        <thead>
          <tr>
            <th>{t("Book / item", "សៀវភៅ / ទំនិញ")}</th>
            <th>{t("Qty", "ចំនួន")}</th>
            <th>{hasDonation ? donation("perItem") : t("Unit price", "តម្លៃឯកតា")}</th>
            <th>{t("Amount", "ចំនួនទឹកប្រាក់")}</th>
          </tr>
        </thead>
        <tbody>
          {quote.lines.map((l, i) => (
            <tr key={`${l.productId}-${i}`}>
              <td>
                <strong>{l.title}</strong>
                <span className="sales-receipt-sku">{l.sku}</span>
                {l.discount ? (
                  <span className="sales-receipt-sku">
                    {t("Discount", "បញ្ចុះតម្លៃ")}: {formatMoney(l.discount)}
                  </span>
                ) : null}
              </td>
              <td>{l.quantity}</td>
              <td>{formatMoney(l.unit)}</td>
              <td>{formatMoney(l.gross - l.discount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="sales-receipt-bottom">
        <div className="sales-receipt-payment">
          <h3>{t("Payment method", "វិធីទូទាត់")}</h3>
          <p>{receiptPaymentMethod(method, cash, quote.total, locale, externalPaymentLabel, t)}</p>
          {kind === "invoice" ? (
            <p>
              {t(
                "Payment has not been received. Please pay the balance due.",
                "មិនទាន់ទទួលបានការទូទាត់។ សូមបង់ប្រាក់ដែលនៅជំពាក់។",
              )}
            </p>
          ) : null}
          {cash ? (
            <>
              <h3>{t("Cash payment", "ការបង់ជាសាច់ប្រាក់")}</h3>
              {cash.tenders.map((v, i) => (
                <p key={i}>
                  {t("Received", "បានទទួល")} {v.currency}
                  <span>{formatMoney(v.amount, v.currency)}</span>
                </p>
              ))}
              {cash.change.map((v, i) => (
                <p key={`c${i}`}>
                  {t("Change", "ប្រាក់អាប់")} {v.currency}
                  <span>{formatMoney(v.amount, v.currency)}</span>
                </p>
              ))}
              <small>1 USD = {cash.rate.toLocaleString("en-US")} KHR</small>
            </>
          ) : null}
        </div>
        <dl className="sales-receipt-totals">
          <div>
            <dt>{t("Subtotal", "សរុបរង")}</dt>
            <dd>{formatMoney(quote.subtotal)}</dd>
          </div>
          {quote.discount ? (
            <div>
              <dt>{t("Discount", "បញ្ចុះតម្លៃ")}</dt>
              <dd>−{formatMoney(quote.discount)}</dd>
            </div>
          ) : null}
          {quote.shipping ? (
            <div>
              <dt>{t("Delivery", "ថ្លៃដឹកជញ្ជូន")}</dt>
              <dd>{formatMoney(taxSummary(quote).delivery)}</dd>
            </div>
          ) : null}
          {tax ? (
            <div>
              <dt>{t(tax.en, tax.km)}</dt>
              <dd>{formatMoney(quote.tax)}</dd>
            </div>
          ) : null}
          <div className="sales-receipt-total">
            <dt>{hasDonation ? donation("total") : t("Total", "សរុប")} (USD)</dt>
            <dd>{formatMoney(quote.total)}</dd>
          </div>
          {refunded ? (
            <div>
              <dt>{t("Refunded", "បានសងប្រាក់វិញ")}</dt>
              <dd>{formatMoney(refunded)}</dd>
            </div>
          ) : null}
          {kind !== "summary" ? (
            <div>
              <dt>{t("Balance due", "ប្រាក់នៅជំពាក់")} (USD)</dt>
              <dd>{formatMoney(paid ? 0 : quote.total)}</dd>
            </div>
          ) : null}
        </dl>
      </section>
      {store?.note ? <div className="sales-receipt-note receipt-multiline">{store.note}</div> : null}
    </article>
  );
}
