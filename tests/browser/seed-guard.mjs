import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";

test("a valid test database URL cannot seed an already running shop", async (t) => {
  let requests = 0;
  const existing = createServer((_request, response) => {
    requests++;
    response.end("{}");
  });
  existing.listen(0, "127.0.0.1");
  await once(existing, "listening");
  t.after(() => existing.close());
  const origin = `http://127.0.0.1:${existing.address().port}`;

  const launcher = spawn(
    process.execPath,
    ["--import", "tsx", "tests/browser/run.ts"],
    {
      env: {
        ...process.env,
        APP_ENV: "local",
        APP_URL: origin,
        PLAYWRIGHT_BASE_URL: origin,
        DATABASE_URL: "postgres://test:invented@127.0.0.1:1/mismatch_test",
        PAYMENT_PROVIDER: "mock",
        BOOTSTRAP_EMAIL: "browser@example.test",
        BOOTSTRAP_PASSWORD: "only-for-this-browser-check",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let error = "";
  launcher.stderr.setEncoding("utf8").on("data", (data) => (error += data));
  const [code] = await once(launcher, "close");

  assert.equal(code, 1, error);
  assert.match(error, /EADDRINUSE/);
  assert.equal(requests, 0);
});
