import { usePosCopy } from "./language";
import { StatusMessage } from "@/components/ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useId, useRef, useState } from "react";
import { Tag, X } from "lucide-react";
import type { Quote } from "../domain/types";
import { formatMoney } from "../domain/money";
import { parseDiscountInput, type PosDiscount } from "../domain/pos-discounts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function PosDiscountEditor({
  value,
  quote,
  preview,
  allowed,
  managerRequired,
  disabled,
  online,
  onApply,
  onRefresh,
  onManager,
  onEditingChange,
}: {
  value?: PosDiscount;
  quote: Quote;
  preview: (discount: PosDiscount) => Quote;
  allowed: boolean;
  managerRequired: boolean;
  disabled: boolean;
  online: boolean;
  onApply: (discount?: PosDiscount) => Promise<boolean>;
  onRefresh: () => void;
  onManager: () => void;
  onEditingChange: (editing: boolean) => void;
}) {
  const t = usePosCopy();
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState<PosDiscount["type"]>("percent");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const id = useId();
  const amountRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => () => onEditingChange(false), [onEditingChange]);
  let candidate: PosDiscount | undefined,
    next: Quote | undefined,
    error = "";
  try {
    candidate = parseDiscountInput(type, amount, reason, quote.subtotal);
    next = preview(candidate);
  } catch (e) {
    error = (e as Error).message;
  }
  function close() {
    setEditing(false);
    onEditingChange(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }
  function open() {
    setType(value?.type || "percent");
    setAmount(value ? (value.amount / 100).toFixed(2) : "");
    setReason(value?.reason || "");
    setSubmitted(false);
    setEditing(true);
    onEditingChange(true);
    requestAnimationFrame(() => amountRef.current?.focus());
  }
  return (
    <section className="pos-discount" aria-label={t("Order discount")}>
      <div className="pos-discount-heading">
        <strong>
          <Tag size={17} /> {" " + t("Discount")}
        </strong>
        {!editing && allowed ? (
          <div>
            <Button
              ref={triggerRef}
              type="button"
              variant="outline"
              disabled={disabled}
              aria-expanded={false}
              onClick={open}
            >
              {value ? t("Edit discount") : t("Add discount")}
            </Button>
            {value ? (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled}
                onClick={() => void onApply(undefined)}
              >
                <X size={16} /> {" " + t("Remove discount")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {!allowed ? (
        <>
          <p>
            {managerRequired
              ? t("A manager or admin needs to sign in to apply and complete a discounted sale.")
              : t("Refresh POS online to enable discounts for this staff account.")}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !online}
            onClick={managerRequired ? onManager : onRefresh}
          >
            {managerRequired ? t("Manager sign-in") : t("Refresh POS access")}
          </Button>
        </>
      ) : editing ? (
        <Form
          aria-label={t("Apply an order discount")}
          onSubmit={async (e) => {
            e.preventDefault();
            setSubmitted(true);
            if (candidate && next && (await onApply(candidate))) close();
          }}
        >
          <fieldset disabled={disabled}>
            <legend className="sr-only">{t("Discount details")}</legend>
            <div
              className="pos-discount-types"
              role="group"
              aria-label={t("Discount type")}
            >
              {(
                [
                  ["percent", "% off"],
                  ["fixed", "$ off"],
                ] as const
              ).map(([mode, label]) => (
                <Button
                  key={mode}
                  type="button"
                  variant={type === mode ? "default" : "outline"}
                  aria-pressed={type === mode}
                  onClick={() => {
                    setType(mode);
                    setAmount("");
                    setSubmitted(false);
                    amountRef.current?.focus();
                  }}
                >
                  {t(label)}
                </Button>
              ))}
            </div>
            <FormLabel htmlFor={`${id}-amount`}>
              {type === "percent" ? t("Percentage off") : t("Dollars off (USD)")}
            </FormLabel>
            <Input
              ref={amountRef}
              id={`${id}-amount`}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={type === "percent" ? "e.g. 10" : "e.g. 2.50"}
              required
              aria-describedby={`${id}-preview`}
            />
            {type === "percent" ? (
              <div
                className="pos-discount-shortcuts"
                aria-label={t("Common percentages")}
              >
                {[5, 10, 20, 50].map((percent) => (
                  <Button
                    type="button"
                    variant="outline"
                    key={percent}
                    onClick={() => setAmount(String(percent))}
                  >
                    {percent}%
                  </Button>
                ))}
              </div>
            ) : null}
            <FormLabel htmlFor={`${id}-reason`}>{t("Reason for discount")}</FormLabel>
            <Input
              id={`${id}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              maxLength={300}
              placeholder={t("Choose below or enter a reason")}
            />
            <div
              className="pos-discount-shortcuts"
              aria-label={t("Common discount reasons")}
            >
              {["Bulk purchase", "Damaged copy", "Customer discount"].map(
                (text) => (
                  <Button
                    type="button"
                    variant="ghost"
                    key={t(text)}
                    onClick={() => setReason(text)}
                  >
                    {t(text)}
                  </Button>
                ),
              )}
            </div>
            <p
              id={`${id}-preview`}
              className="pos-discount-preview"
              aria-live="polite"
            >
              {next ? (
                <>
                  {t("Save") + " "} <strong>{formatMoney(next.discount)}</strong> {" " + t("on books · New total") + " "} <strong>{formatMoney(next.total)}</strong>
                </>
              ) : submitted || (amount && reason) ? (
                error
              ) : (
                t("Choose a discount and reason to preview the new total.")
              )}
            </p>
            <div className="pos-discount-actions">
              <Button
                type="submit"
                variant="default"
                disabled={!candidate || !next}
              >
                {t("Apply discount")}
              </Button>
              <Button type="button" variant="outline" onClick={close}>
                {t("Cancel discount")}
              </Button>
            </div>
          </fieldset>
        </Form>
      ) : value ? (
        <StatusMessage>
          {value.type === "percent"
            ? `${value.amount / 100}% off`
            : `${formatMoney(value.amount)} off`}{" "}
          · −{formatMoney(quote.discount)} {" " + t("on books ·") + " "} {value.reason}
        </StatusMessage>
      ) : null}
    </section>
  );
}
