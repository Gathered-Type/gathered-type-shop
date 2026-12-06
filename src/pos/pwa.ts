import brand from "@/domain/brand.json";
import { POS_BUILD_ID } from "./version";
// Register on launch so the small offline shell installs while staff sign in.
let registration: Promise<ServiceWorkerRegistration> | undefined;
export function registerPosWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext)
    return Promise.reject(
      Error("Offline setup requires HTTPS and a browser with service workers."),
    );
  return (registration ??= navigator.serviceWorker
    .register("/pos/sw.js", { scope: "/pos/", updateViaCache: "none" })
    .then((result) => {
      const installing = result.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "redundant" && !result.active)
          registration = undefined;
      });
      return result;
    })
    .catch((error) => {
      registration = undefined;
      throw error;
    }));
}

export type ShellInfo = {
  buildId?: string;
  ready: boolean;
  done: number;
  total: number;
};
export function workerShell(worker: ServiceWorker): Promise<ShellInfo> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(
        Error(
          "The offline app did not respond. Close and reopen the POS, then try again.",
        ),
      );
    }, 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data);
    };
    try {
      worker.postMessage({ type: "POS_CHECK_SHELL" }, [channel.port2]);
    } catch (error) {
      clearTimeout(timer);
      channel.port1.close();
      reject(error);
    }
  });
}

/** Before opening any workspace, recover a cache/network version mismatch once. */
export async function verifyRuntimeVersion() {
  if (POS_BUILD_ID === "development") return;
  const registration = await navigator.serviceWorker?.getRegistration("/pos/");
  const worker = navigator.serviceWorker?.controller || registration?.active;
  if (!worker) return; // First preparation installs and verifies the shell.
  const info = await workerShell(worker);
  if (info.buildId === POS_BUILD_ID) return;
  const identity = `${POS_BUILD_ID}:${info.buildId || "legacy"}`;
  if (sessionStorage.getItem(`${brand.site.namespace}-pos-version-reload`) === identity)
    throw Error(
      "This window has a different POS version. Close all POS windows and reopen online. Saved sales remain on this device.",
    );
  sessionStorage.setItem(`${brand.site.namespace}-pos-version-reload`, identity);
  location.reload();
  await new Promise<never>(() => {});
}

export async function ensureOfflineShell(
  report: (done: number, total: number) => void,
) {
  const deadline = Date.now() + 45000;
  let registrationTimer: ReturnType<typeof setTimeout>;
  const workerRegistration = await Promise.race([
    registerPosWorker(),
    new Promise<never>((_, reject) => {
      registrationTimer = setTimeout(
        () =>
          reject(
            Error(
              "Offline app installation timed out. Reconnect and try preparing again.",
            ),
          ),
        45000,
      );
    }),
  ]).finally(() => clearTimeout(registrationTimer));
  // A waiting update must not replace a worker serving other open sales.
  while (Date.now() < deadline) {
    const worker = workerRegistration.active;
    if (worker?.state === "activated") {
      const result = await workerShell(worker);
      if (POS_BUILD_ID !== "development" && result.buildId !== POS_BUILD_ID)
        throw Error(
          "A different POS version is still open. Close all POS tabs and app windows, then reopen and prepare again.",
        );
      report(result.done, result.total);
      if (result.ready) return;
      if (result.total === 1)
        throw Error(
          "The offline app did not respond. Close all POS tabs and app windows, reopen online, then prepare again.",
        );
    }
    if (
      !workerRegistration.active &&
      !workerRegistration.installing &&
      !workerRegistration.waiting
    )
      throw Error(
        "Offline app installation failed. Check the connection and available storage, then try again.",
      );
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw Error(
    "Offline app installation timed out. Check the connection and available storage, then try again.",
  );
}

export type CoverProgress = {
  done: number;
  total: number;
  unavailable: number;
};
export async function cacheCovers(
  urls: string[],
  signal: AbortSignal,
  report: (progress: CoverProgress) => void,
) {
  // Covers are optional; only same-origin product media belong here.
  const unique = [
    ...new Set(
      urls.filter((url) => {
        const parsed = new URL(url, location.origin);
        return (
          parsed.origin === location.origin &&
          (parsed.pathname.startsWith("/legacy-media/") ||
            parsed.pathname.startsWith("/api/media/file/"))
        );
      }),
    ),
  ];
  const cache = await caches.open(`${brand.site.namespace}-pos-media`);
  let cursor = 0,
    done = 0,
    unavailable = 0,
    quotaFull = false;
  report({ done, total: unique.length, unavailable });
  await Promise.all(
    Array.from({ length: Math.min(4, unique.length) }, async () => {
      while (!signal.aborted && !quotaFull) {
        const url = unique[cursor++];
        if (!url) return;
        try {
          if (!(await cache.match(url))) {
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal.addEventListener("abort", abort, { once: true });
            const timer = setTimeout(abort, 6000);
            try {
              const response = await fetch(url, { signal: controller.signal });
              if (!response.ok) throw Error("Cover unavailable");
              await cache.put(url, response);
            } finally {
              clearTimeout(timer);
              signal.removeEventListener("abort", abort);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          // Stop at quota pressure; optional art must leave room for receipts.
          if ((error as Error).name === "QuotaExceededError") {
            quotaFull = true;
            return;
          }
          unavailable++;
        }
        done++;
        report({ done, total: unique.length, unavailable });
      }
    }),
  );
  if (quotaFull && !signal.aborted)
    report({
      done: unique.length,
      total: unique.length,
      unavailable: unavailable + unique.length - done,
    });
}

/** Only an explicit, quiesced updater reloads, after the new controller takes over. */
export function activatePosUpdate(
  worker: ServiceWorker,
  buildId: string,
): Promise<never> {
  return new Promise((_resolve, reject) => {
    const previous = navigator.serviceWorker.controller;
    const channel = new MessageChannel();
    let accepted = false;
    const cleanup = () => {
      clearTimeout(timer);
      channel.port1.close();
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        controlled,
      );
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const reload = () => {
      cleanup();
      location.reload();
    };
    const controlled = () => {
      if (accepted && navigator.serviceWorker.controller !== previous) reload();
    };
    const timer = setTimeout(() => {
      if (accepted && navigator.serviceWorker.controller !== previous) reload();
      else
        fail(
          Error(
            "The update did not activate. Keep this POS open and try again, or close all POS windows and reopen.",
          ),
        );
    }, 15000);
    navigator.serviceWorker.addEventListener("controllerchange", controlled);
    channel.port1.onmessage = (event) => {
      if (!event.data?.accepted)
        return fail(
          Object.assign(
            Error(event.data?.error || "The update could not activate."),
            { code: event.data?.code },
          ),
        );
      accepted = true;
      controlled();
    };
    try {
      worker.postMessage({ type: "POS_ACTIVATE_UPDATE", buildId }, [
        channel.port2,
      ]);
    } catch (error) {
      fail(error as Error);
    }
  });
}
