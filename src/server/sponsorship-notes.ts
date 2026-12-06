import { z } from "zod";
import type { PoolClient } from "pg";
import type { Actor, Order } from "@/domain/types";
import type { SponsorshipStaffNote } from "@/domain/sponsorship";
import { ShopError, requireRole } from "./auth";
import { pool } from "./db";

function project(row: any): SponsorshipStaffNote {
  return {
    id: row.id,
    authorId: row.actor,
    authorName: row.detail.authorName,
    createdAt: new Date(row.created_at).toISOString(),
    text: row.detail.text,
  };
}

// Notes are immutable audit events, separate from every customer-facing order
// projection. Never include their content in sponsorship decisions or mail.
export async function sponsorshipNotes(
  a: Actor,
  orderIds: string[],
  db: Pick<PoolClient, "query"> = pool,
): Promise<Record<string, SponsorshipStaffNote[]>> {
  requireRole(a, ["admin", "manager"]);
  if (!orderIds.length) return {};
  const { rows } = await db.query(
    "SELECT id,actor,target,detail,created_at FROM shop.audit WHERE action='sponsorship-note' AND target=ANY($1::text[]) ORDER BY created_at,id",
    [[...new Set(orderIds)]],
  );
  const notes: Record<string, SponsorshipStaffNote[]> = {};
  for (const row of rows) (notes[row.target] ??= []).push(project(row));
  return notes;
}

// Called inside the order's existing transaction and row lock. The audit UUID
// is also the client retry identity; replays cannot append a second note.
export async function addSponsorshipNote(
  db: PoolClient,
  a: Actor,
  order: Order,
  input: unknown,
) {
  requireRole(a, ["admin", "manager"]);
  if (!order.sponsorship)
    throw new ShopError("This order has no sponsorship request", 409);
  const d = z
    .object({ key: z.uuid(), text: z.string().trim().min(1).max(3000) })
    .parse(input);
  const added = await db.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'sponsorship-note',$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id",
    [
      d.key,
      a.id,
      order.id,
      JSON.stringify({
        text: d.text,
        authorName: a.name?.trim() || "Staff member",
      }),
    ],
  );
  if (!added.rowCount) {
    const previous = (
      await db.query(
        "SELECT actor,action,target,detail FROM shop.audit WHERE id=$1",
        [d.key],
      )
    ).rows[0];
    if (
      !previous ||
      previous.action !== "sponsorship-note" ||
      previous.actor !== a.id ||
      previous.target !== order.id ||
      previous.detail.text !== d.text
    )
      throw new ShopError(
        "Note identifier already used for different details. Reopen the request before adding another note.",
        409,
      );
  }
  return {
    ok: true,
    replayed: !added.rowCount,
    notes: (await sponsorshipNotes(a, [order.id], db))[order.id] || [],
  };
}
