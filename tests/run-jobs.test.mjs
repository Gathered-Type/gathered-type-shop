import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";

const listen = (server, port = 0) =>
  new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve(server.address().port)),
  );
const close = (server) => new Promise((resolve) => server.close(resolve));
function run(port, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["tools/run-jobs.mjs"], {
      env: {
        ...process.env,
        PORT: String(port),
        JOB_TOKEN: "test-token",
        JOBS_STARTUP_RETRY_MS: "50",
        ...env,
      },
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => resolve({ code, output }));
  });
}
const respond = (status, seen = []) =>
  createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.statusCode = status;
    res.end('{"ok":true}');
  });

test("waits for a server that is still starting, then runs the jobs once", async () => {
  const free = createServer();
  const port = await listen(free);
  await close(free);
  const seen = [];
  const late = respond(200, seen);
  const running = run(port, { JOBS_STARTUP_WAIT_MS: "10000" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await listen(late, port);
  const result = await running;
  await close(late);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(seen, ["Bearer test-token"]);
});

test("still fails when the server never starts", async () => {
  const free = createServer();
  const port = await listen(free);
  await close(free);
  const result = await run(port, { JOBS_STARTUP_WAIT_MS: "200" });
  assert.notEqual(result.code, 0);
});

test("does not retry a server error, which remains a visible failure", async () => {
  const seen = [];
  const failing = respond(500, seen);
  const port = await listen(failing);
  const result = await run(port);
  await close(failing);
  assert.equal(result.code, 1);
  assert.equal(seen.length, 1);
});
