import brand from "@/server/installation.json";
import { createHash, timingSafeEqual } from "node:crypto";
import { ShopError } from "./auth";
import { bookLineSales, paid } from "./analytics";
import { transaction } from "./db";
import {
  businessDay,
  daysBetween,
  exactMetric,
  shiftDay,
} from "@/domain/analytics";

// Daily totals for the private reporting dashboard. Read-only, and
// counts only: no order, customer or visit identity leaves the shop.
const maxDays = 62;
const productsPerDay = 25;
const zone = brand.operations.timeZone;

export function authorizeInsightsExport(header: string | null) {
  const key = process.env.INSIGHTS_EXPORT_KEY || "";
  if (key.length < 32)
    throw new ShopError("Insights export is not connected", 503);
  const hash = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(hash(header || ""), hash(`Bearer ${key}`)))
    throw new ShopError("Unauthorized", 401);
}

const isDay = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const time = Date.parse(s + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === s;
};

// Defaults to the last 30 business days, ending yesterday in the shop’s time zone.
export function insightsRange(params: URLSearchParams, now = new Date()) {
  const to = params.get("to") ?? shiftDay(businessDay(now), -1);
  const from = params.get("from") ?? (isDay(to) ? shiftDay(to, -29) : "");
  if (!isDay(from) || !isDay(to))
    throw new ShopError("Use YYYY-MM-DD for from and to", 400);
  if (from > to) throw new ShopError("from must not be after to", 400);
  if (daysBetween(from, to) >= maxDays)
    throw new ShopError(`Choose at most ${maxDays} days`, 400);
  return { from, to };
}

type Channel = { orders: number; net: number };
type ProductDay = {
  id: string;
  title: string;
  units: number;
  sales: number;
  views: number;
  downloads: number;
};
export type InsightsDay = {
  date: string;
  orders: number;
  units: number;
  gross: number;
  refunded: number;
  net: number;
  visits: number;
  pageViews: number;
  productViews: number;
  downloads: number;
  selectionAdds: number;
  checkoutStarts: number;
  channels: Record<string, Channel>;
  sources: Record<string, number>;
  devices: Record<string, number>;
  products: ProductDay[];
};

type WorkingDay = InsightsDay & { byProduct: Map<string, ProductDay> };

// Each export holds one of the shop's pooled connections for several
// statements. At most this many run at once; the rest are refused at once,
// before taking a connection, so a retry burst cannot starve the shop.
const maxConcurrent = 2;
let running = 0;
export async function exclusiveInsightsExport(
  params: URLSearchParams,
  now = new Date(),
) {
  if (running >= maxConcurrent)
    throw new ShopError("Insights export is busy", 429, "rate_limited");
  running += 1;
  try {
    return await insightsExport(params, now);
  } finally {
    running -= 1;
  }
}

export async function insightsExport(
  params: URLSearchParams,
  now = new Date(),
) {
  const { from, to } = insightsRange(params, now);
  const length = daysBetween(from, to) + 1;
  const days = new Map<string, WorkingDay>(
    Array.from({ length }, (_, i) => {
      const date = shiftDay(from, i);
      return [
        date,
        {
          date,
          orders: 0,
          units: 0,
          gross: 0,
          refunded: 0,
          net: 0,
          visits: 0,
          pageViews: 0,
          productViews: 0,
          downloads: 0,
          selectionAdds: 0,
          checkoutStarts: 0,
          channels: {},
          sources: {},
          devices: {},
          products: [],
          byProduct: new Map(),
        },
      ];
    }),
  );
  const since = `($1::date::timestamp AT TIME ZONE '${zone}')`;
  const until = `(($2::date+1)::timestamp AT TIME ZONE '${zone}')`;
  const dayOf = (column: string) =>
    `(${column} AT TIME ZONE '${zone}')::date::text`;
  // The staff report's definition of a paid order, current system only.
  const orders = `WITH paid AS (SELECT o.*,${dayOf("o.created_at")} AS day FROM shop.orders o WHERE ${paid} AND legacy IS NULL AND created_at >= ${since} AND created_at < ${until}) `;
  const args = [from, to];

  await transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL statement_timeout='8s'");
    const product = (day: WorkingDay, id: string, title: string) => {
      let p = day.byProduct.get(id);
      if (!p) {
        p = { id, title, units: 0, sales: 0, views: 0, downloads: 0 };
        day.byProduct.set(id, p);
      }
      return p;
    };

    const sales = await db.query(
      orders +
        `SELECT day,channel,count(*)::int AS orders,COALESCE(sum((quote->>'total')::bigint),0)::text AS gross,COALESCE(sum(refunded),0)::text AS refunded,COALESCE(sum((SELECT sum((l->>'quantity')::bigint) FROM jsonb_array_elements(quote->'lines') l)),0)::text AS units FROM paid GROUP BY day,channel`,
      args,
    );
    for (const r of sales.rows) {
      const day = days.get(r.day);
      if (!day) continue;
      const gross = exactMetric(r.gross),
        refunded = exactMetric(r.refunded);
      day.orders += r.orders;
      day.units += exactMetric(r.units);
      day.gross += gross;
      day.refunded += refunded;
      day.net += gross - refunded;
      day.channels[r.channel] = { orders: r.orders, net: gross - refunded };
    }

    const lines = await db.query(
      orders +
        `SELECT day,l->>'productId' AS id,max(l->>'title') AS title,sum((l->>'quantity')::bigint)::text AS units,sum(${bookLineSales})::text AS sales FROM paid o CROSS JOIN LATERAL jsonb_array_elements(quote->'lines') l WHERE l->>'productId' IS NOT NULL GROUP BY day,l->>'productId'`,
      args,
    );
    for (const r of lines.rows) {
      const day = days.get(r.day);
      if (!day) continue;
      const p = product(day, r.id, r.title || r.id);
      p.units = exactMetric(r.units);
      p.sales = exactMetric(r.sales);
    }

    const visits = await db.query(
      `SELECT ${dayOf("started_at")} AS day,source,device,count(*)::int AS count FROM shop.analytics_visits WHERE started_at >= ${since} AND started_at < ${until} GROUP BY 1,2,3`,
      args,
    );
    for (const r of visits.rows) {
      const day = days.get(r.day);
      if (!day) continue;
      day.visits += r.count;
      day.sources[r.source] = (day.sources[r.source] || 0) + r.count;
      day.devices[r.device] = (day.devices[r.device] || 0) + r.count;
    }

    const events = await db.query(
      `SELECT ${dayOf("created_at")} AS day,kind,page,count(*)::int AS count FROM shop.analytics_events WHERE created_at >= ${since} AND created_at < ${until} GROUP BY 1,2,3`,
      args,
    );
    for (const r of events.rows) {
      const day = days.get(r.day);
      if (!day) continue;
      if (r.kind === "page_view") {
        day.pageViews += r.count;
        if (r.page === "product") day.productViews += r.count;
      } else if (r.kind === "download") day.downloads += r.count;
      else if (r.kind === "selection_add") day.selectionAdds += r.count;
      else if (r.kind === "checkout_start") day.checkoutStarts += r.count;
    }

    const viewed = await db.query(
      `SELECT ${dayOf("e.created_at")} AS day,e.product_id AS id,COALESCE(p.data->'title'->>'en',p.data->'title'->>'km',p.sku) AS title,count(*) FILTER(WHERE e.kind='page_view')::int AS views,count(*) FILTER(WHERE e.kind='download')::int AS downloads FROM shop.analytics_events e JOIN shop.products p ON p.id=e.product_id WHERE e.created_at >= ${since} AND e.created_at < ${until} AND e.kind IN ('page_view','download') GROUP BY 1,2,3`,
      args,
    );
    for (const r of viewed.rows) {
      const day = days.get(r.day);
      if (!day) continue;
      const p = product(day, r.id, r.title || r.id);
      if (r.title) p.title = r.title;
      p.views = r.views;
      p.downloads = r.downloads;
    }
  });

  return {
    generatedAt: now.toISOString(),
    from,
    to,
    timeZone: zone,
    // Money is exact USD cents, as on orders.
    currency: "USD" as const,
    minorUnit: 100,
    days: Array.from(days.values()).map(({ byProduct, ...day }) => ({
      ...day,
      products: Array.from(byProduct.values())
        .sort(
          (a, b) =>
            b.sales - a.sales ||
            b.units - a.units ||
            b.views + b.downloads - (a.views + a.downloads) ||
            a.id.localeCompare(b.id),
        )
        .slice(0, productsPerDay),
    })),
  };
}
