"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { BackupFrequency } from "@/domain/database-backup";
import { useStaffLanguage } from "@/staff-languages/provider";
import { api } from "./shop";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { Button } from "./ui/button";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { SkeletonText } from "./ui/loading";
import { StatusMessage } from "./ui/status-message";
import type { SettingsState } from "./settings-workspace";

type HistoryRun = {
  id: string;
  state: "running" | "succeeded" | "failed";
  trigger: "schedule" | "manual";
  startedAt: string;
  finishedAt: string | null;
  bytes: number | null;
  objectKey: string | null;
  error: string | null;
  warning: string | null;
};

type BackupStatus = {
  frequency: BackupFrequency;
  retention: number;
  storageConfigured: boolean;
  missing: string[];
  running: boolean;
  due: boolean;
  nextDueAt: string | null;
  lastSuccess: { at: string; bytes: number; warning: string | null } | null;
  lastFailure: { at: string; error: string } | null;
  history: HistoryRun[];
};

type RunResponse = {
  result:
    | {
        outcome: "succeeded";
        bytes: number;
        objectKey: string;
        warning: string | null;
      }
    | { outcome: "already_running" }
    | { outcome: "failed"; message: string }
    | { outcome: "not_configured"; missing: string[] };
  status: BackupStatus;
};

const frequencies: { value: BackupFrequency; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "weekly", label: "Weekly" },
  { value: "daily", label: "Daily" },
  { value: "off", label: "Off" },
];

function formatWhen(value: string) {
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value)) + " UTC"
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function BackupSkeleton() {
  const { t } = useStaffLanguage();
  return (
    <div className="staff-card">
      {["Storage", "Schedule", "Recent backups"].map((label) => (
        <p key={label}>
          <SkeletonText>{t(label)}</SkeletonText>
        </p>
      ))}
    </div>
  );
}

export default function DatabaseBackupSettings({
  onStateChange,
}: {
  onStateChange?: (state: SettingsState) => void;
}) {
  const { t } = useStaffLanguage();
  const read = useStaffRead("database-backups", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const data = read.data as BackupStatus | null;
  const [frequency, setFrequency] = useState<BackupFrequency>("monthly");
  const [retention, setRetention] = useState("12");
  const [draftKey, setDraftKey] = useState("");
  const [action, setAction] = useState<"save" | "run" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const savedKey = data ? `${data.frequency}:${data.retention}` : "";
  if (data && draftKey !== savedKey) {
    setDraftKey(savedKey);
    setFrequency(data.frequency);
    setRetention(String(data.retention));
  }
  const busy = action !== null;
  const retentionNumber = Number(retention);
  const dirty = Boolean(
    data &&
    (frequency !== data.frequency ||
      !Number.isInteger(retentionNumber) ||
      retentionNumber !== data.retention),
  );
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy) return;
    if (
      !Number.isInteger(retentionNumber) ||
      retentionNumber < 1 ||
      retentionNumber > 365
    ) {
      setError(t("Keep between 1 and 365 backups."));
      return;
    }
    setAction("save");
    setError("");
    setMessage("");
    try {
      await api("database-backups", {
        action: "save",
        frequency,
        retention: retentionNumber,
      });
      setMessage(t("Backup settings saved."));
      await read.revalidate();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setAction(null);
    }
  }
  async function backUpNow() {
    if (!data || busy || !data.storageConfigured) return;
    setAction("run");
    setError("");
    setMessage("");
    try {
      const response = (await api("database-backups", {
        action: "run",
      })) as RunResponse;
      const result = response.result;
      if (result.outcome === "succeeded")
        setMessage(
          result.warning
            ? t("The backup finished. Cleanup warning: {warning}", {
                warning: result.warning,
              })
            : t("The backup finished."),
        );
      else if (result.outcome === "already_running")
        setMessage(t("A backup is already running."));
      else if (result.outcome === "not_configured")
        setError(t("Storage is not configured."));
      else setError(result.message);
      await read.revalidate();
    } catch (caught) {
      // The dump keeps running when a proxy closes this request. Re-read the
      // recorded status instead of leaving only the transport error on screen.
      let latest: BackupStatus | undefined;
      try {
        latest = (await read.revalidate()) as BackupStatus | undefined;
      } catch {
        latest = undefined;
      }
      const recent = latest?.history.find((item) => {
        const at = Date.parse(item.finishedAt ?? item.startedAt);
        return Math.abs(Date.now() - at) < 15 * 60_000;
      });
      if (latest?.running) {
        setError("");
        setMessage(
          t(
            "The request ended before the backup finished. The backup is still running. Reload this page to see the result.",
          ),
        );
      } else if (recent?.state === "succeeded") {
        setError("");
        setMessage(
          recent.warning
            ? t("The backup finished. Cleanup warning: {warning}", {
                warning: recent.warning,
              })
            : t("The backup finished."),
        );
      } else if (recent?.state === "failed" && recent.error) {
        setMessage("");
        setError(recent.error);
      } else setError((caught as Error).message);
    } finally {
      setAction(null);
    }
  }
  const stateLabel = {
    succeeded: t("Succeeded"),
    failed: t("Failed"),
    running: t("Running"),
  };
  const triggerLabel = { schedule: t("Scheduled"), manual: t("Manual") };
  return (
    <section aria-busy={busy}>
      <h2>{t("Database backups")}</h2>
      <p className="settings-note">
        {t(
          "Copy the shop database to a private bucket on a schedule. Restore is a manual procedure. Each installation needs its own bucket or its own BACKUP_S3_PREFIX, because retention deletes older backups by name under that prefix.",
        )}
      </p>
      {message ? (
        <StatusMessage
          tone={
            message === t("A backup is already running.") ||
            message ===
              t(
                "The request ended before the backup finished. The backup is still running. Reload this page to see the result.",
              )
              ? "info"
              : "success"
          }
        >
          {message}
        </StatusMessage>
      ) : null}
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {action === "run" ? (
        <StatusMessage tone="progress">
          {t("Backup in progress. This can take several minutes.")}
        </StatusMessage>
      ) : null}
      <StaffReadStatus
        {...read}
        reload={() => void read.reload()}
        label={t("Loading database backup settings…")}
        indicator={<BackupSkeleton />}
      />
      {data ? (
        <>
          <div className="staff-card backup-settings">
            <dl className="backup-facts">
              <div>
                <dt>{t("Storage")}</dt>
                <dd>
                  {data.storageConfigured ? (
                    t("Storage is configured.")
                  ) : (
                    <>
                      {t(
                        "Storage is not configured. Set these environment variables:",
                      )}
                      <ul>
                        {data.missing.map((name) => (
                          <li key={name}>
                            <code>{name}</code>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt>{t("Last successful backup")}</dt>
                <dd>
                  {data.lastSuccess
                    ? t("{when} · {size}", {
                        when: formatWhen(data.lastSuccess.at),
                        size: formatBytes(data.lastSuccess.bytes),
                      })
                    : t("None yet")}
                  {data.lastSuccess?.warning
                    ? ` ${t("Cleanup warning: {warning}", { warning: data.lastSuccess.warning })}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>{t("Last failure")}</dt>
                <dd>
                  {data.lastFailure
                    ? t("{when} · {error}", {
                        when: formatWhen(data.lastFailure.at),
                        error: data.lastFailure.error,
                      })
                    : t("None recorded")}
                </dd>
              </div>
              <div>
                <dt>{t("Next backup")}</dt>
                <dd>
                  {data.running
                    ? t("A backup is already running.")
                    : !data.nextDueAt
                      ? t("Not scheduled")
                      : data.due
                        ? t("Due now")
                        : formatWhen(data.nextDueAt)}
                </dd>
              </div>
            </dl>
            <Form noValidate onSubmit={save}>
              <fieldset disabled={busy}>
                <legend>{t("Schedule")}</legend>
                {frequencies.map((choice) => (
                  <FormLabel className="radio" key={choice.value}>
                    <Input
                      type="radio"
                      name="frequency"
                      value={choice.value}
                      checked={frequency === choice.value}
                      onChange={() => setFrequency(choice.value)}
                    />
                    {t(choice.label)}
                  </FormLabel>
                ))}
              </fieldset>
              <FormLabel htmlFor="backup-retention">
                {t("Backups to keep")}
                <Input
                  id="backup-retention"
                  name="retention"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  required
                  inputMode="numeric"
                  value={retention}
                  disabled={busy}
                  aria-describedby="backup-retention-help"
                  onChange={(event) => setRetention(event.target.value)}
                />
              </FormLabel>
              <p className="settings-note" id="backup-retention-help">
                {t(
                  "Keep between 1 and 365 backups. Older backup files in this shop's folder are deleted after a successful backup.",
                )}
              </p>
              <div className="settings-save-row">
                <Button type="submit" variant="default" disabled={busy || !dirty}>
                  {t("Save backup settings")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  disabled={busy || !data.storageConfigured}
                  onClick={() => void backUpNow()}
                >
                  {t("Back up now")}
                </Button>
              </div>
            </Form>
          </div>
          <h3>{t("Recent backups")}</h3>
          {data.history.length ? (
            <ol className="backup-history">
              {data.history.map((run) => (
                <li key={run.id}>
                  <strong>
                    {stateLabel[run.state]} · {triggerLabel[run.trigger]}
                  </strong>
                  <span>
                    {formatWhen(run.finishedAt ?? run.startedAt)}
                    {run.bytes != null ? ` · ${formatBytes(run.bytes)}` : ""}
                  </span>
                  {run.objectKey ? <code>{run.objectKey}</code> : null}
                  {run.error ? <span>{run.error}</span> : null}
                  {run.warning ? (
                    <span>
                      {t("Cleanup warning: {warning}", { warning: run.warning })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="settings-note">{t("No backups yet.")}</p>
          )}
        </>
      ) : null}
    </section>
  );
}
