import brand from "@/server/installation.json";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Actor } from "@/domain/types";
import { ShopError, requireRole, sessionOf } from "./auth";
import { pool } from "./db";
import { sendShopEmail } from "./email-delivery";
import { shopOrigins } from "./storefront-urls";
import { setPasswordLink } from "./staff-links";
import { setOwnPassword } from "./staff-password";
import { emailMessage } from "./email-template";
// Admins add, invite, re-role and disable staff here. A new person never gets
// a password from anyone: they choose their own from an invite link.
export const STAFF_ROLES = [
  "admin",
  "manager",
  "cashier",
  "fulfillment",
  "reader",
] as const;
const INVITE_DAYS = 7;
async function payload() {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import("payload"),
    import("@/payload.config"),
  ]);
  return getPayload({ config });
}
async function record(a: Actor, action: string, target: string, detail = {}) {
  await pool.query("INSERT INTO shop.audit VALUES($1,$2,$3,$4,$5,now())", [
    randomUUID(),
    a.id,
    action,
    target,
    JSON.stringify(detail),
  ]);
}
type StaffUser = {
  id: string;
  name: string;
  email: string;
  role: (typeof STAFF_ROLES)[number];
  disabled: boolean;
  createdAt?: string;
  updatedAt?: string;
};
export async function listStaff(a: Actor): Promise<StaffUser[]> {
  requireRole(a, ["admin"]);
  const p = await payload();
  const { docs } = await p.find({
    collection: "users",
    pagination: false,
    sort: "name",
    overrideAccess: true,
  });
  return docs.map((u: any) => ({
    id: String(u.id),
    name: u.name,
    email: u.email,
    role: u.role,
    disabled: Boolean(u.disabled),
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  }));
}
// Sends the set-your-password link, or returns it for the admin to pass on when
// mail cannot be sent.
async function invite(
  a: Actor,
  user: { id: string; name: string; email: string },
) {
  const p = await payload();
  const token = await p.forgotPassword({
    collection: "users",
    data: { email: user.email },
    disableEmail: true,
    expiration: INVITE_DAYS * 24 * 3600_000,
  });
  const app = shopOrigins().app;
  const link = setPasswordLink(token);
  let sent = false;
  try {
    await sendShopEmail({
      to: user.email,
      subject: `Your ${brand.name.en} staff account`,
      ...emailMessage({
        category: "Staff account",
        title: "Set up your staff account",
        greeting: `Hello ${user.name},`,
        paragraphs: [
          `You have been invited to ${brand.name.en}'s staff workspace. Choose your own password using the button below. This link works for ${INVITE_DAYS} days.`,
          `Then sign in at ${app}/staff with this email address.`,
        ],
        action: { label: "Set my staff password", url: link },
      }),
    });
    sent = true;
  } catch {
    sent = false;
  }
  await record(a, "staff-invite", user.id, { email: user.email, sent });
  return sent ? { sent } : { sent, link };
}
const created = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  role: z.enum(STAFF_ROLES),
});
export async function createStaff(a: Actor, data: unknown) {
  requireRole(a, ["admin"]);
  const d = created.parse(data);
  const p = await payload();
  const existing = await p.find({
    collection: "users",
    where: { email: { equals: d.email } },
    limit: 1,
    overrideAccess: true,
  });
  if (existing.docs.length)
    throw new ShopError("That email already has a staff account", 409);
  const user = await p.create({
    collection: "users",
    // A long random password nobody knows; the invite replaces it.
    data: { ...d, password: randomBytes(32).toString("base64url") },
    overrideAccess: true,
  });
  await record(a, "staff-create", String(user.id), {
    email: d.email,
    role: d.role,
  });
  return invite(a, { id: String(user.id), name: d.name, email: d.email });
}
const changed = z.object({
  id: z.string().min(1),
  role: z.enum(STAFF_ROLES).optional(),
  disabled: z.boolean().optional(),
});
export async function updateStaff(a: Actor, data: unknown) {
  requireRole(a, ["admin"]);
  const d = changed.parse(data);
  if (d.id === a.id)
    throw new ShopError(
      "You cannot change your own role or disable your own account",
      409,
    );
  const staff = await listStaff(a);
  const target = staff.find((u) => u.id === d.id);
  if (!target) throw new ShopError("Staff account not found", 404);
  const losesAdmin =
    target.role === "admin" &&
    !target.disabled &&
    ((d.role && d.role !== "admin") || d.disabled === true);
  if (
    losesAdmin &&
    !staff.some((u) => u.id !== d.id && u.role === "admin" && !u.disabled)
  )
    throw new ShopError("The shop needs at least one active admin", 409);
  const p = await payload();
  await p.update({
    collection: "users",
    id: d.id,
    data: {
      ...(d.role ? { role: d.role } : {}),
      ...(d.disabled !== undefined ? { disabled: d.disabled } : {}),
    },
    overrideAccess: true,
  });
  await record(a, "staff-update", d.id, {
    before: { role: target.role, disabled: target.disabled },
    after: {
      role: d.role ?? target.role,
      disabled: d.disabled ?? target.disabled,
    },
  });
  return { ok: true };
}
export async function reinviteStaff(a: Actor, data: unknown) {
  requireRole(a, ["admin"]);
  const { id } = z.object({ id: z.string().min(1) }).parse(data);
  const target = (await listStaff(a)).find((u) => u.id === id);
  if (!target) throw new ShopError("Staff account not found", 404);
  if (target.disabled)
    throw new ShopError("Enable the account before sending an invite", 409);
  return invite(a, target);
}

const passwords = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(10).max(200),
});
// Staff change their own password after confirming the current one.
export async function changeOwnPassword(a: Actor, data: unknown) {
  const d = passwords.parse(data);
  const p = await payload();
  await setOwnPassword(p, a.id, d.current, d.next, sessionOf(a));
  await record(a, "staff-password", a.id);
  return { ok: true };
}
