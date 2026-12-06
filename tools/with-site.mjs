import { spawnSync } from "node:child_process";
import { prepareSite } from "./prepare-site.mjs";

const [command, ...args] = process.argv.slice(2);
if (!command) throw Error("Usage: node tools/with-site.mjs <local command> [args]");
prepareSite();
const result = spawnSync(command, args, { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
