import { Pool, type PoolClient } from "pg";
const g = globalThis as unknown as { shopPool?: Pool };
function createPool() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 12 });
  // A socket can fail just after a client is returned. The pool discards the
  // idle client before emitting this event.
  pool.on("error", () => undefined);
  return pool;
}
export const pool = g.shopPool ?? createPool();
if (process.env.NODE_ENV !== "production") g.shopPool = pool;
export async function transaction<T>(
  fn: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const r = await fn(db);
    await db.query("COMMIT");
    return r;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
