"use client";
import brand from "@/domain/brand.json";
import {
  financeDescription,
  FinanceSettingsSkeleton,
} from "./settings-loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./shop";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import type { SettingsState } from "./settings-workspace";
import type { SupportSettings } from "@/domain/support-finance";
export default function SupportFinanceSettings({
  onStateChange,
}: {
  onStateChange: (state: SettingsState) => void;
}) {
  const confirm = useStaffConfirmation();
  const [saved, setSaved] = useState<SupportSettings | null>(null),
    [draft, setDraft] = useState<SupportSettings | null>(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const lock = useRef(false);
  const dirty =
    JSON.stringify(saved) !== JSON.stringify(draft) || Boolean(reason);
  useEffect(() => {
    onStateChange({ dirty, busy });
    return () => onStateChange({ dirty: false, busy: false });
  }, [dirty, busy, onStateChange]);
  const read = useStaffRead<SupportSettings>(
    "support-finance/settings",
    (key, signal) => api(key, undefined, { signal }),
  );
  useLayoutEffect(() => {
    if (!read.data) return;
    setSaved(read.data);
    setDraft(read.data);
    setReason("");
  }, [read.data]);
  return (
    <>
      <h2>Finance reports</h2>
      <p>{financeDescription}</p>
      {error ? <p role="alert">{error}</p> : null}
      <StaffReadStatus
        {...read}
        retryLabel="Retry loading finance settings"
        label="Loading finance settings…"
        indicator={<FinanceSettingsSkeleton />}
      />
      {draft && read.data ? (
        <Form
          className="staff-card"
          onSubmit={async (e) => {
            e.preventDefault();
            if (lock.current) return;
            lock.current = true;
            setBusy(true);
            setError("");
            setMessage("");
            try {
              const d = await api("support-finance/settings", {
                version: draft.version,
                enabled: draft.enabled,
                recipient: draft.recipient,
                reason,
              });
              setSaved(d);
              setDraft(d);
              setReason("");
              setMessage("Finance report settings saved.");
            } catch (e) {
              setError((e as Error).message);
            } finally {
              lock.current = false;
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <legend>Monthly delivery</legend>
            <FormLabel className="radio">
              <Input
                type="checkbox"
                role="switch"
                checked={draft.enabled}
                onChange={(e) =>
                  setDraft({ ...draft, enabled: e.target.checked })
                }
              />
              Automatically create and email monthly reports
            </FormLabel>
            <FormLabel>
              Finance office email
              <Input
                type="email"
                required
                maxLength={254}
                value={draft.recipient}
                onChange={(e) =>
                  setDraft({ ...draft, recipient: e.target.value })
                }
              />
            </FormLabel>
            <p>
              The first worker run after month-end creates the report using
              {brand.site.copy.financeDates}.{" "}
              {saved?.enabled
                ? `Next scheduled month: ${saved.nextMonth}.`
                : "Automatic delivery is paused."}{" "}
              Reports use the saved shop email provider.
            </p>
            <p>
              Missed months are caught up while enabled. Turning delivery back
              on starts with the current month; create earlier reports manually
              in Support reports.
            </p>
            <FormLabel>
              Reason for change
              <Input
                required
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </FormLabel>
            <Button
              variant="default"
              disabled={!dirty || !reason.trim()}
              pending={busy}
              pendingLabel="Saving…"
            >
              Save finance settings
            </Button>
            <Button
              type="button"
              disabled={!dirty}
              onClick={() => {
                setDraft(saved);
                setReason("");
                setError("");
                setMessage("");
              }}
            >
              Discard changes
            </Button>
          </fieldset>
          <StatusMessage>{message}</StatusMessage>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              if (
                !dirty ||
                (await confirm({
                  title: "Reload saved finance settings?",
                  description:
                    "This replaces your unsaved changes with the last saved settings.",
                  action: "Reload settings",
                }))
              )
                void read.reload();
            }}
          >
            Reload saved finance settings
          </Button>
        </Form>
      ) : null}
    </>
  );
}
