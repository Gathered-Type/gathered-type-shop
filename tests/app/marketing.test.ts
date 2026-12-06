import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID, createHmac } from "node:crypto";
import { marketingFields, marketingSegments } from "../../src/domain/marketing";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.PAYLOAD_SECRET = "marketing-test-only-secret";
process.env.APP_ENV = "local";
process.env.APP_URL = "http://localhost:3210";
process.env.MAUTIC_URL = "http://127.0.0.1:3999";
process.env.MAUTIC_CLIENT_ID = "synthetic-client";
process.env.MAUTIC_CLIENT_SECRET = "synthetic-secret";
process.env.MAUTIC_WEBHOOK_SECRET = "synthetic-webhook-secret";
const { pool } = await import("../../src/server/db");
const m = await import("../../src/server/marketing");
const { MauticClient, mauticConfiguration } =
  await import("../../src/server/mautic");
const manager = { id: "marketing-manager", role: "manager" as const },
  reader = { id: "marketing-reader", role: "reader" as const };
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
function mockMautic() {
  const contacts = new Map<number, any>(),
    fields: any[] = [],
    segments: any[] = [],
    calls: { method: string; path: string; data: any }[] = [];
  let lostCreate = false,
    unauthorized = false,
    tokens = 0;
  let beforePatch: (() => Promise<void>) | undefined;
  const transport: typeof fetch = async (input, init) => {
    const u = new URL(String(input)),
      method = init?.method || "GET",
      data = init?.body
        ? JSON.parse(
            String(init.body).startsWith("{") ? String(init.body) : "{}",
          )
        : {};
    if (u.pathname === "/oauth/v2/token") {
      tokens++;
      return Response.json({
        access_token: "token-" + tokens,
        expires_in: 3600,
      });
    }
    const path = u.pathname.replace("/api/", "");
    calls.push({ method, path, data });
    if (unauthorized) {
      unauthorized = false;
      return Response.json({ error: "not authorized" }, { status: 401 });
    }
    if (path === "fields/contact") return Response.json({ fields });
    if (path === "fields/contact/new") {
      const v = { ...data, id: fields.length + 1 };
      fields.push(v);
      return Response.json({ field: v });
    }
    if (path === "segments") return Response.json({ lists: segments });
    if (path === "segments/new") {
      const v = { ...data, id: segments.length + 1 };
      segments.push(v);
      return Response.json({ list: v });
    }
    if (/^segments\/\d+$/.test(path))
      return Response.json({
        list: segments.find((s) => s.id === Number(path.split("/")[1])),
      });
    if (path === "contacts")
      return Response.json({
        contacts: Object.fromEntries(
          [...contacts].filter(
            ([, c]) =>
              c.fields.all.email === u.searchParams.get("search")?.slice(6),
          ),
        ),
        total: [...contacts.values()].filter(
          (c) => c.fields.all.email === u.searchParams.get("search")?.slice(6),
        ).length,
      });
    if (path === "contacts/new") {
      const id = contacts.size + 1,
        c = { id, fields: { all: { ...data } }, doNotContact: [] };
      contacts.set(id, c);
      if (lostCreate) {
        lostCreate = false;
        throw Error("lost acknowledgement containing no real data");
      }
      return Response.json({ contact: c });
    }
    const id = Number(path.split("/")[1]),
      c = contacts.get(id);
    if (!c) return Response.json({ error: "missing" }, { status: 404 });
    if (method === "PATCH") {
      const callback = beforePatch;
      beforePatch = undefined;
      await callback?.();
      Object.assign(c.fields.all, data);
    }
    return Response.json({ contact: c });
  };
  return {
    contacts,
    fields,
    segments,
    calls,
    client: new MauticClient(transport),
    loseCreate: () => {
      lostCreate = true;
    },
    expire: () => {
      unauthorized = true;
    },
    tokens: () => tokens,
    beforeNextPatch: (callback: () => Promise<void>) => {
      beforePatch = callback;
    },
  };
}
async function enable() {
  await pool.query("UPDATE shop.marketing_settings SET enabled=true");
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
it("enrolls existing and future customer emails by owner instruction without fabricating confirmation", async () => {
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
  await m.discoverMarketingContacts();
  expect(await local("old@example.test")).toBeUndefined();
  expect((await local("new@example.test")).status).toBe("subscribed");
  expect((await local("profile@example.test")).status).toBe("subscribed");
  await m.discoverMarketingContacts(true);
  const old = await local("old@example.test");
  expect(old.historical).toBe(true);
  expect(old.languages).toEqual(["km"]);
  expect(old.confirmed_at).toBeNull();
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.consents WHERE status='owner-enrolled'",
      )
    ).rows,
  ).toHaveLength(3);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.marketing_jobs WHERE kind='confirmation'",
      )
    ).rowCount,
  ).toBe(0);
  await m.saveNewsletterPreferences({
    token: m.newsletterToken(old, "manage"),
    version: old.version,
    subscribed: false,
    languages: ["km"],
  });
  await sourceOrder(old.email);
  await m.refreshMarketingFacts();
  expect((await local(old.email)).status).toBe("unsubscribed");
});
it("preserves pre-integration opt-outs and bounce records during owner enrollment", async () => {
  await pool.query(
    "INSERT INTO shop.consents(id,email,locale,status,provenance) VALUES($1,'form@example.test','km','opt-in','shop-form-v1')",
    [randomUUID()],
  );
  for (const status of ["unsubscribed", "bounced"]) {
    const email = status + "@example.test";
    await sourceOrder(email);
    await pool.query(
      "INSERT INTO shop.consents(id,email,locale,status,provenance) VALUES($1,$2,'en',$3,'reviewed-prior-system')",
      [randomUUID(), email, status],
    );
  }
  await m.discoverMarketingContacts(true);
  expect((await local("form@example.test")).languages).toEqual(["km"]);
  expect((await local("unsubscribed@example.test")).status).toBe(
    "unsubscribed",
  );
  expect((await local("bounced@example.test")).suppression).toBe("bounced");
  const remote = mockMautic();
  await enable();
  await m.runMarketingJobs(async () => {}, remote.client);
  await m.runMarketingJobs(async () => {}, remote.client);
  expect((await local("bounced@example.test")).suppression).toBe("bounced");
  const bounced = [...remote.contacts.values()].find(
    (c: any) => c.fields.all.email === "bounced@example.test",
  );
  expect(bounced.fields.all.ppshop_news_en).toBe(0);
  const raw = JSON.stringify({
    "mautic.lead_channel_subscription_changed": [
      {
        contact: { id: bounced.id },
        channel: "email",
        new_status: "unsubscribed",
      },
    ],
  });
  await m.receiveMauticWebhook(
    raw,
    createHmac("sha256", process.env.MAUTIC_WEBHOOK_SECRET!)
      .update(raw)
      .digest("base64"),
  );
  await m.runMarketingJobs(async () => {}, remote.client);
  expect((await local("bounced@example.test")).suppression).toBe("bounced");
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.consents WHERE status='owner-enrolled'",
      )
    ).rowCount,
  ).toBe(1);
});
it("records a later customer confirmation and preserves a second requested language", async () => {
  await sourceOrder("owner@example.test");
  await m.discoverMarketingContacts(true);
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
it("corrects remote newsletter flags when unsubscribe races an in-flight update", async () => {
  const c = await subscribe("race@example.test");
  const remote = mockMautic();
  await enable();
  remote.beforeNextPatch(async () => {
    const fresh = await local(c.email);
    await m.saveNewsletterPreferences({
      token: m.newsletterToken(fresh, "manage"),
      version: fresh.version,
      subscribed: false,
      languages: ["en"],
    });
  });
  await m.runMarketingJobs(async () => {}, remote.client);
  await m.runMarketingJobs(async () => {}, remote.client);
  expect((await local(c.email)).status).toBe("unsubscribed");
  expect(remote.contacts.get(1).fields.all.ppshop_news_en).toBe(0);
});
it("keeps Mautic optional, stops new sync claims when disabled and resumes retained work", async () => {
  // The fixture's JavaScript order dates have millisecond precision.
  await pool.query("UPDATE shop.marketing_settings SET capture_from=now()-interval '1 second'");
  await sourceOrder("optional-a@example.test");
  await sourceOrder("optional-b@example.test");
  await m.requestNewsletter({
    email: "local-only@example.test",
    locale: "en",
    consent: true,
  });
  const remote = mockMautic(),
    send = vi.fn(async () => {});
  await m.runMarketingJobs(send, remote.client);
  expect(send).toHaveBeenCalledTimes(1);
  expect(remote.calls).toHaveLength(0);
  expect(await local("optional-a@example.test")).toBeUndefined();
  const pending = await local("local-only@example.test");
  expect(
    (await m.newsletterPreferences(m.newsletterToken(pending, "manage")))
      .status,
  ).toBe("pending");
  await enable();
  remote.beforeNextPatch(async () => {
    await m.saveMarketingSettings(manager, {
      enabled: false,
      version: 1,
      reason: "Disable optional integration",
    });
  });
  await m.runMarketingJobs(send, remote.client);
  expect(remote.contacts.size).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM shop.marketing_jobs WHERE kind='sync' AND state='pending'",
      )
    ).rowCount,
  ).toBeGreaterThan(0);
  const calls = remote.calls.length;
  await m.runMarketingJobs(send, remote.client);
  expect(remote.calls).toHaveLength(calls);
  await enable();
  await m.runMarketingJobs(send, remote.client);
  expect(remote.contacts.size).toBe(3);
});
it("syncs exact customer facts, locale permission and historical flags without private order fields", async () => {
  const remote = mockMautic();
  await sourceOrder("buyer@example.test", 123, { refunded: 20 });
  await sourceOrder("buyer@example.test", 99);
  await sourceOrder("buyer@example.test", 500, { excluded: true });
  await enable();
  await m.runMarketingJobs(async () => {}, remote.client);
  expect(remote.contacts.size).toBe(1);
  const data = remote.contacts.get(1).fields.all;
  expect(data.ppshop_paid_orders).toBe(2);
  expect(data.ppshop_net_usd).toBe("2.02");
  expect(data.ppshop_news_en).toBe(1);
  expect(data.ppshop_customer).toBe(1);
  const text = JSON.stringify(remote.calls);
  expect(text).not.toContain("Never send this address");
  expect(text).not.toContain("Private sponsorship");
  expect(text).not.toContain("+12025550100");
  expect(text).not.toContain("/orders/");
  expect((await pool.query("SELECT * FROM shop.orders")).rowCount).toBe(3);
});
it("recovers a lost remote create acknowledgement and prevents concurrent duplicate contacts", async () => {
  const remote = mockMautic();
  await subscribe("retry@example.test");
  await enable();
  remote.loseCreate();
  await m.runMarketingJobs(async () => {}, remote.client);
  await due();
  await Promise.all([
    m.runMarketingJobs(async () => {}, remote.client),
    m.runMarketingJobs(async () => {}, remote.client),
  ]);
  expect(remote.contacts.size).toBe(1);
  expect((await local("retry@example.test")).mautic_id).toBe("1");
  expect(remote.calls.filter((c) => c.path === "contacts/new")).toHaveLength(1);
});
it("authenticates raw PHP-compatible webhook signatures and never treats contactable as opt-in", async () => {
  const remote = mockMautic();
  const c = await subscribe("unsubscribe@example.test");
  await enable();
  await m.runMarketingJobs(async () => {}, remote.client);
  remote.contacts.get(1).doNotContact = {
    email: { channel: "email", reason: 1 },
  };
  const raw = JSON.stringify({
    "mautic.lead_channel_subscription_changed": [
      {
        contact: { id: 1 },
        channel: "email",
        old_status: "contactable",
        new_status: "unsubscribed",
        timestamp: "2026-01-01T00:00:00+00:00",
      },
    ],
  });
  const sign = (s: string) =>
    createHmac("sha256", process.env.MAUTIC_WEBHOOK_SECRET!)
      .update(s)
      .digest("base64");
  await expect(m.receiveMauticWebhook(raw, "invalid")).rejects.toThrow(
    "authentication",
  );
  await m.receiveMauticWebhook(raw, sign(raw));
  await m.receiveMauticWebhook(raw, sign(raw));
  expect(
    (await pool.query("SELECT * FROM shop.marketing_webhook_receipts"))
      .rowCount,
  ).toBe(1);
  expect((await local(c.email)).suppression).toBe("review");
  await m.runMarketingJobs(async () => {}, remote.client);
  expect((await local(c.email)).status).toBe("unsubscribed");
  expect(remote.contacts.get(1).fields.all.ppshop_news_en).toBe(0);
  remote.contacts.get(1).doNotContact = [];
  const later = raw.replace(
    'new_status":"unsubscribed',
    'new_status":"contactable',
  );
  await m.receiveMauticWebhook(later, sign(later));
  await m.runMarketingJobs(async () => {}, remote.client);
  expect((await local(c.email)).status).toBe("unsubscribed");
  await expect(
    m.confirmNewsletter(m.newsletterToken(c, "confirm")),
  ).rejects.toThrow("invalid");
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
  await m.discoverMarketingContacts(true);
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
it("sets up only scoped fields and filtered audiences and refuses incompatible existing filters", async () => {
  const remote = mockMautic();
  const dry = await remote.client.setup();
  expect(dry.missingFields).toHaveLength(marketingFields.length);
  expect(remote.calls.every((c) => c.method === "GET")).toBe(true);
  await remote.client.setup(true);
  expect(remote.fields).toHaveLength(marketingFields.length);
  expect(remote.segments).toHaveLength(marketingSegments.length);
  expect((await remote.client.setup()).missingSegments).toEqual([]);
  expect(
    remote.segments.find((s) => s.alias === "ppshop-welcome-en").filters,
  ).toContainEqual(
    expect.objectContaining({ field: "ppshop_historical", filter: 0 }),
  );
  remote.segments[0].filters = [];
  await expect(remote.client.setup()).rejects.toThrow("segment_filter_review");
});
it("uses client credentials, refreshes expired access once and blocks live services in beta", async () => {
  const remote = mockMautic();
  await remote.client.setup();
  remote.expire();
  await remote.client.setup();
  expect(remote.tokens()).toBe(2);
  process.env.MAUTIC_URL = "https://audience.example.test";
  expect(() => mauticConfiguration()).toThrow("environment_blocked");
  process.env.MAUTIC_URL = "http://127.0.0.1:3999";
});
it("protects settings and retries by role and version, and redacts credentials from staff status", async () => {
  await expect(m.marketingStatus(reader)).rejects.toThrow("Permission");
  await expect(
    m.saveMarketingSettings(reader, {
      enabled: false,
      version: 1,
      reason: "No",
    }),
  ).rejects.toThrow("Permission");
  await m.saveMarketingSettings(manager, {
    enabled: false,
    version: 1,
    reason: "Keep paused",
  });
  await expect(
    m.saveMarketingSettings(manager, {
      enabled: false,
      version: 1,
      reason: "Stale",
    }),
  ).rejects.toThrow("changed");
  expect(JSON.stringify(await m.marketingStatus(manager))).not.toContain(
    "synthetic-secret",
  );
  await subscribe("failed@example.test");
  const job = (await pool.query("SELECT * FROM shop.marketing_jobs LIMIT 1"))
    .rows[0];
  await expect(
    m.retryMarketingJob(manager, { id: job.id, reason: "Review" }),
  ).rejects.toThrow("Only failed");
  await pool.query(
    "UPDATE shop.marketing_jobs SET state='failed',tries=10 WHERE id=$1",
    [job.id],
  );
  await m.retryMarketingJob(manager, {
    id: job.id,
    reason: "Configuration corrected",
  });
  expect(
    (
      await pool.query(
        "SELECT state,tries FROM shop.marketing_jobs WHERE id=$1",
        [job.id],
      )
    ).rows[0],
  ).toEqual({ state: "pending", tries: 0 });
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
