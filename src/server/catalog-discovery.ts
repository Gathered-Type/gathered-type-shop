import type { PoolClient } from "pg";
import type { Locale, Product } from "@/domain/types";
import { catalogTitleOrder, type CatalogDiscovery } from "@/domain/discovery";
import { isNewBook } from "@/domain/catalog";
import { pool } from "./db";

/** Share demand across languages/channels, exposing only ordering, never raw shop metrics. */
export async function catalogDiscovery(
  products: Product[],
  locale: Locale,
  db: Pick<PoolClient, "query"> = pool,
  now = new Date(),
): Promise<CatalogDiscovery> {
  const titleOrder = catalogTitleOrder(products, locale);
  if (!products.length)
    return { titleOrder, popularOrder: [], hotOrder: [], newBookIds: [] };
  const { rows } = await db.query<{
    id: string;
    units: string;
    hot: string;
  }>(
    `WITH bounds AS (
      SELECT (($2::timestamptz AT TIME ZONE 'UTC') - interval '3 months') AT TIME ZONE 'UTC' AS since
    ), order_books AS (
      SELECT o.id, o.created_at, l->>'productId' AS product_id,
        GREATEST(0, sum((l->>'quantity')::bigint) -
          COALESCE((o.returned->>(l->>'productId'))::bigint,0)) AS units
      FROM shop.orders o CROSS JOIN LATERAL jsonb_array_elements(o.quote->'lines') l
      WHERE o.payment IN ('confirmed','partially-refunded','refunded')
        AND o.state <> 'cancelled' AND NOT o.reporting_excluded
        AND o.created_at <= $2::timestamptz AND l->>'productId' = ANY($1::text[])
      GROUP BY o.id, l->>'productId'
    ), sales AS (
      SELECT product_id, sum(units) AS units,
        COALESCE(sum(units) FILTER (WHERE created_at > (SELECT since FROM bounds)),0) AS recent
      FROM order_books GROUP BY product_id
    ), views AS (
      SELECT product_id, count(DISTINCT visit_id) AS visits
      FROM shop.analytics_events
      WHERE kind='page_view' AND page='product' AND product_id = ANY($1::text[])
        AND created_at > (SELECT since FROM bounds) AND created_at <= $2::timestamptz
        AND (SELECT enabled FROM shop.analytics_settings WHERE id=true)
      GROUP BY product_id
    )
    SELECT p.id, COALESCE(s.units,0)::text AS units,
      (5 * COALESCE(s.recent,0) + COALESCE(v.visits,0))::text AS hot
    FROM shop.products p LEFT JOIN sales s ON s.product_id=p.id
      LEFT JOIN views v ON v.product_id=p.id WHERE p.id = ANY($1::text[])`,
    [products.map((p) => p.id), now.toISOString()],
  );
  const metrics = new Map(rows.map((r) => [r.id, r]));
  const compare = (a: string, b: string, key: "units" | "hot") => {
    const x = BigInt(metrics.get(a)?.[key] || "0");
    const y = BigInt(metrics.get(b)?.[key] || "0");
    return x > y ? -1 : x < y ? 1 : 0;
  };
  const ranked = (key: "units" | "hot") =>
    // Hot ties, including zero recent activity, favor all-time sales. Stable
    // sorting preserves the server's localized title order for remaining ties.
    [...titleOrder].sort(
      (a, b) =>
        compare(a, b, key) || (key === "hot" ? compare(a, b, "units") : 0),
    );
  return {
    titleOrder,
    popularOrder: ranked("units"),
    hotOrder: ranked("hot"),
    newBookIds: products
      .filter((p) => isNewBook(p, locale, now))
      .map((p) => p.id),
  };
}
