import { beforeAll, beforeEach, afterAll, it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Download signup tests require a *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.APP_URL = "http://localhost:3210";
process.env.PAYLOAD_SECRET = "download-signup-test-only-secret";
process.env.GHOST_URL = "http://127.0.0.1:54321";
process.env.GHOST_CONNECTOR_KEY =
  "test-only-connector-key-at-least-32-characters";
process.env.GHOST_ADMIN_KEY = "a".repeat(24) + ":" + "b".repeat(64);
process.env.GHOST_SHOP_NEWSLETTER_EN = "c".repeat(24);
process.env.GHOST_SHOP_NEWSLETTER_KM = "d".repeat(24);
const { pool } = await import("../../src/server/db");
const signups = await import("../../src/server/download-signups");
const m = await import("../../src/server/marketing");
const ghost = await import("../../src/server/ghost");
const { GhostClient } = await import("../../src/server/ghost-client");
const manager = { id: "download-manager", role: "manager" as const };

const book = product({
  id: "free-book",
  sku: "FREE-1",
  ebookOnly: true,
  price: 0,
  managed: false,
  resources: [
    {
      id: "pdf",
      url: "/legacy-media/free-book.pdf",
      format: "pdf",
      language: "km",
      kind: "full",
      shops: ["en", "km"],
    },
    {
      id: "audio-km",
      url: "https://example.test/listen?type=audio",
      format: "audio",
      language: "km",
      kind: "download",
      shops: ["km"],
    },
  ],
});
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
});
beforeEach(async () => {
  await pool.query(
    "TRUNCATE shop.download_signups,shop.ghost_jobs,shop.marketing_jobs,shop.marketing_contacts,shop.consents,shop.customers,shop.rate_limits CASCADE",
  );
  await pool.query(
    "UPDATE shop.ghost_settings SET enabled=false,entry_cursor=0,error=NULL",
  );
});
afterAll(() => pool.end());
const request = (overrides: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  productId: book.id,
  resourceId: "pdf",
  locale: "km",
  name: "Sample Reader",
  phone: "+1 202 555 0100",
  email: "reader@example.com",
  consent: true,
  ...overrides,
});
const count = async (table: string) =>
  (await pool.query(`SELECT count(*)::int AS n FROM shop.${table}`)).rows[0].n;

async function mailToken() {
  const sent: string[] = [];
  await m.runMarketingJobs(async (msg) => {
    sent.push(msg.text);
  });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("newsletter-preferences#download.");
  expect(sent[0]).not.toContain("#confirm.");
  return sent[0].match(/#(download\.[\w.-]+)/)![1];
}
const contact = async () =>
  (await pool.query("SELECT * FROM shop.marketing_contacts")).rows[0];
it("sends one link for the selected file, subscribes on opening and never restores an opt-out on replay", async () => {
  const input = request({ resourceId: "audio-km" });
  await expect(signups.recordDownloadSignup(input)).resolves.toEqual({
    ok: true,
    newsletter: true,
  });
  await signups.recordDownloadSignup(input);
  await expect(
    signups.recordDownloadSignup({ ...input, name: "Changed" }),
  ).rejects.toMatchObject({ code: "download_replayed" });
  const token = await mailToken();
  expect(await contact()).toMatchObject({
    status: "pending",
    confirmed_at: null,
    languages: [],
  });
  await expect(signups.openDownload(token + "x")).rejects.toMatchObject({
    status: 404,
  });
  const [first, repeat] = await Promise.all([
    signups.openDownload(token),
    signups.openDownload(token),
  ]);
  expect(first.url).toBe(book.resources![1].url);
  expect(repeat).toEqual(first);
  const c = await contact();
  expect(c).toMatchObject({ status: "subscribed", languages: ["km"] });
  expect(
    (await pool.query("SELECT status FROM shop.consents ORDER BY created_at"))
      .rows,
  ).toEqual([{ status: "pending-confirmation" }, { status: "confirmed" }]);
  const cookie = signups.downloadAccess(first.contactId);
  expect(await signups.hasDownloadAccess(cookie)).toBe(true);
  expect(await signups.hasDownloadAccess(cookie + "x")).toBe(false);
  await m.saveNewsletterPreferences({
    token: m.newsletterToken(c, "manage"),
    version: c.version,
    subscribed: false,
    languages: ["km"],
  });
  expect(await signups.hasDownloadAccess(cookie)).toBe(false);
  await expect(signups.openDownload(token)).rejects.toMatchObject({
    status: 404,
  });
});
it("delivers to existing subscribers without duplicate enrollment, adding a language only on request", async () => {
  for (const locale of ["en", "en", "km"]) {
    await signups.recordDownloadSignup(request({ phone: "", locale }));
    const token = await mailToken();
    if (locale === "km") expect((await contact()).languages).toEqual(["en"]);
    expect((await signups.openDownload(token)).url).toBe(
      book.resources![0].url,
    );
  }
  expect((await contact()).languages).toEqual(["en", "km"]);
  expect(
    (await pool.query("SELECT * FROM shop.consents WHERE status='confirmed'"))
      .rowCount,
  ).toBe(2);
});
it("rejects retired files and expired download links without subscribing", async () => {
  await signups.recordDownloadSignup(request());
  const token = await mailToken();
  await pool.query("UPDATE shop.products SET data=data||'{\"active\":false}'");
  try {
    await expect(signups.openDownload(token)).rejects.toMatchObject({
      status: 404,
    });
  } finally {
    await pool.query("UPDATE shop.products SET data=data||'{\"active\":true}'");
  }
  await pool.query(
    "UPDATE shop.download_signups SET created_at=now()-interval '49 hours'",
  );
  await expect(signups.openDownload(token)).rejects.toMatchObject({
    status: 404,
  });
  expect((await contact()).status).toBe("pending");
});
it("keeps bounced addresses suppressed", async () => {
  await pool.query(
    "INSERT INTO shop.consents(id,email,locale,status,provenance) VALUES($1,'reader@example.com','en','bounced','prior')",
    [randomUUID()],
  );
  await signups.recordDownloadSignup(request());
  expect(await count("marketing_jobs")).toBe(0);
  expect((await contact()).suppression).toBe("bounced");
});

it("rejects missing contact details, unavailable files and absent consent; quietly drops honeypot posts", async () => {
  for (const [overrides, code] of [
    [{ phone: "", email: "" }, "download_email"],
    [{ email: "" }, "download_email"],
    [{ phone: "12345678" }, "download_phone"],
    [{ phone: "", email: "nope" }, "download_email"],
    [{ name: "  " }, "download_name"],
    [{ productId: "missing" }, "download_unavailable"],
    [{ resourceId: "nope" }, "download_unavailable"],
    // The Khmer audio file is not shown in the English shop.
    [{ resourceId: "audio-km", locale: "en" }, "download_unavailable"],
  ] as const)
    await expect(
      signups.recordDownloadSignup(request(overrides)),
    ).rejects.toMatchObject({ code });
  await expect(
    signups.recordDownloadSignup(request({ consent: false })),
  ).rejects.toThrow();
  await expect(
    signups.recordDownloadSignup(request({ extra: "field" })),
  ).rejects.toThrow();
  await pool.query(
    "UPDATE shop.products SET data=data||'{\"active\":false}' WHERE id=$1",
    [book.id],
  );
  try {
    await expect(signups.recordDownloadSignup(request())).rejects.toMatchObject(
      { code: "download_unavailable" },
    );
  } finally {
    await pool.query(
      "UPDATE shop.products SET data=data||'{\"active\":true}' WHERE id=$1",
      [book.id],
    );
  }
  await expect(
    signups.recordDownloadSignup(request({ website: "https://spam.test" })),
  ).resolves.toEqual({ ok: true, newsletter: false });
  expect(await count("download_signups")).toBe(0);
  expect(await count("customers")).toBe(0);
});

it("serializes concurrent retries of one signup", async () => {
  const input = request({ email: "both@example.com" });
  await Promise.all(
    Array.from({ length: 4 }, () => signups.recordDownloadSignup(input)),
  );
  expect(await count("download_signups")).toBe(1);
  expect(await count("customers")).toBe(1);
  expect(await count("marketing_jobs")).toBe(1);
});

it("syncs pending requests as contacts only", async () => {
  await signups.recordDownloadSignup(request());
  await pool.query("UPDATE shop.ghost_settings SET enabled=true");
  const synced: any[] = [];
  const client = {
    request: async () => ({ entries: [] }),
    syncCustomer: async (id: string, data: unknown) => {
      synced.push({ id, data });
    },
    syncNewsletter: async () => {
      synced.push("unexpected newsletter");
    },
  } as unknown as InstanceType<typeof GhostClient>;
  await ghost.runGhostJobs(client);
  const customer = (await pool.query("SELECT id FROM shop.customers")).rows[0];
  expect(synced).toEqual([
    {
      id: customer.id,
      data: {
        name: "Sample Reader",
        phone: "+12025550100",
        email: "reader@example.com",
        company: "",
        city: "",
        locale: "km",
      },
    },
  ]);
});

it("shows managers recent signups and a formula-safe CSV; readers are refused", async () => {
  await signups.recordDownloadSignup(
    request({ name: "=HYPERLINK(1)", email: "csv@example.com" }),
  );
  const status = await ghost.ghostStatus(manager);
  expect(status.downloads.total).toBe(1);
  expect(status.downloads.recent[0]).toMatchObject({
    name: "=HYPERLINK(1)",
    phone: "+12025550100",
    email: "csv@example.com",
    book: "សៀវភៅ",
    newsletter: "pending",
  });
  const file = await signups.downloadSignupExport(manager);
  expect(file).toContain(`"'=HYPERLINK(1)"`);
  expect(file).toContain(`"'+12025550100"`);
  expect(file).toContain('"Phone verified"');
  await expect(
    signups.downloadSignupExport({ id: "reader", role: "reader" }),
  ).rejects.toThrow();
  await expect(
    signups.downloadSignupExport({ id: "cashier", role: "cashier" }),
  ).rejects.toThrow();
});
