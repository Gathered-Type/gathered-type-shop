"use client";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import { formatMoney, percent, taxIncluded } from "@/domain/money";
import {
  parseTaxPercent,
  taxPolicyFrom,
  type TaxMode,
  type TaxPolicy,
} from "@/domain/tax";

// Every example prices the same $11.00 book.
const book = 1100;
const choices: { mode: TaxMode; title: string; help: string }[] = [
  {
    mode: "included",
    title: "Prices include tax",
    help: "Customers pay the book price. Receipts and reports show the tax inside it.",
  },
  {
    mode: "added",
    title: "Add tax to prices",
    help: "Customers pay the book price plus tax, online and at the POS.",
  },
  {
    mode: "none",
    title: "No tax",
    help: "Customers pay the book price. Receipts and reports show no tax.",
  },
];

function example(mode: TaxMode, rateBps: number | null) {
  if (mode === "none" || rateBps === null)
    return `A ${formatMoney(book)} book costs ${formatMoney(book)}.`;
  if (mode === "added") {
    const tax = percent(book, rateBps);
    return `A ${formatMoney(book)} book costs ${formatMoney(book + tax)}: ${formatMoney(book)} + ${formatMoney(tax)} tax.`;
  }
  return `A ${formatMoney(book)} book costs ${formatMoney(book)}, including ${formatMoney(taxIncluded(book, rateBps))} tax.`;
}

/** What customers will pay after the change, compared with now. */
function effect(
  saved: { mode: TaxMode; rateBps: number },
  mode: TaxMode,
  rateBps: number | null,
) {
  if (rateBps === null) return "";
  const pays = (m: TaxMode, r: number) =>
    m === "added" ? book + percent(book, r) : book;
  const before = pays(saved.mode, saved.rateBps),
    after = pays(mode, rateBps);
  if (after > before)
    return "Customers will pay more for every book. Book prices are not changed, so lower them first if customers should keep paying the same.";
  if (after < before)
    return "Customers will pay less for every book. Book prices are not changed.";
  if (mode !== saved.mode || rateBps !== saved.rateBps)
    return "Customers pay the same; receipts and reports will show tax differently.";
  return "";
}

export function TaxSettings({
  policy,
  busy,
  save,
  onDirtyChange,
}: {
  policy?: TaxPolicy;
  busy: boolean;
  save: (next: { mode: TaxMode; rateBps: number }) => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const saved = taxPolicyFrom(policy);
  const [mode, setMode] = useState(saved.mode);
  const [rate, setRate] = useState(String(saved.rateBps / 100));
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  // A saved change reloads the setting; start the drafts from it again.
  useEffect(() => {
    setMode(saved.mode);
    setRate(String(saved.rateBps / 100));
  }, [saved.mode, saved.rateBps]);
  const rateBps = parseTaxPercent(rate);
  // With no tax, the rate is kept for when the shop charges tax again.
  const nextRate =
    mode === "none" && rateBps === null ? saved.rateBps : rateBps;
  const dirty = mode !== saved.mode || nextRate !== saved.rateBps;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const change = effect(saved, mode, nextRate);
  return (
    <Form
      className="staff-card tax-settings"
      noValidate
      onReset={(e) => {
        e.preventDefault();
        setMode(saved.mode);
        setRate(String(saved.rateBps / 100));
        setStatus("");
        setError("");
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (nextRate === null) {
          setError(
            "Enter a rate from 0 to 100, with at most two decimal places, such as 10 or 7.5.",
          );
          return;
        }
        if (await save({ mode, rateBps: nextRate }))
          setStatus("Tax setting saved.");
      }}
    >
      <fieldset disabled={busy}>
        <legend>How prices handle tax</legend>
        {choices.map((c) => (
          <FormLabel key={c.mode} className="tax-mode">
            <Input
              type="radio"
              name="taxMode"
              value={c.mode}
              checked={mode === c.mode}
              onChange={() => {
                setMode(c.mode);
                setStatus("");
                setError("");
              }}
              aria-describedby={`tax-mode-${c.mode}-help`}
            />
            <span className="tax-mode-copy">
              <strong>{c.title}</strong>
              <span id={`tax-mode-${c.mode}-help`}>
                {c.help}{" "}
                <span className="tax-example">
                  {example(c.mode, c.mode === "none" ? null : rateBps)}
                </span>
              </span>
            </span>
          </FormLabel>
        ))}
      </fieldset>
      {mode !== "none" ? (
        <FormLabel>
          Tax rate (%)
          <Input
            disabled={busy}
            name="taxRate"
            inputMode="decimal"
            aria-label="Tax rate (%)"
            aria-describedby="tax-rate-help"
            aria-invalid={error ? true : undefined}
            value={rate}
            onChange={(e) => {
              setRate(e.target.value);
              setStatus("");
              setError("");
            }}
            required
          />
          <small id="tax-rate-help">
            Delivery fees are before tax; the same rate is added to them.
          </small>
        </FormLabel>
      ) : null}
      {change && dirty ? (
        <p className="tax-change" role="note">
          {change}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <Button
        pending={busy}
        pendingLabel="Saving…"
        variant="default"
        disabled={busy || !dirty}
      >
        Save tax setting
      </Button>
      <Button type="reset" disabled={busy || !dirty}>
        Discard changes
      </Button>
      <StatusMessage>{status}</StatusMessage>
      <p>
        The online shops use a new setting straight away. Prepared POS devices
        use it after Setup → Refresh this POS. Completed orders and receipts
        keep the tax they were sold with.
      </p>
    </Form>
  );
}
