import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type Server } from "node:https";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile as callbackExecFile } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(callbackExecFile);
let directory: string, port: number, server: Server;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "shop-ghost-tls-"));
  await execFile("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=ghost.test",
    "-addext",
    "subjectAltName=DNS:ghost.test",
    "-keyout",
    join(directory, "key.pem"),
    "-out",
    join(directory, "cert.pem"),
  ]);
  server = createServer(
    {
      key: await readFile(join(directory, "key.pem")),
      cert: await readFile(join(directory, "cert.pem")),
    },
    (req, res) => {
      if (req.url === "/hang") return;
      if (req.url === "/large") {
        res.end(Buffer.alloc(1024 * 1024 + 1, "x"));
        return;
      }
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "https://outside.invalid/" });
        res.end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (!Number(req.headers["content-length"])) {
        res.writeHead(413);
        res.end("A bounded Content-Length is required");
        return;
      }
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () =>
        res.end(
          JSON.stringify({
            host: req.headers.host,
            sni: (req.socket as any).servername,
            authorization: req.headers.authorization,
            contentLength: req.headers["content-length"],
            transferEncoding: req.headers["transfer-encoding"] || null,
            body,
          }),
        ),
      );
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => {
  server?.closeAllConnections();
  if (server)
    await new Promise<void>((resolve) => server.close(() => resolve()));
  if (directory) await rm(directory, { recursive: true });
});

async function call(
  path = "/",
  options: {
    trusted?: boolean;
    host?: string;
    ip?: string;
    appEnv?: string;
    timeout?: number;
  } = {},
) {
  const host = options.host || "ghost.test";
  const origin = `https://${host}:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    APP_ENV: options.appEnv || "production",
    GHOST_URL: origin,
    GHOST_ORIGIN_IP: options.ip || "127.0.0.1",
    NODE_TLS_REJECT_UNAUTHORIZED: "0",
  };
  // Deliberately try an unsafe global TLS setting: the transport must still
  // verify certificates explicitly. Only this synthetic CA is trusted here.
  delete env.NODE_EXTRA_CA_CERTS;
  if (options.trusted !== false)
    env.NODE_EXTRA_CA_CERTS = join(directory, "cert.pem");
  const code = `import {ghostFetch} from './src/server/ghost-transport.ts';
    try {const r=await ghostFetch(${JSON.stringify(origin + path)},{method:'POST',headers:{Authorization:'Ghost synthetic-test-token'},body:'{"sample":"ខ្មែរ"}',signal:AbortSignal.timeout(${options.timeout || 3000})});console.log(JSON.stringify({status:r.status,body:await r.text(),location:r.headers.get('location')}));}
    catch(e){console.error(e.code||e.message);process.exitCode=1;}`;
  const result = await execFile(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    { env, timeout: 10000 },
  );
  return JSON.parse(result.stdout);
}
it("pins the connection IP while preserving the verified Host/SNI, authorization and JSON body", async () => {
  const result = await call();
  expect(result.status).toBe(200);
  expect(JSON.parse(result.body)).toEqual({
    host: `ghost.test:${port}`,
    sni: "ghost.test",
    authorization: "Ghost synthetic-test-token",
    contentLength: String(Buffer.byteLength('{"sample":"ខ្មែរ"}')),
    transferEncoding: null,
    body: '{"sample":"ខ្មែរ"}',
  });
});
it("rejects an untrusted certificate even if global Node TLS verification was disabled", async () => {
  await expect(call("/", { trusted: false })).rejects.toThrow(
    "SELF_SIGNED_CERT",
  );
});
it("rejects a trusted certificate for the wrong hostname", async () => {
  await expect(call("/", { host: "wrong.test" })).rejects.toThrow(
    "CERT_ALTNAME_INVALID",
  );
});
it("does not follow redirects with Ghost credentials", async () => {
  expect(await call("/redirect")).toMatchObject({
    status: 302,
    location: "https://outside.invalid/",
  });
});
it("bounds response size and aborts stalled requests", async () => {
  await expect(call("/large")).rejects.toThrow("size limit");
  await expect(call("/hang", { timeout: 100 })).rejects.toThrow("ABORT_ERR");
});
it("refuses invalid IPs and nonproduction origin overrides", async () => {
  await expect(call("/", { ip: "outside.invalid" })).rejects.toThrow(
    "Invalid private Ghost origin",
  );
  await expect(call("/", { appEnv: "beta" })).rejects.toThrow(
    "Invalid private Ghost origin",
  );
});
