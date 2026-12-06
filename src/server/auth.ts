import { allowedShopOrigins } from "./storefront-urls";
import type { Actor, Role } from "@/domain/types";
export class ShopError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "invalid_request",
  ) {
    super(message);
  }
}
// The sign-in session behind each actor, kept out of the Actor value itself
// (actors are passed to domain code and written to audit records).
const sessions = new WeakMap<Actor, string>();
/** The signed-in session an actor's request used, if any. */
export function sessionOf(a: Actor) {
  return sessions.get(a);
}
export async function actor(
  headers: Headers,
  roles: Role[] = ["admin", "manager", "cashier", "fulfillment", "reader"],
): Promise<Actor> {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import("payload"),
    import("@payload-config"),
  ]);
  const payload = await getPayload({ config });
  const { user } = await payload.auth({ headers });
  if (!user || user.disabled)
    throw new ShopError("Sign in to continue", 401, "unauthorized");
  if (!roles.includes(user.role as Role))
    throw new ShopError(
      "This action needs a different staff role",
      403,
      "forbidden",
    );
  const a: Actor = {
    id: String(user.id),
    role: user.role as Role,
    name: typeof user.name === "string" ? user.name : "Staff member",
  };
  // Payload adds the session id to the authenticated user at runtime.
  const sid = (user as { _sid?: unknown })._sid;
  if (sid) sessions.set(a, String(sid));
  return a;
}
export function requireRole(a: Actor, roles: Role[]) {
  if (!roles.includes(a.role))
    throw new ShopError("Permission denied", 403, "forbidden");
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedShopOrigins().includes(origin))
    throw new ShopError("Origin not allowed", 403, "origin");
}
