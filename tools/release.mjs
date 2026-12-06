import { spawnSync } from "node:child_process";
import { prepareSite } from "./prepare-site.mjs";

prepareSite();
for (const script of ["db:migrate", "payload:migrate"]) {
  const result = spawnSync("pnpm", ["run", script], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
