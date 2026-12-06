import { z } from "zod";
import { bookShareDay } from "./book-share";
import { MAX_MONEY_MINOR, rounded } from "./money";
import { taxModes, type TaxMode, type TaxPolicy } from "./tax";
import type { Product, Text } from "./types";

export const resellerIdSchema = z.uuid().transform((id) => id.toLowerCase());
export const resellerDaySchema = bookShareDay;
export const resellerRecordKindSchema = z.enum([
  "delivery",
  "report",
  "payment",
  "return",
  "adjustment",
]);
export const resellerDocumentKindSchema = z.enum([
  "signature",
  "signed-note",
  "sales-sheet",
  "payment-slip",
  "other",
]);
export const resellerPaymentMethodSchema = z.enum([
  "bank-deposit",
  "bank-transfer",
  "cash",
  "other",
]);
export const resellerDispositionSchema = z.enum(["restock", "damaged"]);
const trimmed = (max: number) => z.string().trim().max(max);
const text = (max: number) => trimmed(max).default("");
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const productId = z.string().min(1).max(100);
const bps = z.number().int().min(0).max(10000);
const amount = z.number().int().min(0).max(MAX_MONEY_MINOR);
const positiveAmount = amount.min(1);
const key = { key: resellerIdSchema };
const scope = { ...key, resellerId: resellerIdSchema };
const target = { ...scope, id: resellerIdSchema };
const version = z.number().int().min(1).max(2_147_483_647);
const documentIds = z
  .array(resellerIdSchema)
  .max(20)
  .default([])
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Each document may appear once",
  );
const reason = requiredText(1000);
const terms = {
  nameEn: trimmed(200),
  nameKm: trimmed(200),
  contactPerson: trimmed(200),
  phone: trimmed(80),
  email: trimmed(254).pipe(z.union([z.email(), z.literal("")])),
  address: trimmed(2000),
  discountBps: bps,
  reportingDays: z.number().int().min(1).max(3660),
  paymentNotes: trimmed(2000),
  notes: trimmed(2000),
  taxMode: z.enum(taxModes),
};
export const createResellerSchema = z
  .strictObject({
    ...key,
    nameEn: terms.nameEn.default(""),
    nameKm: terms.nameKm.default(""),
    contactPerson: terms.contactPerson.default(""),
    phone: terms.phone.default(""),
    email: terms.email.default(""),
    address: terms.address.default(""),
    discountBps: terms.discountBps.default(3000),
    reportingDays: terms.reportingDays.default(30),
    paymentNotes: terms.paymentNotes.default(""),
    notes: terms.notes.default(""),
    taxMode: terms.taxMode.optional(),
  })
  .refine(
    (d) => Boolean(d.nameEn || d.nameKm),
    "Enter an English or Khmer reseller name",
  );
export const updateResellerSchema = z
  .strictObject(terms)
  .partial()
  .extend({ ...scope, version });
export const archiveResellerSchema = z.strictObject({
  ...scope,
  version,
  archived: z.boolean(),
});

const copyLine = z.strictObject({
  productId,
  quantity: z.number().int().min(1).max(5000),
});
const deliveryLine = copyLine.extend({ discountBps: bps.optional() });
const delivery = {
  ...scope,
  deliveredOn: resellerDaySchema,
  discountBps: bps.optional(),
  notes: text(2000),
  documentIds,
};
function uniqueBooks(lines: { productId: string }[]) {
  return new Set(lines.map((line) => line.productId)).size === lines.length;
}
export const recordResellerDeliverySchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...delivery,
      kind: z.literal("delivery"),
      items: z.array(deliveryLine).min(1).max(200),
    }),
    z.strictObject({
      ...delivery,
      kind: z.literal("opening"),
      items: z
        .array(deliveryLine.extend({ retailUnit: amount.optional() }))
        .min(1)
        .max(200),
    }),
  ])
  .refine((d) => uniqueBooks(d.items), "Each delivery book may appear once");

const acknowledgement = {
  ...target,
  contentsDigest: z.string().regex(/^[a-f0-9]{64}$/),
  signerName: requiredText(200),
  signerRole: text(200),
};
export const acknowledgeResellerDeliverySchema = z.discriminatedUnion(
  "method",
  [
    z.strictObject({
      ...acknowledgement,
      method: z.literal("drawn"),
      documentIds: z.tuple([resellerIdSchema]),
    }),
    z.strictObject({
      ...acknowledgement,
      method: z.literal("photo"),
      documentIds: documentIds.refine(
        (ids) => ids.length > 0,
        "Add a photo of the signed delivery note",
      ),
    }),
    z.strictObject({ ...acknowledgement, method: z.literal("waived"), reason }),
  ],
);
export const voidResellerDeliverySchema = z.strictObject({
  ...target,
  reason,
  stockReturned: z.boolean().default(false),
});
export const voidResellerRecordSchema = z.strictObject({ ...target, reason });

const paymentFields = {
  receivedOn: resellerDaySchema,
  amount: positiveAmount,
  method: resellerPaymentMethodSchema,
  bankReference: text(300),
  payer: text(300),
  notes: text(2000),
  documentIds,
};
export const recordResellerPaymentSchema = z.strictObject({
  ...scope,
  ...paymentFields,
});
export const resellerAliasMappingSchema = z.strictObject({
  code: requiredText(1000),
  kind: z.literal("description").optional(),
  productId,
});
export const lookupResellerAliasesSchema = z.strictObject({
  codes: z.array(requiredText(120)).max(200),
});
export const saveResellerAliasesSchema = z.strictObject({
  ...scope,
  aliases: z.array(resellerAliasMappingSchema).min(1).max(200),
});
export const recordResellerSalesReportSchema = z
  .strictObject({
    ...scope,
    periodStart: resellerDaySchema,
    periodEnd: resellerDaySchema,
    statementNumber: text(300),
    printedTotal: amount.optional(),
    notes: text(2000),
    items: z
      .array(
        copyLine.extend({
          printedCode: text(120),
          printedDescription: text(1000),
          printedUnit: amount.optional(),
          printedAmount: amount.optional(),
        }),
      )
      .min(1)
      .max(200),
    aliases: z.array(resellerAliasMappingSchema).max(200).default([]),
    documentIds,
    payment: z.strictObject(paymentFields).optional(),
  })
  .refine(
    (d) => d.periodStart <= d.periodEnd,
    "Start must be on or before end",
  );

export const recordResellerReturnSchema = z
  .strictObject({
    ...scope,
    returnedOn: resellerDaySchema,
    notes: text(2000),
    documentIds,
    items: z
      .array(copyLine.extend({ disposition: resellerDispositionSchema }))
      .min(1)
      .max(200),
  })
  .refine(
    (d) =>
      new Set(d.items.map((i) => JSON.stringify([i.productId, i.disposition])))
        .size === d.items.length,
    "Each book and disposition may appear once",
  );

const adjustment = {
  ...scope,
  adjustedOn: resellerDaySchema,
  reason,
  notes: text(2000),
  documentIds,
};
const adjustedCopies = z
  .array(copyLine)
  .min(1)
  .max(200)
  .refine(uniqueBooks, "Each adjusted book may appear once");
export const recordResellerAdjustmentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...adjustment,
    kind: z.enum(["write-off", "charge"]),
    items: adjustedCopies,
  }),
  z.strictObject({
    ...adjustment,
    kind: z.enum(["credit", "debit"]),
    amount: positiveAmount,
  }),
]);

export const RESELLER_UPLOAD_MAX_BYTES = 12_000_000;
export const RESELLER_PDF_MAX_BYTES = 10_000_000;
export const RESELLER_IMAGE_MAX_EDGE = 2400;
export const uploadResellerDocumentSchema = z.strictObject({
  ...key,
  resellerId: resellerIdSchema.optional(),
  kind: resellerDocumentKindSchema,
  file: z.instanceof(File),
});
export const attachResellerDocumentSchema = z.strictObject({
  ...scope,
  recordId: resellerIdSchema,
  documentId: resellerIdSchema,
});
export const removeResellerDocumentSchema = z.strictObject({
  ...key,
  documentId: resellerIdSchema,
  reason,
});
export const resellerProductHoldingsQuerySchema = z.strictObject({
  productIds: z.array(productId).max(200).default([]),
});
export const saveResellerSettingsSchema = z.strictObject({
  ...key,
  version,
  readDocuments: z.boolean(),
  reason: reason.optional(),
});

export type CreateResellerInput = z.input<typeof createResellerSchema>;
export type UpdateResellerInput = z.input<typeof updateResellerSchema>;
export type ArchiveResellerInput = z.input<typeof archiveResellerSchema>;
export type RecordResellerDeliveryInput = z.input<
  typeof recordResellerDeliverySchema
>;
export type AcknowledgeResellerDeliveryInput = z.input<
  typeof acknowledgeResellerDeliverySchema
>;
export type VoidResellerDeliveryInput = z.input<
  typeof voidResellerDeliverySchema
>;
export type VoidResellerRecordInput = z.input<typeof voidResellerRecordSchema>;
export type RecordResellerPaymentInput = z.input<
  typeof recordResellerPaymentSchema
>;
export type RecordResellerSalesReportInput = z.input<
  typeof recordResellerSalesReportSchema
>;
export type RecordResellerReturnInput = z.input<
  typeof recordResellerReturnSchema
>;
export type RecordResellerAdjustmentInput = z.input<
  typeof recordResellerAdjustmentSchema
>;
export type UploadResellerDocumentInput = z.input<
  typeof uploadResellerDocumentSchema
>;
export type AttachResellerDocumentInput = z.input<
  typeof attachResellerDocumentSchema
>;
export type RemoveResellerDocumentInput = z.input<
  typeof removeResellerDocumentSchema
>;
export type ResellerProductHoldingsQuery = z.input<
  typeof resellerProductHoldingsQuerySchema
>;
export type LookupResellerAliasesInput = z.input<
  typeof lookupResellerAliasesSchema
>;
export type SaveResellerAliasesInput = z.input<
  typeof saveResellerAliasesSchema
>;
export type SaveResellerSettingsInput = z.input<
  typeof saveResellerSettingsSchema
>;

export type ResellerIdentity = {
  id: string;
  nameEn: string;
  nameKm: string;
  archived: boolean;
};
export type ResellerTerms = ResellerIdentity & {
  version: number;
  discountBps: number;
  taxMode: TaxMode;
  reportingDays: number;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentNotes: string;
  notes: string;
};
export type ResellerSettings = { version: number; readDocuments: boolean };
export type ResellerRecordKind = z.infer<typeof resellerRecordKindSchema>;
export type ResellerDocumentKind = z.infer<typeof resellerDocumentKindSchema>;
export type ResellerDocumentContentType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf"
  | "text/csv"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export type ResellerPaymentMethod = z.infer<typeof resellerPaymentMethodSchema>;
export type ResellerDisposition = z.infer<typeof resellerDispositionSchema>;
export type ResellerAdjustmentKind =
  | "write-off"
  | "charge"
  | "credit"
  | "debit";
export type ResellerDocument = {
  id: string;
  resellerId: string | null;
  recordId: string | null;
  kind: ResellerDocumentKind;
  filename: string;
  contentType: ResellerDocumentContentType;
  size: number;
  sha256: string;
  width: number | null;
  height: number | null;
  uploader: string;
  uploadedAt: string;
  removedAt: string | null;
  removedBy: string | null;
  removalReason: string | null;
};
export type ResellerDocumentFile = {
  document: ResellerDocument;
  content: Uint8Array;
  reading: unknown;
};
export type ResellerRecordReceipt = {
  id: string;
  resellerId: string;
  reference: string;
};
export type ResellerSalesReportReceipt = ResellerRecordReceipt & {
  payment: ResellerRecordReceipt | null;
};
export type ResellerAlias = {
  code: string;
  productId: string;
  kind?: "description";
};
export type ResellerAliases = { aliases: ResellerAlias[] };

export type ResellerRecordHeader = ResellerRecordReceipt & {
  effectiveOn: string;
  recordedAt: string;
  actor?: string;
  notes?: string;
  voidedAt: string | null;
  voidedBy?: string;
  voidReason?: string;
  documents?: ResellerDocument[];
};
export type ResellerBookSnapshot = {
  productId: string;
  sku: string;
  title: Text;
};
export type ResellerDeliveryLine = ResellerBookSnapshot & {
  id: string;
  quantity: number;
  remaining: number;
  barcodes: string[];
  components: Product["components"];
  retailUnit: number;
  discountBps: number;
  netUnit: number;
};
export type ResellerTaxTotals = {
  currency: "USD";
  policy: TaxPolicy;
  netTotal: number;
  beforeTax: number;
  tax: number;
  total: number;
};
export type ResellerDeliveryState =
  | "awaiting-signature"
  | "acknowledged"
  | "voided";
export type ResellerAcknowledgement = {
  method: "drawn" | "photo" | "waived";
  acknowledgedAt: string;
  acknowledgedBy?: string;
  signerName?: string;
  signerRole?: string;
  contentsDigest?: string;
  waiverReason?: string;
  documentIds?: string[];
};
export type ResellerDeliveryRecipient = Pick<
  ResellerTerms,
  "nameEn" | "nameKm"
> &
  Partial<Pick<ResellerTerms, "contactPerson" | "phone" | "email" | "address">>;
export type ResellerDelivery = ResellerRecordHeader & {
  kind: "delivery";
  deliveryKind: "delivery" | "opening";
  state: ResellerDeliveryState;
  recipient: ResellerDeliveryRecipient;
  retailTotal: number;
  taxEstimate: ResellerTaxTotals;
  contentsDigest: string;
  acknowledgement: ResellerAcknowledgement | null;
  lines: ResellerDeliveryLine[];
};
export type ResellerDeliveryDetail = {
  reseller: ResellerIdentity;
  terms?: ResellerTerms;
  delivery: ResellerDelivery;
};
export type ResellerAllocation = ResellerBookSnapshot & {
  deliveryId: string;
  deliveryLineId: string;
  deliveryReference: string;
  deliveredOn: string;
  quantity: number;
  netUnit: number;
  components: Product["components"];
};
export type ResellerConsumptionLine = {
  line: number;
  productId: string;
  quantity: number;
  allocations: ResellerAllocation[];
};
export type ResellerPrintedLine = {
  code: string | null;
  description: string | null;
  unit: number | null;
  amount: number | null;
};
export type ResellerSalesReport = ResellerRecordHeader & {
  kind: "report";
  periodStart: string;
  periodEnd: string;
  statementNumber?: string;
  printedTotal?: number | null;
  printedDifference?: number | null;
  totals: ResellerTaxTotals;
  lines: (ResellerConsumptionLine & {
    netTotal: number;
    printed?: ResellerPrintedLine;
    printedDifference?: number | null;
    printedUnitDiffers?: boolean | null;
    printedArithmeticDiffers?: boolean | null;
  })[];
};
export type ResellerPayment = ResellerRecordHeader & {
  kind: "payment";
  amount: number;
  method: ResellerPaymentMethod;
  reportId: string | null;
  bankReference?: string;
  payer?: string;
};
export type ResellerReturn = ResellerRecordHeader & {
  kind: "return";
  lines: (ResellerConsumptionLine & { disposition: ResellerDisposition })[];
};
export type ResellerAdjustment = ResellerRecordHeader & {
  kind: "adjustment";
  adjustmentKind: ResellerAdjustmentKind;
  amount: number;
  reason?: string;
  lines: ResellerConsumptionLine[];
};
export type ResellerActivity =
  | ResellerDelivery
  | ResellerSalesReport
  | ResellerPayment
  | ResellerReturn
  | ResellerAdjustment;
export type ResellerHolding = ResellerBookSnapshot & {
  delivered: number;
  sold: number;
  returned: number;
  writtenOff: number;
  charged: number;
  held: number;
  retailValue: number;
  netValue: number;
};
export type ResellerLedgerKind = "report" | "payment" | ResellerAdjustmentKind;
export type ResellerLedgerInput = ResellerRecordReceipt & {
  kind: ResellerLedgerKind;
  effectiveOn: string;
  recordedAt: string;
  amount: number;
  voidedAt: string | null;
};
export type ResellerPaidStatus =
  | "unpaid"
  | "partially-paid"
  | "paid"
  | "voided";
export type ResellerLedgerEntry = ResellerLedgerInput & {
  runningBalance: number;
  change: number;
  reportPayment: {
    status: ResellerPaidStatus;
    paidAmount: number;
    outstanding: number;
  } | null;
};
export type ResellerBalance = {
  currency: "USD";
  balance: number;
  entries: ResellerLedgerEntry[];
};
export type ResellerDetail = {
  reseller: ResellerIdentity;
  terms?: ResellerTerms;
  holdings: ResellerHolding[];
  account: ResellerBalance;
  timeline: ResellerActivity[];
};
export type ResellerSummary = ResellerIdentity & {
  held: number;
  retailValue: number;
  netValue: number;
  balance: number;
  lastDelivery: string | null;
  lastReport: string | null;
  reportDue: boolean;
};
export type ResellerUnsignedDelivery = ResellerRecordReceipt & {
  deliveredOn: string;
  copies: number;
};
export type ResellerOverview = {
  currency: "USD";
  asOf: string;
  totals: {
    held: number;
    retailValue: number;
    netValue: number;
    amountToCollect: number;
    deliveriesAwaitingSignature: number;
    reportsDue: number;
  };
  needsAttention: {
    unsignedDeliveries: ResellerUnsignedDelivery[];
    reportsDue: ResellerSummary[];
    unpaidBalances: ResellerSummary[];
  };
  resellers: ResellerSummary[];
};
export type ResellerProductHolding = { productId: string; held: number };
export type ResellerProductHoldings = { products: ResellerProductHolding[] };
export type ResellerCsv = string;

export function resellerEligible(p: Product) {
  return (
    p.active &&
    !p.ebookOnly &&
    !p.virtual &&
    (p.managed || p.components.length > 0)
  );
}

export function resellerNetUnit(
  retailUnit: number,
  discountBps: number,
): number {
  return rounded(
    BigInt(amount.parse(retailUnit)) * BigInt(10000 - bps.parse(discountBps)),
    10000n,
  );
}

export function resellerTaxTotals(
  netTotal: number,
  policy: TaxPolicy,
): ResellerTaxTotals {
  if (!Number.isSafeInteger(netTotal) || netTotal < 0)
    throw new RangeError("Invalid net total");
  const rate = BigInt(bps.parse(policy.rateBps));
  const tax =
    policy.mode === "none"
      ? 0
      : rounded(
          BigInt(netTotal) * rate,
          policy.mode === "included" ? 10000n + rate : 10000n,
        );
  const gross = BigInt(netTotal) + (policy.mode === "added" ? BigInt(tax) : 0n);
  const total = Number(gross);
  if (!Number.isSafeInteger(total))
    throw new RangeError("Tax total is too large");
  return {
    currency: "USD",
    policy,
    netTotal,
    beforeTax: Number(gross - BigInt(tax)),
    tax,
    total,
  };
}

/** Sum extended copy prices without introducing fractional cents. */
export function resellerCopyValue(
  lines: ReadonlyArray<{ quantity: number; unit: number }>,
) {
  const total = Number(
    lines.reduce(
      (sum, line) => sum + BigInt(line.quantity) * BigInt(line.unit),
      0n,
    ),
  );
  if (!Number.isSafeInteger(total))
    throw new RangeError("Copy value exceeds safe integer bounds");
  return total;
}

export type ResellerFifoLot = {
  id: string;
  deliveryId: string;
  productId: string;
  deliveredOn: string;
  recordedAt: string;
  remaining: number;
  netUnit: number;
};
export type ResellerFifoRequest = { productId: string; quantity: number };
export type ResellerFifoAllocation = {
  deliveryLineId: string;
  quantity: number;
  netUnit: number;
};
export type ResellerFifoPlan = {
  lines: ResellerFifoAllocation[][];
  shortages: ResellerFifoRequest[];
};

function chronological(
  a: { day: string; time: string; id: string },
  b: { day: string; time: string; id: string },
) {
  return (
    a.day.localeCompare(b.day) ||
    a.time.localeCompare(b.time) ||
    a.id.localeCompare(b.id)
  );
}

/** Plan all lines together so repeated product rows cannot double-spend a lot. */
export function planResellerFifo(
  lots: ResellerFifoLot[],
  requests: ResellerFifoRequest[],
): ResellerFifoPlan {
  const byProduct = new Map<string, ResellerFifoLot[]>();
  const ordered = [...lots].sort((a, b) =>
    chronological(
      { id: a.deliveryId, day: a.deliveredOn, time: a.recordedAt },
      { id: b.deliveryId, day: b.deliveredOn, time: b.recordedAt },
    ),
  );
  for (const lot of ordered) {
    const list = byProduct.get(lot.productId) ?? [];
    list.push({ ...lot });
    byProduct.set(lot.productId, list);
  }
  const shortages: ResellerFifoRequest[] = [];
  const lines = requests.map((request) => {
    let needed = request.quantity;
    const allocations: ResellerFifoAllocation[] = [];
    for (const lot of byProduct.get(request.productId) ?? []) {
      if (needed === 0) break;
      const used = Math.min(needed, lot.remaining);
      if (!used) continue;
      lot.remaining -= used;
      needed -= used;
      allocations.push({
        deliveryLineId: lot.id,
        quantity: used,
        netUnit: lot.netUnit,
      });
    }
    if (needed)
      shortages.push({ productId: request.productId, quantity: needed });
    return allocations;
  });
  return { lines, shortages };
}

/** Apply all live credits to the oldest live debits to derive report payment status. */
export function deriveResellerBalance(
  records: ResellerLedgerInput[],
): ResellerBalance {
  const ordered = [...records].sort((a, b) =>
    chronological(
      { id: a.id, day: a.effectiveOn, time: a.recordedAt },
      { id: b.id, day: b.effectiveOn, time: b.recordedAt },
    ),
  );
  const isCredit = (record: ResellerLedgerInput) =>
    record.kind === "payment" || record.kind === "credit";
  let available = ordered.reduce(
    (sum, record) =>
      sum + (!record.voidedAt && isCredit(record) ? BigInt(record.amount) : 0n),
    0n,
  );
  let balance = 0n;
  const entries = ordered.map((record): ResellerLedgerEntry => {
    const amount = BigInt(record.amount);
    const change = record.voidedAt ? 0n : isCredit(record) ? -amount : amount;
    balance += change;
    const paid =
      change > 0n && available > 0n
        ? amount < available
          ? amount
          : available
        : 0n;
    available -= paid;
    const outstanding = record.voidedAt ? 0 : Number(amount - paid);
    const reportPayment =
      record.kind === "report"
        ? ({
            status: record.voidedAt
              ? "voided"
              : outstanding === 0
                ? "paid"
                : paid
                  ? "partially-paid"
                  : "unpaid",
            paidAmount: Number(paid),
            outstanding,
          } satisfies NonNullable<ResellerLedgerEntry["reportPayment"]>)
        : null;
    const runningBalance = Number(balance);
    if (!Number.isSafeInteger(runningBalance))
      throw new RangeError("Reseller balance exceeds safe integer bounds");
    return { ...record, runningBalance, change: Number(change), reportPayment };
  });
  return { currency: "USD", entries, balance: Number(balance) };
}

export function normalizeResellerCode(code: string) {
  return code
    .normalize("NFKC")
    .replace(/[\s\p{Dash_Punctuation}]+/gu, "")
    .toUpperCase();
}
