import brand from "@/server/installation.json";
import { brandFilename } from "@/domain/brand-filename";
import {
  supportSortFields,
  listSortSchema,
  sortList,
  sortDate,
} from "@/domain/list-sorting";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, transaction } from "./db";
import { requireRole, ShopError } from "./auth";
import type { Actor } from "@/domain/types";
import { exactMetric } from "@/domain/analytics";
import { csv } from "@/domain/operations";
import { formatMoney } from "@/domain/money";
import { sendShopEmail } from "./email-delivery";
import { emailMessage } from "./email-template";
import { shopOrigins } from "./storefront-urls";
import {
  supportMonth,
  supportSettingsSchema,
  currentSupportMonth,
  nextSupportMonth,
  supportTotals,
  supportCategoryNames,
  type SupportEntry,
  type SupportSnapshot,
  type SupportSettings,
  type SupportOverview,
  type SupportReport,
} from "@/domain/support-finance";

const managers = ["admin", "manager"] as const;
const reporters = ["admin", "manager", "reader"] as const;
export async function supportSettings(
  a: Actor,
  db: Pick<PoolClient, "query"> = pool,
): Promise<SupportSettings> {
  requireRole(a, [...managers]);
  return readSupportSettings(db);
}
async function readSupportSettings(
  db: Pick<PoolClient, "query">,
  lock = false,
): Promise<SupportSettings> {
  const { rows } = await db.query(
    `SELECT data FROM shop.settings WHERE key='support-finance'${lock ? " FOR UPDATE" : ""}`,
  );
  const settings = rows[0].data as SupportSettings;
  // The original finance defaults are usable only on the configured live shop.
  if (brand.site.financeRecipient && settings.version === 1 &&
      !(process.env.APP_ENV === "production" &&
        shopOrigins().app === brand.site.productionOrigins.app))
    return { ...settings, enabled: false, recipient: "" };
  return settings;
}
export async function saveSupportSettings(a: Actor, input: unknown) {
  requireRole(a, [...managers]);
  const d = supportSettingsSchema.parse(input);
  return transaction(async (db) => {
    const old = await readSupportSettings(db, true);
    if (old.version !== d.version)
      throw new ShopError(
        "Finance settings changed. Reload and review before saving.",
        409,
      );
    // Resume with the current month; paused months can still be generated manually.
    const next = {
      version: old.version + 1,
      enabled: d.enabled,
      recipient: d.recipient,
      nextMonth:
        !old.enabled && d.enabled ? currentSupportMonth() : old.nextMonth,
    };
    await db.query(
      "UPDATE shop.settings SET data=$1 WHERE key='support-finance'",
      [JSON.stringify(next)],
    );
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'support-finance-settings','support-finance',$3)",
      [
        randomUUID(),
        a.id,
        JSON.stringify({ before: old, after: next, reason: d.reason }),
      ],
    );
    return next;
  });
}
async function entries(db: Pick<PoolClient, "query">): Promise<SupportEntry[]> {
  return (
    await db.query(`SELECT id,source_type AS "sourceType",source_id AS "sourceId",product_id AS "productId",effective_on::text AS "effectiveOn",recorded_at AS "recordedAt",category,quantity,amount,details
    FROM shop.support_entries e WHERE source_type<>'order' OR NOT EXISTS(SELECT 1 FROM shop.orders o WHERE o.id=e.source_id AND o.reporting_excluded) ORDER BY effective_on DESC,recorded_at DESC,id`)
  ).rows.map((e) => ({
    ...e,
    recordedAt: new Date(e.recordedAt).toISOString(),
    amount: e.amount === null ? null : exactMetric(e.amount),
  }));
}
function redact(e: SupportEntry): SupportEntry {
  const { sku, title, regularUnit, chargedUnit, valuation } = e.details;
  return { ...e, details: { sku, title, regularUnit, chargedUnit, valuation } };
}
function visibleSnapshot(s: SupportSnapshot, a: Actor): SupportSnapshot {
  return a.role === "reader" ? { ...s, entries: s.entries.map(redact) } : s;
}
async function reportHistory(
  db: Pick<PoolClient, "query">,
  a: Actor,
): Promise<SupportReport[]> {
  return (
    await db.query(`SELECT r.id,r.month,r.revision,r.created_at AS "createdAt",r.recipient,r.sent_at AS "sentAt",coalesce(o.state,'not-queued') AS delivery,o.error
    FROM shop.support_reports r LEFT JOIN shop.outbox o ON o.dedupe='support-report:'||r.id ORDER BY r.month DESC,r.revision DESC`)
  ).rows.map((r) => ({
    ...r,
    recipient: a.role === "reader" ? null : r.recipient,
  }));
}
export async function supportOverview(
  a: Actor,
  input: unknown,
): Promise<SupportOverview> {
  requireRole(a, [...reporters]);
  const f = z
    .object({
      month: supportMonth,
      sort: listSortSchema(supportSortFields, "date:desc"),
      offset: z.coerce.number().int().min(0).max(100_000_000).default(0),
    })
    .parse(input);
  return transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const all = await entries(db),
      selected = all.filter((e) => e.effectiveOn.startsWith(f.month));
    const months = new Map<string, SupportEntry[]>();
    for (const e of all) {
      const month = e.effectiveOn.slice(0, 7);
      const group = months.get(month) || [];
      group.push(e);
      months.set(month, group);
    }
    return {
      month: f.month,
      totals: supportTotals(selected),
      lifetime: supportTotals(all),
      monthly: [...months]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, es]) => ({ month, amount: supportTotals(es).amount })),
      entries: sortList(selected, f.sort, {
        date: (e) => sortDate(e.effectiveOn),
        title: (e) => e.details.title,
        quantity: (e) => e.quantity,
        amount: (e) => e.amount,
      })
        .slice(f.offset, f.offset + 50)
        .map((e) => (a.role === "reader" ? redact(e) : e)),
      count: selected.length,
      offset: f.offset,
      reports: await reportHistory(db, a),
      privateDetails: a.role !== "reader",
    };
  });
}
export async function savedSupportReport(
  a: Actor,
  id: string,
): Promise<SupportReport & { snapshot: SupportSnapshot }> {
  requireRole(a, [...reporters]);
  z.uuid().parse(id);
  const r = (
    await pool.query("SELECT snapshot FROM shop.support_reports WHERE id=$1", [
      id,
    ])
  ).rows[0];
  if (!r) throw new ShopError("Report not found", 404);
  const history = await reportHistory(pool, a);
  return {
    ...history.find((r) => r.id === id)!,
    snapshot: visibleSnapshot(r.snapshot, a),
  };
}
async function generate(
  db: PoolClient,
  a: Actor,
  month: string,
  key: string,
  send: boolean,
) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "support-report-generation",
  ]);
  const prior = (
    await db.query(
      "SELECT id,month,recipient FROM shop.support_reports WHERE request_key=$1",
      [key],
    )
  ).rows[0];
  if (prior) {
    if (prior.month !== month || Boolean(prior.recipient) !== send)
      throw new ShopError(
        "Report request ID already used with different details",
        409,
      );
    return { id: prior.id };
  }
  const settings = await readSupportSettings(db);
  if (send && !settings.recipient)
    throw new ShopError(
      "Set the finance office email in Finance settings before sending",
      409,
    );
  const selected = (await entries(db)).filter((e) =>
    e.effectiveOn.startsWith(month),
  );
  const snapshot: SupportSnapshot = {
    month,
    generatedAt: new Date().toISOString(),
    totals: supportTotals(selected),
    entries: selected,
  };
  const revision = Number(
    (
      await db.query(
        "SELECT coalesce(max(revision),0)+1 AS n FROM shop.support_reports WHERE month=$1",
        [month],
      )
    ).rows[0].n,
  );
  const id = randomUUID();
  await db.query(
    "INSERT INTO shop.support_reports(id,request_key,month,revision,actor,recipient,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [
      id,
      key,
      month,
      revision,
      a.id,
      send ? settings.recipient : null,
      JSON.stringify(snapshot),
    ],
  );
  if (send)
    await db.query(
      "INSERT INTO shop.outbox(id,dedupe,kind,data) VALUES($1,$2,'support-report-email',$3)",
      [randomUUID(), `support-report:${id}`, JSON.stringify({ reportId: id })],
    );
  await db.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'support-report-create',$3,$4)",
    [randomUUID(), a.id, id, JSON.stringify({ month, revision, send })],
  );
  return { id };
}
export async function generateSupportReport(a: Actor, input: unknown) {
  requireRole(a, [...managers]);
  const d = z
    .object({ month: supportMonth, key: z.uuid(), send: z.boolean() })
    .strict()
    .parse(input);
  if (d.month > currentSupportMonth())
    throw new ShopError("Choose the current month or an earlier month");
  return transaction((db) => generate(db, a, d.month, d.key, d.send));
}
export async function scheduleSupportReports(now = new Date()) {
  // A bounded catch-up advances durably, one month and outbox intent per transaction.
  for (let i = 0; i < 12; i++) {
    const made = await transaction(async (db) => {
      const settings = await readSupportSettings(db, true);
      if (
        !settings.enabled ||
        !settings.recipient ||
        settings.nextMonth >= currentSupportMonth(now)
      )
        return false;
      await generate(
        db,
        { id: "monthly-finance-worker", role: "admin" },
        settings.nextMonth,
        randomUUID(),
        true,
      );
      await db.query(
        "UPDATE shop.settings SET data=jsonb_set(data,'{nextMonth}',to_jsonb($1::text)) WHERE key='support-finance'",
        [nextSupportMonth(settings.nextMonth)],
      );
      return true;
    });
    if (!made) break;
  }
}
export function supportReportCsv(s: SupportSnapshot) {
  return csv([
    [
      "Month",
      "Date",
      "Category",
      "Source type",
      "Source ID",
      "Reference",
      "Person",
      "Organization",
      "Phone",
      "Email",
      "SKU",
      "Book",
      "Quantity (+given / -returned)",
      "Regular unit USD minor",
      "Charged unit USD minor",
      "Support USD minor",
      "Reason",
      "Adjustment",
      "Valuation note",
    ],
    ...s.entries.map((e) => [
      s.month,
      e.effectiveOn,
      supportCategoryNames[e.category],
      e.sourceType,
      e.sourceId,
      e.details.reference,
      e.details.name,
      e.details.organization,
      e.details.phone,
      e.details.email,
      e.details.sku,
      e.details.title,
      e.quantity,
      e.details.regularUnit,
      e.details.chargedUnit,
      e.amount,
      e.details.reason,
      e.details.adjustment,
      e.details.valuation,
    ]),
    [
      "TOTAL",
      s.month,
      "USD minor",
      s.totals.amount,
      "Unvalued lines",
      s.totals.unvaluedLines,
    ],
  ]);
}
export async function sendSupportReport(id: string) {
  const r = (
    await pool.query("SELECT * FROM shop.support_reports WHERE id=$1", [id])
  ).rows[0];
  if (!r?.recipient) throw new ShopError("Finance report recipient missing");
  if (r.sent_at) return;
  const s = r.snapshot as SupportSnapshot;
  const mail = emailMessage({
    category: "Monthly finance report",
    title: `Support report · ${r.month}`,
    reference: `Revision ${r.revision}`,
    paragraphs: [
      `The attached CSV contains all support line items and recipient details for ${brand.site.copy.financeMonth}.`,
      "Values exclude shipping and tax added on top. Returns are dated adjustments; refunds alone do not reverse support.",
      "This saved snapshot retains its original figures. Save a new revision to include late offline sales or corrections.",
    ],
    details: [
      ["Reviewed sponsorship", formatMoney(s.totals.sponsorship)],
      ["Book Share", formatMoney(s.totals.bookShare)],
      ["Other discounts", formatMoney(s.totals.otherDiscounts)],
      ["Total known support · USD", formatMoney(s.totals.amount)],
      ["Unvalued historical lines", String(s.totals.unvaluedLines)],
    ],
    action: {
      label: "Review support reports",
      url: `${shopOrigins().app}/staff#support-reports`,
    },
  });
  const settings = await readSupportSettings(pool);
  if (!settings.recipient || settings.recipient !== r.recipient)
    throw new ShopError(
      "Queued recipient differs from the current finance office email",
      409,
    );
  await sendShopEmail({
    to: r.recipient,
    messageId: `<support-report:${id}@${brand.site.messageDomain}>`,
    subject: `${brand.shortName} support report · ${r.month} · revision ${r.revision}`,
    text: mail.text,
    html: mail.html,
    attachments: [
      ...mail.attachments,
      {
        filename: brandFilename(`support-${r.month}-r${r.revision}.csv`),
        content: Buffer.from("\uFEFF" + supportReportCsv(s)),
        contentType: "text/csv; charset=utf-8",
        contentDisposition: "attachment",
      },
    ],
  });
  await pool.query(
    "UPDATE shop.support_reports SET sent_at=now() WHERE id=$1",
    [id],
  );
}
export async function retrySupportReport(a: Actor, id: string) {
  requireRole(a, [...managers]);
  z.uuid().parse(id);
  return transaction(async (db) => {
    const result = await db.query(
      "UPDATE shop.outbox SET state='pending',tries=0,next_at=now(),error=NULL WHERE dedupe=$1 AND state='failed' RETURNING id",
      [`support-report:${id}`],
    );
    if (!result.rowCount)
      throw new ShopError("Only failed deliveries can be retried", 409);
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'support-report-retry',$3,'{}')",
      [randomUUID(), a.id, id],
    );
    return { ok: true };
  });
}
