"use client";

import { LoadingWait, LoadingRegion, SkeletonForm } from "./ui/loading";
import { useEffect, useRef, useState } from "react";
import {
  acknowledgeResellerDeliverySchema,
  type AcknowledgeResellerDeliveryInput,
  type ResellerDelivery,
  type ResellerRecordReceipt,
} from "@/domain/resellers";
import {
  resellerApi,
  resellerDraftKey,
  resellerError,
  resellerEvidenceDraft,
  uploadResellerDocument,
} from "@/lib/resellers-client";
import { ResellerPhotoPicker, type ResellerPhoto } from "./resellers-documents";
import {
  exportResellerSignature,
  ResellerSignaturePad,
  type ResellerSignatureStrokes,
} from "./resellers-signature-pad";
import { resellerDisplayDay, resellerName } from "./resellers-shared";
import { StaffDialog, useStaffConfirmation } from "./staff-dialog";
import { Button } from "./ui/button";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { StatusMessage } from "./ui/status-message";

type EvidenceDraft = {
  signerName: string;
  signerRole: string;
  strokes: ResellerSignatureStrokes;
  photos: ResellerPhoto[];
  pending?: {
    key: string;
    contentsDigest: string;
    command?: AcknowledgeResellerDeliveryInput;
  };
};
const empty: EvidenceDraft = {
  signerName: "",
  signerRole: "",
  strokes: [],
  photos: [],
};

export function ResellerAcknowledgement({
  delivery,
  method,
  actorId,
  onClose,
  onSaved,
}: {
  delivery: ResellerDelivery;
  method: "drawn" | "photo";
  actorId: string;
  onClose: () => void;
  onSaved: (receipt: ResellerRecordReceipt) => void;
}) {
  const key = resellerDraftKey(actorId, `${method}:${delivery.id}`);
  const [draft, setDraft] = useState<EvidenceDraft>(empty);
  const current = useRef(draft);
  const queue = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [storageError, setStorageError] = useState("");
  const [progress, setProgress] = useState<{
    file: number;
    count: number;
    percent: number;
  }>();
  const confirm = useStaffConfirmation();

  useEffect(() => {
    let active = true;
    setLoadError(false);
    void resellerEvidenceDraft<EvidenceDraft>(key, "read").then(
      (saved) => {
        if (!active) return;
        current.current = saved ?? empty;
        setDraft(current.current);
        setReady(true);
      },
      () => {
        if (active) setLoadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [key, loadAttempt]);

  function persist(next: EvidenceDraft | null) {
    current.current = next ?? empty;
    setDraft(current.current);
    const write = queue.current.then(async () => {
      try {
        await resellerEvidenceDraft<EvidenceDraft>(
          key,
          next ? "write" : "delete",
          next ?? undefined,
        );
        setStorageError("");
      } catch {
        setStorageError(
          "This browser could not save the evidence. Keep this screen open and retry.",
        );
        throw Error("The evidence could not be saved on this device.");
      }
    });
    queue.current = write.catch(() => {});
    return write;
  }

  function edit(changes: Partial<EvidenceDraft>) {
    setConfirmError("");
    return persist({ ...current.current, ...changes });
  }

  async function save() {
    if (working.current || !ready) return;
    working.current = true;
    setBusy(true);
    setConfirmError("");
    try {
      let snapshot = current.current;
      if (!snapshot.pending) {
        if (delivery.state !== "awaiting-signature")
          throw Error("This delivery is no longer awaiting a signature.");
        const photos =
          method === "drawn"
            ? [
                {
                  key: crypto.randomUUID(),
                  file: await exportResellerSignature(snapshot.strokes),
                },
              ]
            : snapshot.photos;
        if (!photos.length)
          throw Error("Add a photo of the signed delivery note.");
        snapshot = {
          ...snapshot,
          photos,
          pending: {
            key: crypto.randomUUID(),
            contentsDigest: delivery.contentsDigest,
          },
        };
        await persist(snapshot);
      } else {
        // Also retry the durable local write if the previous attempt ran out of storage.
        await persist(snapshot);
      }
      const job = snapshot.pending!;
      let command = job.command;
      if (!command) {
        for (const [index, photo] of snapshot.photos.entries()) {
          if (photo.document) continue;
          setProgress({
            file: index + 1,
            count: snapshot.photos.length,
            percent: 0,
          });
          const document = await uploadResellerDocument(
            {
              key: photo.key,
              kind: method === "drawn" ? "signature" : "signed-note",
              resellerId: delivery.resellerId,
              file: photo.file,
            },
            (percent) =>
              setProgress({
                file: index + 1,
                count: snapshot.photos.length,
                percent,
              }),
          );
          snapshot = {
            ...snapshot,
            photos: snapshot.photos.map((entry) =>
              entry.key === photo.key ? { ...entry, document } : entry,
            ),
          };
          await persist(snapshot);
        }
        command = acknowledgeResellerDeliverySchema.parse({
          key: job.key,
          method,
          id: delivery.id,
          resellerId: delivery.resellerId,
          contentsDigest: job.contentsDigest,
          signerName: snapshot.signerName,
          signerRole: snapshot.signerRole,
          documentIds: snapshot.photos.map((photo) => photo.document!.id),
        });
        await persist({ ...snapshot, pending: { ...job, command } });
      }
      setProgress(undefined);
      const receipt = await resellerApi<ResellerRecordReceipt>(
        "deliveries/acknowledge",
        command,
      );
      try {
        await persist(null);
      } catch {
        // The acknowledged record is durable. The saved request can still be replayed.
      }
      onSaved(receipt);
    } catch (error) {
      setConfirmError(resellerError(error));
    } finally {
      setBusy(false);
      setProgress(undefined);
      working.current = false;
    }
  }

  const locked = Boolean(draft.pending);
  const disabled =
    !ready || locked || busy || delivery.state !== "awaiting-signature";
  const hasEvidence =
    method === "drawn"
      ? draft.strokes.some((stroke) => stroke.length > 1)
      : draft.photos.length > 0;
  const copies = delivery.lines.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <StaffDialog
      title={
        method === "drawn"
          ? "Confirm receipt of books"
          : "Upload signed note photo"
      }
      className={method === "drawn" ? "resellers-signing" : undefined}
      busy={busy}
      onClose={onClose}
    >
      <Form
        className="resellers-form resellers-signing-form"
        instructions={false}
        onSubmit={(event) => {
          event.preventDefault();
          if (hasEvidence && draft.signerName.trim()) void save();
        }}
      >
        <div className="resellers-sign-summary">
          <strong>{resellerName(delivery.recipient)}</strong>
          <p>
            {delivery.reference} · {resellerDisplayDay(delivery.effectiveOn)} ·{" "}
            {delivery.lines.length}{" "}
            {delivery.lines.length === 1 ? "title" : "titles"} · {copies}{" "}
            {copies === 1 ? "copy" : "copies"}
          </p>
          <details>
            <summary>View books</summary>
            <ul>
              {delivery.lines.map((line) => (
                <li key={line.id}>
                  {line.title.en || line.title.km || line.sku} × {line.quantity}
                </li>
              ))}
            </ul>
          </details>
        </div>
        {!ready && !loadError ? (
          <LoadingRegion
            label="Loading saved evidence…"
            indicator={<SkeletonForm fields={2} button={false} />}
          />
        ) : null}
        {loadError ? (
          <div>
            <StatusMessage tone="error">
              Saved evidence could not be opened.
            </StatusMessage>
            <Button
              type="button"
              onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            >
              Retry loading evidence
            </Button>
          </div>
        ) : null}
        <div className="resellers-fields">
          <FormLabel>
            Signer name
            <Input
              name="signerName"
              required
              maxLength={200}
              value={draft.signerName}
              disabled={disabled}
              onChange={(event) =>
                void edit({ signerName: event.target.value }).catch(() => {})
              }
            />
          </FormLabel>
          <FormLabel>
            Signer role
            <Input
              name="signerRole"
              maxLength={200}
              value={draft.signerRole}
              disabled={disabled}
              onChange={(event) =>
                void edit({ signerRole: event.target.value }).catch(() => {})
              }
              placeholder="For example, store manager"
            />
          </FormLabel>
        </div>
        {method === "drawn" ? (
          <ResellerSignaturePad
            strokes={draft.strokes}
            onChange={(strokes) => void edit({ strokes }).catch(() => {})}
            disabled={disabled}
          />
        ) : (
          <ResellerPhotoPicker
            label="Choose signed note photos"
            photos={draft.photos}
            onChange={(photos) => edit({ photos })}
            disabled={disabled}
          />
        )}
        {progress ? (
          <div className="resellers-upload-progress">
            <p role="status">
              {progress.percent >= 100 ? "Processing upload" : "Uploading"}{" "}
              {progress.file} of {progress.count}…
            </p>
            <progress
              aria-label="File upload progress"
              max={100}
              value={progress.percent}
            />
          </div>
        ) : busy ? (
          <LoadingWait label="Saving acknowledgement…" />
        ) : null}
        {confirmError || storageError ? (
          <StatusMessage tone="error">
            {confirmError || storageError}
          </StatusMessage>
        ) : null}
        {locked ? (
          <StatusMessage tone="info">
            Your evidence is locked while confirmation is pending. Retry the
            saved request to finish.
          </StatusMessage>
        ) : null}
        {!locked && delivery.state !== "awaiting-signature" ? (
          <StatusMessage tone="info">
            This delivery is{" "}
            {delivery.state === "voided" ? "voided" : "already acknowledged"}.
          </StatusMessage>
        ) : null}
        <div className="resellers-actions">
          {locked ? (
            <Button
              type="button"
              variant="default"
              disabled={busy}
              onClick={() => void save()}
            >
              Retry saved request
            </Button>
          ) : (
            <Button
              type="submit"
              variant="default"
              disabled={disabled || !hasEvidence || !draft.signerName.trim()}
            >
              Confirm receipt
            </Button>
          )}
          {!busy &&
          (locked || hasEvidence || draft.signerName || draft.signerRole) ? (
            <Button
              type="button"
              variant="ghost"
              onClick={async () => {
                if (
                  !(await confirm({
                    title:
                      method === "drawn"
                        ? "Clear the saved signature?"
                        : "Clear the saved photos?",
                    description: locked
                      ? "This removes the local copy. Check the delivery status before capturing new evidence."
                      : method === "drawn"
                        ? "This clears the captured signature and signer details from this browser."
                        : "This clears the captured photos and signer details from this browser.",
                    action:
                      method === "drawn" ? "Clear signature" : "Clear photos",
                    destructive: true,
                  }))
                )
                  return;
                setConfirmError("");
                await persist(null).catch(() => {});
              }}
            >
              {method === "drawn" ? "Clear signature" : "Clear photos"}
            </Button>
          ) : null}
        </div>
      </Form>
    </StaffDialog>
  );
}
