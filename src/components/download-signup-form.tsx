"use client";
import brand from "@/domain/brand.json";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { signup } from "@/lib/download-signup";
import { useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/domain/types";
import {
  DOWNLOAD_ACCESS_KEY,
  signupContact,
  signupWords,
  type SignupProblem,
} from "@/domain/download-signups";
import { useHumanCheck } from "./turnstile";

/** Name plus a phone, an email or both. Saved once per device. */
export function DownloadSignupForm({
  locale,
  productId,
  resourceId,
  onDone,
  onCancel,
}: {
  locale: Locale;
  productId: string;
  resourceId: string;
  onDone: (newsletter: boolean) => void;
  onCancel: () => void;
}) {
  const s = signupWords[locale];
  const id = useId();
  const human = useHumanCheck("download", locale);
  const [sending, setSending] = useState(false),
    [problem, setProblem] = useState<
      SignupProblem | "consent" | "failed" | "busy" | null
    >(null);
  // A retry of the same details reuses its request ID, so it records once.
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const invalid = (field: SignupProblem) =>
    problem === field || (problem === "contact" && field !== "name");
  return (
    <Form
      lang={locale}
      className="download-signup"
      aria-labelledby={`${id}-title`}
      noValidate
      onChange={(e) => {
        // Editing the field an error points to clears that error.
        const field = (e.target as EventTarget & { name?: string }).name;
        if (
          problem === field ||
          (problem === "contact" && (field === "phone" || field === "email"))
        )
          setProblem(null);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (sending) return;
        const f = new FormData(e.currentTarget);
        const checked = signupContact({
          name: f.get("name"),
          phone: f.get("phone"),
          email: f.get("email"),
        });
        if ("problem" in checked) {
          setProblem(checked.problem);
          e.currentTarget
            .querySelector<HTMLInputElement>(
              `[name="${checked.problem === "contact" ? "phone" : checked.problem}"]`,
            )
            ?.focus();
          return;
        }
        if (f.get("consent") !== "on") {
          setProblem("consent");
          e.currentTarget
            .querySelector<HTMLInputElement>('[name="consent"]')
            ?.focus();
          return;
        }
        const details = {
          productId,
          resourceId,
          locale,
          name: String(f.get("name") || ""),
          phone: String(f.get("phone") || ""),
          email: String(f.get("email") || ""),
          consent: true as const,
          website: String(f.get("website") || ""),
        };
        const key = JSON.stringify(details);
        if (attempt.current?.key !== key)
          attempt.current = { key, id: crypto.randomUUID() };
        setSending(true);
        setProblem(null);
        try {
          const result = await signup({
            id: attempt.current.id,
            ...details,
            turnstile: await human.token(),
          });
          try {
            localStorage.setItem(
              DOWNLOAD_ACCESS_KEY,
              JSON.stringify({ at: Date.now() }),
            );
          } catch {
            /* Private browsing: this visit stays unlocked without storage. */
          }
          onDone(result.newsletter);
        } catch (err) {
          const code = String((err as { code?: string }).code || "");
          setProblem(
            code === "rate_limited"
              ? "busy"
              : (["name", "contact", "phone", "email"] as const).find(
                  (p) => code === "download_" + p,
                ) || "failed",
          );
        } finally {
          setSending(false);
        }
      }}
    >
      <h4 id={`${id}-title`}>{s.title}</h4>
      <p>{s.intro}</p>
      <fieldset disabled={sending} aria-busy={sending}>
        <FormLabel>
          {s.name}
          <Input
            name="name"
            autoComplete="name"
            required
            maxLength={191}
            aria-invalid={invalid("name") || undefined}
            aria-describedby={invalid("name") ? `${id}-error` : undefined}
          />
        </FormLabel>
        <FormLabel>
          {s.phone}
          <Input
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={50}
            hint={brand.site.copy.downloadPhoneHint[locale]}
            aria-describedby={`${id}-either${invalid("phone") ? ` ${id}-error` : ""}`}
            aria-invalid={invalid("phone") || undefined}
          />
        </FormLabel>
        <FormLabel>
          {s.email}
          <Input
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            maxLength={191}
            aria-describedby={`${id}-either ${id}-email${invalid("email") ? ` ${id}-error` : ""}`}
            aria-invalid={invalid("email") || undefined}
          />
        </FormLabel>
        <small id={`${id}-either`}>{s.either}</small>
        <small id={`${id}-email`}>{s.emailNote}</small>
        <FormLabel className="download-signup-trap" aria-hidden>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </FormLabel>
        <FormLabel className="check">
          <Input
            type="checkbox"
            name="consent"
            required
            aria-invalid={problem === "consent" || undefined}
            aria-describedby={problem === "consent" ? `${id}-error` : undefined}
          />
          {s.consent}
        </FormLabel>
        {human.widget}
        <p id={`${id}-error`} role="alert" className="error">
          {problem ? s.problems[problem] : ""}
        </p>
        <div className="actions">
          <Button variant="default" className="button" type="submit">
            {sending ? s.sending : s.submit}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="text-button"
            onClick={onCancel}
          >
            {s.cancel}
          </Button>
        </div>
      </fieldset>
    </Form>
  );
}
