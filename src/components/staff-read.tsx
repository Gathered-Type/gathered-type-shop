"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./ui/button";
import { LoadingRegion } from "./ui/loading";

export const StaffManualRefresh = createContext(0);

export function searchDebounce(key: string, previousKey: string | null) {
  return previousKey !== null &&
    new URLSearchParams(key).get("q") !==
      new URLSearchParams(previousKey).get("q")
    ? 200
    : 0;
}

type ReadMode = "replace" | "background";

type Snapshot<T> = {
  key: string | null;
  data: T | null;
  lastData: T | null;
  loading: boolean;
  error: string;
};

export function useStaffRead<T>(
  key: string | null,
  load: (key: string, signal: AbortSignal) => Promise<T>,
  {
    debounce = 0,
    background,
    observeManual = true,
    seed,
    errorMessage = (error: unknown) => (error as Error).message,
  }: {
    debounce?: number | ((key: string, previousKey: string | null) => number);
    background?: unknown;
    observeManual?: boolean;
    seed?: { key: string; data: T };
    errorMessage?: (error: unknown) => string;
  } = {},
) {
  const manual = useContext(StaffManualRefresh);
  const revision = observeManual ? manual : 0;
  const [state, setState] = useState<Snapshot<T> & { revision: number }>({
    key,
    revision,
    data: null,
    lastData: null,
    loading: key !== null,
    error: "",
  });
  const known =
    state.key !== key && state.revision === revision && seed?.key === key
      ? seed.data
      : null;
  // Key and revision changes hide the old answer in the same render as the controls.
  const view =
    state.key === key && state.revision === revision
      ? state
      : {
          ...state,
          key,
          revision,
          data: known,
          lastData: known ?? state.lastData,
          loading: key !== null && known === null,
          error: "",
        };
  if (view !== state) setState(view);

  const options = useRef({ key, revision, load, errorMessage, seed });
  useLayoutEffect(() => {
    options.current = { key, revision, load, errorMessage, seed };
  });
  const active = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(async (mode: ReadMode = "replace", delay = 0) => {
    const request = options.current;
    if (request.key === null) return;
    const requestedKey = request.key;
    clearTimeout(timer.current);
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const commit = (update: (previous: Snapshot<T>) => Snapshot<T>) => {
      setState((previous) =>
        previous.key === requestedKey && previous.revision === request.revision
          ? { ...update(previous), revision: request.revision }
          : previous,
      );
    };
    commit((previous) => {
      const data = mode === "background" ? previous.data : null;
      return { ...previous, data, loading: data === null, error: "" };
    });
    if (delay)
      await new Promise<void>((resolve) => {
        timer.current = setTimeout(resolve, delay);
        controller.signal.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
    if (controller.signal.aborted) return;
    try {
      const data = await request.load(requestedKey, controller.signal);
      if (active.current !== controller) return;
      commit((previous) => ({
        ...previous,
        data,
        lastData: data,
        loading: false,
      }));
      return data;
    } catch (error) {
      if (active.current !== controller) return;
      commit((previous) => ({
        ...previous,
        loading: false,
        error: request.errorMessage(error),
      }));
    }
  }, []);

  const previousKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (key !== null) {
      const delay =
        typeof debounce === "number"
          ? debounce
          : debounce(key, previousKey.current);
      const confirmed =
        key !== previousKey.current && options.current.seed?.key === key;
      void refresh(confirmed ? "background" : "replace", delay);
    }
    previousKey.current = key;
    return () => {
      clearTimeout(timer.current);
      const controller = active.current;
      active.current = null;
      controller?.abort();
    };
  }, [key, revision, debounce, refresh]);

  const previousBackground = useRef(background);
  useLayoutEffect(() => {
    if (Object.is(previousBackground.current, background)) return;
    previousBackground.current = background;
    if (key !== null) void refresh("background");
  }, [key, background, refresh]);

  const update = useCallback((change: (data: T) => T, expectedKey?: string) => {
    setState((previous) => {
      if (
        previous.lastData === null ||
        (expectedKey !== undefined && previous.key !== expectedKey)
      )
        return previous;
      const lastData = change(previous.lastData);
      return {
        ...previous,
        lastData,
        data: previous.data === null ? null : lastData,
      };
    });
  }, []);
  const reload = useCallback(() => refresh(), [refresh]);
  const revalidate = useCallback(() => refresh("background"), [refresh]);
  return { ...view, reload, revalidate, update };
}

export function StaffReadStatus({
  loading,
  error,
  data,
  reload,
  label,
  indicator,
  retryLabel = "Retry",
}: {
  loading: boolean;
  error: string;
  data?: unknown;
  reload: () => void;
  label: string;
  indicator: ReactNode;
  retryLabel?: string;
}) {
  if (loading) return <LoadingRegion label={label} indicator={indicator} />;
  if (!error) return null;
  return (
    <div className="staff-read-error">
      <p className="error" role={data == null ? "alert" : "status"}>
        {error}
      </p>
      <Button type="button" variant="outline" onClick={reload}>
        {retryLabel}
      </Button>
    </div>
  );
}
