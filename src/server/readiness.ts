import type { Pool } from "pg";

// Keep this at the latest application migration. The test checks it against
// database/ so adding a migration cannot silently leave readiness behind.
export const REQUIRED_MIGRATION = "028-order-donation-mode.sql";

export async function databaseReady(db: Pick<Pool, "query">) {
  try {
    const result = await db.query(
      "SELECT 1 FROM shop.migrations WHERE name = $1",
      [REQUIRED_MIGRATION],
    );
    return result.rowCount === 1;
  } catch {
    return false;
  }
}
