"use client";
import {
  sponsorshipEmailRules,
  sponsorshipEmailDescription,
  SponsorshipEmailSkeleton,
} from "./settings-loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useLayoutEffect, useState } from "react";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { SelectField } from "./ui/select-field";
import type { SettingsState } from "./settings-workspace";
import {
  sponsorshipEmailLabels,
  sponsorshipEmailStages,
  sponsorshipEmailTemplatesSchema,
} from "@/domain/sponsorship-emails";
import type {
  SponsorshipEmailSettings as Settings,
  SponsorshipEmailStage,
  SponsorshipEmailPreview as Preview,
} from "@/domain/sponsorship-emails";
import type { Locale } from "@/domain/types";
import { SponsorshipEmailPreview } from "./sponsorship-email-preview";
import "./sponsorship-emails.css";
export default function SponsorshipEmailSettings({
  onStateChange,
}: {
  onStateChange?: (state: SettingsState) => void;
}) {
  const [saved, setSaved] = useState<Settings | null>(null),
    [draft, setDraft] = useState<Settings | null>(null),
    [defaults, setDefaults] = useState<Settings | null>(null);
  const [stage, setStage] = useState<SponsorshipEmailStage>("requested"),
    [locale, setLocale] = useState<Locale>("en"),
    [reason, setReason] = useState("");
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [needsReload, setNeedsReload] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const dirty =
    !!saved &&
    !!draft &&
    (JSON.stringify(saved.templates) !== JSON.stringify(draft.templates) ||
      !!reason.trim());
  const read = useStaffRead<{ settings: Settings; defaults: Settings }>(
    "sponsorship/emails",
    (key, signal) => api(key, undefined, { signal }),
  );
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  useLayoutEffect(() => {
    if (!read.data) return;
    setSaved(read.data.settings);
    setDraft(structuredClone(read.data.settings));
    setDefaults(read.data.defaults);
    setReason("");
    setPreview(null);
    setNeedsReload(false);
  }, [read.data]);
  function change(field: "heading" | "message", value: string) {
    setDraft((old) =>
      old
        ? {
            ...old,
            templates: {
              ...old.templates,
              [stage]: {
                ...old.templates[stage],
                [locale]: { ...old.templates[stage][locale], [field]: value },
              },
            },
          }
        : old,
    );
    setPreview(null);
    setMessage("");
  }
  async function showPreview() {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      setPreview(
        await api("sponsorship/email-preview", {
          stage,
          locale,
          copy: draft.templates[stage][locale],
        }),
      );
    } catch {
      setError(
        "Could not load the email preview. Nothing was sent. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || busy || needsReload) return;
    const valid = sponsorshipEmailTemplatesSchema.safeParse(draft.templates);
    if (!valid.success) {
      const [badStage, badLocale] = valid.error.issues[0].path;
      if (
        typeof badStage === "string" &&
        sponsorshipEmailStages.includes(badStage as SponsorshipEmailStage)
      )
        setStage(badStage as SponsorshipEmailStage);
      if (badLocale === "en" || badLocale === "km") setLocale(badLocale);
      setPreview(null);
      setError(
        "Complete the heading and message for every stage in both languages. " +
          valid.error.issues[0].message,
      );
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api("sponsorship/emails/settings", {
        ...draft,
        reason,
      });
      setSaved(result.settings);
      setDraft(structuredClone(result.settings));
      setReason("");
      setMessage(
        "Email defaults saved for future messages. Already queued messages keep their saved wording.",
      );
    } catch (e) {
      setError((e as Error).message);
      const status = (e as { status?: number }).status;
      if (!status || status === 409) setNeedsReload(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sponsorship-email-settings" aria-busy={busy}>
      <h2>Sponsorship emails</h2>
      <p>{sponsorshipEmailDescription}</p>
      <p>{sponsorshipEmailRules}</p>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <StatusMessage>{message}</StatusMessage>
      <StaffReadStatus
        {...read}
        retryLabel="Reload saved templates (discard draft)"
        label="Loading email defaults…"
        indicator={<SponsorshipEmailSkeleton />}
      />
      {needsReload && !read.error ? (
        <Button type="button" disabled={busy} onClick={read.reload}>
          Reload saved templates (discard draft)
        </Button>
      ) : null}
      {draft && read.data ? (
        <Form onSubmit={save}>
          <fieldset disabled={busy || needsReload}>
            <div className="sponsorship-email-selectors">
              <FormLabel>
                Email stage
                <SelectField
                  value={stage}
                  onValueChange={(v) => {
                    setStage(v as SponsorshipEmailStage);
                    setPreview(null);
                  }}
                  aria-label="Email stage"
                >
                  {sponsorshipEmailStages.map((s) => (
                    <option key={s} value={s}>
                      {sponsorshipEmailLabels[s]}
                    </option>
                  ))}
                </SelectField>
              </FormLabel>
              <FormLabel>
                Email language
                <SelectField
                  value={locale}
                  onValueChange={(v) => {
                    setLocale(v as Locale);
                    setPreview(null);
                  }}
                  aria-label="Email language"
                >
                  <option value="en">English</option>
                  <option value="km">Khmer</option>
                </SelectField>
              </FormLabel>
            </div>
            <FormLabel htmlFor="sponsorship-email-heading">
              Email heading
            </FormLabel>
            <Input
              id="sponsorship-email-heading"
              value={draft.templates[stage][locale].heading}
              maxLength={160}
              required
              onChange={(e) => change("heading", e.target.value)}
            />
            <p className="muted">
              The subject also includes Sponsorship, the order reference and the
              shop name.
            </p>
            <FormLabel htmlFor="sponsorship-email-message">
              Default message
            </FormLabel>
            <Textarea
              id="sponsorship-email-message"
              value={draft.templates[stage][locale].message}
              rows={6}
              maxLength={3000}
              required
              onChange={(e) => change("message", e.target.value)}
            />
            <p className="muted">
              Plain text only. Write the wording directly; no HTML or template
              variables are needed.
            </p>
            <div className="actions">
              <Button type="button" onClick={() => void showPreview()}>
                Preview this email
              </Button>
              <Button
                type="button"
                onClick={() => {
                  if (defaults) {
                    change(
                      "heading",
                      defaults.templates[stage][locale].heading,
                    );
                    change(
                      "message",
                      defaults.templates[stage][locale].message,
                    );
                  }
                }}
              >
                Restore this stage’s original wording
              </Button>
            </div>
            <FormLabel htmlFor="sponsorship-email-reason">
              Reason for changing defaults
            </FormLabel>
            <Input
              id="sponsorship-email-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              required
            />
            <Button type="submit" variant="default" disabled={!dirty}>
              Save email defaults
            </Button>
          </fieldset>
        </Form>
      ) : null}
      {preview ? <SponsorshipEmailPreview preview={preview} /> : null}
    </section>
  );
}
