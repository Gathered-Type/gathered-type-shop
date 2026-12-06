import {
  normalizeImportAlias,
  proposeResellerImportProfile,
  resellerGridSchema,
  resellerRowAliasKey,
  sheetHasUnsupportedCurrency,
} from "@/domain/reseller-import";
import type { PoolClient } from "pg";
import type { Actor } from "@/domain/types";
import { MAX_MONEY_MINOR } from "@/domain/money";
import { taxPolicyFrom } from "@/domain/tax";
import {
  acknowledgeResellerDeliverySchema,
  archiveResellerSchema,
  createResellerSchema,
  lookupResellerAliasesSchema,
  normalizeResellerCode,
  planResellerFifo,
  recordResellerAdjustmentSchema,
  recordResellerDeliverySchema,
  recordResellerPaymentSchema,
  recordResellerReturnSchema,
  recordResellerSalesReportSchema,
  resellerIdSchema,
  resellerCopyValue,
  resellerNetUnit,
  resellerTaxTotals,
  saveResellerAliasesSchema,
  saveResellerSettingsSchema,
  updateResellerSchema,
  voidResellerDeliverySchema,
  voidResellerRecordSchema,
  type ResellerAlias,
  type ResellerAliases,
  type ResellerDeliveryLine,
  type ResellerDeliveryRecipient,
  type ResellerFifoLot,
  type ResellerFifoPlan,
  type ResellerPrintedLine,
  type ResellerRecordKind,
  type ResellerRecordReceipt,
  type ResellerSalesReportReceipt,
  type ResellerSettings,
  type ResellerTerms,
} from "@/domain/resellers";
import { requireRole, ShopError } from "./auth";
import { audit, hash, taxPolicy } from "./commerce";
import { pool } from "./db";
import { correctResellerProfileAliases } from "./reseller-import-profiles";
import {
  verifyResellerAccountTotals,
  verifyResellerHoldingTotals,
} from "./reseller-queries";
import {
  attachResellerEvidence,
  resellerEvidenceKinds,
} from "./reseller-documents";
import {
  addResellerLineStock,
  lockDeliveryCatalog,
  moveResellerStock,
} from "./reseller-stock";
import {
  conflict,
  insertResellerRecord,
  loadReseller,
  loadResellerRecord,
  lockResellerProducts,
  notFound,
  pastOrToday,
  recordReceipt,
  resellerManagerRoles,
  resellerOperationsRoles,
  resellerTermsColumns,
  resellerWrite,
  snapshot,
} from "./reseller-store";

function termsValues(
  d: Omit<ResellerTerms, "id" | "version" | "archived" | "taxMode">,
) {
  return [
    d.nameEn,
    d.nameKm,
    d.contactPerson,
    d.phone,
    d.email,
    d.address,
    d.discountBps,
    d.reportingDays,
    d.paymentNotes,
    d.notes,
  ];
}

export async function createReseller(
  a: Actor,
  input: unknown,
): Promise<ResellerTerms> {
  requireRole(a, resellerManagerRoles);
  const d = createResellerSchema.parse(input);
  return resellerWrite(a, "reseller-create", d.key, d, async (db) => {
    const mode = d.taxMode ?? (await taxPolicy(db)).mode;
    const {
      rows: [result],
    } = await db.query<ResellerTerms>(
      `INSERT INTO shop.resellers
        (id,name_en,name_km,contact_person,phone,email,address,discount_bps,reporting_days,payment_notes,notes,tax_mode)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${resellerTermsColumns}`,
      [d.key, ...termsValues(d), mode],
    );
    return { target: d.key, result };
  });
}

export async function updateReseller(
  a: Actor,
  input: unknown,
): Promise<ResellerTerms> {
  requireRole(a, resellerManagerRoles);
  const d = updateResellerSchema.parse(input);
  const { key: _, resellerId, version, ...changes } = d;
  return resellerWrite(a, "reseller-update", resellerId, d, async (db) => {
    const previous = await loadReseller(db, resellerId);
    if (previous.version !== version)
      conflict(
        "Reseller terms changed. Refresh and review the current version",
      );
    const next = Object.assign(
      { ...previous },
      Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      ),
    );
    if (!next.nameEn && !next.nameKm)
      throw new ShopError("Enter an English or Khmer reseller name");
    const {
      rows: [result],
    } = await db.query<ResellerTerms>(
      `UPDATE shop.resellers SET name_en=$2,name_km=$3,contact_person=$4,phone=$5,email=$6,
       address=$7,discount_bps=$8,reporting_days=$9,payment_notes=$10,notes=$11,tax_mode=$12,version=version+1
       WHERE id=$1 RETURNING ${resellerTermsColumns}`,
      [resellerId, ...termsValues(next), next.taxMode],
    );
    return { target: result.id, result };
  });
}

export async function archiveReseller(
  a: Actor,
  input: unknown,
): Promise<ResellerTerms> {
  requireRole(a, resellerManagerRoles);
  const d = archiveResellerSchema.parse(input);
  return resellerWrite(a, "reseller-archive", d.resellerId, d, async (db) => {
    const previous = await loadReseller(db, d.resellerId);
    if (previous.version !== d.version)
      conflict(
        "Reseller terms changed. Refresh and review the current version",
      );
    const {
      rows: [result],
    } = await db.query<ResellerTerms>(
      `UPDATE shop.resellers SET archived=$2,version=version+1 WHERE id=$1 RETURNING ${resellerTermsColumns}`,
      [d.resellerId, d.archived],
    );
    return { target: result.id, result };
  });
}

export async function resellerTaxPolicy(
  db: PoolClient,
  reseller: ResellerTerms,
) {
  return taxPolicyFrom({ ...(await taxPolicy(db)), mode: reseller.taxMode });
}

function checkRecordAmounts(...amounts: number[]) {
  if (amounts.some((amount) => amount > MAX_MONEY_MINOR))
    conflict("A reseller record cannot exceed USD 1,000,000.00");
}

export async function recordResellerDelivery(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerOperationsRoles);
  const d = recordResellerDeliverySchema.parse(input);
  if (
    d.kind === "opening" ||
    d.discountBps !== undefined ||
    d.items.some((item) => item.discountBps !== undefined)
  )
    requireRole(a, resellerManagerRoles);
  d.items.sort((a, b) => a.productId.localeCompare(b.productId));
  d.documentIds.sort();
  return resellerWrite(a, "reseller-delivery", d.resellerId, d, async (db) => {
    pastOrToday(d.deliveredOn);
    const reseller = await loadReseller(db, d.resellerId);
    if (reseller.archived)
      conflict(
        "Restore this archived reseller before recording a new delivery",
      );
    const catalog = await lockDeliveryCatalog(
      db,
      d.items.map((item) => item.productId),
    );
    const stock = new Map<string, number>();
    const lines = d.items.map(
      (item, i): Omit<ResellerDeliveryLine, "id" | "remaining"> => {
        const { product, components } = catalog[i];
        const retailUnit =
          "retailUnit" in item
            ? (item.retailUnit ?? product.price)
            : product.price;
        const discountBps =
          item.discountBps ?? d.discountBps ?? reseller.discountBps;
        const line = {
          productId: product.id,
          sku: product.sku,
          title: product.title,
          barcodes: product.barcodes,
          components,
          quantity: item.quantity,
          retailUnit,
          discountBps,
          netUnit: resellerNetUnit(retailUnit, discountBps),
        };
        if (d.kind === "delivery") addResellerLineStock(stock, line);
        return line;
      },
    );
    const retailTotal = resellerCopyValue(
      lines.map((line) => ({ quantity: line.quantity, unit: line.retailUnit })),
    );
    const taxEstimate = resellerTaxTotals(
      resellerCopyValue(
        lines.map((line) => ({ quantity: line.quantity, unit: line.netUnit })),
      ),
      await resellerTaxPolicy(db, reseller),
    );
    checkRecordAmounts(retailTotal, taxEstimate.total);
    const result = await insertResellerRecord(
      db,
      a,
      reseller.id,
      "delivery",
      d.deliveredOn,
      d.notes,
      d.key,
    );
    const recipient: ResellerDeliveryRecipient = {
      nameEn: reseller.nameEn,
      nameKm: reseller.nameKm,
      contactPerson: reseller.contactPerson,
      phone: reseller.phone,
      email: reseller.email,
      address: reseller.address,
    };
    const contentsDigest = hash({
      ...result,
      kind: d.kind,
      deliveredOn: d.deliveredOn,
      notes: d.notes,
      recipient,
      lines,
      retailTotal,
      taxEstimate,
    });
    await db.query(
      `INSERT INTO shop.reseller_deliveries
        (id,reseller_id,kind,recipient,retail_total,net_total,tax_mode,tax_rate_bps,tax_version,tax,total,contents_digest)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        result.id,
        reseller.id,
        d.kind,
        JSON.stringify(recipient),
        retailTotal,
        taxEstimate.netTotal,
        taxEstimate.policy.mode,
        taxEstimate.policy.rateBps,
        taxEstimate.policy.version,
        taxEstimate.tax,
        taxEstimate.total,
        contentsDigest,
      ],
    );
    if (stock.size)
      await moveResellerStock(
        db,
        a,
        stock,
        -1,
        `reseller-delivery:${result.id}`,
        "Reseller delivery",
      );
    for (const [i, line] of lines.entries())
      await db.query(
        `INSERT INTO shop.reseller_delivery_lines
          (id,delivery_id,reseller_id,product_id,sku,title,barcodes,components,quantity,remaining,retail_unit,discount_bps,net_unit,line_no)
         VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12)`,
        [
          result.id,
          reseller.id,
          line.productId,
          line.sku,
          JSON.stringify(line.title),
          JSON.stringify(line.barcodes),
          JSON.stringify(line.components),
          line.quantity,
          line.retailUnit,
          line.discountBps,
          line.netUnit,
          i + 1,
        ],
      );
    await verifyResellerHoldingTotals(db, d.resellerId);
    await attachResellerEvidence(
      db,
      a,
      d.resellerId,
      result.id,
      d.documentIds,
      resellerEvidenceKinds("delivery"),
    );
    return { target: result.id, result };
  });
}

export async function acknowledgeResellerDelivery(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerOperationsRoles);
  const d = acknowledgeResellerDeliverySchema.parse(input);
  if (d.method === "waived") requireRole(a, resellerManagerRoles);
  if (d.method === "photo") d.documentIds.sort();
  return resellerWrite(
    a,
    "reseller-delivery-acknowledge",
    d.resellerId,
    d,
    async (db) => {
      const record = await loadResellerRecord(
        db,
        d.resellerId,
        d.id,
        "delivery",
      );
      const {
        rows: [delivery],
      } = await db.query<{
        contents_digest: string;
        acknowledged_at: Date | null;
      }>(
        "SELECT contents_digest,acknowledged_at FROM shop.reseller_deliveries WHERE id=$1",
        [d.id],
      );
      if (delivery.acknowledged_at)
        conflict("This delivery has already been acknowledged");
      if (delivery.contents_digest !== d.contentsDigest)
        conflict("Delivery contents changed. Review the note before signing");
      if (d.method !== "waived")
        await attachResellerEvidence(
          db,
          a,
          d.resellerId,
          d.id,
          d.documentIds,
          d.method === "drawn" ? ["signature"] : ["signed-note"],
        );
      await db.query(
        `UPDATE shop.reseller_deliveries SET acknowledged_digest=$2,acknowledged_at=clock_timestamp(),acknowledged_by=$3,
        acknowledgement_method=$4,signer_name=$5,signer_role=$6,waiver_reason=$7 WHERE id=$1`,
        [
          d.id,
          d.contentsDigest,
          a.id,
          d.method,
          d.signerName,
          d.signerRole,
          d.method === "waived" ? d.reason : null,
        ],
      );
      return { target: d.id, result: recordReceipt(record) };
    },
  );
}

type ConsumedLine = {
  productId: string;
  quantity: number;
  disposition?: "restock" | "damaged";
  printed?: ResellerPrintedLine;
};
type LockedLot = ResellerFifoLot & {
  components: ResellerDeliveryLine["components"];
};

async function planConsumption(
  db: PoolClient,
  resellerId: string,
  lines: ConsumedLine[],
  effectiveOn: string,
) {
  const { rows: lots } = await db.query<LockedLot>(
    `SELECT l.id,l.delivery_id AS "deliveryId",l.product_id AS "productId",r.effective_on::text AS "deliveredOn",
       to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt",
       l.remaining,l.net_unit AS "netUnit",l.components
     FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
     WHERE l.reseller_id=$1 AND l.product_id=ANY($2::text[]) AND l.remaining>0
       AND r.voided_at IS NULL AND r.effective_on<=$3::date`,
    [resellerId, lines.map((line) => line.productId), effectiveOn],
  );
  const plan = planResellerFifo(lots, lines);
  if (plan.shortages.length)
    conflict(
      `The reseller did not hold that many copies of ${plan.shortages[0].productId} on ${effectiveOn}`,
    );
  return { plan, lots: new Map(lots.map((lot) => [lot.id, lot])) };
}

function billedCopies(plan: ResellerFifoPlan) {
  return resellerCopyValue(
    plan.lines.flatMap((line) =>
      line.map((part) => ({ quantity: part.quantity, unit: part.netUnit })),
    ),
  );
}

async function writeConsumption(
  db: PoolClient,
  record: ResellerRecordReceipt,
  kind: "report" | "return" | "adjustment",
  lines: ConsumedLine[],
  plan: ResellerFifoPlan,
) {
  for (const [i, line] of lines.entries()) {
    await db.query(
      `INSERT INTO shop.reseller_consumption_lines
        (record_id,line_no,reseller_id,kind,product_id,quantity,disposition,printed_code,printed_description,printed_unit,printed_amount)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        record.id,
        i + 1,
        record.resellerId,
        kind,
        line.productId,
        line.quantity,
        line.disposition ?? null,
        line.printed?.code ?? null,
        line.printed?.description ?? null,
        line.printed?.unit ?? null,
        line.printed?.amount ?? null,
      ],
    );
    for (const part of plan.lines[i]) {
      const used = await db.query(
        "UPDATE shop.reseller_delivery_lines SET remaining=remaining-$2 WHERE id=$1 AND remaining>=$2",
        [part.deliveryLineId, part.quantity],
      );
      if (!used.rowCount)
        conflict("Copies held changed. Refresh and review the quantity");
      await db.query(
        `INSERT INTO shop.reseller_allocations(record_id,line_no,delivery_line_id,reseller_id,product_id,quantity)
         VALUES($1,$2,$3,$4,$5,$6)`,
        [
          record.id,
          i + 1,
          part.deliveryLineId,
          record.resellerId,
          line.productId,
          part.quantity,
        ],
      );
    }
  }
}

type PaymentFields = Omit<
  ReturnType<typeof recordResellerPaymentSchema.parse>,
  "key" | "resellerId"
>;
async function insertPayment(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  d: PaymentFields,
  id?: string,
  reportId?: string,
) {
  pastOrToday(d.receivedOn);
  const record = await insertResellerRecord(
    db,
    a,
    resellerId,
    "payment",
    d.receivedOn,
    d.notes,
    id,
  );
  await db.query(
    `INSERT INTO shop.reseller_payments(id,reseller_id,report_id,amount,method,bank_reference,payer)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [
      record.id,
      resellerId,
      reportId ?? null,
      d.amount,
      d.method,
      d.bankReference,
      d.payer,
    ],
  );
  await attachResellerEvidence(
    db,
    a,
    resellerId,
    record.id,
    d.documentIds,
    resellerEvidenceKinds("payment"),
  );
  return record;
}

export async function recordResellerPayment(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerManagerRoles);
  const d = recordResellerPaymentSchema.parse(input);
  d.documentIds.sort();
  return resellerWrite(a, "reseller-payment", d.resellerId, d, async (db) => {
    await loadReseller(db, d.resellerId);
    const result = await insertPayment(db, a, d.resellerId, d, d.key);
    await verifyResellerAccountTotals(db, d.resellerId);
    return { target: d.key, result };
  });
}

function normalizedAliases(input: ResellerAlias[]) {
  const aliases = new Map<string, ResellerAlias>();
  for (const { code, productId, kind } of input) {
    const normalized = normalizeImportAlias(kind ?? "code", code);
    if (!normalized || normalized.length > (kind ? 1000 : 120))
      throw new ShopError("Enter a valid reseller item code or description");
    const key = `${kind ?? "code"}:${normalized}`;
    const previous = aliases.get(key);
    if (previous && previous.productId !== productId)
      conflict("A reseller item alias refers to more than one book");
    aliases.set(key, { code: normalized, productId, ...(kind && { kind }) });
  }
  return [...aliases.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, alias]) => alias);
}

async function writeAliases(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  aliases: ResellerAlias[],
) {
  const replacements: {
    code: string;
    kind: string;
    from: string;
    to: string;
  }[] = [];
  for (const { code, productId, kind } of aliases) {
    const product = await db.query("SELECT id FROM shop.products WHERE id=$1", [
      productId,
    ]);
    if (!product.rowCount) notFound("Book");
    const mappingKind = kind ?? "code";
    const {
      rows: [previous],
    } = await db.query<{ product_id: string }>(
      "SELECT product_id FROM shop.reseller_code_aliases WHERE reseller_id=$1 AND kind=$2 AND normalized_code=$3",
      [resellerId, mappingKind, code],
    );
    if (previous && previous.product_id !== productId)
      replacements.push({
        code,
        kind: mappingKind,
        from: previous.product_id,
        to: productId,
      });
    await db.query(
      `INSERT INTO shop.reseller_code_aliases(reseller_id,normalized_code,product_id,actor,kind)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(reseller_id,kind,normalized_code) DO UPDATE
       SET product_id=EXCLUDED.product_id, actor=EXCLUDED.actor, confirmed_at=clock_timestamp()`,
      [resellerId, code, productId, a.id, mappingKind],
    );
  }
  return replacements;
}

export async function lookupResellerAliases(
  a: Actor,
  reseller: unknown,
  input: unknown,
): Promise<ResellerAliases> {
  requireRole(a, resellerManagerRoles);
  const id = resellerIdSchema.parse(reseller);
  const { codes } = lookupResellerAliasesSchema.parse(input);
  return snapshot(async (db) => {
    await loadReseller(db, id);
    const { rows } = await db.query<ResellerAlias>(
      `SELECT normalized_code AS code,product_id AS "productId" FROM shop.reseller_code_aliases
       WHERE reseller_id=$1 AND kind='code' AND normalized_code=ANY($2::text[]) ORDER BY normalized_code`,
      [id, codes.map(normalizeResellerCode)],
    );
    return { aliases: rows };
  });
}

export async function saveResellerAliases(
  a: Actor,
  input: unknown,
): Promise<ResellerAliases> {
  requireRole(a, resellerManagerRoles);
  const parsed = saveResellerAliasesSchema.parse(input);
  const d = { ...parsed, aliases: normalizedAliases(parsed.aliases) };
  return resellerWrite(a, "reseller-aliases", d.resellerId, d, async (db) => {
    await loadReseller(db, d.resellerId);
    await lockResellerProducts(
      db,
      d.aliases.map((line) => line.productId),
    );
    await writeAliases(db, a, d.resellerId, d.aliases);
    return { target: d.resellerId, result: { aliases: d.aliases } };
  });
}

function confirmedReportRows(
  items: ReturnType<typeof recordResellerSalesReportSchema.parse>["items"],
  aliases: ResellerAlias[],
) {
  if (!aliases.length) return [];
  const pairs = new Map<
    string,
    { productId: string; confirmed: boolean } | null
  >();
  const confirmations = new Map(
    aliases.map(({ kind, code, productId }) => [
      `${kind ?? "code"}:${code}`,
      productId,
    ]),
  );
  for (const line of items) {
    const key = resellerRowAliasKey(line.printedCode, line.printedDescription);
    if (!key) continue;
    const seen = pairs.get(key);
    if (seen === null || (seen && seen.productId !== line.productId)) {
      pairs.set(key, null);
      continue;
    }
    const code = normalizeImportAlias("code", line.printedCode);
    const description = normalizeImportAlias(
      "description",
      line.printedDescription,
    );
    pairs.set(key, {
      productId: line.productId,
      confirmed: Boolean(
        seen?.confirmed ||
        confirmations.get(`code:${code}`) === line.productId ||
        confirmations.get(`description:${description}`) === line.productId,
      ),
    });
  }
  return [...pairs].flatMap(([key, pair]) =>
    pair?.confirmed ? [{ key, productId: pair.productId }] : [],
  );
}

export async function recordResellerSalesReport(
  a: Actor,
  input: unknown,
): Promise<ResellerSalesReportReceipt> {
  requireRole(a, resellerManagerRoles);
  const parsed = recordResellerSalesReportSchema.parse(input);
  const d = { ...parsed, aliases: normalizedAliases(parsed.aliases) };
  d.documentIds.sort();
  d.payment?.documentIds.sort();
  return resellerWrite(a, "reseller-report", d.resellerId, d, async (db) => {
    pastOrToday(d.periodEnd);
    const reseller = await loadReseller(db, d.resellerId);
    for (const alias of d.aliases)
      if (
        !d.items.some(
          (line) =>
            line.productId === alias.productId &&
            normalizeImportAlias(
              alias.kind ?? "code",
              alias.kind ? line.printedDescription : line.printedCode,
            ) === alias.code,
        )
      )
        throw new ShopError(
          "Confirm aliases against a printed row in this sales report",
        );
    await lockResellerProducts(
      db,
      d.items.map((line) => line.productId),
    );
    const { plan } = await planConsumption(
      db,
      d.resellerId,
      d.items,
      d.periodEnd,
    );
    const totals = resellerTaxTotals(
      billedCopies(plan),
      await resellerTaxPolicy(db, reseller),
    );
    checkRecordAmounts(totals.total);
    const record = await insertResellerRecord(
      db,
      a,
      d.resellerId,
      "report",
      d.periodEnd,
      d.notes,
      d.key,
    );
    await db.query(
      `INSERT INTO shop.reseller_sales_reports
        (id,reseller_id,period_start,period_end,statement_number,printed_total,net_total,tax_mode,tax_rate_bps,tax_version,tax,total)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        record.id,
        d.resellerId,
        d.periodStart,
        d.periodEnd,
        d.statementNumber,
        d.printedTotal ?? null,
        totals.netTotal,
        totals.policy.mode,
        totals.policy.rateBps,
        totals.policy.version,
        totals.tax,
        totals.total,
      ],
    );
    await writeConsumption(
      db,
      record,
      "report",
      d.items.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        printed: {
          code: line.printedCode,
          description: line.printedDescription,
          unit: line.printedUnit ?? null,
          amount: line.printedAmount ?? null,
        },
      })),
      plan,
    );
    const replacements = await writeAliases(db, a, d.resellerId, d.aliases);
    await correctResellerProfileAliases(
      db,
      a,
      d.resellerId,
      record.id,
      d.aliases,
    );
    const pairs = confirmedReportRows(d.items, d.aliases);
    for (const { key, productId } of pairs)
      await db.query(
        `INSERT INTO shop.reseller_row_confirmations(reseller_id,row_key,product_id,report_id)
         VALUES($1,$2,$3,$4) ON CONFLICT(reseller_id,row_key) DO UPDATE
         SET product_id=EXCLUDED.product_id,report_id=EXCLUDED.report_id`,
        [d.resellerId, key, productId, record.id],
      );
    if (replacements.length || pairs.length)
      await audit(db, a, "reseller-report-mappings-confirmed", record.id, {
        resellerId: d.resellerId,
        replacements,
        pairs,
      });
    // Both evidence sets may include unscoped files. Lock them together in UUID order.
    if (d.payment)
      await db.query(
        "SELECT id FROM shop.reseller_documents WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",
        [[...d.documentIds, ...d.payment.documentIds]],
      );
    await attachResellerEvidence(
      db,
      a,
      d.resellerId,
      record.id,
      d.documentIds,
      resellerEvidenceKinds("report"),
    );
    if (d.documentIds.length) {
      const { rows } = await db.query<{
        reading: { data?: unknown; unsupportedCurrency?: true };
      }>(
        `SELECT reading FROM shop.reseller_documents WHERE id=ANY($1::uuid[])
         AND kind='sales-sheet' AND reading->>'kind'='sales-sheet'`,
        [d.documentIds],
      );
      for (const { reading } of rows) {
        const grid = resellerGridSchema.safeParse(reading.data);
        if (
          reading.unsupportedCurrency ||
          (grid.success &&
            sheetHasUnsupportedCurrency(
              grid.data,
              proposeResellerImportProfile({
                ...grid.data,
                sourceKind: "spreadsheet",
              }).columns,
            ))
        )
          conflict(
            "This sales sheet uses a currency other than USD. Record the report manually without using the read.",
          );
      }
    }
    const payment = d.payment
      ? await insertPayment(
          db,
          a,
          d.resellerId,
          d.payment,
          undefined,
          record.id,
        )
      : null;
    await verifyResellerAccountTotals(db, d.resellerId);
    if (payment)
      await audit(db, a, "reseller-payment", payment.id, {
        input: d.payment,
        reportId: record.id,
        result: payment,
      });
    return { target: record.id, result: { ...record, payment } };
  });
}

export async function recordResellerReturn(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerOperationsRoles);
  const d = recordResellerReturnSchema.parse(input);
  d.documentIds.sort();
  return resellerWrite(a, "reseller-return", d.resellerId, d, async (db) => {
    pastOrToday(d.returnedOn);
    await loadReseller(db, d.resellerId);
    const { plan, lots } = await planConsumption(
      db,
      d.resellerId,
      d.items,
      d.returnedOn,
    );
    const stock = new Map<string, number>();
    for (const [i, line] of d.items.entries()) {
      if (line.disposition !== "restock") continue;
      for (const part of plan.lines[i])
        addResellerLineStock(stock, {
          ...lots.get(part.deliveryLineId)!,
          quantity: part.quantity,
        });
    }
    await lockResellerProducts(db, [
      ...d.items.map((line) => line.productId),
      ...stock.keys(),
    ]);
    const result = await insertResellerRecord(
      db,
      a,
      d.resellerId,
      "return",
      d.returnedOn,
      d.notes,
      d.key,
    );
    await db.query(
      "INSERT INTO shop.reseller_returns(id,reseller_id) VALUES($1,$2)",
      [result.id, d.resellerId],
    );
    await moveResellerStock(
      db,
      a,
      stock,
      1,
      `reseller-return:${result.id}`,
      "Reseller return",
    );
    await writeConsumption(db, result, "return", d.items, plan);
    await attachResellerEvidence(
      db,
      a,
      d.resellerId,
      result.id,
      d.documentIds,
      resellerEvidenceKinds("return"),
    );
    return { target: result.id, result };
  });
}

export async function recordResellerAdjustment(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerManagerRoles);
  const d = recordResellerAdjustmentSchema.parse(input);
  if ("items" in d)
    d.items.sort((a, b) => a.productId.localeCompare(b.productId));
  d.documentIds.sort();
  return resellerWrite(
    a,
    "reseller-adjustment",
    d.resellerId,
    d,
    async (db) => {
      pastOrToday(d.adjustedOn);
      await loadReseller(db, d.resellerId);
      const items = "items" in d ? d.items : [];
      await lockResellerProducts(
        db,
        items.map((line) => line.productId),
      );
      const plan = items.length
        ? (await planConsumption(db, d.resellerId, items, d.adjustedOn)).plan
        : null;
      const amount =
        "amount" in d
          ? d.amount
          : d.kind === "charge"
            ? billedCopies(plan!)
            : 0;
      checkRecordAmounts(amount);
      const result = await insertResellerRecord(
        db,
        a,
        d.resellerId,
        "adjustment",
        d.adjustedOn,
        d.notes,
        d.key,
      );
      await db.query(
        "INSERT INTO shop.reseller_adjustments(id,reseller_id,kind,reason,amount) VALUES($1,$2,$3,$4,$5)",
        [result.id, d.resellerId, d.kind, d.reason, amount],
      );
      if (plan) await writeConsumption(db, result, "adjustment", items, plan);
      if (amount) await verifyResellerAccountTotals(db, d.resellerId);
      await attachResellerEvidence(
        db,
        a,
        d.resellerId,
        result.id,
        d.documentIds,
        resellerEvidenceKinds("adjustment"),
      );
      return { target: result.id, result };
    },
  );
}

async function setVoided(db: PoolClient, a: Actor, id: string, reason: string) {
  await db.query(
    "UPDATE shop.reseller_records SET voided_at=clock_timestamp(),voided_by=$2,void_reason=$3 WHERE id=$1",
    [id, a.id, reason],
  );
}

export async function voidResellerDelivery(
  a: Actor,
  input: unknown,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerManagerRoles);
  const d = voidResellerDeliverySchema.parse(input);
  return resellerWrite(
    a,
    "reseller-delivery-void",
    d.resellerId,
    d,
    async (db) => {
      const record = await loadResellerRecord(
        db,
        d.resellerId,
        d.id,
        "delivery",
      );
      const {
        rows: [delivery],
      } = await db.query<{ kind: "delivery" | "opening" }>(
        "SELECT kind FROM shop.reseller_deliveries WHERE id=$1",
        [d.id],
      );
      const { rows: lines } = await db.query<
        Pick<
          ResellerDeliveryLine,
          "productId" | "components" | "quantity" | "remaining"
        >
      >(
        `SELECT product_id AS "productId",components,quantity,remaining
       FROM shop.reseller_delivery_lines WHERE delivery_id=$1`,
        [d.id],
      );
      if (lines.some((line) => line.remaining !== line.quantity))
        conflict(
          "This delivery has copies used by an active report, return or adjustment",
        );
      const stock = new Map<string, number>();
      if (delivery.kind === "delivery") {
        if (!d.stockReturned)
          throw new ShopError(
            "Confirm all of the books are physically back in stock",
          );
        for (const line of lines) addResellerLineStock(stock, line);
      }
      await lockResellerProducts(db, [
        ...lines.map((line) => line.productId),
        ...stock.keys(),
      ]);
      await moveResellerStock(
        db,
        a,
        stock,
        1,
        `reseller-delivery-void:${d.id}`,
        "Reseller delivery reversal",
      );
      await setVoided(db, a, d.id, d.reason);
      return { target: d.id, result: recordReceipt(record) };
    },
  );
}

async function releaseConsumption(
  db: PoolClient,
  a: Actor,
  id: string,
  kind: "report" | "return" | "adjustment",
) {
  const { rows } = await db.query<{
    deliveryLineId: string;
    productId: string;
    components: ResellerDeliveryLine["components"];
    quantity: number;
    restock: number;
  }>(
    `SELECT l.id AS "deliveryLineId",l.product_id AS "productId",l.components,
        sum(a.quantity)::int AS quantity, coalesce(sum(a.quantity) FILTER(WHERE c.disposition='restock'),0)::int AS restock
     FROM shop.reseller_allocations a JOIN shop.reseller_delivery_lines l ON l.id=a.delivery_line_id
     JOIN shop.reseller_consumption_lines c ON (c.record_id,c.line_no)=(a.record_id,a.line_no)
     WHERE a.record_id=$1 GROUP BY l.id`,
    [id],
  );
  const stock = new Map<string, number>();
  if (kind === "return")
    for (const line of rows)
      if (line.restock)
        addResellerLineStock(stock, { ...line, quantity: line.restock });
  await lockResellerProducts(db, [
    ...rows.map((line) => line.productId),
    ...stock.keys(),
  ]);
  await moveResellerStock(
    db,
    a,
    stock,
    -1,
    `reseller-return-void:${id}`,
    "Reseller return reversal",
  );
  for (const line of rows)
    await db.query(
      "UPDATE shop.reseller_delivery_lines SET remaining=remaining+$2 WHERE id=$1",
      [line.deliveryLineId, line.quantity],
    );
}

async function voidRecord(
  a: Actor,
  input: unknown,
  kind: Exclude<ResellerRecordKind, "delivery">,
): Promise<ResellerRecordReceipt> {
  requireRole(a, resellerManagerRoles);
  const d = voidResellerRecordSchema.parse(input);
  return resellerWrite(
    a,
    `reseller-${kind}-void`,
    d.resellerId,
    d,
    async (db) => {
      const record = await loadResellerRecord(db, d.resellerId, d.id, kind);
      if (kind !== "payment") {
        await releaseConsumption(db, a, d.id, kind);
        await verifyResellerHoldingTotals(db, d.resellerId);
      }
      await setVoided(db, a, d.id, d.reason);
      return { target: d.id, result: recordReceipt(record) };
    },
  );
}

export const voidResellerSalesReport = (a: Actor, input: unknown) =>
  voidRecord(a, input, "report");
export const voidResellerPayment = (a: Actor, input: unknown) =>
  voidRecord(a, input, "payment");
export const voidResellerReturn = (a: Actor, input: unknown) =>
  voidRecord(a, input, "return");
export const voidResellerAdjustment = (a: Actor, input: unknown) =>
  voidRecord(a, input, "adjustment");

async function readSettings(db: Pick<PoolClient, "query">, lock = false) {
  const { rows } = await db.query<{ data: ResellerSettings }>(
    `SELECT data FROM shop.settings WHERE key='resellers' ${lock ? "FOR UPDATE" : ""}`,
  );
  return rows[0]?.data ?? notFound("Reseller settings");
}

/** Feature switch for internal document-reading code. The settings route stays admin-only. */
export async function resellerDocumentReadingEnabled(
  db: Pick<PoolClient, "query"> = pool,
): Promise<boolean> {
  return (await readSettings(db)).readDocuments;
}

export async function resellerSettings(a: Actor): Promise<ResellerSettings> {
  requireRole(a, ["admin"]);
  return readSettings(pool);
}

export async function saveResellerSettings(
  a: Actor,
  input: unknown,
): Promise<ResellerSettings> {
  requireRole(a, ["admin"]);
  const d = saveResellerSettingsSchema.parse(input);
  return resellerWrite(
    a,
    "reseller-settings",
    null,
    d,
    async (db) => {
      const settings = await readSettings(db, true);
      if (settings.version !== d.version)
        conflict(
          "Reseller settings changed. Refresh and review the current version",
        );
      const result = {
        ...settings,
        version: d.version + 1,
        readDocuments: d.readDocuments,
      };
      await db.query("UPDATE shop.settings SET data=$1 WHERE key='resellers'", [
        JSON.stringify(result),
      ]);
      return { target: "resellers", result };
    },
    "reseller-settings",
  );
}

export {
  resellerOverview,
  resellerDetail,
  resellerDeliveryDetail,
  resellerProductHoldings,
  resellerHoldingsCsv,
  resellerAccountCsv,
} from "./reseller-queries";
export {
  uploadResellerDocument,
  attachResellerDocument,
  removeResellerDocument,
  readResellerDocument,
} from "./reseller-documents";
