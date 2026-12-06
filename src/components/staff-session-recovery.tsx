"use client";
import { StatusMessage } from "./ui/status-message";
import { useEffect, useState } from "react";
import { StaffDialog } from "./staff-dialog";
import { SignInForm } from "./staff-password";
import { Button } from "./ui/button";

export function StaffSessionRecovery({
  staff,
  onRecovered,
}: {
  staff: { id: string; role: string };
  onRecovered: () => void;
}) {
  const [needed, setNeeded] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [resumed, setResumed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const expired = () => {
      setNeeded(true);
      setOpen(true);
      setResumed(false);
    };
    window.addEventListener("shop-sign-in-required", expired);
    return () => window.removeEventListener("shop-sign-in-required", expired);
  }, []);
  return (
    <>
      {needed && (
        <div className="staff-undo-notice" role="status">
          <span>
            Your sign-in has ended. Keep this page open to keep your unsaved
            work.
          </span>
          <Button variant="outline" onClick={() => setOpen(true)}>
            Sign in again
          </Button>
        </div>
      )}
      {resumed && (
        <StatusMessage>
          You are signed in again. Review your work, then retry your last
          action.
        </StatusMessage>
      )}
      {open && (
        <StaffDialog
          title="Sign in to continue"
          busy={busy}
          onClose={() => setOpen(false)}
        >
          <p>
            Your unsaved work is still on this page. Sign in with the same staff
            account to continue. No action will be repeated automatically.
          </p>
          <SignInForm
            expectedStaff={staff}
            onBusyChange={setBusy}
            onError={setError}
            onSignedIn={async () => {
              setNeeded(false);
              setOpen(false);
              setResumed(true);
              setError("");
              onRecovered();
            }}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </StaffDialog>
      )}
    </>
  );
}
