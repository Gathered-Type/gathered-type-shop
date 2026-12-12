import brand from "@/server/installation.json";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Actor } from "@/domain/types";
import { pool, transaction } from "./db";
import { requireRole, ShopError } from "./auth";
import {
  GhostClient,
  ghostConfigured,
  ghostConfiguration,
  contestSchema,
} from "./ghost-client";
import { resolveOrderCustomer } from "./customers";
import { refreshMarketingFacts } from "./marketing";
import { csv } from "@/domain/operations";
import { recentDownloadSignups } from "./download-signups";

export async function ghostEntryExport(actor: Actor, contest: string) {
  requireRole(actor, ["admin", "manager"]);
  const slug = z
    .string()
    .regex(/^[a-z0-9-]{1,63}$/)
    .parse(contest);
  const rows = (
    await pool.query(
      "SELECT * FROM shop.ghost_entries WHERE contest=$1 ORDER BY seq LIMIT 10001",
      [slug],
    )
  ).rows;
  if (rows.length > 10000)
    throw new ShopError(
      "This contest needs a paginated administrative export",
      409,
    );
  return csv([
    [
      "Entry ID",
      "Contest",
      "Name",
      "Phone",
      "Email",
      "Language",
      "Phone verified",
      "Entered at",
      "Rules URL",
      "Rules version",
    ],
    ...rows.map((r) => [
      r.id,
      r.contest,
      r.data.name,
      r.data.phone,
      r.data.email,
      r.data.locale,
      "false",
      r.entered_at.toISOString(),
      r.rules_url,
      r.rules_version,
    ]),
  ]);
}

const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export async function ghostStatus(actor: Actor) {
  requireRole(actor, ["admin", "manager"]);
  const [settings, jobs, entries, downloads] = await Promise.all([
    pool.query("SELECT * FROM shop.ghost_settings WHERE id=true"),
    pool.query(
      "SELECT id,kind,state,tries,error,updated_at FROM shop.ghost_jobs WHERE state<>'done' ORDER BY updated_at DESC LIMIT 30",
    ),
    pool.query(
      "SELECT e.id,e.contest,e.phone_verified,e.entered_at,e.data->>'name' AS name,e.data->>'phone' AS phone FROM shop.ghost_entries e ORDER BY e.seq DESC LIMIT 30",
    ),
    recentDownloadSignups(),
  ]);
  const configured = ghostConfigured();
  const origin = configured ? ghostConfiguration().origin : null;
  return {
    settings: settings.rows[0],
    configured,
    adminUrl: origin ? origin + "/ghost/" : null,
    widgetUrl:
      brand.site.ghostWidgetUrl ||
      (origin ? `${origin}${brand.site.connectorPath}/widget.js` : null),
    jobs: jobs.rows,
    entries: entries.rows,
    downloads,
  };
}
export async function saveGhostSettings(
  actor: Actor,
  input: unknown,
  client = new GhostClient(),
) {
  requireRole(actor, ["admin", "manager"]);
  const d = z
    .object({
      enabled: z.boolean(),
      version: z.number().int().positive(),
      reason: z.string().trim().min(1).max(1000),
    })
    .strict()
    .parse(input);
  if (d.enabled) await client.check();
  return transaction(async (db) => {
    const current = (
      await db.query(
        "SELECT * FROM shop.ghost_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    if (current.version !== d.version)
      throw new ShopError(
        "Ghost settings changed. Refresh before saving.",
        409,
      );
    await db.query(
      "UPDATE shop.ghost_settings SET enabled=$1,version=version+1 WHERE id=true",
      [d.enabled],
    );
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'ghost-settings','ghost',$3)",
      [randomUUID(), actor.id, JSON.stringify(d)],
    );
    return { ok: true };
  });
}
export async function ghostContests(
  actor: Actor,
  input?: unknown,
  client = new GhostClient(),
) {
  requireRole(actor, ["admin", "manager"]);
  if (input === undefined) return client.request("contests");
  const d = contestSchema.parse(input);
  const result = await client.request("contests", "POST", d);
  await pool.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'ghost-contest',$3,$4)",
    [
      randomUUID(),
      actor.id,
      d.slug,
      JSON.stringify({ enabled: d.enabled, version: result.version }),
    ],
  );
  return result;
}
export async function retryGhostJob(actor: Actor, input: unknown) {
  requireRole(actor, ["admin", "manager"]);
  const d = z
    .object({ id: z.uuid(), reason: z.string().trim().min(1).max(1000) })
    .strict()
    .parse(input);
  return transaction(async (db) => {
    const result = await db.query(
      "UPDATE shop.ghost_jobs SET state='pending',tries=0,next_at=now(),error=NULL WHERE id=$1 AND state='failed' RETURNING id",
      [d.id],
    );
    if (!result.rowCount)
      throw new ShopError("Failed Ghost job not found", 404);
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'ghost-retry',$3,$4)",
      [randomUUID(), actor.id, d.id, JSON.stringify({ reason: d.reason })],
    );
    return { ok: true };
  });
}
// Leave unconfirmed contacts and existing memberships alone. Explicit
// opt-outs and delivery blocks must still reach Ghost.
const newsletterProjection = `SELECT id, jsonb_build_object(
  'email',email,'name',COALESCE(facts->>'name',''),'languages',languages,
  'subscribed',status='subscribed' AND confirmed_at IS NOT NULL AND suppression='none'
) AS data FROM shop.marketing_contacts
WHERE (status='subscribed' AND confirmed_at IS NOT NULL)
   OR status='unsubscribed' OR suppression<>'none'`;

async function discover() {
  await refreshMarketingFacts();
  const customers = (
    await pool.query(
      "SELECT * FROM (SELECT id,jsonb_build_object('name',data->>'name','phone',COALESCE(data->>'phone',''),'email',COALESCE(data->>'email',''),'company',COALESCE(data->>'organization',''),'city',COALESCE(data->>'city',''),'locale',COALESCE(data->>'locale','km')) AS data FROM shop.customers WHERE NOT archived AND (COALESCE(data->>'phone','')<>'' OR COALESCE(data->>'email','')<>'')) s WHERE NOT EXISTS(SELECT 1 FROM shop.ghost_jobs j WHERE j.kind='customer' AND j.source_id=s.id AND j.data=s.data) ORDER BY s.id LIMIT 100",
    )
  ).rows;
  const newsletters = (
    await pool.query(
      `SELECT * FROM (${newsletterProjection}) s WHERE NOT EXISTS(SELECT 1 FROM shop.ghost_jobs j WHERE j.kind='newsletter' AND j.source_id=s.id AND j.data=s.data) ORDER BY s.id LIMIT 100`,
    )
  ).rows;
  for (const source of [
    ...customers.map((c) => ({
      id: c.id,
      kind: "customer",
      data: c.data,
    })),
    ...newsletters.map((c) => ({
      id: c.id,
      kind: "newsletter",
      data: c.data,
    })),
  ]) {
    await pool.query(
      "INSERT INTO shop.ghost_jobs(id,source_id,kind,data,hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT(kind,source_id) DO UPDATE SET data=excluded.data,hash=excluded.hash,state='pending',tries=0,next_at=now(),updated_at=now() WHERE shop.ghost_jobs.hash<>excluded.hash",
      [
        randomUUID(),
        source.id,
        source.kind,
        JSON.stringify(source.data),
        digest(source.data),
      ],
    );
  }
}
const entrySchema = z.object({
  id: z.uuid(),
  seq: z.number().int().positive(),
  contest: z.string().regex(/^[a-z0-9-]{1,63}$/),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({
    name: z.string().min(1).max(191),
    phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
    email: z.union([z.literal(""), z.email()]),
    locale: z.enum(["en", "km"]),
    phoneVerified: z.literal(false),
    rulesUrl: z.url(),
    rulesVersion: z.number().int().positive(),
  }),
});
export async function importGhostEntries(client = new GhostClient()) {
  // Serialize cursor consumers and make import+cursor advancement one transaction.
  return transaction(async (db) => {
    const settings = (
      await db.query(
        "SELECT * FROM shop.ghost_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    if (!settings.enabled) return 0;
    const response = await client.request(
      "entries?after=" + settings.entry_cursor,
    );
    const entries = z.array(entrySchema).max(100).parse(response.entries);
    let cursor = Number(settings.entry_cursor);
    for (const entry of entries) {
      if (entry.seq <= cursor)
        throw new ShopError("Contest cursor order is invalid", 503);
      const customerId = await resolveOrderCustomer(
        db,
        {
          name: entry.data.name,
          phone: entry.data.phone,
          email: entry.data.email,
        },
        entry.data.locale,
      );
      await db.query(
        "INSERT INTO shop.ghost_entries(id,seq,contest,customer_id,rules_url,rules_version,entered_at,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING",
        [
          entry.id,
          entry.seq,
          entry.contest,
          customerId,
          entry.data.rulesUrl,
          entry.data.rulesVersion,
          entry.created_at,
          JSON.stringify(entry.data),
        ],
      );
      cursor = entry.seq;
    }
    await db.query(
      "UPDATE shop.ghost_settings SET entry_cursor=$1 WHERE id=true",
      [cursor],
    );
    return entries.length;
  });
}
export async function runGhostJobs(client = new GhostClient()) {
  const enabled = (
    await pool.query("SELECT enabled FROM shop.ghost_settings WHERE id=true")
  ).rows[0]?.enabled;
  if (!enabled) return [];
  const connection = await pool.connect();
  try {
    if (
      !(
        await connection.query(
          "SELECT pg_try_advisory_lock(82193071) AS locked",
        )
      ).rows[0].locked
    )
      return [];
    try {
      await discover();
      await importGhostEntries(client);
      const results = [];
      const deadline = Date.now() + 25000;
      for (let i = 0; i < 5; i++) {
        if (Date.now() > deadline) break;
        const job = await transaction(async (db) => {
          const j = (
            await db.query(
              "SELECT * FROM shop.ghost_jobs WHERE (SELECT enabled FROM shop.ghost_settings WHERE id=true) AND ((state='pending' AND next_at<=now()) OR (state='running' AND lease_until<now())) ORDER BY updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",
            )
          ).rows[0];
          if (!j) return null;
          const lease = randomUUID();
          await db.query(
            "UPDATE shop.ghost_jobs SET state='running',lease_token=$2,lease_until=now()+interval '2 minutes',tries=tries+1 WHERE id=$1",
            [j.id, lease],
          );
          return { ...j, lease_token: lease };
        });
        if (!job) break;
        try {
          if (job.kind === "customer")
            await client.syncCustomer(job.source_id, job.data);
          else {
            // Recheck retained retries against current consent even beyond the discovery batch.
            const current = (
              await pool.query(
                `SELECT data FROM (${newsletterProjection}) s WHERE id=$1 AND data=$2::jsonb`,
                [job.source_id, JSON.stringify(job.data)],
              )
            ).rowCount;
            if (!current) {
              // A later opt-in may have the same payload as this obsolete retry.
              await pool.query(
                "DELETE FROM shop.ghost_jobs WHERE id=$1 AND hash=$2 AND lease_token=$3",
                [job.id, job.hash, job.lease_token],
              );
              continue;
            }
            await client.syncNewsletter(job.data);
            await pool.query(
              "UPDATE shop.ghost_jobs SET state='pending',next_at=now() WHERE kind='customer' AND data->>'email'=$1 AND state='done'",
              [job.data.email],
            );
          }
          await pool.query(
            "UPDATE shop.ghost_jobs SET state='done',error=NULL WHERE id=$1 AND hash=$2 AND lease_token=$3",
            [job.id, job.hash, job.lease_token],
          );
          results.push({ id: job.id, ok: true });
        } catch {
          await pool.query(
            "UPDATE shop.ghost_jobs SET state=CASE WHEN tries>=10 THEN 'failed' ELSE 'pending' END,next_at=now()+interval '5 minutes',error='ghost_sync_failed' WHERE id=$1 AND hash=$2 AND lease_token=$3",
            [job.id, job.hash, job.lease_token],
          );
          results.push({ id: job.id, ok: false });
        }
      }
      await pool.query(
        "UPDATE shop.ghost_settings SET last_run=now(),error=NULL WHERE id=true",
      );
      return results;
    } finally {
      await connection.query("SELECT pg_advisory_unlock(82193071)");
    }
  } catch {
    await pool.query(
      "UPDATE shop.ghost_settings SET error='ghost_processing_deferred',last_run=now() WHERE id=true",
    );
    return [];
  } finally {
    connection.release();
  }
}
