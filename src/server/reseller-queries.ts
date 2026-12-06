import type { PoolClient } from "pg";
import { businessDay, exactMetric, shiftDay } from "@/domain/analytics";
import { csv } from "@/domain/operations";
import {
  deriveResellerBalance,
  resellerIdSchema,
  resellerCopyValue,
  resellerProductHoldingsQuerySchema,
  type ResellerActivity,
  type ResellerAdjustmentKind,
  type ResellerAllocation,
  type ResellerCsv,
  type ResellerDeliveryDetail,
  type ResellerDeliveryLine,
  type ResellerDeliveryRecipient,
  type ResellerDetail,
  type ResellerDisposition,
  type ResellerDocument,
  type ResellerHolding,
  type ResellerIdentity,
  type ResellerLedgerInput,
  type ResellerOverview,
  type ResellerPaymentMethod,
  type ResellerProductHoldings,
  type ResellerRecordHeader,
  type ResellerRecordKind,
  type ResellerTaxTotals,
  type ResellerTerms,
  type ResellerUnsignedDelivery,
} from "@/domain/resellers";
import type { TaxMode } from "@/domain/tax";
import type { Actor } from "@/domain/types";
import { requireRole } from "./auth";
import { pool } from "./db";
import { loadResellerDocuments } from "./reseller-documents";
import {
  conflict,
  loadReseller,
  notFound,
  resellerManagerRoles,
  resellerReadRoles,
  snapshot,
} from "./reseller-store";

function exactResellerTotal(value: string | bigint | number | null) {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result))
    conflict("Reseller balance or totals exceed the supported limit");
  return result;
}

// numeric keeps aggregate ledger amounts exact even beyond PostgreSQL bigint.
const accountFrom = `FROM shop.reseller_records r
  LEFT JOIN shop.reseller_sales_reports s ON s.id=r.id
  LEFT JOIN shop.reseller_payments p ON p.id=r.id
  LEFT JOIN shop.reseller_adjustments j ON j.id=r.id`;
const accountDebits = `coalesce(s.total,0)::numeric +
  CASE WHEN j.kind IN ('charge','debit') THEN j.amount ELSE 0 END`;
const accountCredits = `coalesce(p.amount,0)::numeric +
  CASE WHEN j.kind='credit' THEN j.amount ELSE 0 END`;

async function ledgerTotals(db: PoolClient, resellerId: string) {
  const {
    rows: [totals],
  } = await db.query<{ debits: string | null; credits: string | null }>(
    `SELECT sum(${accountDebits}) AS debits,sum(${accountCredits}) AS credits
     ${accountFrom} WHERE r.reseller_id=$1 AND r.voided_at IS NULL`,
    [resellerId],
  );
  return {
    debits: BigInt(totals.debits ?? 0),
    credits: BigInt(totals.credits ?? 0),
  };
}

/** Call under the reseller write lock, after mutating the relevant rows. */
export async function verifyResellerAccountTotals(
  db: PoolClient,
  resellerId: string,
) {
  const { debits, credits } = await ledgerTotals(db, resellerId);
  // Bounding each side also bounds every chronological running balance.
  exactResellerTotal(debits);
  exactResellerTotal(credits);
}

export async function verifyResellerHoldingTotals(
  db: PoolClient,
  resellerId: string,
) {
  const {
    rows: [totals],
  } = await db.query<{ retail: string | null; net: string | null }>(
    `SELECT sum(l.remaining::numeric*l.retail_unit) AS retail,
        sum(l.remaining::numeric*l.net_unit) AS net
     FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
     WHERE l.reseller_id=$1 AND r.voided_at IS NULL AND l.remaining>0`,
    [resellerId],
  );
  exactResellerTotal(totals.retail);
  exactResellerTotal(totals.net);
}

function identity(r: ResellerIdentity): ResellerIdentity {
  return { id: r.id, nameEn: r.nameEn, nameKm: r.nameKm, archived: r.archived };
}

type TaxRow = {
  net_total: number;
  tax_mode: TaxMode;
  tax_rate_bps: number;
  tax_version: string;
  tax: number;
  total: number;
};
function storedTax(t: TaxRow): ResellerTaxTotals {
  return {
    currency: "USD",
    policy: {
      mode: t.tax_mode,
      rateBps: t.tax_rate_bps,
      version: t.tax_version,
    },
    netTotal: exactResellerTotal(t.net_total),
    tax: exactResellerTotal(t.tax),
    total: exactResellerTotal(t.total),
    beforeTax: exactResellerTotal(BigInt(t.total) - BigInt(t.tax)),
  };
}

type ActivityRow = Omit<ResellerRecordHeader, "voidedAt"> & {
  kind: ResellerRecordKind;
  voidedAt: Date | null;
  delivery:
    | (TaxRow & {
        kind: "delivery" | "opening";
        recipient: ResellerDeliveryRecipient;
        retail_total: number;
        contents_digest: string;
        acknowledgement_method: "drawn" | "photo" | "waived" | null;
        acknowledged_at: string | null;
        acknowledged_by: string | null;
        acknowledged_digest: string | null;
        signer_name: string | null;
        signer_role: string | null;
        waiver_reason: string | null;
      })
    | null;
  report:
    | (TaxRow & {
        period_start: string;
        period_end: string;
        statement_number: string;
        printed_total: number | null;
      })
    | null;
  payment: {
    amount: number;
    method: ResellerPaymentMethod;
    report_id: string | null;
    bank_reference: string;
    payer: string;
  } | null;
  adjustment: {
    kind: ResellerAdjustmentKind;
    amount: number;
    reason: string;
  } | null;
};

async function loadDeliveryLines(
  db: PoolClient,
  resellerId: string,
  id?: string,
) {
  const { rows } = await db.query<
    ResellerDeliveryLine & { deliveryId: string }
  >(
    `SELECT id,delivery_id AS "deliveryId",product_id AS "productId",sku,title,barcodes,components,
       quantity,remaining,retail_unit AS "retailUnit",discount_bps AS "discountBps",net_unit AS "netUnit"
     FROM shop.reseller_delivery_lines WHERE reseller_id=$1 AND ($2::uuid IS NULL OR delivery_id=$2)
     ORDER BY line_no`,
    [resellerId, id ?? null],
  );
  return rows;
}

type ConsumptionRow = {
  recordId: string;
  line: number;
  productId: string;
  quantity: number;
  disposition: ResellerDisposition | null;
  printedCode: string | null;
  printedDescription: string | null;
  printedUnit: string | null;
  printedAmount: string | null;
  allocations: ResellerAllocation[];
};
async function loadConsumption(db: PoolClient, resellerId: string) {
  const { rows } = await db.query<ConsumptionRow>(
    `SELECT c.record_id AS "recordId",c.line_no AS line,c.product_id AS "productId",c.quantity,
        c.disposition,c.printed_code AS "printedCode",c.printed_description AS "printedDescription",
        c.printed_unit AS "printedUnit",c.printed_amount AS "printedAmount",
        jsonb_agg(jsonb_build_object(
          'deliveryId',l.delivery_id,'deliveryLineId',l.id,'deliveryReference',r.reference,
          'deliveredOn',r.effective_on,'productId',l.product_id,'sku',l.sku,'title',l.title,
          'quantity',a.quantity,'netUnit',l.net_unit,'components',l.components
        ) ORDER BY r.effective_on,r.recorded_at,r.id) AS allocations
     FROM shop.reseller_consumption_lines c
     JOIN shop.reseller_allocations a ON (a.record_id,a.line_no)=(c.record_id,c.line_no)
     JOIN shop.reseller_delivery_lines l ON l.id=a.delivery_line_id
     JOIN shop.reseller_records r ON r.id=l.delivery_id
     WHERE c.reseller_id=$1 GROUP BY c.record_id,c.line_no ORDER BY c.line_no`,
    [resellerId],
  );
  return rows;
}

function groupBy<T>(values: T[], key: (value: T) => string) {
  const grouped = new Map<string, T[]>();
  for (const value of values) {
    const id = key(value);
    const previous = grouped.get(id);
    if (previous) previous.push(value);
    else grouped.set(id, [value]);
  }
  return grouped;
}

async function timeline(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  deliveryId?: string,
): Promise<ResellerActivity[]> {
  const privateDetails = a.role !== "reader";
  const { rows } = await db.query<ActivityRow>(
    `SELECT r.id,r.reseller_id AS "resellerId",r.kind,r.reference,r.effective_on::text AS "effectiveOn",
        to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt",
        r.actor,r.notes,r.voided_at AS "voidedAt",r.voided_by AS "voidedBy",r.void_reason AS "voidReason",
        to_jsonb(d) AS delivery,to_jsonb(s) AS report,to_jsonb(p) AS payment,to_jsonb(j) AS adjustment
     FROM shop.reseller_records r
     LEFT JOIN shop.reseller_deliveries d ON d.id=r.id
     LEFT JOIN shop.reseller_sales_reports s ON s.id=r.id
     LEFT JOIN shop.reseller_payments p ON p.id=r.id
     LEFT JOIN shop.reseller_adjustments j ON j.id=r.id
     WHERE r.reseller_id=$1 AND ($2::uuid IS NULL OR r.id=$2)
     ORDER BY r.effective_on DESC,r.recorded_at DESC,r.id DESC`,
    [resellerId, deliveryId ?? null],
  );
  const byDelivery = groupBy(
    await loadDeliveryLines(db, resellerId, deliveryId),
    (line) => line.deliveryId,
  );
  const consumed = groupBy(
    deliveryId ? [] : await loadConsumption(db, resellerId),
    (line) => line.recordId,
  );
  const documents = privateDetails
    ? groupBy<ResellerDocument>(
        await loadResellerDocuments(db, resellerId, deliveryId),
        (doc) => doc.recordId!,
      )
    : new Map<string, ResellerDocument[]>();
  return rows.map((r): ResellerActivity => {
    const header: ResellerRecordHeader = {
      id: r.id,
      resellerId: r.resellerId,
      reference: r.reference,
      effectiveOn: r.effectiveOn,
      recordedAt: r.recordedAt,
      voidedAt: r.voidedAt?.toISOString() ?? null,
      ...(privateDetails
        ? {
            actor: r.actor,
            notes: r.notes,
            voidedBy: r.voidedBy ?? undefined,
            voidReason: r.voidReason ?? undefined,
            documents: documents.get(r.id) ?? [],
          }
        : {}),
    };
    if (r.kind === "delivery") {
      const d = r.delivery!;
      const lines = (byDelivery.get(r.id) ?? []).map(
        ({ deliveryId: _, ...line }) => ({
          ...line,
          remaining: r.voidedAt ? 0 : line.remaining,
        }),
      );
      const acknowledgement = d.acknowledgement_method
        ? {
            method: d.acknowledgement_method,
            acknowledgedAt: new Date(d.acknowledged_at!).toISOString(),
            ...(privateDetails
              ? {
                  acknowledgedBy: d.acknowledged_by!,
                  signerName: d.signer_name!,
                  signerRole: d.signer_role!,
                  contentsDigest: d.acknowledged_digest!,
                  waiverReason: d.waiver_reason ?? undefined,
                  documentIds: (documents.get(r.id) ?? [])
                    .filter(
                      (doc) =>
                        doc.kind === "signature" || doc.kind === "signed-note",
                    )
                    .map((doc) => doc.id),
                }
              : {}),
          }
        : null;
      return {
        ...header,
        kind: r.kind,
        deliveryKind: d.kind,
        state: r.voidedAt
          ? "voided"
          : acknowledgement
            ? "acknowledged"
            : "awaiting-signature",
        recipient: privateDetails
          ? d.recipient
          : { nameEn: d.recipient.nameEn, nameKm: d.recipient.nameKm },
        contentsDigest: d.contents_digest,
        retailTotal: exactResellerTotal(d.retail_total),
        taxEstimate: storedTax(d),
        acknowledgement,
        lines,
      };
    }
    if (r.kind === "payment") {
      const p = r.payment!;
      return {
        ...header,
        kind: r.kind,
        amount: exactResellerTotal(p.amount),
        method: p.method,
        reportId: p.report_id,
        ...(privateDetails
          ? { bankReference: p.bank_reference, payer: p.payer }
          : {}),
      };
    }
    const lines = (consumed.get(r.id) ?? []).map(
      ({ line, productId, quantity, allocations }) => ({
        line,
        productId,
        quantity,
        allocations,
      }),
    );
    if (r.kind === "adjustment") {
      const j = r.adjustment!;
      return {
        ...header,
        kind: r.kind,
        adjustmentKind: j.kind,
        amount: exactResellerTotal(j.amount),
        lines,
        ...(privateDetails ? { reason: j.reason } : {}),
      };
    }
    if (r.kind === "return") {
      const source = consumed.get(r.id) ?? [];
      return {
        ...header,
        kind: r.kind,
        lines: lines.map((line, i) => ({
          ...line,
          disposition: source[i].disposition!,
        })),
      };
    }
    const s = r.report!;
    const source = consumed.get(r.id) ?? [];
    return {
      ...header,
      kind: r.kind,
      periodStart: s.period_start,
      periodEnd: s.period_end,
      totals: storedTax(s),
      ...(privateDetails
        ? {
            statementNumber: s.statement_number,
            printedTotal: s.printed_total,
            printedDifference:
              s.printed_total === null
                ? null
                : Number(BigInt(s.printed_total) - BigInt(s.total)),
          }
        : {}),
      lines: lines.map((line, i) => {
        const netTotal = resellerCopyValue(
          line.allocations.map((part) => ({
            quantity: part.quantity,
            unit: part.netUnit,
          })),
        );
        if (!privateDetails) return { ...line, netTotal };
        const evidence = source[i];
        const unit =
          evidence.printedUnit === null
            ? null
            : exactResellerTotal(evidence.printedUnit);
        const amount =
          evidence.printedAmount === null
            ? null
            : exactResellerTotal(evidence.printedAmount);
        return {
          ...line,
          netTotal,
          printed: {
            code: evidence.printedCode,
            description: evidence.printedDescription,
            unit,
            amount,
          },
          printedDifference:
            amount === null ? null : Number(BigInt(amount) - BigInt(netTotal)),
          printedUnitDiffers:
            unit === null
              ? null
              : line.allocations.some((part) => part.netUnit !== unit),
          printedArithmeticDiffers:
            unit === null || amount === null
              ? null
              : BigInt(line.quantity) * BigInt(unit) !== BigInt(amount),
        };
      }),
    };
  });
}

async function holdings(
  db: PoolClient,
  resellerId: string,
): Promise<ResellerHolding[]> {
  const { rows } = await db.query<ResellerHolding>(
    `WITH used AS (
       SELECT a.delivery_line_id,
         sum(a.quantity) FILTER(WHERE r.kind='report') AS sold,
         sum(a.quantity) FILTER(WHERE r.kind='return') AS returned,
         sum(a.quantity) FILTER(WHERE j.kind='write-off') AS written_off,
         sum(a.quantity) FILTER(WHERE j.kind='charge') AS charged
       FROM shop.reseller_allocations a JOIN shop.reseller_records r ON r.id=a.record_id
       LEFT JOIN shop.reseller_adjustments j ON j.id=r.id
       WHERE a.reseller_id=$1 AND r.voided_at IS NULL GROUP BY a.delivery_line_id
     ), labels AS (
       SELECT DISTINCT ON (l.product_id) l.product_id,l.sku,l.title
       FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
       WHERE l.reseller_id=$1 AND r.voided_at IS NULL ORDER BY l.product_id,r.recorded_at DESC,r.id DESC
     )
     SELECT l.product_id AS "productId",t.sku,t.title,sum(l.quantity) AS delivered,
       coalesce(sum(u.sold),0) AS sold,coalesce(sum(u.returned),0) AS returned,
       coalesce(sum(u.written_off),0) AS "writtenOff",coalesce(sum(u.charged),0) AS charged,
       sum(l.remaining) AS held,sum(l.remaining::numeric*l.retail_unit) AS "retailValue",
       sum(l.remaining::numeric*l.net_unit) AS "netValue"
     FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
     JOIN labels t ON t.product_id=l.product_id LEFT JOIN used u ON u.delivery_line_id=l.id
     WHERE l.reseller_id=$1 AND r.voided_at IS NULL GROUP BY l.product_id,t.sku,t.title ORDER BY t.sku,l.product_id`,
    [resellerId],
  );
  return rows.map((r) => ({
    ...r,
    delivered: exactMetric(r.delivered),
    sold: exactMetric(r.sold),
    returned: exactMetric(r.returned),
    writtenOff: exactMetric(r.writtenOff),
    charged: exactMetric(r.charged),
    held: exactMetric(r.held),
    retailValue: exactResellerTotal(r.retailValue),
    netValue: exactResellerTotal(r.netValue),
  }));
}

function ledgerRecords(records: ResellerActivity[]): ResellerLedgerInput[] {
  return records.flatMap<ResellerLedgerInput>((r) => {
    const { id, resellerId, reference, effectiveOn, recordedAt, voidedAt } = r;
    const common = {
      id,
      resellerId,
      reference,
      effectiveOn,
      recordedAt,
      voidedAt,
    };
    switch (r.kind) {
      case "report":
        return [{ ...common, kind: r.kind, amount: r.totals.total }];
      case "payment":
        return [{ ...common, kind: r.kind, amount: r.amount }];
      case "adjustment":
        return [{ ...common, kind: r.adjustmentKind, amount: r.amount }];
      default:
        return [];
    }
  });
}

export async function resellerBalanceDue(db: PoolClient, resellerId: string) {
  const { debits, credits } = await ledgerTotals(db, resellerId);
  return Math.max(0, exactResellerTotal(debits - credits));
}

export async function resellerDetail(
  a: Actor,
  input: unknown,
): Promise<ResellerDetail> {
  requireRole(a, resellerReadRoles);
  const id = resellerIdSchema.parse(input);
  return snapshot(async (db) => {
    const terms = await loadReseller(db, id);
    const records = await timeline(db, a, id);
    return {
      reseller: identity(terms),
      ...(a.role === "reader" ? {} : { terms }),
      holdings: await holdings(db, id),
      account: deriveResellerBalance(ledgerRecords(records)),
      timeline: records,
    };
  });
}

export async function resellerDeliveryDetail(
  a: Actor,
  input: unknown,
): Promise<ResellerDeliveryDetail> {
  requireRole(a, resellerReadRoles);
  const id = resellerIdSchema.parse(input);
  return snapshot(async (db) => {
    const { rows } = await db.query<{ reseller_id: string }>(
      "SELECT reseller_id FROM shop.reseller_deliveries WHERE id=$1",
      [id],
    );
    const row = rows[0] ?? notFound("Delivery");
    const terms = await loadReseller(db, row.reseller_id);
    const [delivery] = await timeline(db, a, terms.id, id);
    if (delivery?.kind !== "delivery") notFound("Delivery");
    return {
      reseller: identity(terms),
      ...(a.role === "reader" ? {} : { terms }),
      delivery,
    };
  });
}

type OverviewRow = ResellerIdentity & {
  held: string;
  retailValue: string;
  netValue: string;
  balance: string;
  lastDelivery: string | null;
  lastReport: string | null;
  firstHeld: string | null;
  reportingDays: number;
};

export async function resellerOverview(a: Actor): Promise<ResellerOverview> {
  requireRole(a, resellerReadRoles);
  const asOf = businessDay();
  return snapshot(async (db) => {
    const { rows } = await db.query<OverviewRow>(
      `WITH held AS (
         SELECT l.reseller_id,sum(l.remaining) AS held,sum(l.remaining::numeric*l.retail_unit) AS retail,
           sum(l.remaining::numeric*l.net_unit) AS net,min(r.effective_on)::text AS first_held
         FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
         WHERE r.voided_at IS NULL AND l.remaining>0 GROUP BY l.reseller_id
       ), activity AS (
         SELECT r.reseller_id,max(r.effective_on) FILTER(WHERE r.kind='delivery')::text AS last_delivery,
           max(r.effective_on) FILTER(WHERE r.kind='report')::text AS last_report,
           sum((${accountDebits})-(${accountCredits})) AS balance
         ${accountFrom}
         WHERE r.voided_at IS NULL GROUP BY r.reseller_id
       )
       SELECT r.id,r.name_en AS "nameEn",r.name_km AS "nameKm",r.archived,h.held,
         h.retail AS "retailValue",h.net AS "netValue",h.first_held AS "firstHeld",a.balance,
         a.last_delivery AS "lastDelivery",a.last_report AS "lastReport",r.reporting_days AS "reportingDays"
       FROM shop.resellers r LEFT JOIN held h ON h.reseller_id=r.id
       LEFT JOIN activity a ON a.reseller_id=r.id ORDER BY r.archived,lower(r.name_en),r.name_km,r.id`,
    );
    const resellers = rows.map((r) => {
      const since = r.lastReport ?? r.firstHeld;
      return {
        ...identity(r),
        held: exactMetric(r.held),
        retailValue: exactResellerTotal(r.retailValue),
        netValue: exactResellerTotal(r.netValue),
        balance: exactResellerTotal(r.balance),
        lastDelivery: r.lastDelivery,
        lastReport: r.lastReport,
        reportDue: Boolean(
          r.firstHeld && since && since < shiftDay(asOf, -r.reportingDays),
        ),
      };
    });
    const { rows: unsigned } = await db.query<ResellerUnsignedDelivery>(
      `SELECT r.id,r.reseller_id AS "resellerId",r.reference,r.effective_on::text AS "deliveredOn",sum(l.quantity)::int AS copies
       FROM shop.reseller_records r JOIN shop.reseller_deliveries d ON d.id=r.id
       JOIN shop.reseller_delivery_lines l ON l.delivery_id=r.id
       WHERE r.voided_at IS NULL AND d.acknowledged_at IS NULL GROUP BY r.id
       ORDER BY r.effective_on,r.recorded_at,r.id`,
    );
    const reportsDue = resellers.filter((r) => r.reportDue);
    const unpaidBalances = resellers.filter((r) => r.balance > 0);
    const sum = (data: number[]) =>
      exactResellerTotal(
        data.reduce((total, value) => total + BigInt(value), 0n),
      );
    return {
      currency: "USD",
      asOf,
      totals: {
        held: sum(resellers.map((r) => r.held)),
        retailValue: sum(resellers.map((r) => r.retailValue)),
        netValue: sum(resellers.map((r) => r.netValue)),
        amountToCollect: sum(unpaidBalances.map((r) => r.balance)),
        deliveriesAwaitingSignature: unsigned.length,
        reportsDue: reportsDue.length,
      },
      needsAttention: {
        unsignedDeliveries: unsigned,
        reportsDue,
        unpaidBalances,
      },
      resellers,
    };
  });
}

export async function resellerProductHoldings(
  a: Actor,
  input: unknown,
): Promise<ResellerProductHoldings> {
  requireRole(a, resellerReadRoles);
  const { productIds } = resellerProductHoldingsQuerySchema.parse(input);
  const { rows } = await pool.query<{ productId: string; held: string }>(
    `SELECT l.product_id AS "productId",sum(l.remaining) AS held
     FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
     WHERE r.voided_at IS NULL AND l.remaining>0 AND (cardinality($1::text[])=0 OR l.product_id=ANY($1))
     GROUP BY l.product_id ORDER BY l.product_id`,
    [productIds],
  );
  const totals = new Map(rows.map((r) => [r.productId, exactMetric(r.held)]));
  return {
    products: (productIds.length
      ? [...new Set(productIds)]
      : [...totals.keys()]
    ).map((productId) => ({ productId, held: totals.get(productId) ?? 0 })),
  };
}

export async function resellerHoldingsCsv(
  a: Actor,
  input: unknown,
): Promise<ResellerCsv> {
  requireRole(a, resellerManagerRoles);
  const id = resellerIdSchema.parse(input);
  return snapshot(async (db) => {
    await loadReseller(db, id);
    const books = await holdings(db, id);
    return csv([
      [
        "product_id",
        "sku",
        "title_en",
        "title_km",
        "delivered",
        "sold",
        "returned",
        "written_off",
        "charged",
        "held",
        "retail_usd_cents",
        "net_usd_cents",
      ],
      ...books.map((b) => [
        b.productId,
        b.sku,
        b.title.en,
        b.title.km,
        b.delivered,
        b.sold,
        b.returned,
        b.writtenOff,
        b.charged,
        b.held,
        b.retailValue,
        b.netValue,
      ]),
    ]);
  });
}

export async function resellerAccountCsv(
  a: Actor,
  input: unknown,
): Promise<ResellerCsv> {
  requireRole(a, resellerManagerRoles);
  const detail = await resellerDetail(a, input);
  const ledger = new Map(
    detail.account.entries.map((entry) => [entry.id, entry]),
  );
  let balance = 0;
  return csv([
    [
      "reference",
      "date",
      "recorded_at",
      "type",
      "status",
      "copies",
      "amount_usd_cents",
      "change_usd_cents",
      "running_balance_usd_cents",
      "report_payment_status",
      "statement_number",
      "payment_reference",
      "notes",
      "reason",
      "void_reason",
    ],
    ...[...detail.timeline].reverse().map((r) => {
      const entry = ledger.get(r.id);
      if (entry) balance = entry.runningBalance;
      return [
        r.reference,
        r.effectiveOn,
        r.recordedAt,
        r.kind === "adjustment"
          ? r.adjustmentKind
          : r.kind === "delivery"
            ? r.deliveryKind
            : r.kind,
        r.voidedAt ? "voided" : r.kind === "delivery" ? r.state : "recorded",
        "lines" in r ? r.lines.reduce((sum, l) => sum + l.quantity, 0) : 0,
        entry?.amount,
        entry?.change,
        balance,
        entry?.reportPayment?.status,
        r.kind === "report" ? r.statementNumber : "",
        r.kind === "payment" ? r.bankReference : "",
        r.notes,
        r.kind === "adjustment" ? r.reason : "",
        r.voidReason,
      ];
    }),
  ]);
}
