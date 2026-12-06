"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "./ui/button";
import { useStaffConfirmationDialog } from "./staff-confirmation";

export const InvokingControl =
  createContext<RefObject<HTMLElement | null> | null>(null);

// Safari does not focus a button clicked with a pointer. Capture the actual
// invoking control so dialog return focus is reliable for every input method.
export function StaffDialogScope({
  className,
  children,
  confirmation,
}: {
  className: string;
  children: ReactNode;
  confirmation: ReturnType<typeof useStaffConfirmationDialog>;
}) {
  const invokingControl = useRef<HTMLElement | null>(null);
  return (
    <InvokingControl.Provider value={invokingControl}>
      <div
        className={className}
        onClickCapture={(event) => {
          if (event.target instanceof Element) {
            const control = event.target.closest<HTMLElement>(
              "button, a[href], [role='button']",
            );
            if (control) invokingControl.current = control;
          }
        }}
      >
        <StaffConfirmationContext.Provider value={confirmation.confirm}>
          {children}
          {confirmation.dialog}
        </StaffConfirmationContext.Provider>
      </div>
    </InvokingControl.Provider>
  );
}

type Prompt = {
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
};

type RequestConfirmation = (prompt: Prompt) => Promise<boolean>;
const StaffConfirmationContext = createContext<RequestConfirmation | null>(
  null,
);

export function useStaffConfirmation(): RequestConfirmation {
  const confirm = useContext(StaffConfirmationContext);
  if (!confirm) throw new Error("Staff confirmation requires the workspace.");
  return confirm;
}

export { useStaffConfirmationDialog } from "./staff-confirmation";

export function StaffDialog({
  title,
  busy,
  onClose,
  children,
  className,
  confirmation,
}: {
  title: ReactNode;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  confirmation?: {
    description: string;
    safeAction: RefObject<HTMLButtonElement | null>;
  };
}) {
  const invoking = useContext(InvokingControl);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => setContainer(document.body), []);
  const captureOpener = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) {
        const focused = node.ownerDocument.activeElement;
        returnFocus.current =
          invoking?.current ??
          (focused instanceof HTMLElement ? focused : null);
      }
    },
    [invoking],
  );
  if (!container) return null;
  return (
    <Dialog
      open
      modal
      container={container}
      closeOnOutsidePress={false}
      dismissible={!busy}
      onOpenChange={(open, details) => {
        if (!open && !busy && details.reason === "escape-key") onClose();
        else if (!open) details.cancel();
      }}
    >
      <DialogContent
        className="staff-modal ui-sdk-staff-modal"
        ref={captureOpener}
        initialFocus={
          confirmation ? () => confirmation.safeAction.current : "auto"
        }
        finalFocus={() => {
          const opener = returnFocus.current;
          if (
            opener?.isConnected &&
            opener.getClientRects().length &&
            !opener.matches(":disabled")
          )
            return opener;
          return document.querySelector<HTMLElement>(".workspace-head h1");
        }}
        render={
          confirmation ? <div role="alertdialog" aria-modal /> : undefined
        }
      >
        <section className={confirmation ? "staff-confirm-dialog" : className}>
          <header className="staff-dialog-header">
            <DialogTitle>{title}</DialogTitle>
            {confirmation ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close"
                disabled={busy}
                onClick={onClose}
              >
                <X size={20} aria-hidden="true" />
              </Button>
            )}
          </header>
          {confirmation ? (
            <DialogDescription className="staff-confirm-description">
              {confirmation.description}
            </DialogDescription>
          ) : null}
          {children}
        </section>
      </DialogContent>
    </Dialog>
  );
}
