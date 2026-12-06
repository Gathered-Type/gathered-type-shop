"use client";

import { LoadingWait } from "./ui/loading";
import { useEffect, useState } from "react";
import type {
  ResellerSettings,
  SaveResellerSettingsInput,
} from "@/domain/resellers";
import { resellerDraftKey } from "@/lib/resellers-client";
import type { SettingsState } from "./settings-workspace";
import {
  ResellerReadStatus,
  useResellerDraft,
  useResellerMutation,
  useResellerRead,
} from "./resellers-shared";
import {
  resellerReadingHelp,
  ResellerSettingsSkeleton,
} from "./resellers-settings-loading";
import { Button } from "./ui/button";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { StatusMessage } from "./ui/status-message";

export default function ResellersSettings({
  actorId,
  onStateChange,
}: {
  actorId: string;
  onStateChange: (state: SettingsState) => void;
}) {
  const latest = useResellerRead<ResellerSettings>("settings");
  const draft = useResellerDraft<SaveResellerSettingsInput>(
    resellerDraftKey(actorId, "settings"),
  );
  const [edited, setEdited] = useState<boolean | null>(null);
  const [status, setStatus] = useState("");
  const [saved, setSaved] = useState<ResellerSettings | null>(null);
  const save = useResellerMutation<ResellerSettings>("settings", (result) => {
    draft.store(null);
    setEdited(null);
    setSaved(result);
    setStatus("Reseller settings saved.");
    void latest.revalidate();
  });
  const baseline =
    latest.data && (!saved || latest.data.version >= saved.version)
      ? latest.data
      : saved;
  const enabled =
    draft.value?.readDocuments ?? edited ?? baseline?.readDocuments ?? false;
  const dirty = Boolean(
    draft.value || (baseline && enabled !== baseline.readDocuments),
  );
  useEffect(
    () => onStateChange({ dirty, busy: save.busy }),
    [dirty, save.busy, onStateChange],
  );

  const opening = latest.loading && !draft.value;
  return (
    <>
      <h2>Resellers</h2>
      <ResellerReadStatus
        {...latest}
        loading={opening}
        label="reseller settings"
        indicator={<ResellerSettingsSkeleton />}
      />
      {(latest.data || draft.value) && !opening ? (
        <Form
          className="staff-card"
          instructions={false}
          onSubmit={(event) => {
            event.preventDefault();
            if (!baseline || !draft.ready || !dirty || save.busy) return;
            const command = draft.value ?? {
              key: crypto.randomUUID(),
              readDocuments: enabled,
              version: baseline.version,
            };
            if (draft.store(command)) {
              setStatus("");
              void save.send(command);
            }
          }}
        >
          <FormLabel className="radio">
            <Input
              type="checkbox"
              role="switch"
              aria-describedby="resellers-reading-help"
              checked={enabled}
              disabled={
                !baseline || !draft.ready || Boolean(draft.value) || save.busy
              }
              onChange={(event) => {
                setStatus("");
                setEdited(event.target.checked);
              }}
            />
            Read photos and PDFs
          </FormLabel>
          <p id="resellers-reading-help" className="settings-note">
            {resellerReadingHelp}
          </p>
          {draft.storageError || save.error ? (
            <StatusMessage tone="error">
              {draft.storageError || save.error}
            </StatusMessage>
          ) : null}
          {save.busy ? <LoadingWait label="Saving reseller settings…" /> : null}
          {status ? <StatusMessage>{status}</StatusMessage> : null}
          {save.status === 409 ? (
            <Button
              type="button"
              disabled={latest.loading}
              onClick={() => {
                setEdited(enabled);
                if (draft.store(null)) {
                  save.clearError();
                  latest.reload();
                  setStatus("");
                }
              }}
            >
              Reload latest settings
            </Button>
          ) : (
            <Button
              variant="default"
              type="submit"
              disabled={
                !draft.ready ||
                !baseline ||
                latest.loading ||
                !dirty ||
                save.busy
              }
            >
              {draft.value ? "Retry saved request" : "Save settings"}
            </Button>
          )}
        </Form>
      ) : null}
    </>
  );
}
