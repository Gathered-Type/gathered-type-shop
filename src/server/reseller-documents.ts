import {
  CSV,
  XLSX,
  parseResellerSpreadsheet,
  SPREADSHEET_MAX_BYTES,
} from "./reseller-spreadsheet";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { PoolClient } from "pg";
import type { Actor } from "@/domain/types";
import {
  attachResellerDocumentSchema,
  removeResellerDocumentSchema,
  resellerIdSchema,
  uploadResellerDocumentSchema,
  RESELLER_IMAGE_MAX_EDGE,
  RESELLER_PDF_MAX_BYTES,
  RESELLER_UPLOAD_MAX_BYTES,
  type ResellerDocument,
  type ResellerDocumentContentType,
  type ResellerDocumentFile,
  type ResellerDocumentKind,
  type ResellerRecordKind,
} from "@/domain/resellers";
import { requireRole, ShopError } from "./auth";
import { pool } from "./db";
import {
  conflict,
  loadReseller,
  loadResellerRecord,
  notFound,
  resellerManagerRoles,
  resellerOperationsRoles,
  resellerWrite,
} from "./reseller-store";

export const resellerDocumentColumns = `id,reseller_id AS "resellerId",record_id AS "recordId",kind,
  filename,content_type AS "contentType",size,sha256,width,height,uploader,uploaded_at AS "uploadedAt",
  removed_at AS "removedAt",removed_by AS "removedBy",removal_reason AS "removalReason"`;

type DocumentRow = Omit<ResellerDocument, "uploadedAt" | "removedAt"> & {
  uploadedAt: Date;
  removedAt: Date | null;
};
export function documentMetadata(row: DocumentRow): ResellerDocument {
  return {
    ...row,
    uploadedAt: row.uploadedAt.toISOString(),
    removedAt: row.removedAt?.toISOString() ?? null,
  };
}

const sha256 = (content: Buffer) =>
  createHash("sha256").update(content).digest("hex");

const pdfMagic = Buffer.from("%PDF-");
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const jpegMagic = Buffer.from([255, 216, 255]);
const riffMagic = Buffer.from("RIFF");
const webpMagic = Buffer.from("WEBP");

function validPdfEnvelope(content: Buffer) {
  if (
    content.length < 100 ||
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(content.toString("latin1", 0, 12))
  )
    return false;

  // The last revision must point at a classic xref table or an xref stream.
  const tailStart = Math.max(0, content.length - 2048);
  const tail = content.toString("latin1", tailStart);
  const footer =
    /(?:^|[\r\n])startxref[\r\n ]+(\d{1,8})[\r\n ]+%%EOF[\t\n\f\r ]*$/.exec(
      tail,
    );
  if (!footer) return false;
  const offset = Number(footer[1]);
  if (offset < 9 || offset >= tailStart + footer.index) return false;

  const target = content.toString(
    "latin1",
    offset,
    Math.min(offset + 8192, content.length),
  );
  const beforeFooter = tail.slice(0, footer.index);
  if (/^xref[\r\n ]+\d+ +\d+[\r\n ]+\d{10} +\d{5} +[fn]\b/.test(target))
    return /(?:^|[\r\n])\t* *trailer[\t\r\n ]*<<[\s\S]*>>[\t\r\n ]*$/.test(
      beforeFooter,
    );
  if (!/^\d+ +\d+ +obj\b/.test(target)) return false;
  const stream = /[\r\n]stream[\r\n]/.exec(target);
  return Boolean(
    stream &&
    /\/Type[\t\r\n ]*\/XRef\b/.test(target.slice(0, stream.index)) &&
    /(?:^|[\r\n])endstream[\t\r\n ]+endobj[\t\r\n ]*$/.test(beforeFooter),
  );
}

function prepareSpreadsheet(content: Buffer, extension: string) {
  if (content.length > SPREADSHEET_MAX_BYTES)
    throw new ShopError("Sales spreadsheets must be 5 MB or smaller", 413);
  try {
    const { contentType } = parseResellerSpreadsheet(content);
    if (
      (extension === "xlsx" && contentType !== XLSX) ||
      (extension === "csv" && contentType !== CSV)
    )
      throw new Error("Spreadsheet content differs from its extension");
    return { content, contentType, width: null, height: null };
  } catch {
    throw new ShopError(
      "Upload a valid CSV or XLSX sales sheet within the row and column limits",
      415,
    );
  }
}

async function prepareDocument(
  content: Buffer,
  kind: ResellerDocumentKind,
  filename: string,
) {
  const extension = filename.split(".").at(-1)?.toLowerCase() ?? "";
  if (kind === "sales-sheet" && (extension === "csv" || extension === "xlsx"))
    return prepareSpreadsheet(content, extension);
  if (content.subarray(0, 5).equals(pdfMagic)) {
    if (kind === "signature" || kind === "signed-note")
      throw new ShopError("Use an image for a delivery signature");
    if (content.length > RESELLER_PDF_MAX_BYTES)
      throw new ShopError("PDFs must be 10 MB or smaller", 413);
    if (!validPdfEnvelope(content))
      throw new ShopError("Upload a valid PDF", 415);
    return {
      content,
      contentType: "application/pdf",
      width: null,
      height: null,
    } as const;
  }

  // Check magic before handing input to the decoder. Keep SVG and other formats out.
  const format = content.subarray(0, 8).equals(pngMagic)
    ? "png"
    : content.subarray(0, 3).equals(jpegMagic)
      ? "jpeg"
      : content.subarray(0, 4).equals(riffMagic) &&
          content.subarray(8, 12).equals(webpMagic)
        ? "webp"
        : null;
  if (!format && kind === "sales-sheet")
    return prepareSpreadsheet(content, extension);
  if (!format) throw new ShopError("Upload a JPEG, PNG, WebP or PDF", 415);
  if (kind === "signature" && format !== "png")
    throw new ShopError("A drawn signature must be a PNG", 415);
  try {
    const { data, info } = await sharp(content, {
      limitInputPixels: 40_000_000,
    })
      .autoOrient()
      .resize({
        width: RESELLER_IMAGE_MAX_EDGE,
        height: RESELLER_IMAGE_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toFormat(format)
      .toBuffer({ resolveWithObject: true });
    const contentType: ResellerDocumentContentType = `image/${format}`;
    return {
      content: data,
      contentType,
      width: info.width,
      height: info.height,
    };
  } catch {
    throw new ShopError(
      "This image could not be read. Upload a smaller JPEG, PNG or WebP",
      415,
    );
  }
}

export async function uploadResellerDocument(
  a: Actor,
  input: unknown,
): Promise<ResellerDocument> {
  requireRole(a, resellerOperationsRoles);
  const { file, ...d } = uploadResellerDocumentSchema.parse(input);
  if (!file.size) throw new ShopError("Choose a document to upload");
  if (file.size > RESELLER_UPLOAD_MAX_BYTES)
    throw new ShopError("Documents must be 12 MB or smaller", 413);
  const original = Buffer.from(await file.arrayBuffer());
  const filename =
    file.name
      .split(/[\\/]/)
      .at(-1)!
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .trim()
      .slice(0, 255) || "document";
  const request = { ...d, filename, sourceSha256: sha256(original) };
  return resellerWrite(
    a,
    "reseller-document-upload",
    d.resellerId ?? null,
    request,
    async (db) => {
      if (d.resellerId) await loadReseller(db, d.resellerId);
      const file = await prepareDocument(original, d.kind, filename);
      if (file.content.length > RESELLER_UPLOAD_MAX_BYTES)
        throw new ShopError("The processed image is larger than 12 MB", 413);
      const {
        rows: [row],
      } = await db.query<DocumentRow>(
        `INSERT INTO shop.reseller_documents
        (id,reseller_id,kind,filename,content_type,content,size,sha256,width,height,uploader)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${resellerDocumentColumns}`,
        [
          d.key,
          d.resellerId ?? null,
          d.kind,
          filename,
          file.contentType,
          file.content,
          file.content.length,
          sha256(file.content),
          file.width,
          file.height,
          a.id,
        ],
      );
      return { target: row.id, result: documentMetadata(row) };
    },
    d.resellerId ? undefined : `reseller-document:${d.key}`,
  );
}

const evidenceKinds: Record<ResellerRecordKind, ResellerDocumentKind[]> = {
  delivery: ["other"],
  report: ["sales-sheet", "other"],
  payment: ["payment-slip", "other"],
  return: ["other"],
  adjustment: ["other"],
};

function canSeeDocument(
  a: Actor,
  d: Pick<ResellerDocument, "resellerId" | "uploader">,
) {
  return (
    d.resellerId !== null ||
    d.uploader === a.id ||
    resellerManagerRoles.includes(a.role)
  );
}

export async function attachResellerEvidence(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  recordId: string,
  documentIds: string[],
  kinds: ResellerDocumentKind[],
): Promise<ResellerDocument[]> {
  const attached: ResellerDocument[] = [];
  for (const id of [...documentIds].sort()) {
    const { rows } = await db.query<DocumentRow>(
      `SELECT ${resellerDocumentColumns} FROM shop.reseller_documents WHERE id=$1 FOR UPDATE`,
      [id],
    );
    const doc = rows[0];
    if (
      !doc ||
      !canSeeDocument(a, doc) ||
      (doc.resellerId && doc.resellerId !== resellerId)
    )
      notFound("Document");
    if (doc.removedAt) conflict("This document was removed");
    if (doc.recordId) conflict("This document is already attached to a record");
    if (!kinds.includes(doc.kind))
      conflict("This document kind cannot be attached to this record");
    const {
      rows: [updated],
    } = await db.query<DocumentRow>(
      `UPDATE shop.reseller_documents SET reseller_id=$2,record_id=$3 WHERE id=$1
       RETURNING ${resellerDocumentColumns}`,
      [id, resellerId, recordId],
    );
    attached.push(documentMetadata(updated));
  }
  return attached;
}

export function resellerEvidenceKinds(kind: ResellerRecordKind) {
  return evidenceKinds[kind];
}

export async function attachResellerDocument(
  a: Actor,
  input: unknown,
): Promise<ResellerDocument> {
  requireRole(a, resellerOperationsRoles);
  const d = attachResellerDocumentSchema.parse(input);
  return resellerWrite(
    a,
    "reseller-document-attach",
    d.resellerId,
    d,
    async (db) => {
      const record = await loadResellerRecord(db, d.resellerId, d.recordId);
      if (
        !resellerManagerRoles.includes(a.role) &&
        record.kind !== "delivery" &&
        record.kind !== "return"
      )
        throw new ShopError("Permission denied", 403, "forbidden");
      const [result] = await attachResellerEvidence(
        db,
        a,
        d.resellerId,
        d.recordId,
        [d.documentId],
        evidenceKinds[record.kind],
      );
      return { target: result.id, result };
    },
  );
}

export async function removeResellerDocument(
  a: Actor,
  input: unknown,
): Promise<ResellerDocument> {
  requireRole(a, resellerManagerRoles);
  const d = removeResellerDocumentSchema.parse(input);
  const { rows } = await pool.query<{ resellerId: string | null }>(
    'SELECT reseller_id AS "resellerId" FROM shop.reseller_documents WHERE id=$1',
    [d.documentId],
  );
  const resellerId = rows[0]?.resellerId ?? null;
  return resellerWrite(
    a,
    "reseller-document-remove",
    resellerId,
    d,
    async (db) => {
      const { rows } = await db.query<DocumentRow>(
        `SELECT ${resellerDocumentColumns} FROM shop.reseller_documents WHERE id=$1 FOR UPDATE`,
        [d.documentId],
      );
      const doc = rows[0] ?? notFound("Document");
      if (doc.resellerId !== resellerId)
        conflict("The document was just attached. Retry the removal");
      if (doc.removedAt) conflict("This document was already removed");
      const {
        rows: [result],
      } = await db.query<DocumentRow>(
        `UPDATE shop.reseller_documents SET removed_at=clock_timestamp(),removed_by=$2,removal_reason=$3
       WHERE id=$1 RETURNING ${resellerDocumentColumns}`,
        [d.documentId, a.id, d.reason],
      );
      return { target: d.documentId, result: documentMetadata(result) };
    },
    resellerId ? undefined : `reseller-document:${d.documentId}`,
  );
}

/** Private bytes for authenticated downloads and transcription. */
export async function readResellerDocument(
  a: Actor,
  input: unknown,
  db: Pick<PoolClient, "query"> = pool,
  lock = false,
): Promise<ResellerDocumentFile> {
  requireRole(a, resellerOperationsRoles);
  const id = resellerIdSchema.parse(input);
  const { rows } = await db.query<
    DocumentRow & { content: Buffer; reading: unknown }
  >(
    `SELECT ${resellerDocumentColumns},content,reading FROM shop.reseller_documents
     WHERE id=$1 AND removed_at IS NULL
       AND (reseller_id IS NOT NULL OR uploader=$2 OR $3::boolean) ${lock ? "FOR UPDATE" : ""}`,
    [id, a.id, resellerManagerRoles.includes(a.role)],
  );
  if (!rows[0]) notFound("Document");
  const { content, reading, ...row } = rows[0];
  return { content, reading, document: documentMetadata(row) };
}

export async function loadResellerDocuments(
  db: PoolClient,
  resellerId: string,
  recordId?: string,
) {
  const { rows } = await db.query<DocumentRow>(
    `SELECT ${resellerDocumentColumns} FROM shop.reseller_documents
     WHERE reseller_id=$1 AND record_id IS NOT NULL AND ($2::uuid IS NULL OR record_id=$2)
     ORDER BY uploaded_at,id`,
    [resellerId, recordId ?? null],
  );
  return rows.map(documentMetadata);
}
