"use client";
import { useStaffLanguage } from "@/staff-languages/provider";
import brand from "@/domain/brand.json";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { StaffDialog } from "./staff-dialog";
import { api } from "./shop";
import { refusal, signIn } from "./staff-sign-in";
import { useHumanCheck } from "./turnstile";
const MIN = 10;
// The back office's sign-in form; `onError` shows what went wrong.
export function SignInForm({
  onSignedIn,
  onError,
  expectedStaff,
  onBusyChange,
}: {
  onSignedIn: () => Promise<void>;
  onError: (message: string) => void;
  expectedStaff?: { id: string; role: string };
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { t } = useStaffLanguage();
  const human = useHumanCheck("staff-login");
  return (
    <Form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        onBusyChange?.(true);
        onError("");
        try {
          const result = await signIn(
            f.get("email"),
            f.get("password"),
            await human.token(),
          );
          if (
            expectedStaff &&
            (String(result.user?.id) !== expectedStaff.id ||
              result.user?.role !== expectedStaff.role)
          ) {
            await fetch("/api/users/logout", { method: "POST" });
            throw Error(
              "Use the same staff account to continue this work. To change accounts or access levels, open a new workspace.",
            );
          }
          await onSignedIn();
        } catch (err) {
          onError((err as Error).message);
        } finally {
          setBusy(false);
          onBusyChange?.(false);
        }
      }}
    >
      <FormLabel>
        {t("Email")}
        <Input
          name="email"
          type="email"
          autoComplete="username"
          required
          disabled={busy}
        />
      </FormLabel>
      <FormLabel>
        {t("Password")}
        <Input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={busy}
        />
      </FormLabel>
      {human.widget}
      <Button
        pending={busy}
        pendingLabel={t("Signing in…")}
        variant="default"
        className="button"
        disabled={busy}
      >
        {t("Sign in")}
      </Button>
    </Form>
  );
}
function matching(f: FormData) {
  const next = String(f.get("password") || ""),
    again = String(f.get("again") || "");
  if (next.length < MIN) throw Error(`Use at least ${MIN} characters.`);
  if (next !== again) throw Error("The two passwords do not match.");
  return next;
}
// Opened from an invite or a password-reset email.
export function SetPassword() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setToken(location.hash.slice(1)), []);
  return (
    <main id="main" className="staff-login">
      <img
        className="login-logo"
        src={brand.logo}
        width="175"
        height="98"
        alt={brand.name.en}
      />
      <h1>Choose your password</h1>
      <p>
        Use at least {MIN} characters. You will sign in with your email address.
      </p>
      <Form
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setBusy(true);
          try {
            const password = matching(new FormData(e.currentTarget));
            const r = await fetch("/api/users/reset-password", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token, password }),
            });
            if (!r.ok)
              throw Error(
                "This link has expired or was already used. Ask an admin to send a new invite, or use Forgot password on the sign-in page.",
              );
            location.href = "/staff";
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <FormLabel>
          New password
          <Input
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={MIN}
            hint={`Use at least ${MIN} characters. You can paste a password from your password manager.`}
            required
            disabled={busy || !token}
          />
        </FormLabel>
        <FormLabel>
          New password again
          <Input
            name="again"
            type="password"
            autoComplete="new-password"
            minLength={MIN}
            hint={`Use at least ${MIN} characters. You can paste a password from your password manager.`}
            required
            disabled={busy || !token}
          />
        </FormLabel>
        <Button
          pending={busy}
          pendingLabel="Saving…"
          variant="default"
          className="button"
          disabled={busy || !token}
        >
          Save password and sign in
        </Button>
      </Form>
      <p role="alert" className="error">
        {error ||
          (token === "" && typeof window !== "undefined" && !location.hash
            ? "Open the full link from your email."
            : "")}
      </p>
      <a className="secondary" href="/staff">
        Back to sign in
      </a>
    </main>
  );
}
// On the sign-in page: asks for a reset link without saying whether the email
// has an account.
export function ForgotPassword() {
  const { t } = useStaffLanguage();
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {t("Forgot password?")}
      </Button>
    );
  return <ResetRequest />;
}
function ResetRequest() {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useStaffLanguage();
  const human = useHumanCheck("staff-reset");
  if (sent)
    return (
      <StatusMessage tone="info">
        {t("If that email has a staff account, a reset link is on its way. It works for one hour.")}
      </StatusMessage>
    );
  return (
    <Form
      className="staff-forgot"
      onSubmit={async (e) => {
        e.preventDefault();
        const email = new FormData(e.currentTarget).get("email");
        setBusy(true);
        setError("");
        try {
          const turnstile = await human.token();
          const r = await fetch("/api/users/forgot-password", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(turnstile ? { "X-Turnstile-Token": turnstile } : {}),
            },
            body: JSON.stringify({ email }),
          });
          if (!r.ok)
            throw Error(
              await refusal(
                r,
                "The reset email request could not be confirmed. Check your connection and try again.",
              ),
            );
          // The same acknowledgment covers registered and unknown addresses.
          setSent(true);
        } catch (error) {
          setError(
            error instanceof TypeError
              ? "The reset email request could not be confirmed. Check your connection and try again."
              : (error as Error).message,
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormLabel>
        {t("Your staff email")}
        <Input name="email" type="email" required disabled={busy} />
      </FormLabel>
      {human.widget}
      <Button
        pending={busy}
        pendingLabel={t("Sending…")}
        variant="secondary"
        className="secondary"
        disabled={busy}
      >
        {t("Email me a reset link")}
      </Button>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </Form>
  );
}
// In the workspace: change your own password after confirming the current one.
export function ChangePassword({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  return (
    <StaffDialog title="Change password" busy={busy} onClose={onClose}>
      {done ? (
        <>
          <StatusMessage>Your password has been changed.</StatusMessage>
          <Button variant="default" className="button" onClick={onClose}>
            Close
          </Button>
        </>
      ) : (
        <Form
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            setBusy(true);
            try {
              const f = new FormData(e.currentTarget);
              await api("staff-accounts", {
                action: "password",
                current: f.get("current"),
                next: matching(f),
              });
              setDone(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <FormLabel>
            Current password
            <Input
              name="current"
              type="password"
              autoComplete="current-password"
              required
              disabled={busy}
            />
          </FormLabel>
          <FormLabel>
            New password
            <Input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={MIN}
              hint={`Use at least ${MIN} characters. You can paste a password from your password manager.`}
              required
              disabled={busy}
            />
          </FormLabel>
          <FormLabel>
            New password again
            <Input
              name="again"
              type="password"
              autoComplete="new-password"
              minLength={MIN}
              hint={`Use at least ${MIN} characters. You can paste a password from your password manager.`}
              required
              disabled={busy}
            />
          </FormLabel>
          <p role="alert" className="error">
            {error}
          </p>
          <Button
            pending={busy}
            pendingLabel="Saving…"
            variant="default"
            className="button"
            disabled={busy}
          >
            Change password
          </Button>
        </Form>
      )}
    </StaffDialog>
  );
}
