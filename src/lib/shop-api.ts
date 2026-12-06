import { analyticsVisitId } from "./analytics-client";
export const SIGN_IN_REQUIRED =
  "Your sign-in has ended. Sign in again, then retry this action.";

export function signInRequiredError(code?: string) {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("shop-sign-in-required"));
  return Object.assign(Error(SIGN_IN_REQUIRED), { status: 401, code });
}

const recovery = (options: RequestInit) =>
  options.method && !["GET", "HEAD"].includes(options.method.toUpperCase())
    ? "Your change could not be confirmed. Check your connection, then retry the same action."
    : "Could not load the latest information. Check your connection and try again.";

// JSON, uploads and downloads share status/auth handling. Never replay requests:
// a failed response does not tell us whether a write reached the server.
async function request(url: string, options: RequestInit) {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...options });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw Error(recovery(options));
  }
  options.signal?.throwIfAborted();
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    options.signal?.throwIfAborted();
    if (res.status === 401)
      throw signInRequiredError(
        typeof json?.code === "string" ? json.code : undefined,
      );
    const message = json?.error ?? json?.errors?.[0]?.message;
    throw Object.assign(
      Error(typeof message === "string" ? message : recovery(options)),
      {
        status: res.status,
        code: typeof json?.code === "string" ? json.code : undefined,
      },
    );
  }
  return res;
}

export async function requestJson(url: string, options: RequestInit = {}) {
  const res = await request(url, options);
  const json = await res.json().catch(() => null);
  options.signal?.throwIfAborted();
  if (json === null)
    throw Object.assign(Error(recovery(options)), { status: undefined });
  return json;
}

export async function requestBlob(url: string, options: RequestInit = {}) {
  const res = await request(url, options);
  try {
    return await res.blob();
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw Error(recovery(options));
  }
}

export async function api(
  path: string,
  data?: unknown,
  options: { signal?: AbortSignal; headers?: HeadersInit } = {},
) {
  const visit =
    path === "orders" && data !== undefined ? analyticsVisitId() : null;
  const headers = new Headers(options.headers);
  if (data !== undefined) headers.set("Content-Type", "application/json");
  if (visit) headers.set("x-shop-analytics-visit", visit);
  return requestJson(`/shop-api/${path}`, {
    ...options,
    // Preserve the ordinary read shape, including optional cancellation.
    ...(data === undefined
      ? {}
      : { method: "POST", body: JSON.stringify(data) }),
    ...(options.headers || data !== undefined || visit ? { headers } : {}),
  });
}
