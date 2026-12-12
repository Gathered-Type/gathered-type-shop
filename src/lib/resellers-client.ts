import brand from "@/domain/brand.json";
import type {
  ResellerDocument,
  ResellerProductHoldings,
  UploadResellerDocumentInput,
} from "@/domain/resellers";
import { parseMoney } from "@/domain/money";
import { api, signInRequiredError } from "./shop-api";

export function resellerApi<T>(
  path = "",
  input?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return api(`resellers${path ? `/${path}` : ""}`, input, { signal });
}

export function resellerApiUrl(path: string) {
  return `/shop-api/resellers/${path}`;
}

export function resellerHoldings(productId: string, signal?: AbortSignal) {
  return resellerApi<ResellerProductHoldings>(
    `product-holdings?${new URLSearchParams({ productId })}`,
    undefined,
    signal,
  );
}

export function resellerDraftKey(actorId: string, workflow: string) {
  return `${brand.site.namespace}-resellers-v1:${actorId}:${workflow}`;
}

export function readResellerDraft<T>(key: string): T | null {
  const value = localStorage.getItem(key);
  return value === null ? null : JSON.parse(value);
}

export function saveResellerDraft<T>(key: string, draft: T | null) {
  if (draft === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(draft));
}

export function resellerPercent(bps: number) {
  const digits = String(bps).padStart(3, "0");
  const fraction = digits.slice(-2).replace(/0+$/, "");
  return digits.slice(0, -2) + (fraction ? `.${fraction}` : "");
}

export function parseResellerPercent(value: string) {
  const bps = parseMoney(value);
  if (bps > 10000) throw Error("Enter a discount from 0 to 100%.");
  return bps;
}

export function resellerError(error: unknown) {
  return error instanceof Error ? error.message : "Try again.";
}

export function resellerErrorStatus(error: unknown) {
  return (error as { status?: number } | null)?.status;
}

export function resellerHref(path = "") {
  return `/staff/resellers${path ? `#resellers/${path}` : ""}`;
}

export function uploadResellerDocument(
  input: UploadResellerDocumentInput,
  onProgress?: (percent: number) => void,
): Promise<ResellerDocument> {
  const form = new FormData();
  form.set("key", input.key);
  form.set("kind", input.kind);
  form.set("file", input.file);
  if (input.resellerId) form.set("resellerId", input.resellerId);

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", resellerApiUrl("documents"));
    request.responseType = "json";
    request.timeout = 120_000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress?.(Math.round((event.loaded * 100) / event.total));
    };
    const unconfirmed = () =>
      reject(
        Error("The upload could not be confirmed. Retry the saved upload."),
      );
    request.onerror = unconfirmed;
    request.ontimeout = unconfirmed;
    request.onabort = unconfirmed;
    request.onload = () => {
      const data = request.response;
      if (request.status === 401) {
        reject(signInRequiredError(data?.code));
      } else if (request.status >= 200 && request.status < 300 && data?.id) {
        resolve(data);
      } else if (request.status >= 400) {
        reject(
          Object.assign(Error(data?.error || "Could not upload this file."), {
            status: request.status,
            code: data?.code,
          }),
        );
      } else unconfirmed();
    };
    request.send(form);
  });
}

// Evidence can exceed localStorage limits. Resolve only after IndexedDB commits.
export async function resellerEvidenceDraft<T>(
  key: string,
  operation: "read" | "write" | "delete",
  value?: T,
): Promise<T | undefined> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`${brand.site.namespace}-reseller-evidence`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction(
        "drafts",
        operation === "read" ? "readonly" : "readwrite",
      );
      const store = transaction.objectStore("drafts");
      const request =
        operation === "read"
          ? store.get(key)
          : operation === "write"
            ? store.put(value, key)
            : store.delete(key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
