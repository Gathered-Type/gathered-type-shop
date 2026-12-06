import { api as shopApi } from "../lib/shop-api";

// Keep timeout and online sign-in recovery separate from the durable offline
// authorization. Neither an HTTP failure nor signing in may erase local sales.
export async function api(path: string, data?: unknown, timeout?: number) {
  const controller = new AbortController();
  const timer = timeout
    ? setTimeout(() => controller.abort(), timeout)
    : undefined;
  try {
    return await shopApi(path, data, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted)
      throw Error(
        "Preparation request timed out. Check the connection and try again.",
      );
    if ((error as { status?: number }).status === 401)
      throw Object.assign(
        Error("Your online sign-in has ended. Open Setup to sign in again."),
        { status: 401 },
      );
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
