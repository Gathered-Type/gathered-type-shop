import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "marketing-test-only-secret";
process.env.APP_ENV = "local";
process.env.APP_URL = "http://localhost:3210";
const { pool } = await import("../../src/server/db");
const m = await import("../../src/server/marketing");
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
});
beforeEach(async () => {
  await pool.query(
    "TRUNCATE shop.marketing_import_batches,shop.marketing_webhook_receipts,shop.marketing_jobs,shop.marketing_contacts,shop.consents,shop.orders,shop.customers,shop.outbox,shop.rate_limits CASCADE",
  );
  await pool.query(
    "UPDATE shop.marketing_settings SET enabled=false,version=1,capture_from=now()",
  );
});
afterAll(async () => {
  await pool.end();
});
async function local(email: string) {
  return (
    await pool.query("SELECT * FROM shop.marketing_contacts WHERE email=$1", [
      email,
    ])
  ).rows[0];
}
async function subscribe(
  email = "reader@example.test",
  locale: "en" | "km" = "en",
) {
  await m.requestNewsletter({ email, locale, consent: true });
  const c = await local(email);
  await m.confirmNewsletter(m.newsletterToken(c, "confirm"));
  return local(email);
}
async function sourceOrder(email: string, total = 123, patch: any = {}) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,state,method,created_at,refunded,reporting_excluded) VALUES($1,$2,$2,'hash','hash','web',$3,$4,$5,$6,'placed','pickup',$7,$8,$9)",
    [
      id,
      "MKT-" + id,
      patch.locale || "en",
      JSON.stringify({
        name: "A Reader",
        email,
        phone: "+12025550100",
        address: "Never send this address",
        notes: "Private sponsorship explanation",
      }),
      JSON.stringify({ total, currency: "USD", lines: [], tax: 0 }),
      patch.payment || "confirmed",
      patch.createdAt || new Date(),
      patch.refunded || 0,
      patch.excluded || false,
    ],
  );
  return id;
}
async function due() {
  await pool.query(
    "UPDATE shop.marketing_jobs SET next_at=now() WHERE state='pending'",
  );
}
it("deduplicates concurrent signup requests and requires a signed explicit confirmation", async () => {
  await Promise.all(
    Array.from({ length: 4 }, () =>
      m.requestNewsletter({
        email: "Reader@Example.test",
        locale: "en",
        consent: true,
      }),
    ),
  );
  const c = await local("reader@example.test");
  expect(c.status).toBe("pending");
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.marketing_jobs"))
      .rows[0].n,
  ).toBe(1);
  const token = m.newsletterToken(c, "confirm");
  await expect(m.confirmNewsletter(token + "x")).rejects.toThrow("invalid");
  await m.confirmNewsletter(token);
  await m.confirmNewsletter(token);
  expect((await local(c.email)).status).toBe("subscribed");
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM shop.consents WHERE status='confirmed'",
      )
    ).rows[0].n,
  ).toBe(1);
  expect(
    (await pool.query("SELECT * FROM shop.marketing_jobs")).rows.every(
      (r) => !JSON.stringify(r.data).includes(token),
    ),
  ).toBe(true);
  await expect(
    m.requestNewsletter({
      email: "x@example.test",
      locale: "en",
      consent: false,
    }),
  ).rejects.toThrow();
});
it("expires challenges, preserves optimistic preferences and invalidates old confirmations on unsubscribe", async () => {
  const c = await subscribe(),
    token = m.newsletterToken(c, "manage");
  const first = await m.saveNewsletterPreferences({
    token,
    version: c.version,
    subscribed: true,
    languages: ["km", "en"],
  });
  await expect(
    m.saveNewsletterPreferences({
      token,
      version: c.version,
      subscribed: false,
      languages: [],
    }),
  ).rejects.toThrow("changed");
  const oldConfirmation = m.newsletterToken(c, "confirm");
  await m.saveNewsletterPreferences({
    token,
    version: first.version,
    subscribed: false,
    languages: ["en"],
  });
  await expect(m.confirmNewsletter(oldConfirmation)).rejects.toThrow("invalid");
  const current = await local(c.email);
  const resub = await m.saveNewsletterPreferences({
    token,
    version: current.version,
    subscribed: true,
    languages: ["km"],
  });
  expect(resub.confirmationRequired).toBe(true);
  expect((await local(c.email)).status).toBe("unsubscribed");
  await pool.query(
    "UPDATE shop.marketing_contacts SET confirmation_expires_at=now()-interval '1 second' WHERE id=$1",
    [c.id],
  );
  await expect(
    m.confirmNewsletter(m.newsletterToken(await local(c.email), "confirm")),
  ).rejects.toThrow("expired");
});
it("keeps confirmation mail queued during failures and sends only the current challenge", async () => {
  await m.requestNewsletter({
    email: "delivery@example.test",
    locale: "km",
    consent: true,
  });
  const fail = vi.fn(async () => {
    throw Error("smtp password must not be logged");
  });
  await m.runMarketingJobs(fail);
  expect(fail).toHaveBeenCalledTimes(1);
  expect(
    (await pool.query("SELECT state,error FROM shop.marketing_jobs")).rows[0],
  ).toEqual({ state: "pending", error: "processing_failed" });
  const c = await local("delivery@example.test");
  expect(m.newsletterConfirmationMail(c).text).toContain(
    "/km/newsletter-preferences#confirm.",
  );
  await pool.query(
    "UPDATE shop.marketing_contacts SET confirmation_nonce=NULL WHERE id=$1",
    [c.id],
  );
  await due();
  const send = vi.fn(async () => {});
  await m.runMarketingJobs(send);
  expect(send).not.toHaveBeenCalled();
});
it("does not enroll profiles, orders or pending signups when refreshing facts", async () => {
  await sourceOrder("old@example.test", 99, {
    locale: "km",
    createdAt: new Date("2024-01-01T00:00:00Z"),
  });
  await sourceOrder("new@example.test");
  await pool.query("INSERT INTO shop.customers(id,data) VALUES($1,$2)", [
    randomUUID(),
    JSON.stringify({
      name: "No-order customer",
      email: "profile@example.test",
      locale: "km",
    }),
  ]);
  await m.refreshMarketingFacts();
  for (const email of [
    "old@example.test",
    "new@example.test",
    "profile@example.test",
  ])
    expect(await local(email)).toBeUndefined();
  await m.requestNewsletter({
    email: "new@example.test",
    locale: "en",
    consent: true,
  });
  await m.refreshMarketingFacts();
  expect(await local("new@example.test")).toMatchObject({
    status: "pending",
    confirmed_at: null,
  });
});
it("records a later customer confirmation and preserves a second requested language", async () => {
  await sourceOrder("owner@example.test");
  await m.requestNewsletter({
    email: "owner@example.test",
    locale: "en",
    consent: true,
  });
  const first = await local("owner@example.test");
  await m.requestNewsletter({
    email: first.email,
    locale: "km",
    consent: true,
  });
  const next = await local(first.email);
  expect(next.confirmation_nonce).not.toBe(first.confirmation_nonce);
  expect(next.requested_languages).toEqual(["en", "km"]);
  await expect(
    m.confirmNewsletter(m.newsletterToken(first, "confirm")),
  ).rejects.toThrow("invalid");
  await m.confirmNewsletter(m.newsletterToken(next, "confirm"));
  const confirmed = await local(first.email);
  expect(confirmed.confirmed_at).toBeInstanceOf(Date);
  expect(confirmed.historical).toBe(false);
  expect(confirmed.languages).toEqual(["en", "km"]);
  expect(
    (await pool.query("SELECT * FROM shop.consents WHERE status='confirmed'"))
      .rowCount,
  ).toBe(2);
});
it("imports reviewed suppressions first, replays once and never restarts historical welcome messages", async () => {
  const rows = [
    {
      email: "prior@example.test",
      languages: ["en"],
      status: "unsubscribed",
      at: "2024-01-01T00:00:00Z",
      evidence: "Reviewed legacy suppression",
    },
    {
      email: "prior@example.test",
      languages: ["en"],
      status: "confirmed",
      at: "2025-01-01T00:00:00Z",
      evidence: "Conflicting positive record",
    },
    {
      email: "allowed@example.test",
      languages: ["km"],
      status: "confirmed",
      at: "2024-01-01T00:00:00Z",
      evidence: "Reviewed opt-in",
    },
  ];
  expect((await m.importMarketingConsent(rows)).mode).toBe("dry-run");
  expect(
    (await pool.query("SELECT * FROM shop.marketing_contacts")).rowCount,
  ).toBe(0);
  await m.importMarketingConsent(rows, true);
  expect((await m.importMarketingConsent(rows, true)).replayed).toBe(true);
  await sourceOrder("prior@example.test");
  await m.refreshMarketingFacts();
  expect((await local("prior@example.test")).status).toBe("unsubscribed");
  expect((await local("allowed@example.test")).historical).toBe(true);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.marketing_jobs WHERE kind='confirmation'",
      )
    ).rowCount,
  ).toBe(0);
});
it("ignores retained sync jobs even on an upgraded shop with the old setting enabled", async () => {
  await pool.query("UPDATE shop.marketing_settings SET enabled=true");
  const contact = await subscribe("retained@example.test");
  await m.refreshMarketingFacts();
  expect(
    (await pool.query("SELECT kind FROM shop.marketing_jobs")).rows,
  ).toEqual([{ kind: "confirmation" }]);
  await pool.query(
    "INSERT INTO shop.marketing_jobs(id,contact_id,kind,dedupe) VALUES($1,$2,'sync','retained')",
    [randomUUID(), contact.id],
  );
  const send = vi.fn(async () => {});
  await m.runMarketingJobs(send);
  expect(send).toHaveBeenCalledOnce();
  expect(
    (
      await pool.query(
        "SELECT state,tries FROM shop.marketing_jobs WHERE kind='sync'",
      )
    ).rows,
  ).toEqual([{ state: "pending", tries: 0 }]);
});
it("isolates marketing failures from core worker processing", async () => {
  const spy = vi
    .spyOn(m, "runMarketingJobs")
    .mockRejectedValueOnce(Error("Marketing offline"));
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { runJobs } = await import("../../src/server/jobs");
  await expect(runJobs()).resolves.toEqual([]);
  expect(warning).toHaveBeenCalledWith(
    "Marketing processing deferred; review the integration queue",
  );
  spy.mockRestore();
  warning.mockRestore();
});
