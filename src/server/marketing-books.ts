/** Read-only catalog for Shop Marketing. Never return the raw product JSON. */
import { createHash, timingSafeEqual } from "node:crypto";
import { stat } from "node:fs/promises";
import sharp from "sharp";
import { pool } from "./db";
import { ShopError } from "./auth";
import { imageFile } from "./book-mockups";
import { storefrontUrl } from "./storefront-urls";
import type { Product } from "@/domain/types";

export function authorizeMarketingBooks(header: string | null) {
  const key = process.env.MARKETING_BOOKS_KEY || "";
  if (key.length < 32) throw new ShopError("Book catalog is not connected", 503);
  const hash = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(hash(header || ""), hash(`Bearer ${key}`)))
    throw new ShopError("Unauthorized", 401);
}

export function marketingBook(p: Product) {
  return {
    id: p.id, sku: p.sku, title: p.title, author: p.author || "",
    description: p.description, pages: p.pages || null,
    // Binding and flat-cover provenance are not saved by the shop editor.
    // Staff confirm these in Marketing instead of guessing from a packshot.
    images: (p.images || []).map((_, index) => ({ index })),
    shop: p.active && p.visible.includes("km") && p.slug.km
      ? storefrontUrl("km", `/product/${encodeURIComponent(p.slug.km)}`) : null,
    active: p.active,
  };
}

export async function marketingBooks(params: URLSearchParams) {
  const id = params.get("id");
  if (id) {
    const { rows } = await pool.query("SELECT id,sku,data FROM shop.products WHERE id=$1", [id.slice(0, 200)]);
    if (!rows.length) throw new ShopError("Book not found", 404);
    return { books: [marketingBook({ ...rows[0].data, id: rows[0].id, sku: rows[0].sku })], more: false };
  }
  const offset = Number(params.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
    throw new ShopError("Invalid catalog offset");
  // Literal substring search: %, _ and backslash are not search operators.
  const q = (params.get("q") || "").trim().slice(0, 150).replace(/[\\%_]/g, "\\$&");
  const { rows } = await pool.query(
    `SELECT id,sku,data FROM shop.products WHERE $1='' OR
      concat_ws(' ',sku,data->'title'->>'km',data->'title'->>'en',data->>'author') ILIKE $2
      ORDER BY lower(coalesce(data->'title'->>'en',data->'title'->>'km',sku)),id LIMIT 21 OFFSET $3`,
    [q, `%${q}%`, offset],
  );
  return { books: rows.slice(0, 20).map(r => marketingBook({ ...r.data, id: r.id, sku: r.sku })), more: rows.length > 20 };
}

export async function marketingBookImage(params: URLSearchParams) {
  const id = params.get("id"), index = Number(params.get("image"));
  if (!id || !params.has("image") || !Number.isSafeInteger(index) || index < 0)
    throw new ShopError("Choose a book image");
  const { rows } = await pool.query("SELECT data->'images' AS images FROM shop.products WHERE id=$1", [id.slice(0, 200)]);
  const src = rows[0]?.images?.[index];
  if (typeof src !== "string") throw new ShopError("Image not found", 404);
  // Read only a selected product's local upload; never fetch user-supplied URLs.
  const file = imageFile(src);
  if ((await stat(file)).size > 20 * 1024 * 1024) throw new ShopError("Image too large", 413);
  return sharp(file, { limitInputPixels: 40_000_000 }).rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 93 }).toBuffer();
}
