import { pool } from "../src/server/db";
import { readFile } from "node:fs/promises";
import { importMarketingConsent } from "../src/server/marketing";
const apply = process.argv.includes("--apply");
try {
  const target = new URL(process.env.DATABASE_URL || ""),
    expected =
      target.hostname + ":" + (target.port || "5432") + target.pathname;
  if (
    apply &&
    process.argv.find((s) => s.startsWith("--target="))?.slice(9) !== expected
  )
    throw Error(
      "Apply requires --target=host:port/database for the intended database",
    );
  const manifest = process.argv
    .find((s) => s.startsWith("--consents="))
    ?.slice(11);
  if (!manifest) throw Error("A reviewed consent manifest is required");
  const result = await importMarketingConsent(
    JSON.parse(await readFile(manifest, "utf8")),
    apply,
  );
  console.log(JSON.stringify(result, null, 2));
} catch {
  console.error(
    "Backfill failed. Supply --consents with reviewed evidence and verify the target database; no credentials or contacts are logged.",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
