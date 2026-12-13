"use client";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import {
  gatewayIds,
  gatewayNames,
  type Gateway,
  type PaymentOptions,
} from "@/domain/payment-options";
import type { SettingsState } from "./settings-workspace";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function PaymentOptionsSettings({
  saved,
  initialMethodLabel,
  busy,
  op,
  onStateChange,
}: {
  saved: PaymentOptions & { ready?: Gateway[] };
  initialMethodLabel: string;
  busy: boolean;
  op: (operation: string, body: unknown) => Promise<boolean>;
  onStateChange: (state: SettingsState) => void;
}) {
  const [methods, setMethods] = useState(saved.methods);
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState("");
  const [gateways, setGateways] = useState<Gateway[]>(
    saved.gateways ?? ["payway"],
  );
  const dirty =
    JSON.stringify(gateways) !== JSON.stringify(saved.gateways ?? ["payway"]) ||
    JSON.stringify(methods) !== JSON.stringify(saved.methods);
  useEffect(() => {
    onStateChange({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  return (
    <>
      <h2>Payment options</h2>
      <p className="settings-note">
        Choose hosted checkout for online orders and the till. For a separate
        terminal, record the payment after verifying the receipt.
      </p>
      <Form
        className="staff-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setStatus("");
          if (
            await op("payment-options", {
              version: saved.version,
              methods,
              gateways,
              reason,
            })
          ) {
            setStatus("Payment options saved.");
            setReason("");
          }
        }}
      >
        <fieldset disabled={busy}>
          <legend>Hosted payments · USD</legend>
          <p>
            Set merchant credentials on the server. A switch enables new
            checkouts once credentials are configured. Existing payments
            continue to be checked.
          </p>
          {gatewayIds.map((id) => (
            <FormLabel className="guide-check" key={id}>
              <input
                type="checkbox"
                checked={gateways.includes(id)}
                onChange={(e) => {
                  setStatus("");
                  setGateways(
                    e.target.checked
                      ? [...gateways, id]
                      : gateways.filter((g) => g !== id),
                  );
                }}
              />
              {gatewayNames[id]} ·{" "}
              {saved.ready?.includes(id) ? "Configured" : "Setup needed"}
            </FormLabel>
          ))}
        </fieldset>
        <fieldset disabled={busy}>
          <legend>External payment methods</legend>
          <p>
            Managers verify full payment and enter a reference under Other
            payment. These shortcuts add a receipt label only. Keep{" "}
            {initialMethodLabel || "existing methods"} if still in use.
          </p>
          {["Square", "SumUp", "Zettle", "Mercado Pago", "Bank transfer"].map(
            (label) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                disabled={
                  methods.length >= 20 ||
                  methods.some(
                    (m) => m.label.toLowerCase() === label.toLowerCase(),
                  )
                }
                onClick={() => {
                  setMethods([
                    ...methods,
                    { id: crypto.randomUUID(), label, enabled: true },
                  ]);
                  setStatus("");
                }}
              >
                + {label}
              </Button>
            ),
          )}
          {methods.map((m, index) => (
            <div className="payment-option-row" key={m.id}>
              <FormLabel>
                Payment method name
                <Input
                  aria-label={`Payment method ${index + 1} name`}
                  required
                  maxLength={100}
                  value={m.label}
                  onChange={(e) => {
                    setStatus("");
                    setMethods((all) =>
                      all.map((item) =>
                        item.id === m.id
                          ? { ...item, label: e.target.value }
                          : item,
                      ),
                    );
                  }}
                />
              </FormLabel>
              <FormLabel className="guide-check">
                <input
                  type="checkbox"
                  role="switch"
                  checked={m.enabled}
                  onChange={(e) => {
                    setStatus("");
                    setMethods((all) =>
                      all.map((item) =>
                        item.id === m.id
                          ? { ...item, enabled: e.target.checked }
                          : item,
                      ),
                    );
                  }}
                  aria-label={`Enable payment method ${index + 1}`}
                />
                Enabled for new payments
              </FormLabel>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={methods.length >= 20}
            onClick={() => {
              setStatus("");
              setMethods((all) => [
                ...all,
                { id: crypto.randomUUID(), label: "", enabled: true },
              ]);
            }}
          >
            Add payment method
          </Button>
          <p className="muted">
            Disable a method when it is no longer used. Previous orders retain
            the payment name and evidence recorded at the time.
          </p>
          <FormLabel>
            Reason for this change
            <Input
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormLabel>
          <div className="wizard-actions">
            <Button variant="default" disabled={!dirty || !reason.trim()}>
              Save payment options
            </Button>
            <Button
              type="button"
              disabled={!dirty}
              onClick={() => {
                setMethods(saved.methods);
                setGateways(saved.gateways ?? ["payway"]);
                setReason("");
                setStatus("");
              }}
            >
              Discard changes
            </Button>
          </div>
        </fieldset>
        <StatusMessage>{status}</StatusMessage>
      </Form>
    </>
  );
}
