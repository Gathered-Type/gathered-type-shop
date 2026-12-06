"use client";

import { LoadingRegion, SkeletonForm } from "./ui/loading";
import { useState } from "react";
import {
  createResellerSchema,
  type ArchiveResellerInput,
  type CreateResellerInput,
  type ResellerDetail,
  type ResellerTerms,
  type UpdateResellerInput,
} from "@/domain/resellers";
import {
  parseResellerPercent,
  resellerApi,
  resellerError,
  resellerPercent,
} from "@/lib/resellers-client";
import { StaffDialog, useStaffConfirmation } from "./staff-dialog";
import { taxHelp, taxLabels, useResellerMutation } from "./resellers-shared";
import { Button } from "./ui/button";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { Textarea } from "./ui/textarea";
import { StatusMessage } from "./ui/status-message";

const textFields = [
  ["nameEn", "English name", 200, "text"],
  ["nameKm", "Khmer name", 200, "text"],
  ["contactPerson", "Contact person", 200, "text"],
  ["phone", "Phone", 80, "tel"],
  ["email", "Email", 254, "email"],
  ["address", "Address", 2000, "text"],
] as const;
const noteFields = [
  ["paymentNotes", "Payment notes"],
  ["notes", "Internal notes"],
] as const;
const textKeys = [...textFields, ...noteFields].map(([name]) => name);
type TermField = (typeof textKeys)[number] | "discount" | "reportingDays";

function formValues(terms?: ResellerTerms): Record<TermField, string> {
  return {
    nameEn: terms?.nameEn ?? "",
    nameKm: terms?.nameKm ?? "",
    contactPerson: terms?.contactPerson ?? "",
    phone: terms?.phone ?? "",
    email: terms?.email ?? "",
    address: terms?.address ?? "",
    paymentNotes: terms?.paymentNotes ?? "",
    notes: terms?.notes ?? "",
    discount: resellerPercent(terms?.discountBps ?? 3000),
    reportingDays: String(terms?.reportingDays ?? 30),
  };
}

export function ResellerTermsDialog({
  terms,
  defaultTaxMode,
  onClose,
  onSaved,
}: {
  terms?: ResellerTerms;
  defaultTaxMode: ResellerTerms["taxMode"];
  onClose: () => void;
  onSaved: (reseller: ResellerTerms, status: string) => void;
}) {
  const confirm = useStaffConfirmation();
  const [baseline, setBaseline] = useState(terms);
  const [values, setValues] = useState(() => formValues(terms));
  const change = (field: TermField, value: string) =>
    setValues((previous) => ({ ...previous, [field]: value }));
  const [taxMode, setTaxMode] = useState(terms?.taxMode ?? defaultTaxMode);
  const [pending, setPending] = useState<
    CreateResellerInput | UpdateResellerInput | null
  >(null);
  const [archive, setArchive] = useState<ArchiveResellerInput | null>(null);
  const [feedback, setFeedback] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const save = useResellerMutation<ResellerTerms>(
    terms ? "update" : "",
    (result) => onSaved(result, terms ? "Terms saved." : "Reseller added."),
  );
  const archiveSave = useResellerMutation<ResellerTerms>("archive", (result) =>
    onSaved(
      result,
      result.archived ? "Reseller archived." : "Reseller restored.",
    ),
  );
  const busy = save.busy || archiveSave.busy || loading;
  const stale = baseline && (save.status === 409 || archiveSave.status === 409);
  const uncertain =
    (pending &&
      save.error &&
      (!save.status || save.status >= 500 || save.status === 401)) ||
    (archive &&
      archiveSave.error &&
      (!archiveSave.status ||
        archiveSave.status >= 500 ||
        archiveSave.status === 401));

  async function latest() {
    if (!baseline) return;
    setLoading(true);
    setLoadError("");
    try {
      const detail = await resellerApi<ResellerDetail>(baseline.id);
      if (!detail.terms)
        throw Error("You no longer have access to these terms.");
      const previous = formValues(baseline);
      const remote = formValues(detail.terms);
      setValues((edited) => {
        const next = { ...remote };
        for (const field of [
          ...textKeys,
          "discount",
          "reportingDays",
        ] as const) {
          if (edited[field].trim() !== previous[field])
            next[field] = edited[field];
        }
        return next;
      });
      if (taxMode === baseline.taxMode) setTaxMode(detail.terms.taxMode);
      setBaseline(detail.terms);
      setPending(null);
      setArchive(null);
      save.clearError();
      archiveSave.clearError();
      setFeedback(
        `Version ${detail.terms.version} loaded. The values you entered are still here. Review them before saving.`,
      );
    } catch (error) {
      setLoadError(resellerError(error));
    } finally {
      setLoading(false);
    }
  }

  return (
    <StaffDialog
      title={terms ? "Edit terms" : "Add reseller"}
      busy={busy}
      onClose={onClose}
    >
      {loading ? (
        <LoadingRegion
          label="Loading latest terms…"
          indicator={<SkeletonForm fields={6} />}
        />
      ) : null}
      <Form
        hidden={loading}
        className="resellers-form"
        validate={(form) => {
          const values = new FormData(form);
          const issues: { name: string; message: string }[] = [];
          if (
            !String(values.get("nameEn") ?? "").trim() &&
            !String(values.get("nameKm") ?? "").trim()
          )
            issues.push({
              name: "nameEn",
              message: "Enter an English or Khmer reseller name.",
            });
          try {
            parseResellerPercent(String(values.get("discount") ?? ""));
          } catch {
            issues.push({
              name: "discount",
              message:
                "Enter a percentage from 0 to 100 with up to two decimal places.",
            });
          }
          return issues;
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const result = createResellerSchema.safeParse({
            key: crypto.randomUUID(),
            ...Object.fromEntries(
              [...textFields, ...noteFields].map(([field]) => [
                field,
                form.get(field),
              ]),
            ),
            taxMode,
            discountBps: parseResellerPercent(String(form.get("discount"))),
            reportingDays: Number(form.get("reportingDays")),
          });
          if (!result.success) {
            setLoadError(result.error.issues[0].message);
            return;
          }
          const input = baseline
            ? {
                key: result.data.key,
                resellerId: baseline.id,
                version: baseline.version,
                ...Object.fromEntries(
                  Object.entries(result.data).filter(
                    ([key, value]) =>
                      key !== "key" &&
                      value !== baseline[key as keyof ResellerTerms],
                  ),
                ),
              }
            : result.data;
          setArchive(null);
          archiveSave.clearError();
          setPending(input);
          setFeedback("");
          setLoadError("");
          void save.send(input);
        }}
      >
        <fieldset disabled={busy || Boolean(uncertain)}>
          <p className="muted">
            An English or Khmer reseller name is required.
          </p>
          <div className="resellers-fields">
            {textFields.map(([name, label, maxLength, type]) => (
              <FormLabel key={name}>
                {label}
                <Input
                  name={name}
                  value={values[name]}
                  onChange={(event) => change(name, event.target.value)}
                  maxLength={maxLength}
                  type={type}
                  lang={name === "nameKm" ? "km" : undefined}
                />
              </FormLabel>
            ))}
            <FormLabel>
              Default discount (%)
              <Input
                name="discount"
                inputMode="decimal"
                required
                value={values.discount}
                onChange={(event) => change("discount", event.target.value)}
              />
            </FormLabel>
            <FormLabel>
              Reporting interval (days)
              <Input
                type="number"
                name="reportingDays"
                required
                min={1}
                max={3660}
                value={values.reportingDays}
                onChange={(event) =>
                  change("reportingDays", event.target.value)
                }
              />
            </FormLabel>
          </div>
          <FormLabel>
            Tax treatment
            <SelectField
              name="taxMode"
              aria-label="Tax treatment"
              value={taxMode}
              disabled={busy || Boolean(uncertain)}
              onValueChange={(value) =>
                setTaxMode(value as ResellerTerms["taxMode"])
              }
            >
              {Object.entries(taxLabels).map(([mode, label]) => (
                <option key={mode} value={mode}>
                  {label}
                </option>
              ))}
            </SelectField>
            <small className="ui-field-hint">{taxHelp[taxMode]}</small>
          </FormLabel>
          {noteFields.map(([name, label]) => (
            <FormLabel key={name}>
              {label}
              <Textarea
                name={name}
                value={values[name]}
                onChange={(event) => change(name, event.target.value)}
                maxLength={2000}
                rows={2}
              />
            </FormLabel>
          ))}
        </fieldset>
        {save.error || archiveSave.error || loadError ? (
          <StatusMessage tone="error">
            {loadError || save.error || archiveSave.error}
          </StatusMessage>
        ) : null}
        {feedback ? (
          <StatusMessage tone="info">{feedback}</StatusMessage>
        ) : null}
        <div className="resellers-actions">
          {uncertain ? (
            <Button
              type="button"
              disabled={busy}
              variant="default"
              onClick={() => {
                if (archive) void archiveSave.send(archive);
                else if (pending) void save.send(pending);
              }}
            >
              Retry saved request
            </Button>
          ) : stale ? (
            <Button type="button" disabled={busy} onClick={() => void latest()}>
              Reload latest terms
            </Button>
          ) : (
            <>
              <Button type="submit" variant="default" disabled={busy}>
                Save reseller
              </Button>
              {baseline ? (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: baseline.archived
                          ? "Restore reseller?"
                          : "Archive reseller?",
                        description: baseline.archived
                          ? "Staff can record new deliveries for this reseller again."
                          : "Staff can settle existing books and balances. New deliveries require restoring the reseller.",
                        action: baseline.archived
                          ? "Restore reseller"
                          : "Archive reseller",
                      }))
                    )
                      return;
                    const command = {
                      key: crypto.randomUUID(),
                      resellerId: baseline.id,
                      version: baseline.version,
                      archived: !baseline.archived,
                    };
                    setArchive(command);
                    setPending(null);
                    save.clearError();
                    void archiveSave.send(command);
                  }}
                >
                  {baseline.archived ? "Restore reseller" : "Archive reseller"}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </Form>
    </StaffDialog>
  );
}
