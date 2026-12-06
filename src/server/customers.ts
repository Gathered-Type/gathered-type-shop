import {
  customerSortFields,
  listSortSchema,
  listOrderBy,
} from "@/domain/list-sorting";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Actor, Customer, Locale } from "@/domain/types";
import {
  customerProfileSchema,
  contactIdentity,
  normalizedPhone,
  type CustomerProfileData,
} from "@/domain/customers";
import { ShopError, requireRole } from "./auth";
import { pool, transaction } from "./db";
import { publicExternalPayment } from "@/domain/payment-options";
const keyOf = (data: { name?: string; phone?: string; email?: string }) => {
  const key = contactIdentity(data);
  return key ? createHash("sha256").update(key).digest("hex") : null;
};
const readRoles = ["admin", "manager", "fulfillment"] as const;
function exactNumber(value: unknown) {
  const n = Number(value || 0);
  if (!Number.isSafeInteger(n))
    throw new ShopError("Customer totals exceed the display limit");
  return n;
}
const statsSql = `count(o.id)::int AS "orderCount", COALESCE(sum(GREATEST(0,(o.quote->>'total')::bigint-o.refunded)) FILTER (WHERE o.payment IN ('confirmed','partially-refunded','refunded') AND NOT o.reporting_excluded),0)::text AS "paidTotal", max(o.created_at) AS "lastOrderAt"`;
function profile(row: any) {
  return {
    ...row,
    orderCount: exactNumber(row.orderCount),
    paidTotal: exactNumber(row.paidTotal),
  };
}
export async function listCustomers(
  a: Actor,
  query = "",
  offset = 0,
  archived = false,
  sort = "activity:desc",
) {
  requireRole(a, [...readRoles]);
  const ordering = listOrderBy(
    listSortSchema(customerSortFields, "activity:desc").parse(sort),
    {
      activity:
        "GREATEST(c.updated_at,COALESCE(max(o.created_at),c.updated_at))",
      name: "lower(c.data->>'name')",
      contact: "lower(COALESCE(NULLIF(c.data->>'phone',''),c.data->>'email'))",
      created: "c.created_at",
      orders: "count(o.id)",
      paid: "COALESCE(sum(GREATEST(0,(o.quote->>'total')::bigint-o.refunded)) FILTER (WHERE o.payment IN ('confirmed','partially-refunded','refunded') AND NOT o.reporting_excluded),0)",
    },
    "c.id",
  );
  const q = "%" + query.replace(/[\\%_]/g, "\\$&") + "%";
  const where = `c.archived=$1 AND ($2='%%' OR concat_ws(' ',c.data->>'name',c.data->>'phone',c.data->>'email',c.data->>'organization') ILIKE $2 OR ($3<>'' AND c.phone_key LIKE '%'||$3||'%'))`;
  const [rows, total] = await Promise.all([
    pool.query(
      `SELECT c.*,${statsSql} FROM shop.customers c LEFT JOIN shop.orders o ON o.customer_id=c.id WHERE ${where} GROUP BY c.id ORDER BY ${ordering} LIMIT 30 OFFSET $4`,
      [archived, q, normalizedPhone(query), offset],
    ),
    pool.query(
      `SELECT count(*)::int AS total FROM shop.customers c WHERE ${where}`,
      [archived, q, normalizedPhone(query)],
    ),
  ]);
  return { customers: rows.rows.map(profile), total: total.rows[0].total };
}
export async function customerDetail(a: Actor, id: string, offset = 0) {
  requireRole(a, [...readRoles]);
  const row = await pool.query(
    `SELECT c.*,${statsSql} FROM shop.customers c LEFT JOIN shop.orders o ON o.customer_id=c.id WHERE c.id=$1 GROUP BY c.id`,
    [id],
  );
  if (!row.rowCount) throw new ShopError("Customer not found", 404);
  const orders = await pool.query(
    `SELECT id,reference,channel,locale,customer,quote,payment,fulfillment,state,method,external_payment,created_at,exception,refunded,refunded_tax,returned,cash,reporting_excluded,(sponsorship - 'snapshot' - 'items' - 'reviewHash' - 'reviewedBy') AS sponsorship FROM shop.orders WHERE customer_id=$1 ORDER BY created_at DESC,id LIMIT 26 OFFSET $2`,
    [id, offset],
  );
  return {
    customer: profile(row.rows[0]),
    orders: orders.rows.slice(0, 25).map((o) => ({
      ...o,
      external_payment: ["admin", "manager"].includes(a.role)
        ? o.external_payment
        : publicExternalPayment(o.external_payment),
    })),
    hasMore: orders.rows.length > 25,
  };
}
export async function lookupCustomers(a: Actor, query: string) {
  requireRole(a, ["admin", "manager", "cashier"]);
  if (query.trim().length < 2) return { customers: [] };
  const q = "%" + query.trim().replace(/[\\%_]/g, "\\$&") + "%";
  const rows = await pool.query(
    `SELECT id,data->>'name' AS name,data->>'phone' AS phone,data->>'email' AS email,data->>'organization' AS organization FROM shop.customers WHERE NOT archived AND (concat_ws(' ',data->>'name',data->>'phone',data->>'email',data->>'organization') ILIKE $1 OR ($2<>'' AND phone_key LIKE '%'||$2||'%')) ORDER BY data->>'name',id LIMIT 10`,
    [q, normalizedPhone(query)],
  );
  return { customers: rows.rows };
}
export async function saveCustomer(
  a: Actor,
  input: {
    id: string;
    version: number;
    data: CustomerProfileData;
    archived: boolean;
  },
) {
  requireRole(a, ["admin", "manager"]);
  const data = customerProfileSchema.parse({
    ...input.data,
    email: input.data.email.trim().toLowerCase(),
  });
  const match = keyOf(data);
  try {
    return await transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        "customer:" + input.id,
      ]);
      const old = (
        await db.query("SELECT * FROM shop.customers WHERE id=$1 FOR UPDATE", [
          input.id,
        ])
      ).rows[0];
      if (old) {
        if (
          isDeepStrictEqual(old.data, data) &&
          old.archived === input.archived
        )
          return { customer: old };
        if (old.version !== input.version)
          throw new ShopError(
            "Customer changed. Reload the profile before saving.",
            409,
          );
        await db.query(
          "UPDATE shop.customers SET data=$2,match_key=$3,archived=$4,version=version+1,updated_at=now(),phone_key=$5 WHERE id=$1",
          [
            input.id,
            JSON.stringify(data),
            match,
            input.archived,
            normalizedPhone(data.phone),
          ],
        );
      } else {
        if (input.version !== 0) throw new ShopError("Customer not found", 404);
        await db.query(
          "INSERT INTO shop.customers(id,data,match_key,archived,phone_key) VALUES($1,$2,$3,$4,$5)",
          [
            input.id,
            JSON.stringify(data),
            match,
            input.archived,
            normalizedPhone(data.phone),
          ],
        );
      }
      await db.query(
        "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
        [
          randomUUID(),
          a.id,
          old ? "customer-update" : "customer-create",
          input.id,
          JSON.stringify({ archived: input.archived }),
        ],
      );
      return {
        customer: (
          await db.query("SELECT * FROM shop.customers WHERE id=$1", [input.id])
        ).rows[0],
      };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      throw new ShopError(
        "An active customer with this exact name and contact details already exists. Search the directory first.",
        409,
      );
    throw e;
  }
}
// Called inside the order's transaction; does not edit saved order snapshots or
// overwrite staff-curated profiles. Missing/stale offline IDs fall back safely.
export async function resolveOrderCustomer(
  db: PoolClient,
  customer: Customer,
  locale: Locale,
  selectedId?: string,
) {
  if (selectedId) {
    const selected = await db.query(
      "SELECT id FROM shop.customers WHERE id=$1",
      [selectedId],
    );
    if (selected.rowCount) return selectedId;
  }
  const text = (value: unknown, max: number) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";
  const email = text(customer?.email, 254).toLowerCase();
  const data = customerProfileSchema.parse({
    name: text(customer?.name, 200) || "Guest",
    phone: text(customer?.phone, 50),
    email: zEmail(email),
    organization: text(customer?.organization, 300),
    address: text(customer?.address, 2000),
    city: text(customer?.city, 300),
    locale,
  });
  const key = keyOf(data);
  if (!key) return null;
  const row = await db.query(
    `INSERT INTO shop.customers(id,data,match_key,phone_key) VALUES($1,$2,$3,$4) ON CONFLICT(match_key) WHERE NOT archived AND match_key IS NOT NULL DO UPDATE SET match_key=EXCLUDED.match_key RETURNING id`,
    [randomUUID(), JSON.stringify(data), key, normalizedPhone(data.phone)],
  );
  return row.rows[0].id as string;
}
function zEmail(value: string) {
  return customerProfileSchema.shape.email.safeParse(value).success
    ? value
    : "";
}
