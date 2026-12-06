"use client";

import { LoadingWait } from "./ui/loading";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { businessDay } from "@/domain/analytics";
import { formatMoney, MAX_MONEY_MINOR } from "@/domain/money";
import type { ResellerPaymentSlipReading } from "@/domain/reseller-import";
import {
  resellerPaymentMethodSchema,
  type RecordResellerPaymentInput,
  type ResellerDocument,
  type ResellerPaymentMethod,
} from "@/domain/resellers";
import { resellerApi, resellerError } from "@/lib/resellers-client";
import { ResellerUpload } from "./resellers-documents";
import {
  ResellerDate,
  ResellerFacts,
  resellerAmount,
  resellerDifference,
  validResellerDate,
} from "./resellers-workflow";
import { Button } from "./ui/button";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { StatusMessage } from "./ui/status-message";
import { Textarea } from "./ui/textarea";

export type PaymentFields = Omit<
  RecordResellerPaymentInput,
  "amount" | "key" | "resellerId" | "documentIds"
> & {
  amount: string;
  slip?: ResellerDocument;
  readFromSlip?: boolean;
};

export const paymentMethods: Record<ResellerPaymentMethod, string> = {
  "bank-deposit": "Bank deposit",
  "bank-transfer": "Bank transfer",
  cash: "Cash",
  other: "Other",
};
export const emptyPayment = (): PaymentFields => ({
  receivedOn: businessDay(),
  amount: "",
  method: "bank-deposit",
  bankReference: "",
  payer: "",
  notes: "",
});

export function paymentInput(fields: PaymentFields) {
  const amount = resellerAmount(fields.amount);
  if (!amount || !validResellerDate(fields.receivedOn)) return null;
  return {
    amount,
    receivedOn: fields.receivedOn,
    method: fields.method,
    bankReference: fields.bankReference,
    payer: fields.payer,
    notes: fields.notes,
    documentIds: fields.slip ? [fields.slip.id] : [],
  };
}

export function ResellerPaymentFields({
  resellerId,
  draftKey,
  fields,
  due,
  pendingDue,
  onChange,
  onBusy,
  autoRead = false,
}: {
  resellerId: string;
  draftKey: string;
  fields: PaymentFields;
  due?: number;
  pendingDue?: ReactNode;
  onChange: (changes: Partial<PaymentFields>) => boolean;
  onBusy: (busy: boolean) => void;
  autoRead?: boolean;
}) {
  const methodId = useId();
  const controller = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState("");
  const [readingNotice, setReadingNotice] = useState("");
  const slip = fields.slip;
  const attempted = useRef<string | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    onBusy(reading || uploading);
  }, [reading, uploading, onBusy]);

  async function readSlip() {
    if (!slip || controller.current) return;
    const attempt = new AbortController();
    controller.current = attempt;
    setReading(true);
    setReadingNotice("");
    setFailure("");
    try {
      const result = await resellerApi<ResellerPaymentSlipReading>(
        `documents/${slip.id}/read-payment-slip`,
        {
          resellerId,
          ...(due !== undefined && due >= 0 && due <= MAX_MONEY_MINOR
            ? { expectedAmount: due }
            : {}),
        },
        attempt.signal,
      );
      if (attempt.signal.aborted) return;
      if (result.status === "could-not-read") {
        setReadingNotice(
          result.failure === "disabled"
            ? "Slip reading is unavailable, so enter the payment details by hand."
            : "The slip could not be read, so enter the payment details by hand.",
        );
        return;
      }
      const { amount, printed, currency } = result.review;
      const day = readSlipDate(printed.date);
      onChange({
        ...(amount !== null && currency === "USD"
          ? { amount: formatMoney(amount).slice(1) }
          : {}),
        ...(day ? { receivedOn: day } : {}),
        ...(printed.bankReference
          ? { bankReference: printed.bankReference.slice(0, 300) }
          : {}),
        ...(printed.depositor
          ? { payer: printed.depositor.slice(0, 300) }
          : {}),
        readFromSlip: true,
      });
      setReadingNotice(
        [
          currency !== "USD"
            ? "Enter the confirmed USD amount."
            : amount === null
              ? "Enter the amount from the slip."
              : "",
          !day
            ? `Check the date on the slip${printed.date ? ` (${printed.date})` : ""}.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (error) {
      if (!attempt.signal.aborted) setFailure(resellerError(error));
    } finally {
      if (!attempt.signal.aborted) {
        controller.current = null;
        setReading(false);
      }
    }
  }

  useEffect(() => {
    if (
      autoRead &&
      slip &&
      !fields.readFromSlip &&
      !fields.amount &&
      attempted.current !== slip.id
    ) {
      attempted.current = slip.id;
      void readSlip();
    }
    // An upload is read once. Further reads are requested explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRead, slip]);

  return (
    <div className="resellers-form">
      <ResellerUpload
        label="Add payment slip"
        kind="payment-slip"
        resellerId={resellerId}
        draftKey={draftKey}
        documents={slip ? [slip] : []}
        onUploaded={([document]) =>
          onChange({ slip: document, readFromSlip: false })
        }
        onRemove={() => {
          setReadingNotice("");
          setFailure("");
          onChange({ slip: undefined, readFromSlip: false });
        }}
        disabled={reading}
        onBusy={setUploading}
      />
      <>
        {slip && !reading ? (
          <div className="resellers-actions">
            <Button disabled={uploading} onClick={() => void readSlip()}>
              {failure ? "Retry reading slip" : "Read payment slip"}
            </Button>
          </div>
        ) : null}
        {reading ? (
          <div className="resellers-form">
            <LoadingWait label="Reading the payment slip…" />
            <Button
              onClick={() => {
                controller.current?.abort();
                controller.current = null;
                setReading(false);
              }}
            >
              Enter payment by hand
            </Button>
          </div>
        ) : null}
        {failure ? (
          <StatusMessage tone="error">
            {failure} You can enter the payment by hand.
          </StatusMessage>
        ) : null}
        {fields.readFromSlip ? (
          <StatusMessage tone="info">
            Details read from the slip. Check them before recording.
          </StatusMessage>
        ) : null}
        {readingNotice ? (
          <StatusMessage tone="info">{readingNotice}</StatusMessage>
        ) : null}
        <fieldset disabled={reading || uploading}>
          <div className="resellers-fields">
            <FormLabel>
              Amount received (USD)
              <Input
                inputMode="decimal"
                value={fields.amount}
                onChange={(event) => onChange({ amount: event.target.value })}
              />
            </FormLabel>
            <ResellerDate
              label="Date received"
              value={fields.receivedOn}
              onChange={(receivedOn) => onChange({ receivedOn })}
            />
            <div>
              <FormLabel htmlFor={methodId}>Payment method</FormLabel>
              <SelectField
                id={methodId}
                value={fields.method}
                disabled={reading || uploading}
                onValueChange={(method) =>
                  onChange({
                    method: resellerPaymentMethodSchema.parse(method),
                  })
                }
              >
                {Object.entries(paymentMethods).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SelectField>
            </div>
            <FormLabel>
              Bank reference
              <Input
                maxLength={300}
                value={fields.bankReference}
                onChange={(event) =>
                  onChange({ bankReference: event.target.value })
                }
              />
            </FormLabel>
            <FormLabel>
              Payer
              <Input
                maxLength={300}
                value={fields.payer}
                onChange={(event) => onChange({ payer: event.target.value })}
              />
            </FormLabel>
          </div>
          <FormLabel>
            Notes
            <Textarea
              maxLength={2000}
              value={fields.notes}
              onChange={(event) => onChange({ notes: event.target.value })}
            />
          </FormLabel>
        </fieldset>
        {due === undefined ? (
          pendingDue
        ) : (
          <ResellerFacts
            items={[
              ["Amount due", formatMoney(due)],
              [
                "Amount received",
                formatMoney(resellerAmount(fields.amount) ?? 0),
              ],
              [
                "Due less payment",
                resellerDifference(due - (resellerAmount(fields.amount) ?? 0)),
              ],
            ]}
          />
        )}
      </>
    </div>
  );
}

function readSlipDate(printed: string) {
  const text = printed
    .normalize("NFKC")
    .trim()
    .replace(/[០-៩]/g, (digit) => String(digit.charCodeAt(0) - 0x17e0));
  const stamp = text.match(/^(\d{4}-\d{2}-\d{2})(?:$|[ T]\d)/)?.[1];
  if (stamp) return validResellerDate(stamp) ? stamp : null;
  const date = text.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?:$|[ T]\d)/);
  if (!date) return null;
  const [, first, , second, year] = date;
  if (Number(first) > 12 === Number(second) > 12) return null;
  const [day, month] = Number(first) > 12 ? [first, second] : [second, first];
  const result = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return validResellerDate(result) ? result : null;
}
