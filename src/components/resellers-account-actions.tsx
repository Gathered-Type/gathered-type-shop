"use client";

import { LoadingWait, SkeletonText } from "./ui/loading";
import { useState } from "react";
import type {
  DeactivateResellerImportProfileInput,
  ResellerImportProfile,
  ResellerImportProfiles,
} from "@/domain/reseller-import";
import {
  voidResellerRecordSchema,
  type ResellerActivity,
  type ResellerRecordReceipt,
  type VoidResellerRecordInput,
} from "@/domain/resellers";
import type { Actor } from "@/domain/types";
import { resellerDraftKey, resellerHref } from "@/lib/resellers-client";
import {
  ResellerReadStatus,
  resellerDisplayTime,
  useResellerDraft,
  useResellerMutation,
  useResellerRead,
  canManageResellers,
  canOperateResellers,
} from "./resellers-shared";
import { StaffDialog } from "./staff-dialog";
import { Button } from "./ui/button";
import { StatusMessage } from "./ui/status-message";
import { FormLabel } from "./ui/form-label";
import { Textarea } from "./ui/textarea";

export function ResellerAccountActions({
  actor,
  resellerId,
}: {
  actor: Actor;
  resellerId?: string;
}) {
  const suffix = resellerId ? `/${resellerId}` : "";
  return (
    <>
      {canManageResellers(actor) ? (
        <>
          <Button asChild>
            <a href={resellerHref(`sales${suffix}`)}>
              Record sales and payment
            </a>
          </Button>
          <Button asChild>
            <a href={resellerHref(`payment${suffix}`)}>Record payment</a>
          </Button>
        </>
      ) : null}
      {canOperateResellers(actor) ? (
        <Button asChild>
          <a href={resellerHref(`return${suffix}`)}>Record a return</a>
        </Button>
      ) : null}
      {canManageResellers(actor) ? (
        <Button asChild>
          <a href={resellerHref(`adjust${suffix}`)}>Adjust</a>
        </Button>
      ) : null}
    </>
  );
}

const voidTypes = {
  report: {
    label: "sales report",
    path: "sales-reports/void",
    consequence:
      "Voiding this report puts the sold copies back in books held and removes the charge from the balance. Any payment stays on the account.",
  },
  payment: {
    label: "payment",
    path: "payments/void",
    consequence: "Voiding this payment puts the amount back on the balance.",
  },
  return: {
    label: "return",
    path: "returns/void",
    consequence:
      "Voiding this return restores the reseller’s holdings and takes any restocked copies back out of shop stock, if those copies are still available.",
  },
  adjustment: {
    label: "adjustment",
    path: "adjustments/void",
    consequence:
      "Voiding this adjustment reverses its effect on the copies held or the balance, or both.",
  },
};

export function ResellerVoidDialog({
  actor,
  record,
  onClose,
  onVoided,
}: {
  actor: Actor;
  record: Exclude<ResellerActivity, { kind: "delivery" }>;
  onClose: () => void;
  onVoided: (message: string) => void;
}) {
  const operation = voidTypes[record.kind];
  const storage = useResellerDraft<VoidResellerRecordInput>(
    resellerDraftKey(actor.id, `void:${record.id}`),
  );
  const [reason, setReason] = useState("");
  const save = useResellerMutation<ResellerRecordReceipt>(
    operation.path,
    () => {
      storage.store(null);
      onVoided(`${record.reference} voided.`);
    },
  );
  const pending = storage.value;
  return (
    <StaffDialog
      title={`Void ${operation.label}`}
      busy={save.busy}
      onClose={onClose}
    >
      <form
        className="resellers-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!storage.ready || save.busy || pending) return;
          const command = voidResellerRecordSchema.safeParse({
            id: record.id,
            resellerId: record.resellerId,
            key: crypto.randomUUID(),
            reason,
          });
          if (command.success && storage.store(command.data))
            void save.send(command.data);
        }}
      >
        <p>
          <strong>{record.reference}</strong>
        </p>
        <p>{operation.consequence}</p>
        <FormLabel>
          Reason
          <Textarea
            required
            maxLength={1000}
            rows={3}
            value={pending?.reason ?? reason}
            disabled={!storage.ready || Boolean(pending) || save.busy}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormLabel>
        {storage.storageError ? (
          <StatusMessage tone="error">{storage.storageError}</StatusMessage>
        ) : null}
        {save.error ? (
          <StatusMessage tone="error">{save.error}</StatusMessage>
        ) : null}
        {save.busy ? (
          <LoadingWait label={`Voiding ${operation.label}…`} />
        ) : null}
        {pending ? (
          <StatusMessage tone="info">
            Retry the saved request to confirm or finish voiding this entry.
          </StatusMessage>
        ) : null}
        <div className="resellers-actions">
          <Button type="button" disabled={save.busy} onClick={onClose}>
            Close
          </Button>
          {pending ? (
            <>
              <Button
                type="button"
                variant="destructive"
                disabled={save.busy}
                onClick={() => void save.send(pending)}
              >
                Retry saved request
              </Button>
              {save.status &&
              [400, 403, 404, 409, 422].includes(save.status) ? (
                <Button
                  type="button"
                  onClick={() => {
                    setReason(pending.reason);
                    if (storage.store(null)) save.clearError();
                  }}
                >
                  Edit rejected request
                </Button>
              ) : null}
            </>
          ) : (
            <Button
              type="submit"
              variant="destructive"
              disabled={!storage.ready || save.busy || !reason.trim()}
            >
              Void {operation.label}
            </Button>
          )}
        </div>
      </form>
    </StaffDialog>
  );
}

export function ResellerSheetFormats({
  id,
  actor,
}: {
  id: string;
  actor: Actor;
}) {
  const list = useResellerRead<ResellerImportProfiles>(`${id}/import-profiles`);
  const [selected, setSelected] = useState<ResellerImportProfile>();
  const [status, setStatus] = useState("");
  return (
    <section className="staff-card resellers-panel">
      <h3>Sheet formats</h3>
      <ResellerReadStatus
        {...list}
        label="sheet formats"
        indicator={
          <ul className="resellers-attention">
            <li>
              <div>
                <strong>
                  <SkeletonText>Sales worksheet</SkeletonText>
                </strong>
                <small>
                  <SkeletonText>Spreadsheet · Version 1</SkeletonText>
                </small>
                <small>
                  <SkeletonText>Updated 19 Nov 2026</SkeletonText>
                </small>
              </div>
              <Button type="button">
                <SkeletonText>Edit</SkeletonText>
              </Button>
            </li>
          </ul>
        }
      />
      {status ? <StatusMessage>{status}</StatusMessage> : null}
      {list.data?.profiles.length ? (
        <ul className="resellers-attention">
          {list.data.profiles.map((format) => (
            <li key={format.id}>
              <div>
                <strong>{format.name}</strong>
                <small>
                  {format.sourceKind === "spreadsheet"
                    ? "Spreadsheet"
                    : "Photo or PDF"}{" "}
                  · Version {format.version}
                  {format.active ? "" : " · Turned off"}
                </small>
                <small>Updated {resellerDisplayTime(format.updatedAt)}</small>
              </div>
              {format.active ? (
                <Button
                  aria-label={`Turn off ${format.name}`}
                  onClick={() => {
                    setStatus("");
                    setSelected(format);
                  }}
                >
                  Turn off
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : list.data ? (
        <p className="muted">No sheet formats learned yet.</p>
      ) : null}
      {selected ? (
        <TurnOffFormat
          key={selected.id}
          actor={actor}
          format={selected}
          onClose={() => setSelected(undefined)}
          onSaved={() => {
            setStatus(`${selected.name} turned off.`);
            setSelected(undefined);
            void list.revalidate();
          }}
        />
      ) : null}
    </section>
  );
}

function TurnOffFormat({
  actor,
  format,
  onClose,
  onSaved,
}: {
  actor: Actor;
  format: ResellerImportProfile;
  onClose: () => void;
  onSaved: () => void;
}) {
  const storage = useResellerDraft<DeactivateResellerImportProfileInput>(
    resellerDraftKey(actor.id, `turn-off:${format.id}`),
  );
  const save = useResellerMutation<ResellerImportProfile>(
    "import-profiles/deactivate",
    () => {
      storage.store(null);
      onSaved();
    },
  );
  return (
    <StaffDialog
      title="Turn off sheet format?"
      busy={save.busy}
      onClose={onClose}
    >
      <div className="resellers-form">
        <p>The shop will stop using {format.name} to read new sheets.</p>
        {storage.storageError ? (
          <StatusMessage tone="error">{storage.storageError}</StatusMessage>
        ) : null}
        {save.error ? (
          <StatusMessage tone="error">{save.error}</StatusMessage>
        ) : null}
        {save.busy ? <LoadingWait label="Turning off sheet format…" /> : null}
        <div className="resellers-actions">
          <Button disabled={save.busy} onClick={onClose}>
            Close
          </Button>
          <Button
            variant="destructive"
            disabled={!storage.ready || save.busy}
            onClick={() => {
              const command = storage.value ?? {
                key: crypto.randomUUID(),
                resellerId: format.resellerId,
                profileId: format.id,
                version: format.version,
              };
              if (storage.store(command)) void save.send(command);
            }}
          >
            {storage.value ? "Retry saved request" : "Turn off"}
          </Button>
        </div>
      </div>
    </StaffDialog>
  );
}
