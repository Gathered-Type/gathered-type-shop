import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Actor } from "@/domain/types";
import {
  manualResellerReview,
  paymentSlipSchema,
  profileFits,
  readResellerPaymentSlipSchema,
  readResellerSalesSheetSchema,
  resellerGridSchema,
  reviewResellerPayment,
  reviewResellerSheet,
  type ResellerCouldNotRead,
  type ResellerGrid,
  type ResellerImportAlias,
  type ResellerImportProfile,
  type ResellerPaymentSlipReading,
  type ResellerReadingAttempt,
  type ResellerReviewBook,
  type ResellerReviewInventory,
  type ResellerSalesReview,
  type ResellerSalesSheetReading,
} from "@/domain/reseller-import";
import {
  resellerDaySchema,
  resellerIdSchema,
  type ResellerDocumentFile,
  type ResellerFifoLot,
} from "@/domain/resellers";
import { requireRole, ShopError } from "./auth";
import { audit } from "./commerce";
import { pool, transaction } from "./db";
import { rateLimit } from "./rate-limit";
import { readResellerDocument } from "./reseller-documents";
import { loadResellerImportProfiles } from "./reseller-import-profiles";
import { resellerBalanceDue } from "./reseller-queries";
import {
  containsResellerReadingSecret,
  transcribeResellerPaymentSlip,
  transcribeResellerSheet,
} from "./reseller-reading";
import {
  isSpreadsheetType,
  XLSX,
  parseResellerSpreadsheet,
} from "./reseller-spreadsheet";
import {
  loadReseller,
  notFound,
  resellerManagerRoles,
  snapshot,
} from "./reseller-store";
import { resellerDocumentReadingEnabled, resellerTaxPolicy } from "./resellers";

const storedAttempt = z.strictObject({
  model: z.string().max(300).nullable(),
  path: z.enum(["spreadsheet", "fast-model", "strong-model"]),
  readAt: z.iso.datetime(),
  failure: z
    .enum([
      "disabled",
      "rate-limited",
      "bad-spreadsheet",
      "timeout",
      "provider-error",
      "empty",
      "refused",
      "truncated",
      "invalid-json",
      "invalid-response",
    ])
    .nullable(),
  flags: z.array(z.string().max(80)).max(40),
});
const storedBase = z.strictObject({
  version: z.literal(1),
  resellerId: resellerIdSchema,
  model: storedAttempt.shape.model,
  path: storedAttempt.shape.path,
  readAt: storedAttempt.shape.readAt,
  failure: storedAttempt.shape.failure,
  flags: storedAttempt.shape.flags,
  attempts: z.array(storedAttempt).min(1).max(2),
});
const storedReading = z.discriminatedUnion("kind", [
  storedBase.extend({
    kind: z.literal("sales-sheet"),
    unsupportedCurrency: z.literal(true).optional(),
    data: resellerGridSchema.nullable(),
  }),
  storedBase.extend({
    kind: z.literal("payment-slip"),
    data: paymentSlipSchema.nullable(),
  }),
]);

async function readingContext(
  db: PoolClient,
  resellerId: string,
  includeCatalog: boolean,
) {
  const reseller = await loadReseller(db, resellerId);
  const profiles = (await loadResellerImportProfiles(db, resellerId)).filter(
    (profile) => profile.active,
  );
  const { rows: delivered } = await db.query<
    ResellerFifoLot & Pick<ResellerReviewBook, "sku" | "title" | "barcodes">
  >(
    `SELECT l.id,l.delivery_id AS "deliveryId",l.product_id AS "productId",r.effective_on::text AS "deliveredOn",
       to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt",
       l.remaining,l.net_unit AS "netUnit",l.sku,l.title,l.barcodes
     FROM shop.reseller_delivery_lines l JOIN shop.reseller_records r ON r.id=l.delivery_id
     WHERE l.reseller_id=$1 AND r.voided_at IS NULL ORDER BY r.effective_on DESC,r.recorded_at DESC,r.id DESC`,
    [resellerId],
  );
  const byBook = new Map<string, ResellerReviewBook>();
  const lots: ResellerFifoLot[] = [];
  for (const { sku, title, barcodes, ...lot } of delivered) {
    const book = byBook.get(lot.productId) ?? {
      productId: lot.productId,
      sku,
      title,
      barcodes: [],
      held: 0,
      previouslyHeld: true,
    };
    book.held += lot.remaining;
    book.barcodes = [...new Set([...book.barcodes, ...barcodes, sku])];
    byBook.set(lot.productId, book);
    if (lot.remaining) lots.push(lot);
  }
  if (includeCatalog) {
    const { rows: catalog } = await db.query<
      Pick<ResellerReviewBook, "productId" | "sku" | "title" | "barcodes">
    >(
      `SELECT id AS "productId",sku,data->'title' AS title,data->'barcodes' AS barcodes FROM shop.products ORDER BY id`,
    );
    for (const { productId, sku, title, barcodes } of catalog) {
      const book = byBook.get(productId);
      if (book)
        book.barcodes = [
          ...new Set([...book.barcodes, sku, ...(barcodes ?? [])]),
        ];
      else
        byBook.set(productId, {
          productId,
          sku,
          title: title ?? { en: sku, km: "" },
          barcodes: barcodes ?? [],
          held: 0,
          previouslyHeld: false,
        });
    }
  }
  const { rows: aliases } = await db.query<ResellerImportAlias>(
    `SELECT kind,normalized_code AS value,product_id AS "productId" FROM shop.reseller_code_aliases
     WHERE reseller_id=$1 ORDER BY kind,normalized_code`,
    [resellerId],
  );
  const rowConfirmations = includeCatalog
    ? new Map(
        (
          await db.query<{ key: string; productId: string }>(
            'SELECT row_key AS key,product_id AS "productId" FROM shop.reseller_row_confirmations WHERE reseller_id=$1',
            [resellerId],
          )
        ).rows.map(({ key, productId }) => [key, productId]),
      )
    : undefined;
  const inventory: ResellerReviewInventory = {
    books: [...byBook.values()],
    lots,
    aliases,
    rowConfirmations,
    tax: await resellerTaxPolicy(db, reseller),
  };
  return { inventory, profiles };
}

function selectProfile(
  profiles: ResellerImportProfile[],
  grid: ResellerGrid,
  source: ResellerImportProfile["sourceKind"],
) {
  const fitting = profiles.filter((p) => profileFits(p, grid.headers));
  return fitting.find((p) => p.sourceKind === source) ?? fitting[0] ?? null;
}

async function scopedDocument(
  db: PoolClient,
  a: Actor,
  input: unknown,
  resellerId: string,
  kind: "sales-sheet" | "payment-slip",
) {
  const file = await readResellerDocument(a, input, db, true);
  if (
    file.document.kind !== kind ||
    (file.document.resellerId && file.document.resellerId !== resellerId)
  )
    notFound("Document");
  const stored = storedReading.safeParse(file.reading);
  if (
    stored.success &&
    !file.document.resellerId &&
    stored.data.resellerId !== resellerId
  )
    throw new ShopError(
      "Select the reseller originally used for this document or upload a new copy",
      409,
    );
  return {
    file,
    cached:
      stored.success && stored.data.resellerId === resellerId
        ? containsResellerReadingSecret(stored.data)
          ? {
              ...stored.data,
              data: null,
              failure: "invalid-response" as const,
              attempts: [],
            }
          : stored.data
        : null,
  };
}

async function modelEnabled(db: Pick<PoolClient, "query"> = pool) {
  return (
    (await resellerDocumentReadingEnabled(db)) &&
    Boolean(process.env.OPENROUTER_API_KEY?.trim())
  );
}

async function debitModelAttempt(
  db: Pick<PoolClient, "query">,
  a: Actor,
): Promise<Extract<ResellerCouldNotRead, "disabled" | "rate-limited"> | null> {
  if (!(await modelEnabled(db))) return "disabled";
  try {
    await rateLimit(
      `reseller-reading:${a.id}`,
      10,
      900,
      "Please wait before reading more reseller documents",
      db,
    );
  } catch (error) {
    if (error instanceof ShopError && error.status === 429)
      return "rate-limited";
    throw error;
  }
  return null;
}

async function startRead(
  a: Actor,
  documentId: unknown,
  d: { resellerId: string; reread: boolean },
  kind: "sales-sheet" | "payment-slip",
) {
  return transaction(async (db) => {
    const { file, cached } = await scopedDocument(
      db,
      a,
      documentId,
      d.resellerId,
      kind,
    );
    await loadReseller(db, d.resellerId);
    if (
      !d.reread &&
      cached?.kind === kind &&
      !(
        cached.kind === "sales-sheet" &&
        file.document.contentType === XLSX &&
        cached.data &&
        cached.data.xlsx?.nonUsdCurrencyCells === undefined
      )
    )
      return { file, cached, claim: null, failure: null };
    const claim = randomUUID();
    const { rowCount } = await db.query(
      `UPDATE shop.reseller_documents
       SET read_claim=$2,read_claim_expires_at=clock_timestamp()+interval '2 minutes'
       WHERE id=$1 AND (read_claim IS NULL OR read_claim_expires_at<=clock_timestamp())`,
      [file.document.id, claim],
    );
    if (!rowCount)
      throw new ShopError(
        "This document is already being read. Try again shortly.",
        409,
      );
    const failure = isSpreadsheetType(file.document.contentType)
      ? null
      : await debitModelAttempt(db, a);
    if (failure) await releaseRead(file, claim, db);
    return { file, cached: null, claim: failure ? null : claim, failure };
  });
}

async function releaseRead(
  file: ResellerDocumentFile,
  claim: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  await db.query(
    `UPDATE shop.reseller_documents SET read_claim=NULL,read_claim_expires_at=NULL
     WHERE id=$1 AND read_claim=$2`,
    [file.document.id, claim],
  );
}

function attempt(
  path: ResellerReadingAttempt["path"],
  model: string | null,
  failure: ResellerCouldNotRead | null,
  flags: string[] = [],
): ResellerReadingAttempt {
  return { path, model, failure, flags, readAt: new Date().toISOString() };
}

async function saveRead(
  a: Actor,
  file: ResellerDocumentFile,
  claim: string,
  data: z.infer<typeof storedReading>,
) {
  await transaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE shop.reseller_documents
       SET reading=$2,read_claim=NULL,read_claim_expires_at=NULL
       WHERE id=$1 AND read_claim=$3 AND read_claim_expires_at>clock_timestamp()
         AND removed_at IS NULL AND (reseller_id IS NULL OR reseller_id=$4)`,
      [file.document.id, JSON.stringify(data), claim, data.resellerId],
    );
    if (!rowCount)
      throw new ShopError(
        "This document changed while it was being read. Open it again.",
        409,
      );
    await audit(db, a, "reseller-document-read", file.document.id, {
      resellerId: data.resellerId,
      kind: data.kind,
      attempts: data.attempts,
    });
  });
}

export async function manualSalesReview(
  a: Actor,
  input: unknown,
  periodEnd?: unknown,
) {
  requireRole(a, resellerManagerRoles);
  const resellerId = resellerIdSchema.parse(input);
  const cutoff = resellerDaySchema.optional().parse(periodEnd);
  return snapshot(async (db) => {
    const { inventory, profiles } = await readingContext(db, resellerId, false);
    return manualResellerReview(inventory, profiles[0] ?? null, cutoff);
  });
}

export async function readResellerSalesSheet(
  a: Actor,
  documentId: unknown,
  input: unknown,
): Promise<ResellerSalesSheetReading> {
  requireRole(a, resellerManagerRoles);
  const d = readResellerSalesSheetSchema.parse(input);
  const { file, cached, claim, failure } = await startRead(
    a,
    documentId,
    d,
    "sales-sheet",
  );
  try {
    const { inventory, profiles } = await snapshot((db) =>
      readingContext(db, d.resellerId, true),
    );
    const manual = () =>
      manualResellerReview(inventory, profiles[0] ?? null, d.periodEnd);
    const failed = (
      failure: ResellerCouldNotRead,
      attempts: ResellerReadingAttempt[] = [],
    ): ResellerSalesSheetReading => ({
      status: "could-not-read",
      failure,
      attempts,
      review: manual(),
    });
    function review(
      grid: ResellerGrid,
      path: ResellerReadingAttempt["path"],
      forceUnsupportedCurrency = false,
    ): ResellerSalesReview {
      const source = path === "spreadsheet" ? "spreadsheet" : "image";
      return reviewResellerSheet(
        grid,
        path,
        inventory,
        selectProfile(profiles, grid, source),
        d.format,
        d.periodEnd,
        forceUnsupportedCurrency,
      );
    }
    if (cached?.kind === "sales-sheet") {
      if (!cached.data)
        return failed(cached.failure ?? "invalid-response", cached.attempts);
      const result = review(
        cached.data,
        cached.path,
        cached.unsupportedCurrency,
      );
      if (result.unsupportedCurrency && !cached.unsupportedCurrency)
        await pool.query(
          `UPDATE shop.reseller_documents SET reading=reading || '{"unsupportedCurrency":true}'::jsonb
           WHERE id=$1 AND removed_at IS NULL AND reading->>'readAt'=$2
             AND reading->>'resellerId'=$3`,
          [file.document.id, cached.readAt, d.resellerId],
        );
      return {
        status: "read",
        failure: null,
        attempts: cached.attempts,
        review: result,
      };
    }

    if (!claim) return failed(failure ?? "invalid-response");

    const attempts: ResellerReadingAttempt[] = [];
    let grid: ResellerGrid | null = null;
    let result: ResellerSalesReview | null = null;
    let selected: ResellerReadingAttempt;
    if (isSpreadsheetType(file.document.contentType)) {
      try {
        grid = parseResellerSpreadsheet(file.content).grid;
      } catch {
        /* A previously stored spreadsheet may be unreadable. */
      }
      if (grid) result = review(grid, "spreadsheet");
      selected = attempt(
        "spreadsheet",
        null,
        grid ? null : "bad-spreadsheet",
        result?.flags,
      );
      attempts.push(selected);
    } else {
      const hints = profiles.length
        ? {
            headers: profiles
              .slice(0, 3)
              .map((p) => p.headers.map((header) => header.slice(0, 120))),
            codes: [
              ...new Set([
                ...profiles.flatMap((p) =>
                  p.aliases
                    .filter((alias) => alias.kind === "code")
                    .map((alias) => alias.value),
                ),
                ...inventory.aliases
                  .filter((alias) => alias.kind === "code")
                  .map((alias) => alias.value),
                ...inventory.books
                  .filter((book) => book.previouslyHeld)
                  .flatMap((book) => [book.sku, ...book.barcodes]),
              ]),
            ]
              .slice(0, 250)
              .map((code) => code.slice(0, 120)),
          }
        : undefined;
      async function read(tier: "fast" | "strong", retry = false) {
        const path = tier === "fast" ? "fast-model" : "strong-model";
        const denied = retry ? await debitModelAttempt(pool, a) : null;
        const failure = denied ?? ((await modelEnabled()) ? null : "disabled");
        const reply = failure
          ? { data: null, model: null, failure }
          : await transcribeResellerSheet(file, tier, hints);
        const interpreted = reply.data ? review(reply.data, path) : null;
        const entry = attempt(
          path,
          reply.model,
          reply.failure,
          interpreted?.flags,
        );
        attempts.push(entry);
        return { data: reply.data, interpreted, entry };
      }
      let readout = await read(profiles.length ? "fast" : "strong");
      if (readout.entry.failure === "disabled") return failed("disabled");
      if (
        profiles.length &&
        (!readout.interpreted ||
          readout.interpreted.learningNeeded ||
          readout.interpreted.flags.length)
      ) {
        const strong = await read("strong", true);
        if (strong.data || !readout.data) readout = strong;
      }
      ({ data: grid, interpreted: result, entry: selected } = readout);
    }
    await saveRead(a, file, claim, {
      ...selected,
      version: 1,
      resellerId: d.resellerId,
      kind: "sales-sheet",
      data: grid,
      attempts,
      ...(result?.unsupportedCurrency && { unsupportedCurrency: true }),
    });
    return result
      ? { status: "read", failure: null, attempts, review: result }
      : failed(selected.failure ?? "invalid-response", attempts);
  } finally {
    if (claim) await releaseRead(file, claim);
  }
}

export async function readResellerPaymentSlip(
  a: Actor,
  documentId: unknown,
  input: unknown,
): Promise<ResellerPaymentSlipReading> {
  requireRole(a, resellerManagerRoles);
  const d = readResellerPaymentSlipSchema.parse(input);
  const { file, cached, claim, failure } = await startRead(
    a,
    documentId,
    d,
    "payment-slip",
  );
  try {
    const expected =
      d.expectedAmount ??
      (await snapshot((db) => resellerBalanceDue(db, d.resellerId)));
    if (cached?.kind === "payment-slip")
      return cached.data
        ? {
            status: "read",
            failure: null,
            attempts: cached.attempts,
            review: reviewResellerPayment(cached.data, expected),
          }
        : {
            status: "could-not-read",
            failure: cached.failure ?? "invalid-response",
            attempts: cached.attempts,
            review: null,
          };
    if (!claim || !(await modelEnabled()))
      return {
        status: "could-not-read",
        failure: failure ?? "disabled",
        attempts: [],
        review: null,
      };
    const reply = await transcribeResellerPaymentSlip(file);
    const review = reply.data
      ? reviewResellerPayment(reply.data, expected)
      : null;
    const selected = attempt(
      "fast-model",
      reply.model,
      reply.failure,
      review?.flags,
    );
    const attempts = [selected];
    await saveRead(a, file, claim, {
      ...selected,
      version: 1,
      resellerId: d.resellerId,
      kind: "payment-slip",
      data: reply.data,
      attempts,
    });
    return review
      ? { status: "read", failure: null, attempts, review }
      : {
          status: "could-not-read",
          failure: reply.failure ?? "invalid-response",
          attempts,
          review: null,
        };
  } finally {
    if (claim) await releaseRead(file, claim);
  }
}
