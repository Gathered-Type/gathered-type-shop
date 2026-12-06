import { pool } from "./db";
import {
  normalizeStorefrontSettings,
  type StorefrontSettings,
} from "@/domain/storefront";
export async function storefrontSettings(
  db: Pick<typeof pool, "query"> = pool,
): Promise<StorefrontSettings> {
  const { rows } = await db.query(
    "SELECT data FROM shop.settings WHERE key='storefront'",
  );
  return normalizeStorefrontSettings(rows[0]?.data);
}
