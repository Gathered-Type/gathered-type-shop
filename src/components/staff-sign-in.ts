// The shop's own refusals (the security check, too many attempts) explain
// themselves; anything else reads as the caller's fallback.
export async function refusal(r: Response, fallback: string) {
  const why = (await r.json().catch(() => null))?.errors?.[0]?.message;
  return [400, 429, 503].includes(r.status) && why ? why : fallback;
}
// Staff sign-in, shared by the back office and the till.
export async function signIn(
  email: unknown,
  password: unknown,
  turnstile: string | undefined,
  fallback = "Could not sign in. Check your email and password, then try again.",
) {
  const r = await fetch("/api/users/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(turnstile ? { "X-Turnstile-Token": turnstile } : {}),
    },
    body: JSON.stringify({ email, password }),
  }).catch(() => {
    throw Error(
      "Could not connect to the shop. Check your connection and try signing in again.",
    );
  });
  if (!r.ok) throw Error(await refusal(r, fallback));
  const result = await r.json().catch(() => null);
  if (!result?.user?.id || typeof result.user.role !== "string")
    throw Error(
      "Sign-in could not be confirmed. Check your connection and try signing in again.",
    );
  return result;
}
