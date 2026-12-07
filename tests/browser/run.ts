import { fork, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const shop = fork(
  fileURLToPath(new URL("./start-test-shop.ts", import.meta.url)),
  [],
  {
    env: { ...process.env, NODE_ENV: "production" },
    execArgv: ["--import", "tsx"],
  },
);
const stopped = once(shop, "exit");
let suite: ChildProcess | undefined;

function stop(signal: NodeJS.Signals) {
  suite?.kill(signal);
  shop.kill(signal);
}
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));
shop.once("exit", () => suite?.kill("SIGTERM"));

try {
  const origin: string = await Promise.race([
    once(shop, "message").then(([origin]) => origin),
    stopped.then(() => {
      throw new Error("The owned browser test shop could not start and seed.");
    }),
  ]);
  suite = spawn(
    process.execPath,
    [require.resolve("@playwright/test/cli"), "test", ...process.argv.slice(2)],
    {
      env: { ...process.env, PLAYWRIGHT_BASE_URL: origin },
      stdio: "inherit",
    },
  );
  const [code, signal] = await once(suite, "exit");
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
} finally {
  if (shop.exitCode === null && !shop.signalCode) shop.kill("SIGTERM");
  await stopped;
}
