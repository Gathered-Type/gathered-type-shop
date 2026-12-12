import brand from "@/server/installation.json";
import { pool, transaction } from "./db";
import { actor, requireRole, ShopError } from "./auth";
import { audit } from "./commerce";
import { installedBookResources } from "./book-resources";
import { resourceUrl } from "@/domain/book-resources";
import {
  analyticsEventSchema,
  analyticsFiltersSchema,
  defaultAnalyticsFilters,
  daysBetween,
  exactMetric,
  shiftDay,
  monthRanges,
  monthlyTotals,
  monthlyKeys,
  handoverKinds,
  type AnalyticsBookActivity,
  type AnalyticsHandover,
  type AnalyticsReport,
  type AnalyticsMetrics,
} from "@/domain/analytics";
import { z } from "zod";
import type { Actor, Product } from "@/domain/types";

export async function analyticsSettings() {
  const r = (
    await pool.query("SELECT * FROM shop.analytics_settings WHERE id=true")
  ).rows[0];
  return {
    enabled: r.enabled,
    version: r.version,
    startedAt: r.started_at.toISOString(),
    retentionDays: null,
  };
}
export async function ignoredAnalytics(headers: Headers): Promise<boolean> {
  if (
    headers.get("dnt") === "1" ||
    headers.get("sec-gpc") === "1" ||
    /bot|crawl|spider|headless|preview|facebookexternalhit/i.test(
      headers.get("user-agent") || "",
    )
  )
    return true;
  if (headers.get("cookie")?.includes("payload-token=")) {
    try {
      await actor(headers);
      return true;
    } catch (e) {
      if (!(e instanceof ShopError && e.status === 401)) throw e;
    }
  }
  return false;
}
export async function collectAnalytics(
  input: unknown,
  headers = new Headers(),
) {
  const { events } = z
    .object({ events: z.array(analyticsEventSchema).min(1).max(25) })
    .strict()
    .parse(input);
  if (await ignoredAnalytics(headers)) return { accepted: [], ignored: true };
  return transaction(async (db) => {
    const config = (
      await db.query(
        "SELECT enabled FROM shop.analytics_settings WHERE id=true FOR SHARE",
      )
    ).rows[0];
    if (!config.enabled) return { accepted: [], ignored: true };
    // Abuse limits use random visit IDs and a global bucket, never IP addresses.
    for (const key of [
      "analytics:global",
      ...new Set(events.map((e) => "analytics:visit:" + e.visitId)),
    ].sort()) {
      const r = await db.query(
        "INSERT INTO shop.rate_limits(key,count,until) VALUES($1,$2,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET count=CASE WHEN shop.rate_limits.until<now() THEN $2 ELSE shop.rate_limits.count+$2 END,until=CASE WHEN shop.rate_limits.until<now() THEN now()+interval '1 minute' ELSE shop.rate_limits.until END RETURNING count",
        [key, events.length],
      );
      if (r.rows[0].count > (key === "analytics:global" ? 5000 : 300))
        throw new ShopError("Analytics collection is busy", 429);
    }
    const ids = [
      ...new Set(events.flatMap((e) => (e.productId ? [e.productId] : []))),
    ];
    const products = ids.length
      ? (
          await db.query(
            "SELECT id,data FROM shop.products WHERE id=ANY($1::text[])",
            [ids],
          )
        ).rows
      : [];
    const accepted: string[] = [];
    for (const event of [...events].sort(
      (a, b) => a.visitId.localeCompare(b.visitId) || a.id.localeCompare(b.id),
    )) {
      const p = products.find((p) => p.id === event.productId)?.data as
        | Product
        | undefined;
      if (event.productId && (!p?.active || !p.visible.includes(event.locale)))
        continue;
      if (
        (event.page === "product" ||
          event.kind === "selection_add" ||
          event.kind === "download") &&
        !p
      )
        continue;
      if (event.kind === "checkout_start" && event.page !== "checkout")
        continue;
      const resource =
        event.kind === "download" && p
          ? installedBookResources(p).find(
              (r) =>
                r.id === event.resourceId &&
                r.shops.includes(event.locale) &&
                resourceUrl(r.url),
            )
          : undefined;
      if (event.kind === "download" && !resource) continue;
      await db.query(
        "INSERT INTO shop.analytics_visits(id,locale,source,device) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        [event.visitId, event.locale, event.source, event.device],
      );
      const visit = (
        await db.query(
          "SELECT locale FROM shop.analytics_visits WHERE id=$1 FOR UPDATE",
          [event.visitId],
        )
      ).rows[0];
      if (visit.locale !== event.locale) continue;
      const old = (
        await db.query(
          "SELECT visit_id,kind,page,product_id,resource_id FROM shop.analytics_events WHERE id=$1",
          [event.id],
        )
      ).rows[0];
      if (old) {
        if (
          old.visit_id === event.visitId &&
          old.kind === event.kind &&
          old.page === event.page &&
          old.product_id === (event.productId || null) &&
          old.resource_id === (event.resourceId || null)
        )
          accepted.push(event.id);
        continue;
      }
      await db.query(
        "INSERT INTO shop.analytics_events(id,visit_id,kind,page,product_id,resource_id,resource_format,resource_kind,resource_language) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING",
        [
          event.id,
          event.visitId,
          event.kind,
          event.page,
          event.productId || null,
          event.resourceId || null,
          resource?.format || null,
          resource?.kind || null,
          resource?.language || null,
        ],
      );
      await db.query(
        "UPDATE shop.analytics_visits SET last_seen_at=now() WHERE id=$1",
        [event.visitId],
      );
      accepted.push(event.id);
    }
    return { accepted, ignored: false };
  });
}
export async function attributeAnalyticsOrder(
  orderId: string,
  visitId: string | null,
  headers: Headers,
) {
  if (
    !visitId ||
    !z.uuid().safeParse(visitId).success ||
    (await ignoredAnalytics(headers))
  )
    return;
  await pool.query(
    `INSERT INTO shop.analytics_order_links(order_id,visit_id)
    SELECT o.id,v.id FROM shop.orders o JOIN shop.analytics_visits v ON v.id=$2 AND v.locale=o.locale
    WHERE o.id=$1 AND o.channel='web' AND o.legacy IS NULL AND o.created_at>=v.started_at AND v.last_seen_at>now()-interval '30 minutes' AND (SELECT enabled FROM shop.analytics_settings WHERE id=true)
    ON CONFLICT(order_id) DO NOTHING`,
    [orderId, visitId],
  );
}
export async function saveAnalyticsSettings(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = z
    .object({
      enabled: z.boolean(),
      version: z.number().int().positive(),
      reason: z.string().trim().min(1).max(1000),
    })
    .parse(input);
  return transaction(async (db) => {
    const old = (
      await db.query(
        "SELECT * FROM shop.analytics_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    if (old.version !== d.version)
      throw new ShopError(
        "Analytics settings changed. Refresh before saving.",
        409,
      );
    await db.query(
      "UPDATE shop.analytics_settings SET enabled=$1,version=version+1 WHERE id=true",
      [d.enabled],
    );
    await audit(db, a, "analytics-settings", "analytics", {
      before: old.enabled,
      after: d.enabled,
      reason: d.reason,
    });
    return { ok: true };
  });
}
export const paid =
  "payment IN ('confirmed','partially-refunded','refunded') AND NOT reporting_excluded";
// What customers paid for a book line, tax included whichever way the order
// was taxed: with tax added on top, line amounts are before tax.
export const bookLineSales = `(l->>'gross')::bigint-COALESCE((l->>'discount')::bigint,0)+CASE WHEN quote->>'taxMode'='added' THEN COALESCE((l->>'tax')::bigint,0) ELSE 0 END`;
const handover = `CASE WHEN quote->>'method'='delivery' THEN 'delivery'
  WHEN quote->>'method'='pickup' AND channel='pos' THEN 'pos'
  WHEN quote->>'method'='pickup' THEN 'pickup' ELSE 'unrecorded' END`;
function numeric<T extends Record<string, any>>(r: T, keys: string[]): T {
  const out = { ...r };
  for (const key of keys)
    (out as Record<string, any>)[key] = exactMetric(r[key]);
  return out;
}
export async function analyticsReport(
  a: Actor,
  filters: unknown = {},
): Promise<AnalyticsReport> {
  requireRole(a, ["admin", "manager", "reader"]);
  const f = analyticsFiltersSchema.parse({
    ...defaultAnalyticsFilters(),
    ...(filters as object),
  });
  const length = daysBetween(f.from, f.to) + 1;
  const previous = {
    from: shiftDay(f.from, -length),
    to: shiftDay(f.from, -1),
  };
  const args = [
    f.from,
    f.to,
    f.locale,
    f.channel,
    f.history === "include",
    previous.from,
    previous.to,
    f.handover,
    brand.operations.timeZone,
  ];
  const cte = `WITH eligible AS (
    SELECT o.*,(created_at AT TIME ZONE $9::text)::date AS day FROM shop.orders o
    WHERE ${paid} AND created_at >= ($6::date::timestamp AT TIME ZONE $9::text) AND created_at < (($2::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR locale=$3) AND ($4='all' OR channel=$4) AND ($5::boolean OR legacy IS NULL) AND ($8='all' OR ${handover}=$8)
  ), web_orders AS (SELECT o.id FROM shop.orders o WHERE ${paid} AND channel='web' AND created_at >= ($1::date::timestamp AT TIME ZONE $9::text) AND created_at < (($2::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR locale=$3) AND ($5::boolean OR legacy IS NULL)), current_orders AS (SELECT * FROM eligible WHERE day BETWEEN $1::date AND $2::date),
  previous_orders AS (SELECT * FROM eligible WHERE day BETWEEN $6::date AND $7::date),
  first_orders AS (SELECT customer_id,min(created_at) AS first_at FROM shop.orders WHERE ${paid} AND customer_id IS NOT NULL GROUP BY customer_id),
  visits AS (SELECT * FROM shop.analytics_visits WHERE started_at >= ($1::date::timestamp AT TIME ZONE $9::text) AND started_at < (($2::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR locale=$3)),
  events AS (SELECT e.*,v.locale FROM shop.analytics_events e JOIN shop.analytics_visits v ON v.id=e.visit_id WHERE e.created_at >= ($1::date::timestamp AT TIME ZONE $9::text) AND e.created_at < (($2::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR v.locale=$3)),
  historical AS (
    SELECT h.* FROM shop.historical_sales h
    WHERE $5::boolean AND h.released AND h.disposition='missing'
      AND h.matched_order_id IS NULL AND h.matched_book_share_id IS NULL
      AND h.occurred_on BETWEEN $1::date AND $2::date
      AND ($3='all' OR h.locale=$3) AND ($4='all' OR h.channel=$4)
      AND ($8='all' OR h.handover=$8)
      AND (h.kind<>'paid' OR (
        NOT EXISTS (
          SELECT 1 FROM shop.orders o WHERE o.idempotency_key=
            COALESCE(h.legacy_order_site,h.source)||':order:'||COALESCE(h.legacy_order_id,h.source_id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM shop.legacy l JOIN shop.orders o ON o.id::text=l.target
          WHERE l.type='order' AND l.site=COALESCE(h.legacy_order_site,h.source)
            AND l.legacy_id=COALESCE(h.legacy_order_id,h.source_id)
        )
      ))
  ), share_lines AS (
    SELECT l.*,s.given_on FROM shop.book_shares s JOIN shop.book_share_lines l ON l.share_id=s.id
    WHERE s.reversed_at IS NULL AND s.given_on BETWEEN $1::date AND $2::date
      AND $3='all' AND $4='all' AND $8='all'
  ) `;
  return transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL statement_timeout='8s'");
    const query = (sql: string) => db.query(cte + sql, args);
    // A single PostgreSQL snapshot uses one connection; do not overlap queries.
    const serial = async (tasks: (() => ReturnType<typeof query>)[]) => {
      const rows = [];
      for (const task of tasks) rows.push(await task());
      return rows;
    };
    const summary = (table: string, start: string) =>
      `SELECT count(*)::int AS "paidOrders",COALESCE(sum((quote->>'total')::bigint),0)::text AS gross,COALESCE(sum(refunded),0)::text AS refunded,COALESCE(sum((quote->>'total')::bigint-refunded),0)::text AS net,COALESCE(sum((quote->>'tax')::bigint-refunded_tax),0)::text AS tax,count(DISTINCT customer_id)::int AS customers,count(DISTINCT customer_id) FILTER(WHERE first_at >= (${start}::date::timestamp AT TIME ZONE $9::text))::int AS "newCustomers",count(DISTINCT customer_id) FILTER(WHERE first_at < (${start}::date::timestamp AT TIME ZONE $9::text))::int AS "returningCustomers",count(*) FILTER(WHERE customer_id IS NULL)::int AS "guestOrders",COALESCE(sum((SELECT sum((l->>'quantity')::bigint) FROM jsonb_array_elements(quote->'lines') l)),0)::text AS units FROM ${table} o LEFT JOIN first_orders USING(customer_id)`;
    const [
      cur,
      prev,
      traffic,
      oldTraffic,
      salesDays,
      trafficDays,
      buyersDays,
      sources,
      devices,
      channels,
      languages,
      products,
      resources,
      pages,
      funnel,
      coverage,
      settings,
      monthly,
      bookActivity,
    ] = await serial([
      () => query(summary("current_orders", "$1")),
      () => query(summary("previous_orders", "$6")),
      () =>
        query(
          "SELECT (SELECT count(*)::int FROM visits) AS visits,count(*) FILTER(WHERE kind='page_view')::int AS \"pageViews\",count(*) FILTER(WHERE kind='download')::int AS downloads FROM events",
        ),
      () =>
        query(
          `SELECT (SELECT count(*)::int FROM shop.analytics_visits WHERE started_at >= ($6::date::timestamp AT TIME ZONE $9::text) AND started_at < (($7::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR locale=$3)) AS visits,count(*) FILTER(WHERE kind='page_view')::int AS "pageViews",count(*) FILTER(WHERE kind='download')::int AS downloads FROM shop.analytics_events e JOIN shop.analytics_visits v ON v.id=e.visit_id WHERE e.created_at >= ($6::date::timestamp AT TIME ZONE $9::text) AND e.created_at < (($7::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR v.locale=$3)`,
        ),
      () =>
        query(
          "SELECT day::text,count(*)::int AS orders,sum((quote->>'total')::bigint-refunded)::text AS net FROM current_orders GROUP BY day",
        ),
      () =>
        query(
          "SELECT (e.created_at AT TIME ZONE $9::text)::date::text AS day,count(*) FILTER(WHERE kind='page_view')::int AS \"pageViews\",count(*) FILTER(WHERE kind='download')::int AS downloads FROM events e GROUP BY 1",
        ),
      () =>
        query(
          "SELECT (first_at AT TIME ZONE $9::text)::date::text AS day,count(DISTINCT o.customer_id)::int AS count FROM current_orders o JOIN first_orders USING(customer_id) WHERE first_at >= ($1::date::timestamp AT TIME ZONE $9::text) GROUP BY 1",
        ),
      () =>
        query(
          "SELECT source AS name,count(*)::int AS count FROM visits GROUP BY source ORDER BY count DESC",
        ),
      () =>
        query(
          "SELECT device AS name,count(*)::int AS count FROM visits GROUP BY device ORDER BY count DESC",
        ),
      () =>
        query(
          "SELECT channel AS name,count(*)::int AS count,sum((quote->>'total')::bigint-refunded)::text AS net FROM current_orders GROUP BY channel ORDER BY net DESC",
        ),
      () =>
        query(
          "SELECT locale AS name,count(*)::int AS count,sum((quote->>'total')::bigint-refunded)::text AS net FROM current_orders GROUP BY locale ORDER BY net DESC",
        ),
      () =>
        query(
          `, title_lines AS (
            SELECT l->>'productId' AS product_id, l->>'sku' AS sku, l->>'title' AS title,
              'order' AS kind, (l->>'quantity')::bigint AS copies, ${bookLineSales} AS sales
            FROM current_orders o CROSS JOIN LATERAL jsonb_array_elements(quote->'lines') l
            UNION ALL
            SELECT l.product_id, NULL, l.title, h.kind, l.copies::bigint, NULL
            FROM historical h JOIN shop.historical_sale_lines l ON l.sale_id=h.id
            UNION ALL
            SELECT l.product_id, l.sku, COALESCE(l.title->>'en',l.title->>'km',l.title->>'es'),
              'bookshare', l.quantity::bigint, NULL
            FROM share_lines l
          ), title_counts AS (
            SELECT product_id, CASE WHEN product_id IS NULL THEN title END AS recorded_title,
              max(sku) AS sku, max(title) AS title,
              sum(copies) FILTER (WHERE kind='order') AS units,
              sum(copies) FILTER (WHERE kind='order' AND sales>0) AS paid_copies,
              sum(copies) FILTER (WHERE kind='paid') AS historical_copies,
              sum(copies) FILTER (WHERE kind='bookshare') AS book_share_copies,
              bool_or(kind='paid' AND copies IS NULL) AS unknown_historical_copies,
              bool_or(kind='bookshare' AND copies IS NULL) AS unknown_book_share_copies,
              sum(sales) AS sales
            FROM title_lines GROUP BY product_id, 2
          ), title_traffic AS (
            SELECT product_id, count(*) FILTER (WHERE kind='page_view') AS views,
              count(*) FILTER (WHERE kind='download') AS downloads
            FROM events WHERE product_id IS NOT NULL GROUP BY product_id
          ), title_returns AS (
            SELECT r.key AS product_id, sum(r.value::bigint) AS returned
            FROM current_orders o CROSS JOIN LATERAL jsonb_each_text(o.returned) r GROUP BY r.key
          )
          SELECT COALESCE('product:'||b.product_id,'unmapped:'||COALESCE(b.recorded_title,'')) AS "rowKey",
            b.product_id AS id, COALESCE(p.sku,b.sku) AS sku,
            COALESCE(p.data->'title'->>NULLIF($3,'all'),p.data->'title'->>'en',
              p.data->'title'->>'km',p.data->'title'->>'es',b.title,b.sku) AS title,
            b.units, COALESCE(b.paid_copies,0)+COALESCE(b.historical_copies,0) AS "paidCopies",
            b.historical_copies AS "historicalCopies",
            b.book_share_copies AS "bookShareCopies", b.unknown_historical_copies AS "unknownHistoricalCopies",
            b.unknown_book_share_copies AS "unknownBookShareCopies", b.sales,
            r.returned, e.views, e.downloads
          FROM title_counts b LEFT JOIN shop.products p ON p.id=b.product_id
          LEFT JOIN title_traffic e USING (product_id) LEFT JOIN title_returns r USING (product_id)
          ORDER BY COALESCE(b.paid_copies,0)+COALESCE(b.historical_copies,0) DESC, title, "rowKey"`,
        ),
      () =>
        query(
          `SELECT e.product_id AS "productId",e.resource_id AS "resourceId",COALESCE(p.data->'title'->>'en',p.data->'title'->>'km',p.sku) AS title,e.resource_format AS format,e.resource_kind AS kind,e.resource_language AS language,count(*)::int AS count,count(DISTINCT visit_id)::int AS visits FROM events e JOIN shop.products p ON p.id=e.product_id WHERE kind='download' GROUP BY e.product_id,e.resource_id,p.data,p.sku,e.resource_format,e.resource_kind,e.resource_language ORDER BY count DESC,e.product_id,e.resource_id LIMIT 10`,
        ),
      () =>
        query(
          "SELECT page,count(*)::int AS count,count(DISTINCT visit_id)::int AS visits FROM events WHERE kind='page_view' GROUP BY page ORDER BY count DESC",
        ),
      () =>
        query(
          `SELECT count(DISTINCT visit_id) FILTER(WHERE kind='page_view' AND page='product')::int AS product,count(DISTINCT visit_id) FILTER(WHERE kind='selection_add')::int AS selection,count(DISTINCT visit_id) FILTER(WHERE kind='checkout_start')::int AS checkout FROM events WHERE visit_id IN (SELECT id FROM visits)`,
        ),
      () =>
        query(
          `SELECT (SELECT count(*)::int FROM web_orders) AS web,(SELECT count(*)::int FROM web_orders o JOIN shop.analytics_order_links l ON l.order_id=o.id) AS attributed,(SELECT count(DISTINCT v.id)::int FROM visits v JOIN shop.analytics_order_links l ON l.visit_id=v.id JOIN web_orders o ON o.id=l.order_id) AS buyers,(SELECT count(*)::int FROM shop.analytics_visits WHERE last_seen_at>now()-interval '5 minutes' AND ($3='all' OR locale=$3)) AS live`,
        ),
      () => db.query("SELECT * FROM shop.analytics_settings WHERE id=true"),
      () =>
        query(`SELECT date_trunc('month',day)::date::text AS month, ${handover} AS kind,
        count(*)::int AS orders,
        COALESCE(sum((SELECT sum((l->>'quantity')::bigint) FROM jsonb_array_elements(quote->'lines') l)),0)::text AS units,
        sum((SELECT sum((l->>'quantity')::bigint) FROM jsonb_array_elements(quote->'lines') l WHERE ${bookLineSales}>0)) AS paid_copies,
        COALESCE(sum((SELECT sum(value::bigint) FROM jsonb_each_text(COALESCE(returned,'{}'::jsonb)))),0)::text AS returned,
        COALESCE(sum((SELECT sum(${bookLineSales}) FROM jsonb_array_elements(quote->'lines') l)),0)::text AS "bookSales",
        COALESCE(sum((quote->>'shipping')::bigint),0)::text AS shipping,
        COALESCE(sum((quote->>'total')::bigint),0)::text AS gross,
        COALESCE(sum(refunded),0)::text AS refunded,
        COALESCE(sum((quote->>'total')::bigint-refunded),0)::text AS net,
        COALESCE(sum((quote->>'tax')::bigint-refunded_tax),0)::text AS tax
        FROM current_orders GROUP BY 1,2`),
      () =>
        query(`, book_activity AS (
          SELECT h.kind, date_trunc('month',h.occurred_on::timestamp)::date AS month,
            h.currency, h.amount_minor::bigint AS amount, l.copies,
            l.unknown_copies, h.amount_minor IS NULL AS unknown_value
          FROM historical h CROSS JOIN LATERAL (
            SELECT sum(copies) AS copies, count(*)=0 OR bool_or(copies IS NULL) AS unknown_copies
            FROM shop.historical_sale_lines WHERE sale_id=h.id
          ) l
          UNION ALL
          SELECT 'bookshare', date_trunc('month',given_on::timestamp)::date,
            'USD', sum(regular_unit::bigint*quantity),
            sum(quantity), false, bool_or(regular_unit IS NULL)
          FROM share_lines GROUP BY share_id,given_on
        ), activity_counts AS (
          SELECT kind, month::text AS month, count(*) AS records, sum(copies) AS copies,
            count(*) FILTER (WHERE unknown_copies) AS "recordsWithUnknownCopies",
            count(*) FILTER (WHERE unknown_value) AS "recordsWithUnknownValue"
          FROM book_activity GROUP BY GROUPING SETS ((kind),(kind,month))
        )
        SELECT c.*, CASE WHEN c.month IS NULL THEN ARRAY(
          SELECT jsonb_build_object('currency',a.currency,'amount',sum(a.amount)::text)
          FROM book_activity a WHERE a.amount IS NOT NULL AND a.kind=c.kind
          GROUP BY a.currency ORDER BY a.currency
        ) END AS values FROM activity_counts c`),
    ]);
    const [previousDays, previousVisits, previousTraffic] = await serial([
      () =>
        query(
          "SELECT day::text,count(*)::int AS orders,sum((quote->>'total')::bigint-refunded)::text AS net FROM previous_orders GROUP BY day",
        ),
      () =>
        query(
          "SELECT (started_at AT TIME ZONE $9::text)::date::text AS day,count(*)::int AS visits FROM shop.analytics_visits WHERE started_at >= ($6::date::timestamp AT TIME ZONE $9::text) AND started_at < (($7::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR locale=$3) GROUP BY 1",
        ),
      () =>
        query(
          "SELECT (e.created_at AT TIME ZONE $9::text)::date::text AS day,count(*) FILTER(WHERE kind='page_view')::int AS \"pageViews\",count(*) FILTER(WHERE kind='download')::int AS downloads FROM shop.analytics_events e JOIN shop.analytics_visits v ON v.id=e.visit_id WHERE e.created_at >= ($6::date::timestamp AT TIME ZONE $9::text) AND e.created_at < (($7::date+1)::timestamp AT TIME ZONE $9::text) AND ($3='all' OR v.locale=$3) GROUP BY 1",
        ),
    ]);
    const comparisonBuyers = await query(
      "SELECT (first_at AT TIME ZONE $9::text)::date::text AS day,count(DISTINCT o.customer_id)::int AS count FROM previous_orders o JOIN first_orders USING(customer_id) WHERE first_at >= ($6::date::timestamp AT TIME ZONE $9::text) GROUP BY 1",
    );
    const comparisonSeries = Array.from({ length }, (_, i) => {
      const day = shiftDay(previous.from, i),
        s = previousDays.rows.find((r) => r.day === day),
        t = previousTraffic.rows.find((r) => r.day === day);
      return {
        day,
        net: exactMetric(s?.net),
        orders: exactMetric(s?.orders),
        visits: exactMetric(
          previousVisits.rows.find((r) => r.day === day)?.visits,
        ),
        pageViews: exactMetric(t?.pageViews),
        downloads: exactMetric(t?.downloads),
        newCustomers: exactMetric(
          comparisonBuyers.rows.find((r) => r.day === day)?.count,
        ),
      };
    });
    const visitsDays = await query(
      "SELECT (started_at AT TIME ZONE $9::text)::date::text AS day,count(*)::int AS visits FROM visits GROUP BY 1",
    );
    const metrics = (sales: any, t: any): AnalyticsMetrics => {
      const m = numeric({ ...sales, ...t }, [
        "paidOrders",
        "gross",
        "refunded",
        "net",
        "tax",
        "customers",
        "newCustomers",
        "returningCustomers",
        "guestOrders",
        "units",
        "visits",
        "pageViews",
        "downloads",
      ]);
      return {
        ...m,
        averageOrder: m.paidOrders
          ? Number(
              (BigInt(m.net) + BigInt(Math.floor(m.paidOrders / 2))) /
                BigInt(m.paidOrders),
            )
          : 0,
      };
    };
    const series = Array.from({ length }, (_, i) => {
      const day = shiftDay(f.from, i),
        s = salesDays.rows.find((r) => r.day === day),
        t = trafficDays.rows.find((r) => r.day === day);
      return {
        day,
        net: exactMetric(s?.net),
        orders: exactMetric(s?.orders),
        visits: exactMetric(visitsDays.rows.find((r) => r.day === day)?.visits),
        pageViews: exactMetric(t?.pageViews),
        downloads: exactMetric(t?.downloads),
        newCustomers: exactMetric(
          buyersDays.rows.find((r) => r.day === day)?.count,
        ),
      };
    });
    const config = settings.rows[0];
    const handoverRows = monthly.rows.map((r) =>
      numeric(r, [...monthlyKeys]),
    ) as (AnalyticsHandover & { month: string })[];
    const ranges = monthRanges(f.from, f.to);
    const activity = (
      kind: "paid" | "bookshare",
      month: string | null = null,
    ): AnalyticsBookActivity => {
      const row = bookActivity.rows.find(
        (row) => row.kind === kind && row.month === month,
      );
      return {
        records: exactMetric(row?.records),
        copies: exactMetric(row?.copies),
        recordsWithUnknownCopies: exactMetric(row?.recordsWithUnknownCopies),
        recordsWithUnknownValue: exactMetric(row?.recordsWithUnknownValue),
        values: (row?.values ?? []).map(
          ({
            currency,
            amount,
          }: {
            currency: "USD" | "KHR";
            amount: string;
          }) => ({
            currency,
            amount: exactMetric(amount),
          }),
        ),
      };
    };
    return {
      filters: f,
      comparison: previous,
      current: metrics(cur.rows[0], traffic.rows[0]),
      previous: metrics(prev.rows[0], oldTraffic.rows[0]),
      series,
      comparisonSeries,
      monthly: ranges.map((range) => ({
        ...range,
        ...monthlyTotals(handoverRows.filter((r) => r.month === range.month)),
      })),
      handover: handoverKinds.map((kind) => ({
        kind,
        ...monthlyTotals(handoverRows.filter((r) => r.kind === kind)),
      })),
      handoverMonthly: ranges.map((range) => ({
        ...range,
        delivery:
          handoverRows.find(
            (r) => r.month === range.month && r.kind === "delivery",
          )?.orders || 0,
        pickup:
          handoverRows.find(
            (r) => r.month === range.month && r.kind === "pickup",
          )?.orders || 0,
        pos:
          handoverRows.find((r) => r.month === range.month && r.kind === "pos")
            ?.orders || 0,
        unrecorded:
          handoverRows.find(
            (r) => r.month === range.month && r.kind === "unrecorded",
          )?.orders || 0,
      })),
      settings: {
        enabled: config.enabled,
        version: config.version,
        startedAt: config.started_at.toISOString(),
        retentionDays: null,
      },
      generatedAt: new Date().toISOString(),
      sources: sources.rows,
      devices: devices.rows,
      channels: channels.rows.map((r) => numeric(r, ["count", "net"])),
      languages: languages.rows.map((r) => numeric(r, ["count", "net"])),
      historicalSales: activity("paid"),
      bookShare: activity("bookshare"),
      copyMonths: ranges.map((range) => {
        const historical = activity("paid", range.month);
        const bookShare = activity("bookshare", range.month);
        const shopCopies = monthly.rows
          .filter((row) => row.month === range.month)
          .reduce((copies, row) => copies + BigInt(row.paid_copies ?? 0), 0n);
        return {
          ...range,
          paidCopies: exactMetric(shopCopies + BigInt(historical.copies)),
          historicalCopies: historical.copies,
          bookShareCopies: bookShare.copies,
          unknownHistoricalCopies: historical.recordsWithUnknownCopies > 0,
          unknownBookShareCopies: bookShare.recordsWithUnknownCopies > 0,
        };
      }),
      products: products.rows.map((r) =>
        numeric(r, [
          "units",
          "paidCopies",
          "historicalCopies",
          "bookShareCopies",
          "sales",
          "returned",
          "views",
          "downloads",
        ]),
      ),
      resources: resources.rows,
      pages: pages.rows,
      funnel: [
        { name: "Visits", count: traffic.rows[0].visits },
        { name: "Viewed a book", count: funnel.rows[0].product },
        { name: "Saved books", count: funnel.rows[0].selection },
        { name: "Reached checkout", count: funnel.rows[0].checkout },
        { name: "Paid online", count: coverage.rows[0].buyers },
      ],
      coverage: {
        attributedOrders: coverage.rows[0].attributed,
        webPaidOrders: coverage.rows[0].web,
        live: coverage.rows[0].live,
      },
    };
  });
}
