"use client";

import { LoadingWait } from "./ui/loading";
import { ResellerDeliverySkeleton } from "./resellers-loading";
import { useEffect, useRef, useState } from "react";
import type {
  AcknowledgeResellerDeliveryInput,
  ResellerDelivery,
  ResellerDeliveryDetail,
  ResellerRecordReceipt,
  VoidResellerDeliveryInput,
} from "@/domain/resellers";
import type { Actor } from "@/domain/types";
import {
  resellerApiUrl,
  resellerDraftKey,
  resellerHref,
} from "@/lib/resellers-client";
import { ResellerAcknowledgement } from "./resellers-acknowledgement";
import { deliveryStateLabels } from "./resellers-detail";
import { ResellerDocumentLink } from "./resellers-documents";
import { consignmentTerms, ResellerDeliveryLines } from "./resellers-note";
import {
  canManageResellers,
  canOperateResellers,
  ResellerBack,
  resellerName,
  resellerDisplayDay,
  resellerDisplayTime,
  ResellerReadStatus,
  useResellerDraft,
  useResellerMutation,
  useResellerRead,
} from "./resellers-shared";
import { StaffDialog } from "./staff-dialog";
import { Button } from "./ui/button";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { StatusMessage } from "./ui/status-message";

export default function ResellerDeliveryPage({
  id,
  actor,
  action,
  onStockChange,
  navigate,
  refreshToken,
}: {
  id: string;
  actor: Actor;
  action?: string;
  onStockChange: () => Promise<void>;
  navigate: (
    path: string,
    status?: string,
    options?: { replace?: boolean; keepFocus?: boolean },
  ) => void;
  refreshToken: unknown;
}) {
  const note = useResellerRead<ResellerDeliveryDetail>(
    `deliveries/${encodeURIComponent(id)}`,
    refreshToken,
  );
  const [managerAction, setManagerAction] = useState<"waive" | "void" | null>(
    null,
  );
  const delivery = note.data?.delivery;
  const acknowledgement = delivery?.acknowledgement;
  const opening = delivery?.deliveryKind === "opening";
  const manager = canManageResellers(actor);
  const operator = canOperateResellers(actor);
  const path = `deliveries/${id}`;
  const noteHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterSave = useRef(false);
  useEffect(() => {
    if (
      !focusAfterSave.current ||
      !delivery ||
      delivery.state === "awaiting-signature"
    )
      return;
    const frame = requestAnimationFrame(() => {
      focusAfterSave.current = false;
      noteHeading.current?.focus({ preventScroll: true });
      noteHeading.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [delivery]);
  function saved(status: string, stockChanged = false) {
    focusAfterSave.current = true;
    setManagerAction(null);
    navigate(path, status, { replace: Boolean(action), keepFocus: true });
    void note.revalidate();
    if (stockChanged) void onStockChange();
  }

  return (
    <>
      {delivery ? (
        <ResellerBack path={delivery.resellerId}>Back to reseller</ResellerBack>
      ) : (
        <ResellerBack>Back to resellers</ResellerBack>
      )}
      <ResellerReadStatus
        {...note}
        label="delivery note"
        indicator={<ResellerDeliverySkeleton operator={operator} />}
      />
      {delivery ? (
        <>
          <header className="resellers-heading">
            <div>
              <h2
                ref={noteHeading}
                tabIndex={-1}
                className="resellers-account-heading"
              >
                {delivery.deliveryKind === "opening"
                  ? "Opening balance"
                  : "Consignment delivery note"}
              </h2>
              <p>
                <strong>{delivery.reference}</strong> ·{" "}
                {resellerDisplayDay(delivery.effectiveOn)}
              </p>
              <p className="muted">{deliveryStateLabels[delivery.state]}</p>
            </div>
            <div
              className="resellers-actions"
              aria-label="Delivery document actions"
            >
              {operator ? (
                <Button asChild>
                  <a
                    href={`/staff/resellers/deliveries/${id}/print`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Print
                  </a>
                </Button>
              ) : null}
              {operator ? (
                <Button asChild>
                  <a href={resellerApiUrl(`deliveries/${id}/note.pdf`)}>
                    Download PDF
                  </a>
                </Button>
              ) : null}
            </div>
          </header>
          <section className="staff-card resellers-panel">
            <h3>Received by {resellerName(delivery.recipient)}</h3>
            {delivery.recipient.nameEn && delivery.recipient.nameKm ? (
              <p lang="km">{delivery.recipient.nameKm}</p>
            ) : null}
            {delivery.recipient.contactPerson || delivery.recipient.address ? (
              <p className="muted">
                {[delivery.recipient.contactPerson, delivery.recipient.address]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
            {delivery.recipient.phone || delivery.recipient.email ? (
              <p className="muted">
                {[delivery.recipient.phone, delivery.recipient.email]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
            <ResellerDeliveryLines delivery={delivery} />
            {delivery.notes ? <p>{delivery.notes}</p> : null}
            <p className="muted">{consignmentTerms}</p>
          </section>
          <section className="staff-card resellers-panel">
            <h3>Receipt and signature</h3>
            {acknowledgement ? (
              <p>
                {acknowledgement.method === "waived"
                  ? "Signature waived"
                  : acknowledgement.method === "photo"
                    ? "Signed note photo"
                    : "Signed on screen"}
                {acknowledgement.signerName
                  ? ` · ${acknowledgement.signerName}`
                  : ""}
                {acknowledgement.signerRole
                  ? ` · ${acknowledgement.signerRole}`
                  : ""}
                {` · ${resellerDisplayTime(acknowledgement.acknowledgedAt)}`}
                {acknowledgement.waiverReason
                  ? ` · ${acknowledgement.waiverReason}`
                  : ""}
              </p>
            ) : (
              <p className="muted">
                {delivery.state === "voided"
                  ? "Delivery voided."
                  : "Waiting for the reseller to confirm receipt."}
              </p>
            )}
            {delivery.voidReason ? (
              <p>Void reason: {delivery.voidReason}</p>
            ) : null}
            {delivery.documents?.length ? (
              <ul className="resellers-documents">
                {delivery.documents.map((document) => (
                  <li key={document.id}>
                    <ResellerDocumentLink document={document} />
                  </li>
                ))}
              </ul>
            ) : null}
            {operator && delivery.state === "awaiting-signature" ? (
              <div className="resellers-actions">
                <Button asChild variant="default">
                  <a href={resellerHref(`${path}/sign`)}>Collect signature</a>
                </Button>
                <Button asChild>
                  <a href={resellerHref(`${path}/photo`)}>
                    Upload signed note photo
                  </a>
                </Button>
                {manager ? (
                  <Button onClick={() => setManagerAction("waive")}>
                    Waive signature
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
          {manager && delivery.state !== "voided" ? (
            <div className="resellers-actions">
              <Button onClick={() => setManagerAction("void")}>
                {opening ? "Void opening balance" : "Void delivery"}
              </Button>
            </div>
          ) : null}
          {operator && (action === "sign" || action === "photo") ? (
            <ResellerAcknowledgement
              key={action}
              delivery={delivery}
              method={action === "sign" ? "drawn" : "photo"}
              actorId={actor.id}
              onClose={() =>
                navigate(path, "", { replace: true, keepFocus: true })
              }
              onSaved={() => saved("Receipt acknowledged.")}
            />
          ) : null}
          {manager && managerAction ? (
            <ManagerDeliveryAction
              key={managerAction}
              delivery={delivery}
              actor={actor}
              action={managerAction}
              onClose={() => setManagerAction(null)}
              onSaved={() =>
                saved(
                  managerAction === "void"
                    ? opening
                      ? "Opening balance voided."
                      : "Delivery voided."
                    : "Signature waived.",
                  managerAction === "void" &&
                    delivery.deliveryKind === "delivery",
                )
              }
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function ManagerDeliveryAction({
  delivery,
  actor,
  action,
  onClose,
  onSaved,
}: {
  delivery: ResellerDelivery;
  actor: Actor;
  action: "waive" | "void";
  onClose: () => void;
  onSaved: () => void;
}) {
  const waive = action === "waive";
  const opening = delivery.deliveryKind === "opening";
  const needsStock = !waive && !opening;
  const recordName = opening ? "opening balance" : "delivery";
  const used =
    !waive && delivery.lines.some((line) => line.quantity !== line.remaining);
  const storage = useResellerDraft<
    AcknowledgeResellerDeliveryInput | VoidResellerDeliveryInput
  >(resellerDraftKey(actor.id, `${action}:${delivery.id}`));
  const [reason, setReason] = useState("");
  const [name, setName] = useState(actor.name ?? "");
  const [stockReturned, setStockReturned] = useState(false);
  const save = useResellerMutation<ResellerRecordReceipt>(
    waive ? "deliveries/acknowledge" : "deliveries/void",
    () => {
      storage.store(null);
      onSaved();
    },
  );
  const pending = storage.value;
  return (
    <StaffDialog
      title={waive ? "Waive signature" : `Void ${recordName}`}
      busy={save.busy}
      onClose={onClose}
    >
      <Form
        className="resellers-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (used || !storage.ready) return;
          const scope = {
            id: delivery.id,
            resellerId: delivery.resellerId,
            key: crypto.randomUUID(),
          };
          const command = waive
            ? {
                ...scope,
                method: "waived" as const,
                contentsDigest: delivery.contentsDigest,
                signerName: name.trim(),
                signerRole: "",
                reason: reason.trim(),
              }
            : { ...scope, stockReturned, reason: reason.trim() };
          if (storage.store(command)) void save.send(command);
        }}
      >
        {!waive ? (
          <p>
            {used
              ? `This ${recordName} cannot be voided because some copies were used by an active report, return or adjustment.`
              : needsStock
                ? "Voiding this delivery restores all of its copies to shop stock."
                : "Voiding this opening balance clears its copies from the reseller’s holdings."}
          </p>
        ) : (
          <p>
            Record who authorized the waiver and why a signature was
            unavailable.
          </p>
        )}
        <fieldset
          disabled={Boolean(pending) || used || !storage.ready || save.busy}
        >
          {waive ? (
            <FormLabel>
              Authorized by
              <Input
                name="signerName"
                required
                maxLength={200}
                value={
                  pending && "signerName" in pending ? pending.signerName : name
                }
                onChange={(event) => setName(event.target.value)}
              />
            </FormLabel>
          ) : null}
          <FormLabel>
            Reason
            <Textarea
              name="reason"
              required
              maxLength={1000}
              value={pending && "reason" in pending ? pending.reason : reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </FormLabel>
          {needsStock ? (
            <label className="resellers-check">
              <input
                name="stockReturned"
                required
                type="checkbox"
                checked={
                  pending && "stockReturned" in pending
                    ? pending.stockReturned
                    : stockReturned
                }
                onChange={(event) => setStockReturned(event.target.checked)}
              />{" "}
              All books are physically back in shop stock.
            </label>
          ) : null}
        </fieldset>
        {storage.storageError || save.error ? (
          <StatusMessage tone="error">
            {storage.storageError || save.error}
          </StatusMessage>
        ) : null}
        {save.busy ? (
          <LoadingWait
            label={waive ? "Saving waiver…" : `Voiding ${recordName}…`}
          />
        ) : null}
        {pending ? (
          <div className="resellers-actions">
            <Button
              type="button"
              variant="default"
              disabled={save.busy}
              onClick={() => void save.send(pending)}
            >
              Retry saved request
            </Button>
            {save.status && [400, 403, 404, 409, 422].includes(save.status) ? (
              <Button
                type="button"
                disabled={save.busy}
                onClick={() => {
                  if ("reason" in pending) setReason(pending.reason);
                  if (storage.store(null)) save.clearError();
                }}
              >
                Edit rejected request
              </Button>
            ) : null}
          </div>
        ) : (
          <Button
            type="submit"
            variant={waive ? "default" : "destructive"}
            disabled={
              used ||
              save.busy ||
              !storage.ready ||
              !reason.trim() ||
              (waive && !name.trim()) ||
              (needsStock && !stockReturned)
            }
          >
            {waive ? "Confirm waiver" : "Confirm void"}
          </Button>
        )}
      </Form>
    </StaffDialog>
  );
}
