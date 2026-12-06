import { ShopError } from "./auth";
import { allowedShopOrigins } from "./storefront-urls";
type Settings = Record<string, string | undefined>;
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare's published test secrets answer for any page and action.
const testSecret = (secret: string) => /^[123]x0+AA$/.test(secret);
// Cloudflare Turnstile is on only when both keys are set, so a half-finished
// setup never locks staff out.
export function turnstileSiteKey(env: Settings = process.env) {
  return env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY
    ? env.TURNSTILE_SITE_KEY
    : null;
}
// Checks a Turnstile token once with Cloudflare, for this shop's domains and
// the page that asked for it.
export async function verifyHuman(
  token: unknown,
  address: string,
  action: string,
  env: Settings = process.env,
  send: typeof fetch = fetch,
) {
  const publicSignup = action === "newsletter" || action === "download";
  if (
    publicSignup &&
    env.APP_ENV === "production" &&
    (!turnstileSiteKey(env) || testSecret(env.TURNSTILE_SECRET_KEY!))
  ) {
    throw new ShopError("Signup verification is temporarily unavailable", 503, "human_check_unavailable");
  }
  if (!turnstileSiteKey(env)) return;
  const secret = env.TURNSTILE_SECRET_KEY!;
  if (typeof token !== "string" || !token || token.length > 2048)
    throw new ShopError(
      "Complete the security check and try again",
      400,
      "human_check",
    );
  let result: {
    success?: boolean;
    action?: string;
    hostname?: string;
  };
  try {
    const r = await send(SITEVERIFY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        ...(address === "local" ? {} : { remoteip: address }),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw Error("Siteverify unavailable");
    result = await r.json();
  } catch {
    throw new ShopError(
      "The security check is not responding. Try again in a moment.",
      503,
      "human_check_unavailable",
    );
  }
  const hosts = allowedShopOrigins(env).map((o) => new URL(o).hostname);
  if (
    result?.success !== true ||
    (!testSecret(secret) &&
      (result.action !== action || !hosts.includes(String(result.hostname))))
  )
    throw new ShopError(
      "The security check did not pass. Try again.",
      400,
      "human_check",
    );
}
