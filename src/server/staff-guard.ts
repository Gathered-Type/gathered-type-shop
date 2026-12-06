import { APIError } from "payload";
import { ShopError } from "./auth";
import { clientAddress, rateLimit } from "./rate-limit";
import { verifyHuman } from "./turnstile";
export const MIN_PASSWORD = 10;
// Staff passwords are checked here as well as in the browser.
export function checkPassword(password: unknown) {
  if (
    password !== undefined &&
    (typeof password !== "string" ||
      password.length < MIN_PASSWORD ||
      password.length > 200)
  )
    throw new APIError(
      `Use a password of at least ${MIN_PASSWORD} characters`,
      400,
      undefined,
      true,
    );
}
const WINDOW = 15 * 60;
// Requests to Payload's sign-in and reset endpoints from outside the server:
// a limit per network on top of Payload's per-account lockout, and Cloudflare
// Turnstile for sign-in and reset emails. The local beta's journeys all come
// from one address, so the network limits apply in production.
export async function guardStaffAuth(
  operation: "login" | "forgotPassword" | "resetPassword",
  headers: Headers,
  email?: unknown,
  env: Record<string, string | undefined> = process.env,
) {
  const address = clientAddress(headers);
  const limit = (...a: Parameters<typeof rateLimit>) =>
    env.APP_ENV === "production" ? rateLimit(...a) : undefined;
  try {
    if (operation === "login") {
      await limit(
        `staff-login:${address}`,
        20,
        WINDOW,
        "Too many sign-in attempts. Wait a few minutes and try again.",
      );
      await verifyHuman(
        headers.get("x-turnstile-token"),
        address,
        "staff-login",
        env,
      );
    } else if (operation === "forgotPassword") {
      const tooMany = "Too many reset requests. Wait a while and try again.";
      await limit(`staff-reset:${address}`, 5, WINDOW, tooMany);
      // Nobody can fill one person's inbox with reset emails.
      if (typeof email === "string")
        await limit(
          `staff-reset-email:${email.trim().toLowerCase().slice(0, 200)}`,
          3,
          3600,
          tooMany,
        );
      await verifyHuman(
        headers.get("x-turnstile-token"),
        address,
        "staff-reset",
        env,
      );
    } else await limit(`staff-password:${address}`, 10, WINDOW);
  } catch (e) {
    if (e instanceof ShopError)
      throw new APIError(e.message, e.status, { code: e.code }, true);
    throw e;
  }
}
