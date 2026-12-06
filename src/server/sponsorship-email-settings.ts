import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Actor, Locale } from "@/domain/types";
import {
  defaultSponsorshipEmailSettings,
  sponsorshipEmailTemplatesSchema,
  sponsorshipEmailStage,
  type SponsorshipEmailSettings,
  type SponsorshipEmailSnapshot,
} from "@/domain/sponsorship-emails";
import { pool, transaction } from "./db";
import { requireRole, ShopError } from "./auth";

export async function sponsorshipEmailSettings(
  db: Pick<PoolClient, "query"> = pool,
): Promise<SponsorshipEmailSettings> {
  const row = (
    await db.query(
      "SELECT data FROM shop.settings WHERE key='sponsorship-emails'",
    )
  ).rows[0];
  return row
    ? {
        version: z.number().int().nonnegative().parse(row.data.version),
        templates: sponsorshipEmailTemplatesSchema.parse(row.data.templates),
      }
    : structuredClone(defaultSponsorshipEmailSettings);
}
export async function sponsorshipEmailSnapshot(
  db: Pick<PoolClient, "query">,
  event: string,
  locale: Locale,
  decision?: string,
): Promise<SponsorshipEmailSnapshot | undefined> {
  const stage = sponsorshipEmailStage(event, decision);
  if (!stage) return undefined;
  const settings = await sponsorshipEmailSettings(db);
  return {
    stage,
    version: settings.version,
    copy: settings.templates[stage][locale],
  };
}
export async function readSponsorshipEmailSettings(a: Actor) {
  requireRole(a, ["admin", "manager"]);
  return {
    settings: await sponsorshipEmailSettings(),
    defaults: defaultSponsorshipEmailSettings,
  };
}
export async function saveSponsorshipEmailSettings(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = z
    .object({
      version: z.number().int().nonnegative(),
      templates: sponsorshipEmailTemplatesSchema,
      reason: z.string().trim().min(1).max(500),
    })
    .strict()
    .parse(input);
  return transaction(async (db) => {
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('settings:sponsorship-emails',0))",
    );
    const before = await sponsorshipEmailSettings(db);
    if (before.version !== d.version)
      throw new ShopError(
        "Email defaults changed. Reload the saved templates before saving again.",
        409,
      );
    const settings = { version: before.version + 1, templates: d.templates };
    await db.query(
      "INSERT INTO shop.settings(key,data) VALUES('sponsorship-emails',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
      [JSON.stringify(settings)],
    );
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'sponsorship-email-settings','sponsorship-emails',$3)",
      [
        randomUUID(),
        a.id,
        JSON.stringify({ before, after: settings, reason: d.reason }),
      ],
    );
    return { ok: true, settings };
  });
}
