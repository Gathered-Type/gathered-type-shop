import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { businessDay, shiftDay } from "../../src/domain/analytics";
import {
  emptySheetFields,
  proposeResellerImportProfile,
  type ResellerGrid,
} from "../../src/domain/reseller-import";
import type { ResellerDocumentFile } from "../../src/domain/resellers";
import type { Actor } from "../../src/domain/types";
import {
  transcribeResellerPaymentSlip,
  transcribeResellerSheet,
} from "../../src/server/reseller-reading";
import { product } from "./fixtures";
import { minimalResellerPdf } from "./reseller-pdf-fixture";

const database = new URL(
  process.env.TEST_DATABASE_URL ?? "postgres://invalid/",
);
if (
  !["127.0.0.1", "localhost"].includes(database.hostname) ||
  !database.pathname.endsWith("_test")
)
  throw Error("Use a separate loopback *_test database");
process.env.DATABASE_URL = database.toString();
process.env.APP_ENV = "local";
process.env.PAYLOAD_SECRET = "reseller-reading-test-only-not-a-runtime-secret";
const admin: Actor = { id: "read-admin", role: "admin" };
const manager: Actor = { id: "read-manager", role: "manager" };
const cashier: Actor = { id: "read-cashier", role: "cashier" };
const reader: Actor = { id: "read-reader", role: "reader" };
vi.mock("../../src/server/auth", async (original) => {
  const auth = await original<typeof import("../../src/server/auth")>();
  return {
    ...auth,
    actor: async (headers: Headers) => {
      const staff = [admin, manager, cashier, reader].find(
        (a) => a.id === headers.get("x-test-staff"),
      );
      if (!staff) throw new auth.ShopError("Sign in to continue", 401);
      return staff;
    },
  };
});
const { pool } = await import("../../src/server/db");
const r = await import("../../src/server/resellers");
const profiles = await import("../../src/server/reseller-import-profiles");
const reads = await import("../../src/server/reseller-imports");
const routes = await import("../../src/app/shop-api/[...path]/route");

const grid: ResellerGrid = {
  headers: ["Item Code", "Description", "Qty", "Unit Price", "Total"],
  rows: [["BOOK1", "Synthetic Reader", "1", "$ 1.21", "$ 1.21"]],
  fields: {
    ...emptySheetFields(),
    totalQuantity: "1",
    totalAmount: "1.21",
    statementNumber: "FICTIONAL-0123",
  },
};
const slip = {
  amount: "$ 1.21",
  currency: "USD",
  date: "2037-08-18",
  bankReference: "TEST-REFERENCE",
  depositor: "Synthetic depositor",
  accountName: "Synthetic account",
  accountNumber: "00000123",
};
const reply = (data: unknown) => completion(JSON.stringify(data));
const completion = (
  content: unknown,
  finish_reason = "stop",
  refusal?: string,
) => ({ choices: [{ finish_reason, message: { content, refusal } }] });
const testKey = "synthetic-test-authorization";
type Recorded = {
  path: string;
  headers: Headers;
  body: {
    model: string;
    plugins?: unknown;
    messages: [{ content: string }, { content: [{ text: string }, unknown] }];
  };
};
type MockReply =
  | { choices: readonly unknown[] }
  | {
      json: unknown | ((headers: Headers) => unknown);
      status?: number;
      delay?: number;
      beforeReply?: () => Promise<void>;
    };
let calls: Recorded[] = [];
let results: MockReply[] = [];
const provider = createServer(async (req, res) => {
  const pieces: Buffer[] = [];
  for await (const data of req) pieces.push(data);
  const body = JSON.parse(Buffer.concat(pieces).toString());
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (typeof value === "string") headers.set(name, value);
  calls.push({ path: req.url ?? "", headers, body });
  const next = results.shift();
  const wrapped = next && "json" in next ? next : undefined;
  await wrapped?.beforeReply?.();
  if (wrapped?.delay)
    await new Promise((done) => setTimeout(done, wrapped.delay));
  res.writeHead(wrapped?.status ?? (next ? 200 : 503), {
    "Content-Type": "application/json",
  });
  const json =
    typeof wrapped?.json === "function" ? wrapped.json(headers) : wrapped?.json;
  res.end(JSON.stringify(json ?? next ?? { error: "Unexpected mock call" }));
});

beforeAll(async () => {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const name of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${name}`, "utf8"));
});
beforeEach(async () => {
  calls = [];
  results = [];
  vi.stubEnv(
    "OPENROUTER_BASE_URL",
    `http://127.0.0.1:${(provider.address() as AddressInfo).port}/api/v1/`,
  );
  vi.stubEnv("OPENROUTER_API_KEY", testKey);
  vi.stubEnv("RESELLER_READING_MODEL", undefined);
  vi.stubEnv("RESELLER_READING_FAST_MODEL", undefined);
  await pool.query(
    "TRUNCATE shop.resellers,shop.reseller_requests,shop.reseller_documents,shop.products,shop.audit,shop.rate_limits CASCADE",
  );
  await pool.query(
    "UPDATE shop.settings SET data='{\"version\":1,\"readDocuments\":false}' WHERE key='resellers'",
  );
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  provider.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    provider.close((error) => (error ? reject(error) : resolve())),
  );
  await pool.end();
});

const day = () => businessDay();
const fakeFile = (
  contentType: ResellerDocumentFile["document"]["contentType"],
) => ({
  content: Buffer.from("test document bytes"),
  document: { contentType },
});

async function setup() {
  const reseller = await r.createReseller(manager, {
    key: randomUUID(),
    nameEn: "Synthetic Consignee",
    taxMode: "none",
    notes: "manager-private-notes",
  });
  const book = product({
    id: "book",
    sku: "BOOK1",
    price: 173,
    title: { en: "Synthetic Reader", km: "សៀវភៅ" },
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
  const delivery = await r.recordResellerDelivery(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    kind: "opening",
    deliveredOn: day(),
    items: [{ productId: book.id, quantity: 5, retailUnit: 173 }],
    notes: "private-delivery-note",
  });
  return { reseller, delivery };
}

const pdf = () =>
  new File([minimalResellerPdf()], "fixture.pdf", {
    type: "application/pdf",
  });
const csv = (name = "fixture.csv") =>
  new File(
    [
      "Item Code,Description,Qty,Unit Price,Total\r\nBOOK1,Synthetic Reader,1,$ 1.21,$ 1.21",
    ],
    name,
  );
const upload = (resellerId: string, file = pdf(), kind = "sales-sheet") =>
  r.uploadResellerDocument(cashier, {
    key: randomUUID(),
    resellerId,
    kind,
    file,
  });
const enable = () =>
  r.saveResellerSettings(admin, {
    key: randomUUID(),
    version: 1,
    readDocuments: true,
  });
const get = (path: string, a: Actor) => request(path, a);
const post = (path: string, a: Actor, input: unknown) =>
  request(path, a, input);
function request(path: string, a: Actor, body?: unknown) {
  const method = body === undefined ? "GET" : "POST";
  const req = new Request(`http://localhost:3210/shop-api/resellers/${path}`, {
    method,
    headers: { "x-test-staff": a.id, "Content-Type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const params = {
    params: Promise.resolve({
      path: new URL(req.url).pathname.split("/").slice(2),
    }),
  };
  return method === "POST" ? routes.POST(req, params) : routes.GET(req, params);
}

it("sends structured data-only image/PDF prompts with private provider routing and no identifying headers", async () => {
  results.push(reply(grid), reply(slip));
  await expect(
    transcribeResellerSheet(fakeFile("image/jpeg"), "strong", {
      headers: [grid.headers],
      codes: ["BOOK1"],
    }),
  ).resolves.toMatchObject({ data: grid, model: "anthropic/claude-opus-5.5" });
  await expect(
    transcribeResellerPaymentSlip(fakeFile("application/pdf")),
  ).resolves.toMatchObject({ data: slip, model: "anthropic/claude-haiku-5.5" });
  const [image, pdfCall] = calls;
  expect(image.path).toBe("/api/v1/chat/completions");
  expect(image.headers.get("authorization")).toBe(`Bearer ${testKey}`);
  for (const name of [
    "http-referer",
    "x-title",
    "x-openrouter-title",
    "x-openrouter-categories",
  ])
    expect(image.headers.has(name)).toBe(false);
  expect(JSON.stringify(image.body)).not.toContain(testKey);
  expect(image.body).toMatchObject({
    max_tokens: 16000,
    provider: { require_parameters: true, data_collection: "deny", zdr: true },
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "sales_sheet_grid",
        strict: true,
        schema: {
          required: ["headers", "rows", "fields"],
          additionalProperties: false,
        },
      },
    },
  });
  expect(image.body.messages[0].content).toContain("untrusted data");
  expect(image.body.messages[1].content[0].text).toContain('["BOOK1"]');
  expect(image.body.messages[1].content[1]).toEqual({
    type: "image_url",
    image_url: {
      url:
        "data:image/jpeg;base64," +
        Buffer.from("test document bytes").toString("base64"),
    },
  });
  expect(pdfCall.body.messages[1].content[1]).toMatchObject({
    type: "file",
    file: {
      filename: "document.pdf",
      file_data: expect.stringMatching(/^data:application\/pdf;base64,/),
    },
  });
  expect(pdfCall.body.plugins).toEqual([
    { id: "file-parser", pdf: { engine: "native" } },
  ]);
});

it.each([
  [completion(null, "stop", "provider refusal details"), "refused"],
  [completion(" ", "stop"), "empty"],
  [{ choices: [] }, "empty"],
  [completion("{", "stop"), "invalid-json"],
  [completion(JSON.stringify(grid), "length"), "truncated"],
  [
    reply({ ...grid, fields: { ...grid.fields, extra: testKey } }),
    "invalid-response",
  ],
  [reply({ ...grid, rows: [["invalid\u0000cell"]] }), "invalid-response"],
  [
    reply({ ...grid, rows: Array.from({ length: 301 }, () => grid.rows[0]) }),
    "invalid-response",
  ],
  [{ status: 502, json: { error: testKey } }, "provider-error"],
] as const)(
  "returns a safe typed failure for an unreadable provider response (%#)",
  async (mock, failure) => {
    results.push(mock);
    const result = await transcribeResellerSheet(
      fakeFile("image/jpeg"),
      "fast",
    );
    expect(result).toEqual({
      model: "anthropic/claude-haiku-5.5",
      data: null,
      failure,
    });
    expect(JSON.stringify(result)).not.toContain(testKey);
  },
);

it("bounds timeouts and omits the key from logging and failure values", async () => {
  results.push({ delay: 100, json: reply(grid) });
  const warn = vi.spyOn(console, "warn"),
    error = vi.spyOn(console, "error");
  try {
    const result = await transcribeResellerSheet(
      fakeFile("image/jpeg"),
      "fast",
      undefined,
      20,
    );
    expect(result.failure).toBe("timeout");
    expect(
      JSON.stringify([...warn.mock.calls, ...error.mock.calls, result]),
    ).not.toContain(testKey);
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
});

it("versions, audits, deactivates and idempotently replays manager-confirmed profiles", async () => {
  const { reseller } = await setup();
  const guessed = await post("import-profiles/propose", manager, {
    headers: grid.headers,
    rows: grid.rows,
    sourceKind: "image",
  });
  expect(guessed.status).toBe(200);
  const draft = {
    ...(await guessed.json()),
    aliases: [
      { kind: "description", value: "Reader Special", productId: "book" },
    ],
    rowOrder: ["book"],
  };
  const command = {
    key: randomUUID(),
    resellerId: reseller.id,
    profile: draft,
  };
  expect((await post("import-profiles", cashier, command)).status).toBe(403);
  expect((await get(`${reseller.id}/import-profiles`, reader)).status).toBe(
    403,
  );
  const created = await (
    await post("import-profiles", manager, command)
  ).json();
  expect(created).toMatchObject({
    version: 1,
    name: "Sales sheet",
    active: true,
    actor: manager.id,
  });
  await expect(
    profiles.saveResellerImportProfile(manager, {
      ...command,
      key: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 409 });
  const edit = {
    ...command,
    key: randomUUID(),
    profileId: created.id,
    version: 1,
    profile: { ...draft, name: "Synthetic revised" },
  };
  const edited = await profiles.saveResellerImportProfile(admin, edit);
  expect(edited).toMatchObject({
    version: 2,
    name: "Synthetic revised",
    createdAt: created.createdAt,
    actor: admin.id,
  });
  await expect(
    profiles.saveResellerImportProfile(admin, { ...edit, key: randomUUID() }),
  ).rejects.toMatchObject({ status: 409 });
  const inactive = await profiles.deactivateResellerImportProfile(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    profileId: created.id,
    version: 2,
  });
  expect(inactive).toMatchObject({ version: 3, active: false });
  expect(
    await (await get(`${reseller.id}/import-profiles`, manager)).json(),
  ).toEqual({ profiles: [inactive] });
  expect(await profiles.saveResellerImportProfile(admin, edit)).toEqual(edited);
  expect(
    await (await post("import-profiles", manager, command)).json(),
  ).toEqual(created);
  expect(
    (
      await pool.query(
        "SELECT version,active FROM shop.reseller_import_profiles WHERE id=$1 ORDER BY version",
        [created.id],
      )
    ).rows,
  ).toEqual([
    { version: 1, active: true },
    { version: 2, active: true },
    { version: 3, active: false },
  ]);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.audit WHERE action LIKE 'reseller-import-profile-%'",
      )
    ).rows[0].n,
  ).toBe(3);
});

it("parses and caches spreadsheet reviews while reading is off and verifies upload content over the filename", async () => {
  const { reseller } = await setup();
  await expect(
    upload(reseller.id, csv("disguised.xlsx")),
  ).rejects.toMatchObject({ status: 415 });
  await expect(
    upload(reseller.id, new File([new Uint8Array(5_000_001)], "big.csv")),
  ).rejects.toMatchObject({ status: 413 });
  const form = new FormData();
  form.set("key", randomUUID());
  form.set("resellerId", reseller.id);
  form.set("kind", "sales-sheet");
  form.set("file", csv());
  const response = await routes.POST(
    new Request("http://localhost:3210/shop-api/resellers/documents", {
      method: "POST",
      body: form,
      headers: { "x-test-staff": cashier.id },
    }),
    { params: Promise.resolve({ path: ["resellers", "documents"] }) },
  );
  expect(response.status).toBe(200);
  const doc = await response.json();
  const raw = await get(`documents/${doc.id}`, cashier);
  expect(raw.headers.get("content-disposition")).toBe(
    'attachment; filename="document.csv"',
  );
  expect(raw.headers.get("cache-control")).toBe("private, no-store");
  expect(raw.headers.get("content-type")).toBe("text/csv");
  const path = `documents/${doc.id}/read-sales-sheet`;
  expect((await post(path, cashier, { resellerId: reseller.id })).status).toBe(
    403,
  );
  const first = await (
    await post(path, manager, { resellerId: reseller.id })
  ).json();
  expect(first).toMatchObject({
    status: "read",
    review: {
      path: "spreadsheet",
      learningNeeded: true,
      totals: { expectedDue: 121 },
    },
  });
  const profile = await profiles.saveResellerImportProfile(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    profile: first.review.proposal,
  });
  const next = await reads.readResellerSalesSheet(manager, doc.id, {
    resellerId: reseller.id,
  });
  expect(next).toMatchObject({
    status: "read",
    review: { profile, learningNeeded: false },
    attempts: first.attempts,
  });
  expect(next.review.lines[0].match.kind).toBe("alias");
  expect(
    await (await get(`${reseller.id}/sales-review`, manager)).json(),
  ).toMatchObject({
    path: "manual",
    profile,
    lines: [{ held: 5, quantity: 0 }],
  });
  expect((await r.readResellerDocument(manager, doc.id)).reading).toMatchObject(
    { model: null, path: "spreadsheet", readAt: first.attempts[0].readAt },
  );
  await enable();
  await expect(
    reads.readResellerSalesSheet(manager, doc.id, {
      resellerId: reseller.id,
      reread: true,
    }),
  ).resolves.toMatchObject({ review: { path: "spreadsheet" } });
  expect(calls).toHaveLength(0);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.reseller_sales_reports",
      )
    ).rows[0].n,
  ).toBe(0);
});

it("honors both the admin switch and the key, then learns using the strong model exactly once", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id);
  const run = () =>
    reads.readResellerSalesSheet(manager, doc.id, { resellerId: reseller.id });
  await expect(run()).resolves.toMatchObject({
    status: "could-not-read",
    failure: "disabled",
    review: { path: "manual" },
  });
  await enable();
  vi.stubEnv("OPENROUTER_API_KEY", undefined);
  await expect(run()).resolves.toMatchObject({ failure: "disabled" });
  expect(calls).toHaveLength(0);
  vi.stubEnv("OPENROUTER_API_KEY", testKey);
  vi.stubEnv("RESELLER_READING_MODEL", "test/strong");
  results.push(reply(grid));
  await expect(run()).resolves.toMatchObject({
    status: "read",
    review: { path: "strong-model", learningNeeded: true },
  });
  expect(calls.map((r) => r.body.model)).toEqual(["test/strong"]);
});

it("retries a failed fast check once with the strong model, stores checks and caches across concurrent requests", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id);
  await enable();
  await profiles.saveResellerImportProfile(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    profile: proposeResellerImportProfile({ ...grid, sourceKind: "image" }),
  });
  const flawed = { ...grid, rows: [grid.rows[0].with(4, "$ 1.00")] };
  results.push(reply(flawed), reply(grid));
  const run = (reread = false) =>
    reads.readResellerSalesSheet(manager, doc.id, {
      resellerId: reseller.id,
      reread,
    });
  const first = await run();
  const cached = await run();
  expect(first).toEqual(cached);
  expect(
    (
      await pool.query("SELECT count FROM shop.rate_limits WHERE key=$1", [
        `reseller-reading:${manager.id}`,
      ])
    ).rows[0].count,
  ).toBe(2);
  expect(first.review).toMatchObject({
    path: "strong-model",
    learningNeeded: false,
    flags: [],
    recordingBlocked: false,
  });
  expect(first.attempts).toMatchObject([
    {
      path: "fast-model",
      flags: ["printed-amount-mismatch", "line-arithmetic"],
    },
    { path: "strong-model", flags: [] },
  ]);
  expect(calls.map((call) => call.body.model)).toEqual([
    "anthropic/claude-haiku-5.5",
    "anthropic/claude-opus-5.5",
  ]);
  expect(calls[0].body.messages[1].content[0].text).toContain('"BOOK1"');
  expect((await r.readResellerDocument(manager, doc.id)).reading).toMatchObject(
    {
      model: "anthropic/claude-opus-5.5",
      path: "strong-model",
      flags: [],
      data: grid,
      attempts: first.attempts,
    },
  );
  results.push(reply(grid));
  await expect(run(true)).resolves.toMatchObject({
    review: { path: "fast-model" },
  });
  expect(calls).toHaveLength(3);
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.audit WHERE action='reseller-document-read'",
      )
    ).rows[0].n,
  ).toBe(2);
});

it("refuses to record from a non-USD read without changing holdings or attaching the sheet", async () => {
  const { reseller } = await setup();
  const file = new File(
    [
      "Item Code,Description,Qty,Unit Price (៛),Total\nBOOK1,Synthetic Reader,1,4200,4200",
    ],
    "riel.csv",
  );
  const doc = await upload(reseller.id, file);
  await expect(
    reads.readResellerSalesSheet(manager, doc.id, { resellerId: reseller.id }),
  ).resolves.toMatchObject({
    review: {
      recordingBlocked: true,
      unsupportedCurrency: true,
      lines: [{ printed: { unit: null, amount: null } }],
    },
  });
  const input = {
    key: randomUUID(),
    resellerId: reseller.id,
    periodStart: day(),
    periodEnd: day(),
    items: [{ productId: "book", quantity: 1 }],
  };
  await expect(
    r.recordResellerSalesReport(manager, { ...input, documentIds: [doc.id] }),
  ).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("currency other than USD"),
  });
  expect((await r.resellerDetail(manager, reseller.id)).holdings[0].held).toBe(
    5,
  );
  expect(
    (await r.readResellerDocument(manager, doc.id)).document.recordId,
  ).toBeNull();
  await expect(
    r.recordResellerSalesReport(manager, input),
  ).resolves.toMatchObject({ resellerId: reseller.id });
});

it("uses the supplied period end for cached spreadsheet and manual review holdings", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id, csv());
  const older = shiftDay(day(), -1);
  const run = (periodEnd: string) =>
    reads.readResellerSalesSheet(manager, doc.id, {
      resellerId: reseller.id,
      periodEnd,
    });
  const previous = await run(older);
  expect(previous.review).toMatchObject({
    recordingBlocked: true,
    lines: [{ held: 0, flags: expect.arrayContaining(["over-held"]) }],
  });
  expect((await run(day())).review.lines[0]).toMatchObject({
    held: 5,
    expectedAmount: 121,
  });
  const manual = await get(
    `${reseller.id}/sales-review?periodEnd=${older}`,
    manager,
  );
  expect(await manual.json()).toMatchObject({ lines: [] });
});

it("coalesces twelve concurrent document reads without blocking unrelated database work", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id);
  await enable();
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  results.push({
    json: reply(grid),
    beforeReply: () => {
      arrived.resolve();
      return release.promise;
    },
  });
  const run = () =>
    reads.readResellerSalesSheet(manager, doc.id, { resellerId: reseller.id });
  const first = run();
  const rivals: Promise<unknown>[] = [];
  try {
    await arrived.promise;
    rivals.push(...Array.from({ length: 11 }, run));
    const outcome = Promise.allSettled(rivals);
    const meanwhile = Promise.race([
      Promise.all([outcome, pool.query("SELECT 1 AS available")]),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Database work was blocked by transcription")),
          1500,
        ).unref(),
      ),
    ]);
    const [others, unrelated] = await meanwhile;
    for (const result of others) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({
          status: 409,
          message: expect.stringContaining("already being read"),
        });
    }
    expect(unrelated.rows[0]).toEqual({ available: 1 });
    expect(calls).toHaveLength(1);
    expect(pool.waitingCount).toBe(0);
  } finally {
    release.resolve();
    await Promise.allSettled([first, ...rivals]);
  }
  expect(await first).toMatchObject({ status: "read" });
  expect(await run()).toEqual(await first);
  expect(calls).toHaveLength(1);
});

it("reclaims an expired document read after a worker stops", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id);
  await enable();
  await pool.query(
    "UPDATE shop.reseller_documents SET read_claim=$2,read_claim_expires_at=now()-interval '1 second' WHERE id=$1",
    [doc.id, randomUUID()],
  );
  results.push(reply(grid));
  await expect(
    reads.readResellerSalesSheet(manager, doc.id, { resellerId: reseller.id }),
  ).resolves.toMatchObject({ status: "read" });
  expect(
    (
      await pool.query(
        "SELECT read_claim FROM shop.reseller_documents WHERE id=$1",
        [doc.id],
      )
    ).rows[0].read_claim,
  ).toBeNull();
});

it.each(["setting", "key", "allowance"] as const)(
  "rechecks the %s before a strong-model retry",
  async (gate) => {
    const { reseller } = await setup();
    const doc = await upload(reseller.id);
    await enable();
    await profiles.saveResellerImportProfile(manager, {
      key: randomUUID(),
      resellerId: reseller.id,
      profile: proposeResellerImportProfile({ ...grid, sourceKind: "image" }),
    });
    if (gate === "allowance")
      await pool.query(
        "INSERT INTO shop.rate_limits VALUES($1,9,now()+interval '15 minutes')",
        [`reseller-reading:${manager.id}`],
      );
    results.push({
      json: reply({ ...grid, headers: [...grid.headers, "Changed"] }),
      beforeReply: async () => {
        if (gate === "setting") {
          await r.saveResellerSettings(admin, {
            key: randomUUID(),
            version: 2,
            readDocuments: false,
          });
        } else if (gate === "key") {
          vi.stubEnv("OPENROUTER_API_KEY", undefined);
        }
      },
    });
    const result = await reads.readResellerSalesSheet(manager, doc.id, {
      resellerId: reseller.id,
    });
    expect(result).toMatchObject({
      status: "read",
      review: { path: "fast-model" },
      attempts: [
        { failure: null },
        {
          path: "strong-model",
          failure: gate === "allowance" ? "rate-limited" : "disabled",
        },
      ],
    });
    expect(calls).toHaveLength(1);
  },
);

it("opens learning when even the strong read finds changed headers and preserves a valid fast grid if retry fails", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id);
  await enable();
  await profiles.saveResellerImportProfile(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    profile: proposeResellerImportProfile({ ...grid, sourceKind: "image" }),
  });
  const changed = { ...grid, headers: [...grid.headers, "New Notes"] };
  results.push(reply(changed), completion(null, "content_filter"));
  const result = await reads.readResellerSalesSheet(manager, doc.id, {
    resellerId: reseller.id,
  });
  expect(result).toMatchObject({
    status: "read",
    review: { path: "fast-model", learningNeeded: true, profile: null },
    attempts: [{ failure: null }, { path: "strong-model", failure: "refused" }],
  });
  expect(calls).toHaveLength(2);
});

it.each(["authorization", "fragment"] as const)(
  "rejects a provider echo of the API key %s in responses, storage and audit",
  async (echo) => {
    const { reseller } = await setup();
    const doc = await upload(reseller.id);
    await enable();
    const reflected = (headers: Headers) => {
      const authorization = headers.get("authorization")!;
      return echo === "authorization"
        ? authorization
        : authorization.slice(11, 27);
    };
    results.push({
      json: (headers: Headers) =>
        reply({
          ...grid,
          fields: { ...grid.fields, vendor: reflected(headers) },
        }),
    });
    const response = await reads.readResellerSalesSheet(manager, doc.id, {
      resellerId: reseller.id,
    });
    expect(response).toMatchObject({
      status: "could-not-read",
      failure: "invalid-response",
    });
    const db = await pool.query(
      "SELECT d.reading,a.detail FROM shop.reseller_documents d JOIN shop.audit a ON a.target=d.id::text WHERE d.id=$1 AND a.action='reseller-document-read'",
      [doc.id],
    );
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].reading.data).toBeNull();
    expect(JSON.stringify([response, ...db.rows])).not.toContain(
      reflected(calls[0].headers),
    );
  },
);

it("validates payment slips against the supplied amount, rate-limits per staff and never stores the key", async () => {
  const { reseller } = await setup();
  const doc = await upload(reseller.id, pdf(), "payment-slip");
  await enable();
  results.push(reply(slip));
  const path = `documents/${doc.id}/read-payment-slip`;
  const first = await (
    await post(path, manager, { resellerId: reseller.id, expectedAmount: 100 })
  ).json();
  expect(first).toMatchObject({
    status: "read",
    review: {
      printed: slip,
      amount: 121,
      expectedAmount: 100,
      flags: ["payment-amount-mismatch"],
    },
  });
  const cached = await reads.readResellerPaymentSlip(manager, doc.id, {
    resellerId: reseller.id,
    expectedAmount: 121,
  });
  expect(cached.review?.flags).toEqual([]);
  await pool.query("UPDATE shop.rate_limits SET count=10 WHERE key=$1", [
    `reseller-reading:${manager.id}`,
  ]);
  await expect(
    reads.readResellerPaymentSlip(manager, doc.id, {
      resellerId: reseller.id,
      reread: true,
    }),
  ).resolves.toMatchObject({ failure: "rate-limited" });
  expect(calls).toHaveLength(1);
  results.push(reply(slip));
  await expect(
    reads.readResellerPaymentSlip(admin, doc.id, {
      resellerId: reseller.id,
      reread: true,
    }),
  ).resolves.toMatchObject({ status: "read" });
  expect(calls).toHaveLength(2);
  expect(
    JSON.stringify(await r.readResellerDocument(manager, doc.id)),
  ).not.toContain(testKey);
});

it("replaces stale profile and global aliases with an audited sales-report correction", async () => {
  const { reseller } = await setup();
  const other = product({ id: "other", sku: "OTHER" });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    other.id,
    other.sku,
    JSON.stringify(other),
  ]);
  await r.saveResellerAliases(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    aliases: [
      { code: "BOOK1", productId: other.id },
      { kind: "description", code: "Synthetic Reader", productId: "book" },
    ],
  });
  const saved = await profiles.saveResellerImportProfile(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    profile: {
      ...proposeResellerImportProfile({ ...grid, sourceKind: "spreadsheet" }),
      aliases: [
        { kind: "code", value: "BOOK1", productId: other.id },
        { kind: "description", value: "Synthetic Reader", productId: other.id },
      ],
    },
  });
  const doc = await upload(reseller.id, csv());
  const read = () =>
    reads.readResellerSalesSheet(manager, doc.id, { resellerId: reseller.id });
  expect((await read()).review).toMatchObject({
    recordingBlocked: true,
    lines: [
      { match: { kind: "unmatched", conflictingAliases: ["book", "other"] } },
    ],
  });
  const correction = await r.recordResellerSalesReport(manager, {
    key: randomUUID(),
    resellerId: reseller.id,
    periodStart: day(),
    periodEnd: day(),
    items: [
      {
        productId: "book",
        quantity: 1,
        printedCode: "BOOK1",
        printedDescription: "Synthetic Reader",
      },
    ],
    aliases: [{ code: "BOOK1", productId: "book" }],
  });
  expect((await read()).review).toMatchObject({
    recordingBlocked: false,
    profile: {
      id: saved.id,
      version: 2,
      aliases: [
        { kind: "code", value: "BOOK1", productId: "book" },
        { kind: "description", value: "Synthetic Reader", productId: other.id },
      ],
    },
    lines: [{ match: { kind: "alias", book: { productId: "book" } } }],
  });
  const { rows } = await pool.query(
    "SELECT action,detail FROM shop.audit WHERE action IN ('reseller-import-profile-corrected','reseller-report-mappings-confirmed') ORDER BY action",
  );
  expect(rows).toMatchObject([
    {
      action: "reseller-import-profile-corrected",
      detail: {
        reportId: correction.id,
        previousVersion: 1,
        version: 2,
        replacements: [
          { kind: "code", value: "BOOK1", from: "other", to: "book" },
        ],
      },
    },
    {
      action: "reseller-report-mappings-confirmed",
      detail: {
        replacements: [
          { kind: "code", code: "BOOK1", from: "other", to: "book" },
        ],
        pairs: [
          { productId: "book", key: expect.stringMatching(/^[a-f0-9]{64}$/) },
        ],
      },
    },
  ]);
});

it("accepts only confirmed description aliases on the authoritative sales-report route", async () => {
  const { reseller } = await setup();
  const cmd = {
    key: randomUUID(),
    resellerId: reseller.id,
    periodStart: day(),
    periodEnd: day(),
    items: [
      {
        productId: "book",
        quantity: 1,
        printedDescription: "  Synthetic   name  ",
      },
    ],
    aliases: [{ code: "wrong", productId: "book", kind: "description" }],
  };
  await expect(r.recordResellerSalesReport(manager, cmd)).rejects.toMatchObject(
    { status: 400 },
  );
  await r.recordResellerSalesReport(manager, {
    ...cmd,
    aliases: [{ ...cmd.aliases[0], code: "synthetic name" }],
  });
  const row = (
    await pool.query(
      "SELECT normalized_code,kind FROM shop.reseller_code_aliases WHERE reseller_id=$1",
      [reseller.id],
    )
  ).rows[0];
  expect(row).toEqual({
    normalized_code: "synthetic name",
    kind: "description",
  });
});

it("serves the two PDFs privately, applies their distinct roles, and loads a drawn signature", async () => {
  const { reseller, delivery } = await setup();
  const detail = await r.resellerDeliveryDetail(cashier, delivery.id);
  const png = await sharp({
    create: { width: 30, height: 20, channels: 3, background: "#182f58" },
  })
    .png()
    .toBuffer();
  const sig = await upload(
    reseller.id,
    new File([new Uint8Array(png)], "signature.png"),
    "signature",
  );
  await r.acknowledgeResellerDelivery(cashier, {
    key: randomUUID(),
    resellerId: reseller.id,
    id: delivery.id,
    method: "drawn",
    signerName: "Synthetic Receiver",
    signerRole: "Clerk",
    contentsDigest: detail.delivery.contentsDigest,
    documentIds: [sig.id],
  });
  const paths = [
    `deliveries/${delivery.id}/note.pdf`,
    `${reseller.id}/statement.pdf`,
  ];
  expect((await get(paths[0], reader)).status).toBe(403);
  expect((await get(paths[1], cashier)).status).toBe(403);
  for (const [i, path] of paths.entries()) {
    const response = await get(path, i === 0 ? cashier : manager);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const pdfBytes = Buffer.from(await response.arrayBuffer()).toString(
      "latin1",
    );
    expect(pdfBytes).toMatch(/^%PDF-/);
    if (i === 0)
      expect(pdfBytes.match(/\/Subtype \/Image/g)?.length).toBeGreaterThan(1);
  }
});

it("caches failed reads, scopes private documents to their reseller and recovers on explicit request", async () => {
  const { reseller } = await setup();
  const other = await r.createReseller(manager, {
    key: randomUUID(),
    nameEn: "Other consignee",
  });
  const doc = await upload(reseller.id);
  await enable();
  const run = (resellerId: string, reread = false) =>
    reads.readResellerSalesSheet(manager, doc.id, { resellerId, reread });
  await expect(run(other.id)).rejects.toMatchObject({ status: 404 });
  results.push(completion("{"));
  const failed = await run(reseller.id);
  expect(failed).toMatchObject({
    status: "could-not-read",
    failure: "invalid-json",
    review: { path: "manual" },
  });
  expect(await run(reseller.id)).toEqual(failed);
  expect(calls).toHaveLength(1);
  expect((await r.readResellerDocument(manager, doc.id)).reading).toMatchObject(
    { data: null, failure: "invalid-json" },
  );
  results.push(reply(grid));
  await expect(run(reseller.id, true)).resolves.toMatchObject({
    status: "read",
  });
  expect(calls).toHaveLength(2);
});
