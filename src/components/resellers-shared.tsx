"use client";

import brand from "@/domain/brand.json";

import { ArrowLeft } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ResellerIdentity, ResellerTerms } from "@/domain/resellers";
import type { Actor } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import {
  readResellerDraft,
  resellerApi,
  resellerError,
  resellerErrorStatus,
  resellerHref,
  saveResellerDraft,
} from "@/lib/resellers-client";
import { Button } from "./ui/button";
import { StaffReadStatus, useStaffRead } from "./staff-read";

export const canManageResellers = (actor: Actor) =>
  actor.role === "admin" || actor.role === "manager";
export const canOperateResellers = (actor: Actor) =>
  canManageResellers(actor) ||
  actor.role === "cashier" ||
  actor.role === "fulfillment";

export const resellerName = (
  record: Pick<ResellerIdentity, "nameEn" | "nameKm">,
) => record.nameEn || record.nameKm;
export const balanceLabel = (balance: number) =>
  balance < 0
    ? `${formatMoney(-balance)} credit`
    : balance > 0
      ? `${formatMoney(balance)} due`
      : formatMoney(0);

export const taxLabels: Record<ResellerTerms["taxMode"], string> = {
  none: "No tax",
  included: "Tax included",
  added: "Tax added",
};
export const taxHelp: Record<ResellerTerms["taxMode"], string> = {
  none: "No tax is charged on reported sales.",
  included: "The net prices already include tax.",
  added: "Tax is added to the net total when sales are reported.",
};

export function useResellerRead<T>(
  path: string | null,
  refreshToken?: unknown,
) {
  return useStaffRead<T>(
    path,
    (key, signal) => resellerApi<T>(key, undefined, signal),
    { background: refreshToken, errorMessage: resellerError },
  );
}

export function ResellerReadStatus({
  label,
  ...state
}: React.ComponentProps<typeof StaffReadStatus>) {
  return <StaffReadStatus {...state} label={`Loading ${label}…`} />;
}

export function useResellerDraft<T>(key: string) {
  const [value, setValue] = useState<T | null>(null);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  useEffect(() => {
    try {
      setValue(readResellerDraft<T>(key));
    } catch {
      setStorageError("The saved draft could not be read on this device.");
    } finally {
      setReady(true);
    }
  }, [key]);
  const store = useCallback(
    (next: T | null, options: { keepInMemory?: boolean } = {}) => {
      try {
        saveResellerDraft(key, next);
        setValue(next);
        setStorageError("");
        return true;
      } catch {
        if (options.keepInMemory) setValue(next);
        setStorageError(
          "The browser could not save this draft. Check available storage and try again.",
        );
        return false;
      }
    },
    [key],
  );
  return { value, ready, storageError, store };
}

/** Callers persist their exact command before send, and clear it on confirmed success. */
export function useResellerMutation<T>(
  path: string,
  onSaved: (result: T) => void,
) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<number>();
  async function send(input: unknown) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setStatus(undefined);
    try {
      const result = await resellerApi<T>(path, input);
      onSaved(result);
    } catch (error) {
      setError(resellerError(error));
      setStatus(resellerErrorStatus(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return {
    busy,
    error,
    status,
    send,
    clearError: () => {
      setError("");
      setStatus(undefined);
    },
  };
}

export function ResellerBack({
  path = "",
  children,
}: {
  path?: string;
  children: string;
}) {
  return (
    <Button variant="ghost" className="resellers-back" asChild>
      <a href={resellerHref(path)}>
        <ArrowLeft aria-hidden="true" />
        {children}
      </a>
    </Button>
  );
}

const resellerDayFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: brand.operations.timeZone,
});
const resellerTimeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: brand.operations.timeZone,
});
export function resellerDisplayDay(day: string | null) {
  return day ? resellerDayFormat.format(new Date(day + "T12:00:00Z")) : "—";
}
export function resellerDisplayTime(time: string) {
  return resellerTimeFormat.format(new Date(time));
}
