import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { expect, it } from "vitest";

const stock = !existsSync("src/site-pack/installation-required.json");
it.runIf(stock)("seeds the complete configured cash policy without replacing a saved row", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL || "postgres://missing");
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) ||
      !url.pathname.endsWith("_test"))
    throw Error("Cash initialization tests require a loopback *_test database.");
  const pool = new Pool({ connectionString: url.toString() });
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("DROP SCHEMA IF EXISTS shop CASCADE");
    await db.query(await readFile("database/001-shop.sql", "utf8"));
    const sql = await readFile("database/004-policy.sql", "utf8");
    const initial = { rate: 4325, offlineHours: 12, changeCurrency: "KHR", tillManagementEnabled: true };
    await db.query("SELECT set_config('shop.initial_cash_policy', $1, true)", [JSON.stringify(initial)]);
    await db.query(sql);
    const data = async () =>
      (await db.query("SELECT data FROM shop.settings WHERE key='cash'")).rows[0].data;
    expect(await data()).toEqual(initial);

    const saved = { rate: 4765, offlineHours: 6, changeCurrency: "USD", tillManagementEnabled: false };
    await db.query("UPDATE shop.settings SET data=$1 WHERE key='cash'", [JSON.stringify(saved)]);
    await db.query(sql);
    expect(await data()).toEqual(saved);
  } finally {
    await db.query("ROLLBACK");
    db.release();
    await pool.end();
  }
});
