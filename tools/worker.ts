import { prepareSite } from "./prepare-site.mjs";

prepareSite();
const [{ runJobs }, { pool }, { settleScheduledBackup }] = await Promise.all([
  import("../src/server/jobs"),
  import("../src/server/db"),
  import("../src/server/database-backup"),
]);
console.log(await runJobs());
await settleScheduledBackup();
await pool.end();
