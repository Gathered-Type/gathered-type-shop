import brand from "@/server/installation.json";
import {
  listOrderBy,
  listSortSchema,
  orderSortFields,
} from "@/domain/list-sorting";
import { z } from "zod";
import { pool } from "./db";
import { requireRole, ShopError } from "./auth";
import { publicSponsorship } from "./commerce";
import { sponsorshipNotes } from "./sponsorship-notes";
import { csv } from "@/domain/operations";
import type { Actor } from "@/domain/types";
import { publicExternalPayment } from "@/domain/payment-options";
import { availableFulfillmentUndo } from "./fulfillment-undo";
import { staffTaskQueues } from "@/domain/staff-dashboard";
import { quoteTaxMode } from "@/domain/tax";

// Counts and list membership share predicates: no date window or page limit can
// hide unfinished work. Exceptional/refunded/unaccepted orders need separate review.
const actionable =
  "state='placed' AND legacy IS NULL AND exception IS NULL AND (sponsorship IS NULL OR sponsorship->>'status'='accepted')";
export const staffTaskPredicates = {
  process: `${actionable} AND payment IN ('confirmed','unpaid','pending') AND fulfillment IN ('unfulfilled','preparing','ready')`,
  ship: `${actionable} AND payment='confirmed' AND quote->>'method'='delivery' AND fulfillment IN ('unfulfilled','preparing')`,
  pickup: `${actionable} AND payment='confirmed' AND quote->>'method'='pickup' AND fulfillment IN ('unfulfilled','preparing','ready')`,
  unpaidPickup: `${actionable} AND payment IN ('unpaid','pending') AND quote->>'method'='pickup' AND fulfillment IN ('unfulfilled','preparing','ready')`,
  payment: `${actionable} AND payment IN ('unpaid','pending') AND fulfillment IN ('unfulfilled','preparing','ready')`,
  delivery: `${actionable} AND payment='confirmed' AND quote->>'method'='delivery' AND fulfillment='dispatched'`,
  exceptions:
    "legacy IS NULL AND (exception IS NOT NULL OR (state='placed' AND payment IN ('partially-refunded','refunded') AND fulfillment NOT IN ('collected','delivered')))",
};

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const date = new Date(s + "T00:00:00Z");
    return (
      Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s
    );
  }, "Enter a valid date");
export const orderFilters = z
  .object({
    sort: listSortSchema(orderSortFields, "date:desc"),
    q: z.string().max(200).default(""),
    queue: z.enum(staffTaskQueues).optional(),
    from: day.optional(),
    to: day.optional(),
    channel: z.enum(["all", "web", "pos"]).default("all"),
    locale: z.enum(["all", "en", "km"]).default("all"),
    payment: z
      .enum([
        "all",
        "unpaid",
        "pending",
        "confirmed",
        "partially-refunded",
        "refunded",
      ])
      .default("all"),
    fulfillment: z
      .enum([
        "all",
        "unfulfilled",
        "preparing",
        "ready",
        "dispatched",
        "collected",
        "delivered",
      ])
      .default("all"),
    method: z.enum(["all", "pickup", "delivery"]).default("all"),
    scope: z
      .enum(["all", "current", "historical", "cancelled", "exceptions"])
      .default("all"),
    offset: z.coerce.number().int().min(0).max(100_000_000).default(0),
  })
  .refine(
    (d) => !d.from || !d.to || d.from <= d.to,
    "From must be on or before To",
  );

type CounterScope = { counter?: boolean; orderId?: string };
function cashierScope(counter: boolean) {
  return counter
    ? `(channel='pos' OR (${actionable} AND payment IN ('confirmed','unpaid','pending')))`
    : "channel='pos'";
}
function where(a: Actor, filters: unknown, scope: CounterScope = {}) {
  const f = orderFilters.parse(filters);
  if (a.role === "reader" && f.sort.startsWith("customer:"))
    throw new ShopError("Customer sorting needs operational access", 403);
  const values: unknown[] = [];
  const clauses = ["NOT reporting_excluded"];
  const add = (sql: string, ...parameters: unknown[]) => {
    const first = values.length + 1;
    values.push(...parameters);
    let index = first;
    clauses.push(sql.replaceAll("?", () => "$" + index++));
  };
  if (a.role === "cashier") clauses.push(cashierScope(!!scope.counter));
  if (scope.counter) clauses.push("legacy IS NULL AND state='placed'");
  if (scope.orderId) add("id=?", scope.orderId);
  if (f.queue) clauses.push(`(${staffTaskPredicates[f.queue]})`);
  if (f.q)
    add(
      ["admin", "manager", "fulfillment"].includes(a.role) || scope.counter
        ? `strpos(lower(concat_ws(' ',reference,customer->>'name',customer->>'phone',${scope.counter ? "" : "customer->>'email',"}customer->>'organization')),lower(?))>0`
        : "strpos(lower(reference),lower(?))>0",
      f.q,
    );
  if (f.from)
    add(
      "created_at >= (?::date::timestamp AT TIME ZONE ?::text)",
      f.from,
      brand.operations.timeZone,
    );
  if (f.to)
    add(
      "created_at < ((?::date+1)::timestamp AT TIME ZONE ?::text)",
      f.to,
      brand.operations.timeZone,
    );
  if (f.channel !== "all") add("channel=?", f.channel);
  if (f.locale !== "all") add("locale=?", f.locale);
  if (f.payment !== "all") add("payment=?", f.payment);
  if (f.fulfillment !== "all") add("fulfillment=?", f.fulfillment);
  if (f.method !== "all") add("quote->>'method'=?", f.method);
  if (f.scope === "current") clauses.push("legacy IS NULL AND state='placed'");
  if (f.scope === "historical") clauses.push("legacy IS NOT NULL");
  if (f.scope === "cancelled") clauses.push("state='cancelled'");
  if (f.scope === "exceptions") clauses.push("exception IS NOT NULL");
  return { sql: clauses.join(" AND "), values, f };
}

export async function staffOrders(
  a: Actor,
  filters: unknown = {},
  scope: CounterScope = {},
) {
  if (scope.counter) requireRole(a, ["admin", "manager", "cashier"]);
  const { sql, values, f } = where(a, filters, scope);
  const [rows, summary, queues, sponsorship, tenders, methods] =
    await Promise.all([
      pool.query(
        `SELECT *,xmin::text AS row_version,legacy IS NOT NULL AS historical FROM shop.orders WHERE ${sql} ORDER BY ${orderOrdering(f.sort)} LIMIT 50 OFFSET $${values.length + 1}`,
        [...values, f.offset],
      ),
      pool.query(
        `SELECT count(*)::int AS count,
      COALESCE(sum((quote->>'total')::bigint-refunded) FILTER(WHERE payment IN ('confirmed','partially-refunded','refunded')),0)::text AS net,
      COALESCE(sum((quote->>'tax')::bigint-refunded_tax) FILTER(WHERE payment IN ('confirmed','partially-refunded','refunded')),0)::text AS tax,
      count(*) FILTER(WHERE exception IS NOT NULL)::int AS exceptions
      FROM shop.orders WHERE ${sql}`,
        values,
      ),
      pool.query(`SELECT
      count(*) FILTER(WHERE state='placed' AND payment='confirmed' AND fulfillment='unfulfilled')::int AS prepare,
      count(*) FILTER(WHERE state='placed' AND fulfillment='preparing')::int AS preparing,
      count(*) FILTER(WHERE state='placed' AND payment='unpaid')::int AS unpaid,
      count(*) FILTER(WHERE state='placed' AND fulfillment='ready')::int AS ready,
      count(*) FILTER(WHERE state='placed' AND fulfillment='dispatched')::int AS dispatched,
      count(*) FILTER(WHERE exception IS NOT NULL)::int AS exceptions
      ${Object.entries(staffTaskPredicates)
        .map(
          ([name, predicate]) =>
            `,count(*) FILTER(WHERE ${predicate})::int AS task_${name}`,
        )
        .join(" ")}
      FROM shop.orders WHERE NOT reporting_excluded AND legacy IS NULL ${a.role === "cashier" ? `AND ${cashierScope(!!scope.counter)}` : ""}`),
      ["admin", "manager"].includes(a.role) && !scope.counter
        ? pool.query(
            "SELECT * FROM shop.orders WHERE NOT reporting_excluded AND legacy IS NULL AND state<>'cancelled' AND sponsorship->>'status' IN ('pending','offered','expired') ORDER BY created_at",
          )
        : Promise.resolve({ rows: [] }),
      pool.query(
        `WITH selected AS (SELECT id,cash FROM shop.orders WHERE ${sql} AND payment IN ('confirmed','partially-refunded','refunded')),
      cash_flows AS (
        SELECT cash,1 AS sign FROM selected WHERE cash IS NOT NULL
        UNION ALL
        SELECT COALESCE(r.cash,jsonb_build_object('tenders',jsonb_build_array(jsonb_build_object('currency','USD','amount',r.amount)),'change','[]'::jsonb)),-1 FROM shop.refunds r JOIN selected s ON s.id=r.order_id WHERE r.method NOT IN ('payway','stripe','paypal','external')
      ) SELECT t->>'currency' AS currency,sum((t->>'amount')::bigint * flow.sign * item.sign)::text AS amount FROM cash_flows flow CROSS JOIN LATERAL (
        SELECT value AS t,1 AS sign FROM jsonb_array_elements(cash->'tenders') UNION ALL SELECT value AS t,-1 AS sign FROM jsonb_array_elements(cash->'change')
      ) item GROUP BY 1`,
        values,
      ),
      pool.query(
        `SELECT method,external_payment->>'methodId' AS external_id,external_payment->>'label' AS label,count(*)::int AS count,COALESCE(sum((quote->>'total')::bigint-refunded),0)::text AS net FROM shop.orders WHERE ${sql} AND payment IN ('confirmed','partially-refunded','refunded') GROUP BY method,external_payment->>'methodId',external_payment->>'label' ORDER BY method,label`,
        values,
      ),
    ]);
  const privateNotes =
    ["admin", "manager"].includes(a.role) && !scope.counter
      ? await sponsorshipNotes(
          a,
          [...rows.rows, ...sponsorship.rows]
            .filter((o) => o.sponsorship)
            .map((o) => o.id),
        )
      : {};
  const transitions =
    a.role !== "reader" && rows.rows.length
      ? (
          await pool.query(
            "SELECT * FROM shop.audit WHERE target=ANY($1::text[]) AND action='fulfillment' AND detail ? 'undoSignature' AND created_at>now()-interval '1 hour'",
            [rows.rows.map((o) => o.id)],
          )
        ).rows
      : [];
  const project = (o: any) => {
    // Never put private order tokens, request hashes or sponsorship snapshots on staff lists.
    const {
      token_hash,
      request_hash,
      idempotency_key,
      legacy,
      row_version,
      ...rest
    } = o;
    if (scope.counter) {
      return {
        id: o.id,
        reference: o.reference,
        channel: o.channel,
        locale: o.locale,
        state: o.state,
        payment: o.payment,
        fulfillment: o.fulfillment,
        method: o.method,
        quote: o.quote,
        exception: o.exception,
        created_at: o.created_at,
        refunded: o.refunded,
        returned: o.returned,
        customer: Object.fromEntries(
          ["name", "phone", "organization", "address", "city", "notes"]
            .filter((k) => o.customer?.[k] !== undefined)
            .map((k) => [k, o.customer[k]]),
        ),
        sponsorship: o.sponsorship ? { status: o.sponsorship.status } : null,
        historical: false,
        fulfillmentUndo:
          transitions
            .filter((e) => e.target === o.id)
            .map((e) => availableFulfillmentUndo(a, o, e))
            .find(Boolean) || null,
      };
    }
    const contacts = ["admin", "manager", "fulfillment"].includes(a.role);
    if (!["admin", "manager"].includes(a.role))
      rest.external_payment = publicExternalPayment(rest.external_payment);
    if (!contacts) {
      delete rest.customer;
      delete rest.customer_id;
    }
    return {
      ...rest,
      fulfillmentUndo:
        transitions
          .filter((e) => e.target === o.id)
          .map((e) => availableFulfillmentUndo(a, o, e))
          .find(Boolean) || null,
      historical: o.historical ?? !!legacy,
      sponsorship:
        contacts && o.sponsorship ? publicSponsorship(o.sponsorship) : null,
      ...(["admin", "manager"].includes(a.role) && o.sponsorship
        ? { staffNotes: privateNotes[o.id] || [] }
        : {}),
    };
  };
  return {
    orders: rows.rows.map(project),
    orderSummary: {
      ...summary.rows[0],
      net: Number(summary.rows[0].net),
      tax: Number(summary.rows[0].tax),
    },
    orderQueues: queues.rows[0],
    taskCounts: Object.fromEntries(
      staffTaskQueues.map((name) => [
        name,
        queues.rows[0][`task_${name.toLowerCase()}`],
      ]),
    ),
    sponsorshipOrders: sponsorship.rows.map(project),
    orderOffset: f.offset,
    tenderTotals: Object.fromEntries(
      ["USD", "KHR"].map((currency) => [
        currency,
        Number(tenders.rows.find((r) => r.currency === currency)?.amount || 0),
      ]),
    ),
    paymentTotals: methods.rows.map((r) => ({
      count: r.count,
      ...(r.method === "external"
        ? { label: r.label || "External payment" }
        : {}),
      method:
        r.method === "external"
          ? `external:${r.external_id}:${r.label}`
          : r.method,
      net: Number(r.net),
    })),
  };
}

export async function cashSessionDetails(a: Actor) {
  const manager = ["admin", "manager"].includes(a.role);
  const { rows: sessions } = await pool.query(
    "SELECT * FROM shop.cash_sessions WHERE staff_id=$1 OR $2 ORDER BY (closed_at IS NULL) DESC,created_at DESC LIMIT 50",
    [a.id, manager],
  );
  if (!sessions.length) return [];
  const ids = sessions.map((s) => s.id);
  const [flows, moves] = await Promise.all([
    pool.query(
      `SELECT cash->>'sessionId' AS session_id,t->>'currency' AS currency,sum((t->>'amount')::bigint*sign)::text AS amount
      FROM shop.orders CROSS JOIN LATERAL (
        SELECT value AS t,1 AS sign FROM jsonb_array_elements(cash->'tenders')
        UNION ALL SELECT value AS t,-1 AS sign FROM jsonb_array_elements(cash->'change')
      ) flow WHERE cash->>'sessionId'=ANY($1::text[]) GROUP BY 1,2`,
      [ids],
    ),
    pool.query(
      "SELECT * FROM shop.cash_movements WHERE session_id=ANY($1::uuid[]) ORDER BY created_at,id",
      [ids],
    ),
  ]);
  return sessions.map((s) => {
    const movements = moves.rows.filter((m) => m.session_id === s.id);
    const expected = { ...s.opening };
    for (const flow of flows.rows.filter((r) => r.session_id === s.id))
      expected[flow.currency] += Number(flow.amount);
    for (const movement of movements)
      expected[movement.currency] += movement.amount;
    return {
      ...s,
      expected,
      movements: manager ? movements : [],
      lateDifference: s.closed_at
        ? {
            USD: expected.USD - s.closing.expected.USD,
            KHR: expected.KHR - s.closing.expected.KHR,
          }
        : null,
    };
  });
}

export async function stockMovements(
  a: Actor,
  productId: string,
  before?: string,
) {
  requireRole(a, ["admin", "manager", "fulfillment", "reader"]);
  const cursor = before
    ? z
        .object({ at: z.iso.datetime({ offset: true }), id: z.uuid() })
        .parse(JSON.parse(before))
    : null;
  // Older reversals copied private Book Share explanations into the stock ledger.
  // Keep stock history generic outside manager access, including other staff's entries.
  const reason = ["admin", "manager"].includes(a.role)
    ? "reason"
    : "CASE WHEN operation_id LIKE 'book-share-reversal:%' THEN 'Book Share reversal' ELSE reason END AS reason";
  const { rows } = await pool.query(
    `SELECT id,product_id,quantity,${reason},operation_id,actor,created_at,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM shop.movements WHERE product_id=$1 ${cursor ? "AND (created_at,id)<($2::timestamptz,$3::uuid)" : ""} ORDER BY created_at DESC,id DESC LIMIT 51`,
    cursor ? [productId, cursor.at, cursor.id] : [productId],
  );
  const movements = rows.slice(0, 50);
  const last = movements.at(-1);
  return {
    movements,
    next:
      rows.length > 50
        ? JSON.stringify({ at: last.cursor_at, id: last.id })
        : null,
  };
}

export async function salesExport(a: Actor, filters: unknown) {
  requireRole(a, ["admin", "manager", "reader"]);
  const { sql, values, f } = where(a, filters);
  const { rows } = await pool.query(
    `SELECT reference,created_at,channel,locale,payment,fulfillment,method,external_payment,quote,refunded,refunded_tax,legacy IS NOT NULL AS historical FROM shop.orders WHERE ${sql} ORDER BY ${orderOrdering(f.sort)}`,
    values,
  );
  return csv([
    [
      "reference",
      "created_at",
      "channel",
      "locale",
      "payment",
      "fulfillment",
      "method",
      "total_usd_cents",
      "tax_usd_cents",
      "refunded_usd_cents",
      "refunded_tax_usd_cents",
      "net_paid_usd_cents",
      "historical",
      "external_payment_option",
      "tax_treatment",
      "total_before_tax_usd_cents",
      "net_paid_before_tax_usd_cents",
    ],
    ...rows.map((o) => {
      const paid = ["confirmed", "partially-refunded", "refunded"].includes(
        o.payment,
      );
      return [
        o.reference,
        o.created_at.toISOString(),
        o.channel,
        o.locale,
        o.payment,
        o.fulfillment,
        o.method,
        o.quote.total,
        o.quote.tax,
        o.refunded,
        o.refunded_tax,
        paid ? o.quote.total - o.refunded : 0,
        o.historical,
        o.external_payment?.label || "",
        // How the order was taxed: included, added or none.
        quoteTaxMode(o.quote),
        o.quote.total - o.quote.tax,
        paid ? o.quote.total - o.refunded - (o.quote.tax - o.refunded_tax) : 0,
      ];
    }),
  ]);
}

function orderOrdering(sort: string) {
  return listOrderBy(
    sort,
    {
      date: "created_at",
      reference: "reference",
      customer: "lower(customer->>'name')",
      total: "(quote->>'total')::bigint",
    },
    "id DESC",
  );
}
