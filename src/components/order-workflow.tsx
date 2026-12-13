"use client";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";

import { useEffect, useState } from "react";
import type { Cash, Order } from "@/domain/types";
import { cashSettlement, formatMoney, parseMoney } from "@/domain/money";
import { fulfillmentOptions, orderNextStep } from "@/domain/operations";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import "./order-workflow.css";
import type { PaymentOptions } from "@/domain/payment-options";
import { ExternalPaymentForm } from "./external-payment";

type Session = { id: string; closed_at: string | null };
export function OrderWorkflow({
  order,
  manager,
  canCollectPayment = manager,
  canFulfill,
  busy,
  sessions,
  rate,
  defaultChangeCurrency,
  tillManagementEnabled = true,
  paymentOptions,
  onOperation,
  onCheckPayment,
  onPreparePayway,
}: {
  order: Order;
  manager: boolean;
  canCollectPayment?: boolean;
  canFulfill: boolean;
  busy: boolean;
  sessions: Session[];
  rate: number;
  defaultChangeCurrency: "USD" | "KHR";
  tillManagementEnabled?: boolean;
  paymentOptions?: PaymentOptions;
  onOperation: (op: string, data: unknown) => Promise<boolean>;
  onCheckPayment: (paymentUrl: string) => Promise<void>;
  onPreparePayway: () => Promise<string | null>;
}) {
  const openSessions = sessions.filter((s) => !s.closed_at);
  const [usd, setUsd] = useState("");
  const [khr, setKhr] = useState("");
  const [session, setSession] = useState(
    openSessions.length === 1 ? openSessions[0].id : "",
  );
  const [selectedChangeCurrency, setSelectedChangeCurrency] = useState<"USD" | "KHR">();
  const changeCurrency = selectedChangeCurrency ?? defaultChangeCurrency;
  const [submitted, setSubmitted] = useState(false);
  const [cashError, setCashError] = useState("");
  const [paymentUrl, setPaymentUrl] = useState("");
  useEffect(() => {
    if (order.method === "person") setPaymentUrl("");
  }, [order.method]);
  const historical = !!(order.historical || order.legacy);
  const blocked =
    order.state !== "placed" ||
    historical ||
    !!order.exception ||
    !!(order.sponsorship && order.sponsorship.status !== "accepted") ||
    ["refunded", "partially-refunded"].includes(order.payment);
  const options = blocked ? [] : fulfillmentOptions(order);
  const pickup = order.quote.method === "pickup";
  const completed = ["collected", "delivered"].includes(order.fulfillment);
  const collectCash =
    !blocked &&
    !completed &&
    order.method === "person" &&
    ["unpaid", "pending"].includes(order.payment);
  const collectABA =
    !blocked &&
    !completed &&
    order.fulfillment !== "dispatched" &&
    order.channel === "web" &&
    ["person", "payway"].includes(order.method) &&
    ["unpaid", "pending"].includes(order.payment) &&
    order.quote.total > 0;
  let cash: Cash | null = null;
  let previewError = "";
  try {
    if (usd || khr || submitted)
      cash = cashSettlement(
        order.quote.total,
        [
          { currency: "USD", amount: parseMoney(usd || "0") },
          { currency: "KHR", amount: parseMoney(khr || "0", "KHR") },
        ],
        rate,
        changeCurrency,
      );
  } catch (e) {
    previewError = (e as Error).message;
  }
  const handover = options.includes("collected")
    ? "collected"
    : order.fulfillment === "dispatched" && options.includes("delivered")
      ? "delivered"
      : options.includes("dispatched")
        ? "dispatched"
        : null;
  const description =
    order.state === "cancelled"
      ? "This order is cancelled. It remains available in Cancelled orders and All orders."
      : historical
        ? "Imported history is retained for reference. Review reconciliation before changing an old sale."
        : order.exception
          ? "Ask a manager to resolve the exception below before handing over books."
          : order.sponsorship && order.sponsorship.status !== "accepted"
            ? "Wait for the sponsorship decision and customer confirmation before collecting payment or handing over books."
            : ["refunded", "partially-refunded"].includes(order.payment)
              ? "Review the refund and any physical return below. A refund does not return books to stock."
              : completed
                ? pickup
                  ? "These books have been picked up."
                  : "These books have been delivered."
                : order.payment !== "confirmed"
                  ? order.method === "person"
                    ? pickup
                      ? "Prepare the books now. Collect payment before the customer takes them."
                      : "Prepare the parcel now. Collect payment before shipping; cash on delivery is not supported."
                    : "Wait for verified payment before handover. A customer screenshot or payment return page is not confirmation."
                  : order.fulfillment === "dispatched"
                    ? "The parcel has shipped. Mark delivered after delivery is confirmed."
                    : pickup
                      ? "Payment is confirmed. Prepare the books or mark picked up when the customer takes them."
                      : "Payment is confirmed. Pack the books and mark shipped when the parcel leaves the shop.";

  return (
    <section className="order-workflow" aria-label="Next order action">
      <h3>{orderNextStep(order)}</h3>
      <p>{description}</p>
      {order.external_payment ? (
        <p className="order-recorded-payment">
          <strong>Paid through {order.external_payment.label}</strong>
          {order.external_payment.reference ? (
            <> · Reference: {order.external_payment.reference}</>
          ) : null}
        </p>
      ) : null}
      {!blocked && !completed && canFulfill ? (
        <div className="order-workflow-actions">
          {handover ? (
            <Button
              pending={busy}
              pendingLabel="Saving…"
              variant="default"
              disabled={busy}
              onClick={() =>
                void onOperation("fulfillment", {
                  orderId: order.id,
                  state: handover,
                })
              }
            >
              {handover === "collected"
                ? "Mark picked up"
                : handover === "dispatched"
                  ? "Mark shipped"
                  : "Mark delivered"}
            </Button>
          ) : null}
          {options.includes("preparing") ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void onOperation("fulfillment", {
                  orderId: order.id,
                  state: "preparing",
                })
              }
            >
              Start preparing
            </Button>
          ) : null}
          {options.includes("ready") ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void onOperation("fulfillment", {
                  orderId: order.id,
                  state: "ready",
                })
              }
            >
              Mark ready for pickup
            </Button>
          ) : null}
        </div>
      ) : null}
      {collectCash && !paymentUrl && canCollectPayment ? (
        <Form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            setCashError("");
            if (!cash || (tillManagementEnabled && !session)) {
              setCashError(
                tillManagementEnabled && !session
                  ? "Select an open cash session."
                  : previewError || "Enter cash received.",
              );
              return;
            }
            const submitter = (e.nativeEvent as SubmitEvent)
              .submitter as HTMLButtonElement | null;
            void onOperation("person-paid", {
              orderId: order.id,
              cash,
              ...(tillManagementEnabled ? { sessionId: session } : {}),
              ...(submitter?.value === "collected"
                ? { handover: "collected" }
                : {}),
            });
          }}
        >
          <h4>Collect pay-in-person cash</h4>
          <p>
            <strong>Amount due {formatMoney(order.quote.total)}</strong> · 1 USD
            = {rate.toLocaleString("en-US")} KHR
          </p>
          {tillManagementEnabled && !openSessions.length ? (
            <p role="status">
              Open a cash session in the{" "}
              <a
                href="/pos/index.html"
                target="_blank"
                rel="noopener noreferrer"
              >
                POS
              </a>
              , then refresh this workspace to collect cash.
            </p>
          ) : null}
          <fieldset
            disabled={busy || (tillManagementEnabled && !openSessions.length)}
          >
            <div className="order-cash-fields">
              {tillManagementEnabled ? (
                <FormLabel>
                  Cash session
                  <SelectField
                    aria-label="Cash session"
                    name="sessionId"
                    value={session}
                    onValueChange={setSession}
                    required
                  >
                    <option value="">Select session</option>
                    {openSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id.slice(0, 8)}
                      </option>
                    ))}
                  </SelectField>
                </FormLabel>
              ) : null}
              <FormLabel>
                Change currency
                <SelectField
                  aria-label="Change currency"
                  name="changeCurrency"
                  value={changeCurrency}
                  onValueChange={(v) => setSelectedChangeCurrency(v as "USD" | "KHR")}
                >
                  <option>USD</option>
                  <option>KHR</option>
                </SelectField>
              </FormLabel>
              <FormLabel>
                USD received
                <Input
                  name="USD"
                  inputMode="decimal"
                  value={usd}
                  placeholder="0.00"
                  onChange={(e) => setUsd(e.target.value)}
                />
              </FormLabel>
              <FormLabel>
                KHR received
                <Input
                  name="KHR"
                  inputMode="numeric"
                  value={khr}
                  placeholder="0"
                  onChange={(e) => setKhr(e.target.value)}
                />
              </FormLabel>
            </div>
            <p className="order-cash-preview" aria-live="polite">
              {cash
                ? cash.change.length
                  ? `Give change: ${cash.change.map((t) => formatMoney(t.amount, t.currency)).join(" + ")}`
                  : "Exact payment · no change"
                : previewError || "Enter the cash received to check change."}
            </p>
            {cashError ? (
              <p className="error" role="alert">
                {cashError}
              </p>
            ) : null}
            <div className="order-workflow-actions">
              {pickup ? (
                <Button
                  type="submit"
                  variant="default"
                  value="collected"
                  disabled={!cash || (tillManagementEnabled && !session)}
                >
                  Record payment & pickup
                </Button>
              ) : null}
              <Button
                type="submit"
                variant={pickup ? "outline" : "default"}
                disabled={!cash || (tillManagementEnabled && !session)}
              >
                {pickup ? "Record payment only" : "Record payment"}
              </Button>
            </div>
            {pickup ? (
              <p className="muted">
                Use payment & pickup only when handing over every book now. Use
                payment only if the books will be collected later.
              </p>
            ) : null}
          </fieldset>
        </Form>
      ) : collectCash && !canCollectPayment ? (
        <p>
          A manager must record cash payment. You can prepare the books while
          waiting.
        </p>
      ) : null}
      {collectABA && order.method === "payway" && canCollectPayment ? (
        <div className="order-bank-payment">
          <h4>Customer wants to pay cash?</h4>
          <p>
            Cash is available only if no ABA transaction can still receive
            payment. A pending bank payment must be verified first.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void onOperation("office-cash", { orderId: order.id })
            }
          >
            Use cash instead
          </Button>
        </div>
      ) : null}
      {collectABA && manager && paymentOptions ? (
        <ExternalPaymentForm
          order={order}
          options={paymentOptions}
          busy={busy}
          onOperation={onOperation}
        />
      ) : null}
      {collectABA && canCollectPayment && (paymentOptions?.gateways ?? ["payway"]).includes("payway") ? (
        <div className="order-bank-payment">
          <h4>Collect with ABA PayWay</h4>
          <p>
            Collect {formatMoney(order.quote.total)} on this order.
            {order.method === "person"
              ? " Preparing ABA switches the payment method and closes cash collection."
              : " An existing ABA transaction is reused. Do not also collect cash while a bank payment is unresolved."}
          </p>
          {paymentUrl ? (
            <div className="order-workflow-actions">
              <a
                className="button"
                href={paymentUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open ABA checkout
              </a>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void onCheckPayment(paymentUrl)}
              >
                Check payment status
              </Button>
            </div>
          ) : (
            <Button
              pending={busy}
              pendingLabel="Preparing…"
              type="button"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                const url = await onPreparePayway();
                if (url) setPaymentUrl(url);
              }}
            >
              Prepare ABA payment
            </Button>
          )}
          <p className="muted">
            Check for verified payment before handover. The customer’s saved
            email receives a paid receipt after confirmation.
          </p>
        </div>
      ) : null}
    </section>
  );
}
