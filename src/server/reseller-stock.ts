import type { PoolClient } from "pg";
import type { Actor, Product } from "@/domain/types";
import { resellerEligible } from "@/domain/resellers";
import { move } from "./commerce";
import {
  conflict,
  lockResellerProducts,
  sortedProductIds,
} from "./reseller-store";

async function deliveryCatalog(db: PoolClient, ids: string[]) {
  const { rows } = await db.query<{ id: string; sku: string; data: Product }>(
    `WITH RECURSIVE needed(id) AS (
       SELECT unnest($1::text[])
       UNION
       SELECT component->>'productId' FROM needed
       JOIN shop.products p ON p.id=needed.id
       CROSS JOIN LATERAL jsonb_array_elements(p.data->'components') AS component
     )
     SELECT p.id,p.sku,p.data FROM needed JOIN shop.products p USING(id)`,
    [ids],
  );
  return new Map(rows.map(({ id, sku, data }) => [id, { ...data, id, sku }]));
}

type StockParts = Map<string, number>;

export function addResellerStock(parts: StockParts, id: string, qty: number) {
  const total = (parts.get(id) ?? 0) + qty;
  if (!Number.isSafeInteger(total) || total < 1 || total > 2_147_483_647)
    conflict("Bundle component quantity exceeds the stock limit");
  parts.set(id, total);
}

/** Discover the closure, then re-read under sorted book locks used by the catalog editor. */
export async function lockDeliveryCatalog(db: PoolClient, ids: string[]) {
  const discovered = await deliveryCatalog(db, ids);
  const locked = new Set([...ids, ...discovered.keys()]);
  await lockResellerProducts(db, locked);
  const catalog = await deliveryCatalog(db, ids);
  for (const id of catalog.keys())
    if (!locked.has(id))
      conflict("A bundle changed while recording. Refresh and retry");

  const expanded = new Map<string, StockParts>();
  function components(id: string, ancestors: Set<string>): StockParts {
    const cached = expanded.get(id);
    if (cached) return cached;
    if (ancestors.has(id))
      conflict("A consignment bundle has a component cycle");
    const p = catalog.get(id);
    if (!p || !resellerEligible(p))
      conflict(
        "Choose active, tracked physical books and bundles with physical components",
      );
    const parts: StockParts = new Map();
    const next = new Set(ancestors).add(id);
    if (!p.components.length) addResellerStock(parts, p.id, 1);
    for (const child of p.components)
      for (const [leafId, quantity] of components(child.productId, next))
        addResellerStock(parts, leafId, quantity * child.quantity);
    expanded.set(id, parts);
    return parts;
  }

  return ids.map((id) => {
    const parts = components(id, new Set());
    const product = catalog.get(id)!;
    return {
      product,
      components: product.components.length
        ? sortedProductIds(parts.keys()).map((productId) => ({
            productId,
            quantity: parts.get(productId)!,
          }))
        : [],
    };
  });
}

export function addResellerLineStock(
  stock: StockParts,
  line: {
    productId: string;
    components: Product["components"];
    quantity: number;
  },
) {
  if (!line.components.length) {
    addResellerStock(stock, line.productId, line.quantity);
    return;
  }
  for (const component of line.components)
    addResellerStock(
      stock,
      component.productId,
      component.quantity * line.quantity,
    );
}

export async function moveResellerStock(
  db: PoolClient,
  a: Actor,
  parts: StockParts,
  direction: 1 | -1,
  operation: string,
  reason: string,
) {
  const ids = sortedProductIds(parts.keys());
  for (const productId of ids) {
    const {
      rows: [stock],
    } = await db.query<{ on_hand: number; reserved: number; sku: string }>(
      `SELECT s.on_hand,s.reserved,p.sku FROM shop.stock s
       JOIN shop.products p ON p.id=s.product_id WHERE s.product_id=$1 FOR UPDATE OF s`,
      [productId],
    );
    if (!stock) conflict("Stock is missing for a consigned book");
    const quantity = parts.get(productId)!;
    if (direction < 0 && stock.on_hand - stock.reserved < quantity)
      conflict(
        `Not enough available stock for ${stock.sku}. Review stock and reservations`,
      );
    if (direction > 0 && stock.on_hand + quantity > 2_147_483_647)
      conflict(`Stock limit exceeded for ${stock.sku}`);
  }
  for (const productId of ids)
    await move(
      db,
      productId,
      direction * parts.get(productId)!,
      operation,
      reason,
      a,
    );
}
