"use client";

import brand from "@/domain/brand.json";
import {
  emailDeliveryDescription,
  EmailDeliverySkeleton,
} from "./settings-loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SettingsSummary, type SettingsState } from "./settings-workspace";
import type { EmailProvider } from "@/domain/email-delivery";
import "./email-delivery.css";
const names = { purelymail: "Purelymail", ses: "Amazon SES", none: "Paused" };
type Draft = {
  activeProvider: "none" | EmailProvider;
  purelymailEnabled: boolean;
  sesEnabled: boolean;
};
function date(value: string | null | undefined) {
  return value
    ? new Date(value).toLocaleString("en-GB", { timeZone: brand.operations.timeZone })
    : "None recorded";
}
export default function EmailDeliverySettings({
  onStateChange,
}: {
  onStateChange?: (state: SettingsState) => void;
}) {
  const confirm = useStaffConfirmation();
  const [draft, setDraft] = useState<Draft | null>(null),
    [reason, setReason] = useState(""),
    [testReason, setTestReason] = useState(""),
    [confirmPause, setConfirmPause] = useState(false),
    [busy, setBusy] = useState(false),
    [needsReload, setNeedsReload] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const lock = useRef(false);
  const savedVersion = useRef<number | null>(null);
  const preserveDraft = useRef(false);
  const read = useStaffRead("email-delivery", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const data = read.data;
  useLayoutEffect(() => {
    if (!data) return;
    const preserving = preserveDraft.current;
    preserveDraft.current = false;
    if (!preserving) {
      setDraft(data.settings);
      setReason("");
      setConfirmPause(false);
      setNeedsReload(false);
      savedVersion.current = data.settings.version;
    } else if (savedVersion.current !== data.settings.version) {
      setNeedsReload(true);
      setError(
        "Email settings changed. Reload saved settings before another change.",
      );
    }
  }, [data]);
  async function run(path: string, body: unknown, success: string) {
    if (lock.current || !data || needsReload) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api(path, body);
      preserveDraft.current = !path.endsWith("/settings");
      const refreshed = await read.revalidate();
      if (!refreshed) {
        preserveDraft.current = false;
        setNeedsReload(true);
      }
      setMessage(
        success +
          (refreshed ? "" : " Reload saved settings before another change."),
      );
    } catch (e) {
      setError((e as Error).message);
      if ((e as { status?: number }).status === 409) setNeedsReload(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function test(provider: EmailProvider, send: boolean) {
    if (!testReason.trim()) {
      setError("Enter a reason for this test before continuing.");
      return;
    }
    await run(
      `email-delivery/${send ? "test" : "check"}`,
      { provider, version: data.settings.version, reason: testReason },
      send
        ? `The ${data.local ? "local mail sink" : names[provider]} accepted a test message to your staff email address. Check its arrival in your mailbox.`
        : `Connection and authentication succeeded for ${data.local ? "the local mail sink" : names[provider]}. A sender or inbox-delivery check still needs a test message.`,
    );
  }
  const dirty = Boolean(
    data &&
    draft &&
    (draft.activeProvider !== data.settings.activeProvider ||
      draft.sesEnabled !== data.settings.sesEnabled ||
      draft.purelymailEnabled !== data.settings.purelymailEnabled ||
      reason.trim()),
  );
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  const disabled = busy || needsReload;
  const selected = data?.providers.find(
    (p: any) => p.provider === draft?.activeProvider,
  );
  async function reloadSaved() {
    if (
      !dirty ||
      (await confirm({
        title: "Reload saved email settings?",
        description:
          "This replaces your unsaved changes with the last saved settings.",
        action: "Reload settings",
      }))
    ) {
      setError("");
      void read.reload();
    }
  }
  return (
    <section className="email-settings" aria-busy={busy}>
      <div className="email-heading">
        <div>
          <h2>Shop email</h2>
          <p>{emailDeliveryDescription}</p>
        </div>
        <Button disabled={busy} onClick={reloadSaved}>
          Reload saved settings
        </Button>
      </div>
      <StatusMessage tone={needsReload ? "warning" : "success"}>
        {message}
      </StatusMessage>
      {error ? (
        <div role="alert">
          <p className="error">{error}</p>
          {needsReload ? (
            <p>
              {draft
                ? "Your draft is retained below. Reload saved settings to review the latest version; reloading replaces unsaved edits."
                : "Use Reload saved settings to try again after signing in or checking your connection."}
            </p>
          ) : null}
        </div>
      ) : null}
      <StaffReadStatus
        {...read}
        reload={() => void reloadSaved()}
        label="Loading email delivery settings…"
        indicator={<EmailDeliverySkeleton />}
      />
      {data && draft ? (
        <>
          {data.local ? (
            <p className="email-local" role="note">
              Local testing only · both provider modules send exclusively to the
              local mail sink. No real SES or Purelymail connection is used.
            </p>
          ) : null}
          <dl className="email-summary">
            <div>
              <dt>Saved delivery route</dt>
              <dd>
                {names[data.settings.activeProvider as keyof typeof names]}
              </dd>
            </div>
            <div>
              <dt>Queued order emails</dt>
              <dd>{data.queue.orders}</dd>
            </div>
            <div>
              <dt>Queued confirmations</dt>
              <dd>{data.queue.confirmations}</dd>
            </div>
          </dl>
          {data.settings.activeProvider === "none" ? (
            <p role="status">
              Shop email is paused. Queued order emails and confirmations wait;
              password-reset email cannot be delivered. Staff invitations can
              still provide a private setup link.
            </p>
          ) : null}
          <Form
            key={data.settings.version}
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                "email-delivery/settings",
                {
                  ...draft,
                  version: data.settings.version,
                  reason,
                  confirmPause,
                },
                "Shop email settings saved.",
              );
            }}
          >
            <fieldset disabled={disabled}>
              <legend>Send shop emails using</legend>
              <p className="email-helper">
                Choose one service. Saving checks its connection and keeps
                queued emails available for retry.
              </p>
              <div className="email-provider-options">
                {data.providers.map((p: any) => (
                  <FormLabel className="email-provider-choice" key={p.provider}>
                    <Input
                      type="radio"
                      name="active-email-provider"
                      value={p.provider}
                      aria-label={names[p.provider as EmailProvider]}
                      checked={draft.activeProvider === p.provider}
                      disabled={!p.configured}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          activeProvider: p.provider,
                          [p.provider === "ses"
                            ? "sesEnabled"
                            : "purelymailEnabled"]: true,
                        })
                      }
                    />
                    <span className="email-provider-copy">
                      <strong>{names[p.provider as EmailProvider]}</strong>
                      <span>
                        {p.configured
                          ? data.local
                            ? "Local test service"
                            : `From ${p.from}`
                          : "Ask an administrator to finish server setup."}
                      </span>
                    </span>
                    <span className="email-provider-state">
                      {data.settings.activeProvider === p.provider
                        ? "Current"
                        : p.configured
                          ? "Available"
                          : "Setup needed"}
                    </span>
                  </FormLabel>
                ))}
                <FormLabel className="email-provider-choice email-pause">
                  <Input
                    type="radio"
                    name="active-email-provider"
                    value="none"
                    aria-label="Pause email delivery"
                    checked={draft.activeProvider === "none"}
                    onChange={() =>
                      setDraft({ ...draft, activeProvider: "none" })
                    }
                  />
                  <span className="email-provider-copy">
                    <strong>Pause email delivery</strong>
                    <span>Keep queued messages until delivery resumes.</span>
                  </span>
                </FormLabel>
              </div>
              {draft.activeProvider === "none" ? (
                <FormLabel className="check">
                  <Input
                    type="checkbox"
                    checked={confirmPause}
                    onChange={(e) => setConfirmPause(e.target.checked)}
                  />
                  I understand that order emails, confirmations and staff
                  recovery emails will pause.
                </FormLabel>
              ) : null}
              <details className="settings-details email-advanced">
                <SettingsSummary>
                  Server setup &amp; advanced providers
                </SettingsSummary>
                <p className="email-helper">
                  For administrators. Selecting an available service above
                  enables it automatically.
                </p>
                <fieldset disabled={disabled}>
                  <legend>Provider availability</legend>
                  {data.providers.map((p: any) => (
                    <div className="email-module" key={p.provider}>
                      <FormLabel className="check">
                        <Input
                          type="checkbox"
                          checked={
                            p.provider === "ses"
                              ? draft.sesEnabled
                              : draft.purelymailEnabled
                          }
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              [p.provider === "ses"
                                ? "sesEnabled"
                                : "purelymailEnabled"]: e.target.checked,
                            })
                          }
                        />
                        Enable {names[p.provider as EmailProvider]}
                      </FormLabel>
                      <p className="email-meta">
                        {p.configured
                          ? `${p.host}:${p.port} · From ${p.from}`
                          : p.provider === "ses"
                            ? "Set SES_SMTP_HOST, SES_SMTP_USER, SES_SMTP_PASSWORD and SES_FROM on the server."
                            : "Set PURELYMAIL_SMTP_USER/PASSWORD and PURELYMAIL_FROM on the server."}
                      </p>
                      <p className="email-meta">
                        Last SMTP acceptance: {date(p.health?.last_accepted_at)}
                      </p>
                      {p.health?.error_code ? (
                        <p className="error">
                          Last delivery issue:{" "}
                          {p.health.error_code.replaceAll("_", " ")} ·{" "}
                          {date(p.health.last_failure_at)}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </fieldset>
              </details>
              <FormLabel className="email-field">
                Reason for this change
                <Input
                  value={reason}
                  required
                  maxLength={1000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormLabel>
              <Button
                pending={busy}
                pendingLabel="Saving…"
                variant="default"
                type="submit"
                disabled={
                  !dirty ||
                  (draft.activeProvider !== "none" && !selected?.configured)
                }
              >
                Save shop email settings
              </Button>
            </fieldset>
          </Form>
          <details className="settings-details">
            <SettingsSummary>Test email delivery</SettingsSummary>
            <fieldset disabled={disabled}>
              <legend>Check delivery</legend>
              <p>
                Checks use saved, enabled modules. A connection check sends no
                message. A test email goes only to your signed-in staff email
                address.
              </p>
              <FormLabel className="email-field">
                Reason for this test
                <Input
                  value={testReason}
                  maxLength={1000}
                  onChange={(e) => setTestReason(e.target.value)}
                />
              </FormLabel>
              {data.providers.map((p: any) => (
                <div className="email-test" key={p.provider}>
                  <strong>{names[p.provider as EmailProvider]}</strong>
                  <div>
                    <Button
                      disabled={!p.enabled || !p.configured}
                      onClick={() => void test(p.provider, false)}
                    >
                      Check {names[p.provider as EmailProvider]} connection
                    </Button>
                    <Button
                      disabled={!p.enabled || !p.configured}
                      onClick={() => void test(p.provider, true)}
                    >
                      Send {names[p.provider as EmailProvider]} test to me
                    </Button>
                  </div>
                  {!p.enabled ? (
                    <small>Enable and save this module before testing.</small>
                  ) : null}
                </div>
              ))}
            </fieldset>
          </details>
        </>
      ) : null}
    </section>
  );
}
