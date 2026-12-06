import { pool } from "../src/server/db";
import { readFile } from "node:fs/promises";
import {
  discoverMarketingContacts,
  refreshMarketingFacts,
  importMarketingConsent,
} from "../src/server/marketing";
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
  const count = (
    await pool.query(
      "WITH source AS (SELECT lower(btrim(customer->>'email')) AS email FROM shop.orders WHERE COALESCE(customer->>'email','')<>'' UNION SELECT lower(btrim(data->>'email')) FROM shop.customers WHERE NOT archived AND COALESCE(data->>'email','')<>'' UNION SELECT lower(btrim(email)) FROM shop.consents WHERE status='opt-in' AND provenance='shop-form-v1') SELECT count(*)::int AS count FROM source",
    )
  ).rows[0].count;
  const manifest = process.argv
    .find((s) => s.startsWith("--consents="))
    ?.slice(11);
  const consentResult = manifest
    ? await importMarketingConsent(
        JSON.parse(await readFile(manifest, "utf8")),
        apply,
      )
    : null;
  let created = 0;
  if (apply) {
    for (let i = 0; i < 1000; i++) {
      const n = await discoverMarketingContacts(true);
      created += n;
      if (n < 100) break;
    }
    await refreshMarketingFacts(1000);
  }
  console.log(
    JSON.stringify(
      {
        mode: apply ? "applied" : "dry-run",
        distinctSourceEmails: count,
        sourceCountNote:
          "Before email validation and existing-contact matching",
        created,
        enrollmentPolicy:
          "owner-directed customer enrollment; existing opt-outs and suppressions preserved",
        confirmationEmailsQueued: 0,
        consentEvidence: consentResult,
      },
      null,
      2,
    ),
  );
} catch {
  console.error(
    "Backfill failed. Verify the explicit target and database; no credentials or contacts are logged.",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
