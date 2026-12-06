import { prepareSite } from "./prepare-site.mjs";
import { existsSync } from "node:fs";
import historicalPublicHashes from "./public-migration-hashes.json";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pool, transaction } from "../src/server/db";
const { operations } = prepareSite();
const stock = !existsSync("src/site-pack/installation-required.json");
const publicHashes: Partial<Record<string, { recorded: string; exported: string }>> =
  historicalPublicHashes;
await transaction(async (db) => {
  await db.query("SELECT pg_advisory_xact_lock(90871321)");
  await db.query(
    "SELECT set_config('shop.business_time_zone', $1, true), set_config('shop.initial_cash_policy', $2, true)",
    [operations.timeZone, JSON.stringify(operations.cash)],
  );
  await db.query(
    "CREATE SCHEMA IF NOT EXISTS shop; CREATE TABLE IF NOT EXISTS shop.migrations(name text PRIMARY KEY,hash text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
  );
  for (const name of (await readdir("database"))
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    const sql = await readFile(`database/${name}`, "utf8");
    const hash = createHash("sha256").update(sql).digest("hex");
    const old = await db.query(
      "SELECT hash FROM shop.migrations WHERE name=$1",
      [name],
    );
    if (old.rowCount) {
      if (old.rows[0].hash === hash) continue;
      const publicHash = stock ? publicHashes[name] : undefined;
      if (publicHash?.exported === hash && publicHash.recorded === old.rows[0].hash)
        continue;
      throw Error(`Applied migration ${name} changed`);
    }
    await db.query(sql);
    await db.query("INSERT INTO shop.migrations(name,hash) VALUES($1,$2)", [
      name,
      hash,
    ]);
    console.log(`Applied ${name}`);
  }
});
await pool.end();
