"use client";

import { LoadingWait } from "./ui/loading";
import { useEffect, useId, useState } from "react";
import type {
  ResellerImportProfile,
  ResellerImportProfileDraft,
  ResellerSalesReview,
  SaveResellerImportProfileInput,
} from "@/domain/reseller-import";
import { resellerApi, resellerError } from "@/lib/resellers-client";
import { Button } from "./ui/button";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";

const roles = {
  code: "Item code",
  description: "Description",
  quantity: "Quantity",
  unitPrice: "Unit price",
  discount: "Discount",
  total: "Line total",
} satisfies Record<keyof ResellerImportProfileDraft["columns"], string>;
type ColumnRole = keyof typeof roles;

export function ResellerLearnSheet({
  resellerId,
  review,
  pending,
  onSaveRequest,
  onEditRequest,
  onSaved,
  onBack,
}: {
  resellerId: string;
  review: ResellerSalesReview;
  pending?: SaveResellerImportProfileInput;
  onSaveRequest: (command: SaveResellerImportProfileInput) => boolean;
  onEditRequest: () => boolean;
  onSaved: () => void;
  onBack: () => void;
}) {
  const id = useId();
  const grid = review.grid!;
  const sourceKind = review.path === "spreadsheet" ? "spreadsheet" : "image";
  const original =
    review.profile?.sourceKind === sourceKind ? review.profile : null;
  const [profile, setProfile] = useState<ResellerImportProfileDraft | null>(
    pending
      ? {
          ...pending.profile,
          aliases: pending.profile.aliases ?? [],
          rowOrder: pending.profile.rowOrder ?? [],
        }
      : null,
  );
  const [proposing, setProposing] = useState(!pending);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState<number>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (pending) return;
    const abort = new AbortController();
    setProposing(true);
    setError("");
    void resellerApi<ResellerImportProfileDraft>(
      "import-profiles/propose",
      {
        headers: grid.headers,
        rows: grid.rows,
        sourceKind,
      },
      abort.signal,
    ).then(
      (proposed) => {
        if (abort.signal.aborted) return;
        setProfile(
          (current) =>
            current ?? {
              ...proposed,
              name: original?.name ?? proposed.name,
              columns: original?.columns ?? proposed.columns,
              skip: original?.skip ?? proposed.skip,
              numberFormat: original?.numberFormat ?? proposed.numberFormat,
              aliases: original?.aliases ?? [],
              rowOrder: original?.rowOrder ?? review.proposal?.rowOrder ?? [],
            },
        );
        setProposing(false);
      },
      (failure) => {
        if (abort.signal.aborted) return;
        setError(resellerError(failure));
        setProposing(false);
      },
    );
    return () => abort.abort();
  }, [grid, sourceKind, original, review.proposal?.rowOrder, attempt, pending]);

  async function save() {
    if (!profile || saving) return;
    const command = pending ?? {
      key: crypto.randomUUID(),
      resellerId,
      profile,
      ...(original
        ? { profileId: original.id, version: original.version }
        : {}),
    };
    if (!pending && !onSaveRequest(command)) return;
    setError("");
    setSaveStatus(undefined);
    setSaving(true);
    try {
      await resellerApi<ResellerImportProfile>("import-profiles", command);
      onSaved();
    } catch (failure) {
      setError(resellerError(failure));
      setSaveStatus((failure as { status?: number })?.status);
    } finally {
      setSaving(false);
    }
  }

  const previews = grid.rows.slice(0, 8);
  const canSave = Boolean(
    profile?.name.trim() &&
    profile.columns.quantity !== undefined &&
    (profile.columns.code !== undefined ||
      profile.columns.description !== undefined),
  );
  return (
    <div className="resellers-form">
      <p>
        Tell the shop which columns to read and which headings or totals to
        skip. The next sheet with these columns will be read the same way.
      </p>
      {proposing && !profile ? (
        <LoadingWait label="Looking at the columns…" />
      ) : null}
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {error && !profile ? (
        <Button onClick={() => setAttempt(attempt + 1)}>
          Retry column suggestions
        </Button>
      ) : null}
      {profile ? (
        <>
          <TableRegion label="Sales sheet preview">
            <table className="resellers-sheet-preview">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  {grid.headers.map((header, index) => (
                    <th scope="col" key={index}>
                      {header || `Column ${index + 1}`}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Read as</th>
                  {grid.headers.map((header, index) => (
                    <td key={index}>
                      <SelectField
                        aria-label={`Read ${header || `column ${index + 1}`} as`}
                        disabled={saving || !!pending}
                        value={
                          Object.entries(profile.columns).find(
                            ([, value]) => value === index,
                          )?.[0] ?? ""
                        }
                        onValueChange={(role) => {
                          const columns = { ...profile.columns };
                          for (const key of Object.keys(
                            columns,
                          ) as ColumnRole[]) {
                            if (columns[key] === index) delete columns[key];
                          }
                          if (role) columns[role as ColumnRole] = index;
                          setProfile({ ...profile, columns });
                        }}
                      >
                        <option value="">Ignore</option>
                        {Object.entries(roles).map(([value, label]) => (
                          <option value={value} key={value}>
                            {label}
                          </option>
                        ))}
                      </SelectField>
                    </td>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previews.map((row, index) => (
                  <tr key={index}>
                    <th scope="row">{index + 1}</th>
                    {grid.headers.map((_, column) => (
                      <td key={column}>{row[column] || "—"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <fieldset disabled={saving || !!pending}>
            <legend>Rows to skip</legend>
            <label className="resellers-check">
              <input
                type="checkbox"
                checked={profile.skip.headings}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    skip: { ...profile.skip, headings: event.target.checked },
                  })
                }
              />
              Skip headings with no price or quantity
            </label>
            <details>
              <summary>Choose additional headings or totals to skip</summary>
              <p className="muted">
                The shop skips rows that start with the selected text on future
                sheets, too.
              </p>
              <div className="resellers-skip-rows">
                {grid.rows.map((row, index) => {
                  const lead = row
                    .find((cell) => cell.trim())
                    ?.trim()
                    .slice(0, 120);
                  if (!lead) return null;
                  const checked = profile.skip.prefixes.includes(lead);
                  return (
                    <label className="resellers-check" key={index}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          !checked && profile.skip.prefixes.length >= 20
                        }
                        onChange={() =>
                          setProfile({
                            ...profile,
                            skip: {
                              ...profile.skip,
                              prefixes: checked
                                ? profile.skip.prefixes.filter(
                                    (prefix) => prefix !== lead,
                                  )
                                : [...profile.skip.prefixes, lead],
                            },
                          })
                        }
                      />{" "}
                      Row {index + 1} · {lead}
                    </label>
                  );
                })}
              </div>
            </details>
            <div className="resellers-fields">
              <FormLabel>
                Sheet format name
                <Input
                  maxLength={120}
                  value={profile.name}
                  onChange={(event) =>
                    setProfile({ ...profile, name: event.target.value })
                  }
                />
              </FormLabel>
              <div>
                <FormLabel htmlFor={id}>Decimals are written with</FormLabel>
                <SelectField
                  id={id}
                  value={profile.numberFormat}
                  disabled={saving || !!pending}
                  onValueChange={(value) =>
                    setProfile({
                      ...profile,
                      numberFormat:
                        value === "decimal-comma"
                          ? "decimal-comma"
                          : "decimal-dot",
                    })
                  }
                >
                  <option value="decimal-dot">A point (1.25)</option>
                  <option value="decimal-comma">A comma (1,25)</option>
                </SelectField>
              </div>
            </div>
          </fieldset>
          {!pending && !canSave ? (
            <p role="status">
              Choose a quantity column and either an item code or a description
              column.
            </p>
          ) : null}
          {saving ? <LoadingWait label="Saving the sheet format…" /> : null}
          <div className="resellers-actions">
            {!pending ? <Button onClick={onBack}>Back</Button> : null}
            <Button
              variant="default"
              disabled={saving || (!pending && !canSave)}
              onClick={() => void save()}
            >
              {pending ? "Retry saved format" : "Save format"}
            </Button>
            {pending &&
            saveStatus &&
            [400, 403, 404, 409, 422].includes(saveStatus) ? (
              <Button
                onClick={() => {
                  if (onEditRequest()) setError("");
                }}
              >
                Edit rejected format
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <Button onClick={onBack}>Back</Button>
      )}
    </div>
  );
}
