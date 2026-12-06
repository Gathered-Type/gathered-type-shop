import brand from "@/server/installation.json";
import { compareStockProductIds } from "./stock-lock-order";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Actor, Role } from "@/domain/types";
import { businessDay } from "@/domain/analytics";
import type {
  ResellerRecordKind,
  ResellerRecordReceipt,
  ResellerTerms,
} from "@/domain/resellers";
import { ShopError } from "./auth";
import { audit, hash } from "./commerce";
import { transaction } from "./db";

export const resellerManagerRoles: Role[] = ["admin", "manager"];
export const resellerOperationsRoles: Role[] = [
  ...resellerManagerRoles,
  "cashier",
  "fulfillment",
];
export const resellerReadRoles: Role[] = [...resellerOperationsRoles, "reader"];

export function conflict(message: string): never {
  throw new ShopError(message, 409);
}
export function notFound(record: string): never {
  throw new ShopError(`${record} not found`, 404);
}
export function pastOrToday(...dates: string[]) {
  const today = businessDay();
  if (dates.some((date) => date > today))
    throw new ShopError(
      `Choose today or an earlier${brand.site.copy.businessCity ? ` ${brand.site.copy.businessCity}` : ""} date`,
    );
}

export async function advisoryLock(db: PoolClient, key: string) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
}

export function resellerWrite<T>(
  a: Actor,
  action: string,
  scope: string | null,
  request: { key: string },
  apply: (db: PoolClient) => Promise<{ target: string; result: T }>,
  lock = `reseller:${scope}`,
): Promise<T> {
  const digest = hash({ action, input: request, actor: a.id });
  return transaction(async (db) => {
    await advisoryLock(db, lock);
    await advisoryLock(db, `reseller-request:${request.key}`);
    const { rows } = await db.query<{ digest: string; result: T }>(
      "SELECT digest,result FROM shop.reseller_requests WHERE id=$1",
      [request.key],
    );
    if (rows[0]) {
      if (rows[0].digest !== digest)
        conflict("Reseller request ID already used with different details");
      return rows[0].result;
    }
    const { target, result } = await apply(db);
    await audit(db, a, action, target, { input: request, result });
    await db.query(
      "INSERT INTO shop.reseller_requests(id,reseller_id,digest,result) VALUES($1,$2,$3,$4)",
      [request.key, scope, digest, JSON.stringify(result)],
    );
    return result;
  });
}

export const resellerTermsColumns = `id,name_en AS "nameEn",name_km AS "nameKm",
  contact_person AS "contactPerson", phone, email, address, discount_bps AS "discountBps",
  tax_mode AS "taxMode", reporting_days AS "reportingDays", payment_notes AS "paymentNotes",
  notes, version, archived`;

export async function loadReseller(db: Pick<PoolClient, "query">, id: string) {
  const { rows } = await db.query<ResellerTerms>(
    `SELECT ${resellerTermsColumns} FROM shop.resellers WHERE id=$1`,
    [id],
  );
  return rows[0] ?? notFound("Reseller");
}

const references: Record<ResellerRecordKind, [string, string]> = {
  delivery: ["CDN", "reseller_delivery_ref"],
  report: ["CSR", "reseller_report_ref"],
  payment: ["CPY", "reseller_payment_ref"],
  return: ["CRT", "reseller_return_ref"],
  adjustment: ["CAD", "reseller_adjustment_ref"],
};

export async function insertResellerRecord(
  db: PoolClient,
  a: Actor,
  resellerId: string,
  kind: ResellerRecordKind,
  date: string,
  notes: string,
  id: string = randomUUID(),
): Promise<ResellerRecordReceipt> {
  const [prefix, sequence] = references[kind];
  const {
    rows: [sequenceRow],
  } = await db.query<{ number: string }>(
    "SELECT nextval($1::regclass)::text AS number",
    [`shop.${sequence}`],
  );
  const reference = `${prefix}-${sequenceRow.number.padStart(6, "0")}`;
  await db.query(
    `INSERT INTO shop.reseller_records(id,reseller_id,kind,reference,effective_on,notes,actor)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [id, resellerId, kind, reference, date, notes, a.id],
  );
  return { id, resellerId, reference };
}

export async function loadResellerRecord(
  db: PoolClient,
  resellerId: string,
  id: string,
  kind?: ResellerRecordKind,
) {
  const { rows } = await db.query<{
    id: string;
    resellerId: string;
    reference: string;
    kind: ResellerRecordKind;
    voidedAt: Date | null;
  }>(
    `SELECT id,reseller_id AS "resellerId",reference,kind,voided_at AS "voidedAt"
     FROM shop.reseller_records WHERE reseller_id=$1 AND id=$2 AND ($3::text IS NULL OR kind=$3)`,
    [resellerId, id, kind ?? null],
  );
  const record = rows[0] ?? notFound("Consignment record");
  if (record.voidedAt) conflict("This consignment record is already voided");
  return record;
}

export function recordReceipt(
  record: ResellerRecordReceipt,
): ResellerRecordReceipt {
  return {
    id: record.id,
    resellerId: record.resellerId,
    reference: record.reference,
  };
}

export function sortedProductIds(ids: Iterable<string>) {
  return [...new Set(ids)].sort(compareStockProductIds);
}

export async function lockResellerProducts(
  db: PoolClient,
  ids: Iterable<string>,
) {
  for (const id of sortedProductIds(ids)) await advisoryLock(db, `book:${id}`);
}

export function snapshot<T>(read: (db: PoolClient) => Promise<T>) {
  return transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    return read(db);
  });
}
