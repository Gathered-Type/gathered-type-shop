import { prepareSite } from "./prepare-site.mjs";

prepareSite();

// Runs the shop's due jobs once through the running server, for a scheduled task (every minute) or a manual check from the container terminal.
const port = process.env.PORT || "3210";
if (!process.env.JOB_TOKEN) throw Error("JOB_TOKEN is required");
// During a deploy the task can land in a container that is still migrating, and
// schedulers can alert on the first failed run. Wait out startup, not a dead server.
const startupWait = Number(process.env.JOBS_STARTUP_WAIT_MS ?? 120_000);
const retryDelay = Number(process.env.JOBS_STARTUP_RETRY_MS ?? 2_000);
const started = Date.now();
// Shared across attempts so the run stays inside a five-minute scheduler timeout.
const signal = AbortSignal.timeout(240_000);
async function post() {
  while (true) {
    try {
      return await fetch(`http://127.0.0.1:${port}/shop-api/jobs`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.JOB_TOKEN}` },
        signal,
      });
    } catch (error) {
      if (
        error?.cause?.code !== "ECONNREFUSED" ||
        Date.now() - started >= startupWait
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
}
const response = await post();
const body = await response.text();
console.log(body);
if (!response.ok) process.exitCode = 1;
