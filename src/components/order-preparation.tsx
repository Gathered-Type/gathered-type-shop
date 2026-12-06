"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, PackageCheck } from "lucide-react";
import type { Order } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { paymentLabel } from "./order-labels";
import { Button } from "./ui/button";
import { OrderCustomerDetails } from "./order-customer-details";
import { WizardSteps } from "./wizard-steps";

export function OrderPreparation({
  order,
  busy,
  backDisabled = busy,
  backLabel = "Back to work queue",
  canFulfill,
  error,
  onBack,
  onShip,
  children,
  corrections,
}: {
  order: Order;
  busy: boolean;
  backDisabled?: boolean;
  backLabel?: string;
  canFulfill: boolean;
  error: string;
  onBack: () => void;
  onShip: () => Promise<boolean>;
  children: React.ReactNode;
  corrections?: React.ReactNode;
}) {
  const shipping =
    canFulfill &&
    order.quote.method === "delivery" &&
    order.payment === "confirmed" &&
    ["unfulfilled", "preparing"].includes(order.fulfillment) &&
    !order.exception &&
    order.state === "placed" &&
    !order.historical &&
    !order.legacy &&
    (!order.sponsorship || order.sponsorship.status === "accepted");
  const [step, setStep] = useState(0);
  const [checked, setChecked] = useState<string[]>([]);
  const [packed, setPacked] = useState(false);
  const [handedOver, setHandedOver] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const target = heading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const headerBottom =
      document.querySelector(".workspace-head")?.getBoundingClientRect()
        .bottom ?? 0;
    window.scrollBy({
      top: target.getBoundingClientRect().top - headerBottom - 24,
      behavior: "instant",
    });
  }, [step, order.id]);
  function go(n: number) {
    setStep(n);
  }
  return (
    <section className="order-preparation">
      <Button variant="ghost" disabled={backDisabled} onClick={onBack}>
        <ArrowLeft size={16} />
        {backLabel}
      </Button>
      <div className="home-section-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {order.reference}
          </h2>
          <p>
            {paymentLabel(order.payment)} ·{" "}
            {order.quote.method === "delivery" ? "Delivery" : "Pickup"} ·{" "}
            {formatMoney(order.quote.total)}
          </p>
        </div>
        {canFulfill ? (
          <Button asChild variant="outline">
            <a
              href={`/staff/receipt/${order.id}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View / print order
            </a>
          </Button>
        ) : null}
      </div>
      <WizardSteps
        steps={
          shipping
            ? ["Check books", "Pack & label", "Hand over"]
            : ["Check order", "Take action"]
        }
        current={step}
      />
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <div className="order-guide-body">
        {step === 0 ? (
          <>
            <h3>{shipping ? "Pick and check the books" : "Check the order"}</h3>
            <p>
              {shipping
                ? "Tick each title when you have the correct books and quantities."
                : "Check the customer and books before taking payment or handing anything over."}
            </p>
            <ul className="order-pick-list">
              {order.quote.lines.map((l) => (
                <li key={l.productId}>
                  {shipping ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={checked.includes(l.productId)}
                        onChange={(e) =>
                          setChecked((v) =>
                            e.target.checked
                              ? [...v, l.productId]
                              : v.filter((id) => id !== l.productId),
                          )
                        }
                      />
                      <span>
                        <strong>
                          {l.quantity} × {l.title}
                        </strong>
                        <small>{l.sku}</small>
                      </span>
                    </label>
                  ) : (
                    <strong>
                      {l.quantity} × {l.title}
                    </strong>
                  )}
                </li>
              ))}
            </ul>
            <Customer order={order} />
            <div className="wizard-actions">
              <Button
                variant="default"
                disabled={
                  shipping && checked.length !== order.quote.lines.length
                }
                onClick={() => go(1)}
              >
                Continue{shipping ? " to packing" : " to next action"}
                <ArrowRight size={16} />
              </Button>
            </div>
          </>
        ) : null}
        {shipping && step === 1 ? (
          <>
            <h3>Pack and label the parcel</h3>
            <p>
              Protect the books and attach the customer’s name, phone, delivery
              address and order number. Check the tuk-tuk or bus arrangements
              with the customer.
            </p>
            <Customer order={order} />
            <label className="guide-check">
              <input
                type="checkbox"
                checked={packed}
                onChange={(e) => setPacked(e.target.checked)}
              />
              All books are packed and the recipient details are correct.
            </label>
            <div className="wizard-actions">
              <Button onClick={() => go(0)}>Back</Button>
              <Button
                variant="default"
                disabled={!packed}
                onClick={() => go(2)}
              >
                Continue to handover
                <ArrowRight size={16} />
              </Button>
            </div>
          </>
        ) : null}
        {shipping && step === 2 ? (
          <>
            <h3>Hand the parcel to the driver</h3>
            <p>
              Payment is confirmed. Only mark shipped when the tuk-tuk driver,
              bus service or courier has taken the parcel. This does not mark it
              delivered.
            </p>
            <label className="guide-check">
              <input
                type="checkbox"
                checked={handedOver}
                onChange={(e) => setHandedOver(e.target.checked)}
                disabled={busy}
              />
              The driver or delivery service has taken this parcel.
            </label>
            <div className="wizard-actions">
              <Button disabled={busy} onClick={() => go(1)}>
                Back
              </Button>
              <Button
                variant="default"
                pending={busy}
                pendingLabel="Saving…"
                disabled={busy || !handedOver}
                onClick={() => void onShip()}
              >
                <PackageCheck size={18} />
                Mark shipped
              </Button>
            </div>
          </>
        ) : null}
        {!shipping && step === 1 ? (
          <>
            <h3>Complete the next action</h3>
            {children}
            <Button disabled={busy} onClick={() => go(0)}>
              Back to order check
            </Button>
          </>
        ) : null}
      </div>
      {corrections}
      <p className="guide-footnote">
        <Check size={16} />
        Each saved action updates the existing order. No new sale is created.
      </p>
    </section>
  );
}
function Customer({ order }: { order: Order }) {
  return (
    <div className="guide-customer">
      <h4>Customer / recipient</h4>
      <OrderCustomerDetails
        customer={order.customer}
        empty="No contact details recorded. Check the order before handover."
      />
    </div>
  );
}
