"use client";
import brand from "@/domain/brand.json";
import { commerceText, type CommerceLocale } from "@/domain/storefront-localization";
import { startStorefrontNavigation } from "@/components/navigation-progress";
import { LoadingRegion, SkeletonText } from "./ui/loading";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Locale, Order } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { paymentLabel } from "./order-labels";
import { words } from "./i18n";
import { forgetOrder, loadOrders, orderLink, settlePaid, type SavedOrder } from "./order-history";
type Row = SavedOrder & { order: Order | null };
const awaitingBank = (o: Order) =>
  ["payway", "stripe", "paypal"].includes(o.method) &&
  o.state !== "cancelled" &&
  ["unpaid", "pending"].includes(o.payment) &&
  (!o.sponsorship || o.sponsorship.status === "accepted");
// The orders this browser placed or opened, with their current status.
function useSavedOrders() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [savedCount, setSavedCount] = useState(1);
  useEffect(() => {
    let live = true;
    const saved = loadOrders().slice(0, 10);
    setSavedCount(saved.length);
    Promise.all(
      saved.map(async (s): Promise<Row | null> => {
        try {
          const r = await fetch(`/shop-api/orders/${s.id}`, {
            headers: { "x-order-token": s.token },
            cache: "no-store",
          });
          if (r.status === 404) {
            forgetOrder(s.id);
            return null;
          }
          const order = r.ok ? ((await r.json()) as Order) : null;
          if (order && !["unpaid", "pending"].includes(order.payment)) settlePaid(order.id);
          return { ...s, order };
        } catch {
          return { ...s, order: null };
        }
      }),
    ).then((list) => {
      if (live) setRows(list.filter((x): x is Row => !!x));
    });
    return () => {
      live = false;
    };
  }, []);
  return { rows, savedCount };
}
function payNow(row: SavedOrder) {
  // The order page opens checkout as soon as it loads.
  sessionStorage.setItem(`${brand.site.namespace}-pay-now`, row.id);
  const href = orderLink(row);
  startStorefrontNavigation(href);
  location.href = href;
}
export function PendingOrders({ locale, display }: { locale: Locale; display?: CommerceLocale }) {
  const { rows } = useSavedOrders();
  const waiting = (rows || []).filter((r) => r.order && awaitingBank(r.order));
  if (!waiting.length) return null;
  const text = commerceText(locale, display);
  const w = { ...words[locale], ...display?.commerce.words };
  return (
    <section className="pending-orders" aria-label={w.yourOrders}>
      {waiting.map((r) => (
        <div key={r.id} className="pending-order">
          <p>
            {text(
              "Your order {reference} is waiting for payment.",
              "ការបញ្ជាទិញ {reference} របស់អ្នក មិនទាន់បង់ប្រាក់នៅឡើយទេ។",
            ).replace("{reference}", r.reference)}
          </p>
          <div className="recovery-actions">
            <Button variant="default" className="button" onClick={() => payNow(r)}>
              {w.payNow}
            </Button>
            <a className="secondary" href={orderLink(r)}>
              {w.viewOrder}
            </a>
          </div>
        </div>
      ))}
    </section>
  );
}
export function YourOrders({ locale, display }: { locale: Locale; display?: CommerceLocale }) {
  const { rows, savedCount } = useSavedOrders();
  const text = commerceText(locale, display);
  const w = { ...words[locale], ...display?.commerce.words };
  return (
    <section className="your-orders">
      <h1>{w.yourOrders}</h1>
      <p className="selection-help">
        {text(
          "Orders placed in this browser. On another device, use the link in your order email.",
          "ការបញ្ជាទិញដែលបានធ្វើក្នុងកម្មវិធីរុករកនេះ។ នៅលើឧបករណ៍ផ្សេង សូមប្រើតំណក្នុងអ៊ីមែលបញ្ជាទិញរបស់អ្នក។",
        )}
      </p>
      {rows === null ? (
        <LoadingRegion
          label={text("Loading your orders…", "កំពុងផ្ទុកការបញ្ជាទិញ…")}
          indicator={
            <ul>
              {Array.from({ length: savedCount }, (_, index) => (
                <li key={index}>
                  <div>
                    <strong>
                      <SkeletonText>{`${brand.orderReferencePrefix}-000000`}</SkeletonText>
                    </strong>
                    <span>
                      <SkeletonText>
                        {locale === "en" ? "19 Nov 2026 · $20.00" : "១៩ វិច្ឆិកា ២០២៦ · $20.00"}
                      </SkeletonText>
                    </span>
                  </div>
                  <span className="your-order-status">
                    <SkeletonText>{paymentLabel("confirmed", locale)}</SkeletonText>
                  </span>
                  <div className="recovery-actions">
                    <a className="secondary">
                      <SkeletonText>{w.viewOrder}</SkeletonText>
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          }
        />
      ) : !rows.length ? (
        <p className="empty">
          {text("No orders from this browser yet.", "មិនទាន់មានការបញ្ជាទិញពីកម្មវិធីរុករកនេះនៅឡើយទេ។")}
        </p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <div>
                <strong>{r.reference}</strong>
                <span>
                  {new Date(r.placedAt).toLocaleDateString(
                    display?.code || (locale === "km" ? "km-KH" : "en-GB"),
                    { day: "numeric", month: "short", year: "numeric" },
                  )}
                  {r.order ? ` · ${formatMoney(r.order.quote.total)}` : ""}
                </span>
              </div>
              <span className="your-order-status">
                {r.order
                  ? r.order.state === "cancelled"
                    ? text("Cancelled", "បានលុបចោល")
                    : text(paymentLabel(r.order.payment, "en"), paymentLabel(r.order.payment, "km"))
                  : ""}
              </span>
              <div className="recovery-actions">
                {r.order && awaitingBank(r.order) ? (
                  <Button variant="default" className="button" onClick={() => payNow(r)}>
                    {w.payNow}
                  </Button>
                ) : null}
                <a className="secondary" href={orderLink(r)}>
                  {w.viewOrder}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
