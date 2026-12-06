import brand from "@/server/installation.json";
import {
  APIError,
  type CollectionBeforeOperationHook,
  type Payload,
} from "payload";
import { ShopError } from "./auth";

// Next can load the Payload config and the shop API in separate module graphs.
// Share the one-use grants across both graphs in the same server process.
const passwordChange = Symbol.for(`${brand.site.messageDomain}.staff.password-change`);
type PasswordChange = { id: string; password: string };
const server = globalThis as typeof globalThis & {
  [passwordChange]?: WeakSet<PasswordChange>;
};
const confirmedChanges = (server[passwordChange] ??= new WeakSet());

export const guardStaffCredentialUpdate: CollectionBeforeOperationHook<
  "users"
> = ({ operation, args, req }) => {
  if (operation !== "update") return args;
  // The invited email is also the password-recovery identity. Generic profile
  // writes cannot replace it and thereby bypass current-password confirmation.
  if (args.data?.email !== undefined)
    throw new APIError(
      "Staff recovery email cannot be changed through generic updates",
      403,
      undefined,
      true,
    );
  if (args.data?.password === undefined) return args;
  const confirmed = (req.context as { [passwordChange]?: PasswordChange })[
    passwordChange
  ];
  if (
    req.payloadAPI !== "local" ||
    !confirmed ||
    !confirmedChanges.has(confirmed) ||
    !("id" in args) ||
    String(args.id) !== confirmed.id ||
    args.data.password !== confirmed.password
  )
    throw new APIError(
      "Confirm your current password in the staff workspace, or use a password reset link",
      403,
      undefined,
      true,
    );
  confirmedChanges.delete(confirmed);
  return args;
};

export async function setOwnPassword(
  payload: Payload,
  id: string,
  current: string,
  next: string,
  /** The session making the change stays signed in; Payload ends the others. */
  sessionId?: string,
) {
  const me = await payload.findByID({
    collection: "users",
    id,
    overrideAccess: true,
  });
  try {
    const { user } = await payload.login({
      collection: "users",
      data: { email: me.email, password: current },
    });
    if (!user || String(user.id) !== id || user.disabled)
      throw Error("Account cannot change this password");
  } catch {
    throw new ShopError("Your current password is not correct", 400);
  }
  const confirmed = { id, password: next };
  confirmedChanges.add(confirmed);
  try {
    await payload.update({
      collection: "users",
      id,
      data: { password: next },
      context: { [passwordChange]: confirmed },
      overrideAccess: true,
      ...(sessionId
        ? { user: { ...me, collection: "users" as const, _sid: sessionId } }
        : {}),
    });
  } finally {
    confirmedChanges.delete(confirmed);
  }
}
