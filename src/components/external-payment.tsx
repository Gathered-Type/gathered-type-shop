"use client";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useState } from "react";
import type { Order } from "@/domain/types";
import type { PaymentOptions } from "@/domain/payment-options";
import { formatMoney } from "@/domain/money";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { ChevronDown } from "lucide-react";

export function ExternalPaymentForm({
  order,
  options,
  busy,
  onOperation,
}: {
  order: Order;
  options: PaymentOptions;
  busy: boolean;
  onOperation: (op: string, data: unknown) => Promise<boolean>;
}) {
  const enabled = options.methods.filter((m) => m.enabled);
  const [methodId, setMethodId] = useState(enabled[0]?.id || "");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  return (
    <details className="order-external-payment">
      <summary>
        Other payment · donation or external funding{" "}
        <ChevronDown aria-hidden="true" size={18} />
      </summary>
      <p>
        Use this when someone has already paid for this order outside the shop’s
        cash or ABA checkout. The full order remains a sale with its normal
        stock and delivery steps.
      </p>
      {enabled.length ? (
        <Form
          onSubmit={(e) => {
            e.preventDefault();
            void onOperation("external-paid", {
              orderId: order.id,
              methodId,
              reference,
              confirmed,
              expectedTotal: order.quote.total,
            });
          }}
        >
          <fieldset disabled={busy}>
            <FormLabel>
              Payment received through
              <SelectField
                aria-label="Payment received through"
                value={methodId}
                onValueChange={(id) => {
                  setMethodId(id);
                  setConfirmed(false);
                }}
                required
              >
                {enabled.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
            </FormLabel>
            <FormLabel>
              Donation or payment reference
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                required
                maxLength={200}
                aria-describedby="external-reference-help"
              />
            </FormLabel>
            <p id="external-reference-help" className="muted">
              Enter the receipt, confirmation or internal reference. Kept in the
              staff payment record.
            </p>
            <FormLabel className="guide-check">
              <Input
                type="checkbox"
                required
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I have verified that this payment covers the full{" "}
              {formatMoney(order.quote.total)} for this order.
            </FormLabel>
            <p className="muted">
              This records confirmed payment only. It does not charge a card,
              collect cash or mark the books handed over.
            </p>
            <Button
              pending={busy}
              pendingLabel="Recording payment…"
              variant="default"
              disabled={!confirmed || !reference.trim() || !methodId}
            >
              {`Record ${formatMoney(order.quote.total)} as paid`}
            </Button>
          </fieldset>
        </Form>
      ) : (
        <p>
          No other payment methods are enabled. A manager can enable them in
          Settings → Payment options.
        </p>
      )}
    </details>
  );
}
