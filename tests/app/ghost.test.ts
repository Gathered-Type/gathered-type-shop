import { beforeAll, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Ghost tests require *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.PAYLOAD_SECRET = "ghost-test-only-secret-with-no-live-access";
process.env.GHOST_URL = "http://127.0.0.1:54321";
process.env.GHOST_CONNECTOR_KEY =
  "test-only-connector-key-at-least-32-characters";
process.env.GHOST_ADMIN_KEY = "a".repeat(24) + ":" + "b".repeat(64);
process.env.GHOST_SHOP_NEWSLETTER_EN = "c".repeat(24);
process.env.GHOST_SHOP_NEWSLETTER_KM = "d".repeat(24);
const { pool } = await import("../../src/server/db");
const ghost = await import("../../src/server/ghost");
const { GhostClient } = await import("../../src/server/ghost-client");
const { saveCustomer, customerDetail } =
  await import("../../src/server/customers");
const manager = { id: "ghost-test-manager", role: "manager" as const };
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
});
afterAll(() => pool.end());
const fake = (entries: any[] = []) =>
  ({
    check: async () => ({ ok: true }),
    request: async (path: string) =>
      path.startsWith("entries?") ? { entries } : { ok: true },
    syncCustomer: async () => {},
    syncNewsletter: async () => {},
  }) as unknown as InstanceType<typeof GhostClient>;
it("Ghost starts disabled; staff permissions and version checks apply", async () => {
  const initial = await ghost.ghostStatus(manager);
  expect(initial.settings.enabled).toBe(false);
  expect(initial.adminUrl).toBe("http://127.0.0.1:54321/ghost/");
  expect(JSON.stringify(initial)).not.toContain(process.env.GHOST_ADMIN_KEY);
  expect(JSON.stringify(initial)).not.toContain(
    process.env.GHOST_CONNECTOR_KEY,
  );
  await expect(
    ghost.ghostStatus({ id: "reader", role: "reader" }),
  ).rejects.toThrow();
  await expect(
    ghost.saveGhostSettings(
      manager,
      { enabled: true, version: 2, reason: "test" },
      fake(),
    ),
  ).rejects.toThrow("changed");
  await ghost.saveGhostSettings(
    manager,
    { enabled: true, version: 1, reason: "Owner selected Ghost" },
    fake(),
  );
  expect((await ghost.ghostStatus(manager)).settings.enabled).toBe(true);
});
const entry = {
  id: randomUUID(),
  seq: 1,
  contest: "book-contest",
  created_at: new Date().toISOString(),
  data: {
    name: "Phone contest person",
    phone: "+12025550100",
    email: "",
    locale: "km",
    phoneVerified: false,
    rulesUrl: "https://example.test/rules",
    rulesVersion: 1,
  },
};
it("phone-only entries import durably once without an email or invented authentication identity", async () => {
  expect(await ghost.importGhostEntries(fake([entry]))).toBe(1);
  expect(await ghost.importGhostEntries(fake([]))).toBe(0);
  const saved = (await pool.query("SELECT * FROM shop.ghost_entries")).rows[0];
  const customer = (await customerDetail(manager, saved.customer_id)).customer;
  expect(customer.data.email).toBe("");
  expect(customer.data.phone).toBe(entry.data.phone);
  expect(saved.phone_verified).toBe(false);
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.customers")).rows[0]
      .n,
  ).toBe(1);
});
it("a malformed or reordered entry rolls back the full import batch and cursor", async () => {
  const bad = {
    ...entry,
    id: randomUUID(),
    seq: 2,
    data: { ...entry.data, phoneVerified: true },
  };
  await expect(ghost.importGhostEntries(fake([bad]))).rejects.toThrow();
  expect(
    Number(
      (await pool.query("SELECT entry_cursor FROM shop.ghost_settings")).rows[0]
        .entry_cursor,
    ),
  ).toBe(1);
});
it("contest email capture does not itself enroll an email newsletter", async () => {
  await ghost.importGhostEntries(
    fake([
      {
        ...entry,
        id: randomUUID(),
        seq: 2,
        data: {
          ...entry.data,
          email: "contest-only@example.test",
          phone: "+12025550101",
        },
      },
    ]),
  );
  expect(
    (
      await pool.query(
        "SELECT id FROM shop.marketing_contacts WHERE email='contest-only@example.test'",
      )
    ).rowCount,
  ).toBe(0);
});
it("contest exports retain entrant snapshots after profile edits and reject readers", async () => {
  const row = (
    await pool.query("SELECT customer_id FROM shop.ghost_entries WHERE id=$1", [
      entry.id,
    ])
  ).rows[0];
  const customer = (await customerDetail(manager, row.customer_id)).customer;
  await saveCustomer(manager, {
    id: customer.id,
    version: customer.version,
    archived: false,
    data: { ...customer.data, name: "Later staff correction" },
  });
  const output = await ghost.ghostEntryExport(manager, "book-contest");
  expect(output).toContain("Phone contest person");
  expect(output).not.toContain("Later staff correction");
  expect(output).toContain("'+12025550100");
  await expect(
    ghost.ghostEntryExport({ id: "reader", role: "reader" }, "book-contest"),
  ).rejects.toThrow();
});
it("disable stops new job claims and keeps work resumable", async () => {
  const client = fake();
  let calls = 0;
  client.syncCustomer = async () => {
    calls++;
    await pool.query("UPDATE shop.ghost_settings SET enabled=false");
  };
  await ghost.runGhostJobs(client);
  expect(calls).toBe(1);
  const pending = Number(
    (
      await pool.query(
        "SELECT count(*) AS n FROM shop.ghost_jobs WHERE state='pending'",
      )
    ).rows[0].n,
  );
  expect(pending).toBeGreaterThan(0);
  await ghost.runGhostJobs(client);
  expect(calls).toBe(1);
  await pool.query("UPDATE shop.ghost_settings SET enabled=true");
  await ghost.runGhostJobs(fake());
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.ghost_jobs WHERE state='pending'",
      )
    ).rows[0].n,
  ).toBe(0);
});
it("shop synchronization preserves Ghost global opt-outs and unrelated newsletter memberships", async () => {
  let sent: any;
  const external = "e".repeat(24);
  const client = new GhostClient(async (_url, options) => {
    if (options?.method === "GET")
      return Response.json({
        members: [
          {
            id: "f".repeat(24),
            subscribed: false,
            newsletters: [{ id: external }],
          },
        ],
      });
    sent = JSON.parse(String(options?.body));
    return Response.json({ members: [{}] });
  });
  await client.syncNewsletter({
    email: "optout@example.test",
    subscribed: true,
    languages: ["en"],
  });
  expect(sent).toBeUndefined();
  const other = new GhostClient(async (_url, options) => {
    if (options?.method === "GET")
      return Response.json({
        members: [
          {
            id: "f".repeat(24),
            subscribed: true,
            newsletters: [{ id: external }, { id: "c".repeat(24) }],
          },
        ],
      });
    sent = JSON.parse(String(options?.body));
    return Response.json({ members: [{}] });
  });
  await other.syncNewsletter({
    email: "optout@example.test",
    subscribed: false,
    languages: ["en"],
  });
  expect(sent.members[0].newsletters).toEqual([{ id: external }]);
  expect(sent.members[0].subscribed).toBe(true);
  await other.syncNewsletter({
    email: "existing@example.test",
    subscribed: true,
    languages: ["en", "km"],
  });
  expect(sent.members[0].newsletters).toEqual([
    { id: external },
    { id: "c".repeat(24) },
  ]);
});
it("failed transport stays visible and a reasoned retry is manager-only", async () => {
  await saveCustomer(manager, {
    id: randomUUID(),
    version: 0,
    archived: false,
    data: {
      name: "Retry person",
      phone: "+12025550106",
      email: "",
      organization: "",
      address: "",
      city: "",
      staffNotes: "",
      locale: "en",
    },
  });
  const client = fake();
  client.syncCustomer = async () => {
    throw Error("Do not expose upstream secret");
  };
  await ghost.runGhostJobs(client);
  const job = (
    await pool.query(
      "SELECT * FROM shop.ghost_jobs WHERE state='pending' ORDER BY updated_at DESC LIMIT 1",
    )
  ).rows[0];
  expect(job.error).toBe("ghost_sync_failed");
  await pool.query(
    "UPDATE shop.ghost_jobs SET state='failed',tries=10 WHERE id=$1",
    [job.id],
  );
  await expect(
    ghost.retryGhostJob(
      { id: "reader", role: "reader" },
      { id: job.id, reason: "test" },
    ),
  ).rejects.toThrow();
  await ghost.retryGhostJob(manager, {
    id: job.id,
    reason: "Transport repaired",
  });
  expect(
    (
      await pool.query("SELECT tries FROM shop.ghost_jobs WHERE id=$1", [
        job.id,
      ])
    ).rows[0].tries,
  ).toBe(0);
});

it("skips legacy newsletter retries until the reader explicitly confirms", async () => {
  const id = randomUUID(),
    email = "legacy@example.test";
  await pool.query(
    "INSERT INTO shop.marketing_contacts(id,email,status,languages,manage_nonce) VALUES($1,$2,'subscribed','{en}',$3)",
    [id, email, randomUUID()],
  );
  await pool.query(
    "INSERT INTO shop.ghost_jobs(id,source_id,kind,data,hash) VALUES($1,$2,'newsletter',$3,'legacy')",
    [
      randomUUID(),
      id,
      JSON.stringify({ email, name: "", languages: ["en"], subscribed: true }),
    ],
  );
  const client = fake(),
    calls: unknown[] = [];
  client.syncNewsletter = async (data) => {
    calls.push(data);
  };
  await ghost.runGhostJobs(client);
  expect(calls).toEqual([]);
  expect(
    (
      await pool.query(
        "SELECT status,confirmed_at FROM shop.marketing_contacts WHERE id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ status: "subscribed", confirmed_at: null });
  await pool.query(
    "UPDATE shop.marketing_contacts SET confirmed_at=now() WHERE id=$1",
    [id],
  );
  await ghost.runGhostJobs(client);
  expect(calls).toEqual([expect.objectContaining({ email, subscribed: true })]);
});
