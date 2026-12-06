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
  email: "",
  consent: true,
  ...overrides,
});
const count = async (table: string) =>
  (await pool.query(`SELECT count(*)::int AS n FROM shop.${table}`)).rows[0].n;

it("saves a phone-only signup once as an unverified customer contact with no email consent", async () => {
  const input = request();
  await expect(signups.recordDownloadSignup(input)).resolves.toEqual({
    ok: true,
    newsletter: false,
  });
  // A lost response is retried with the same request ID.
  await expect(signups.recordDownloadSignup(input)).resolves.toEqual({
    ok: true,
    newsletter: false,
  });
  const customers = (await pool.query("SELECT * FROM shop.customers")).rows;
  expect(customers).toHaveLength(1);
  expect(customers[0].data).toMatchObject({
    name: "Sample Reader",
    phone: "+12025550100",
    email: "",
    locale: "km",
  });
  const rows = (await pool.query("SELECT * FROM shop.download_signups")).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: input.id,
    customer_id: customers[0].id,
    product_id: "free-book",
    resource_id: "pdf",
    phone_verified: false,
  });
  expect(rows[0].data).toEqual({
    name: "Sample Reader",
    phone: "+12025550100",
    email: "",
    consent: "download-signup-v1",
    newsletterRequested: false,
  });
  expect(await count("marketing_contacts")).toBe(0);
  expect(await count("consents")).toBe(0);
  // Reusing the ID for different details is refused rather than overwritten.
  await expect(
    signups.recordDownloadSignup({ ...input, name: "Someone else" }),
  ).rejects.toMatchObject({ status: 409, code: "download_replayed" });
  // A second book from the same person links to the same customer profile.
  await signups.recordDownloadSignup(
    request({ resourceId: "audio-km", phone: "+1 202 555 0100" }),
  );
  expect(await count("customers")).toBe(1);
  expect(await count("download_signups")).toBe(2);
});

it("asks an email to confirm before joining the newsletter and never owner-enrolls it", async () => {
  const result = await signups.recordDownloadSignup(
    request({ phone: "", email: "Reader@Example.com", locale: "en" }),
  );
  expect(result).toEqual({ ok: true, newsletter: true });
  const contact = (await pool.query("SELECT * FROM shop.marketing_contacts"))
    .rows[0];
  expect(contact).toMatchObject({
    email: "reader@example.com",
    status: "pending",
    requested_languages: ["en"],
    languages: [],
  });
  expect(
    (await pool.query("SELECT status,provenance FROM shop.consents")).rows,
  ).toEqual([
    { status: "pending-confirmation", provenance: "shop-download-signup-v1" },
  ]);
  expect(
    (await pool.query("SELECT kind FROM shop.marketing_jobs")).rows,
  ).toEqual([{ kind: "confirmation" }]);
  // Contact discovery leaves the pending email alone.
  await m.discoverMarketingContacts();
  expect(
    (await pool.query("SELECT status FROM shop.marketing_contacts")).rows,
  ).toEqual([{ status: "pending" }]);
  await m.confirmNewsletter(m.newsletterToken(contact, "confirm"));
  expect(
    (
      await pool.query(
        "SELECT status,languages FROM shop.marketing_contacts WHERE id=$1",
        [contact.id],
      )
    ).rows[0],
  ).toEqual({ status: "subscribed", languages: ["en"] });
});

it("sends no new confirmation to an email already receiving book news in that language", async () => {
  await signups.recordDownloadSignup(
    request({ phone: "", email: "member@example.com", locale: "en" }),
  );
  const contact = (await pool.query("SELECT * FROM shop.marketing_contacts"))
    .rows[0];
  await m.confirmNewsletter(m.newsletterToken(contact, "confirm"));
  const jobs = await count("marketing_jobs");
  await expect(
    signups.recordDownloadSignup(
      request({ phone: "", email: "member@example.com", locale: "en" }),
    ),
  ).resolves.toEqual({ ok: true, newsletter: false });
  expect(await count("marketing_jobs")).toBe(jobs);
  // The other language still needs its own confirmation.
  await expect(
    signups.recordDownloadSignup(
      request({ phone: "", email: "member@example.com", locale: "km" }),
    ),
  ).resolves.toEqual({ ok: true, newsletter: true });
  expect(
    (
      await pool.query(
        "SELECT status,languages,requested_languages FROM shop.marketing_contacts",
      )
    ).rows[0],
  ).toEqual({
    status: "subscribed",
    languages: ["en"],
    requested_languages: ["en", "km"],
  });
  expect(await count("download_signups")).toBe(3);
});

it("keeps a phone signup's later staff-added email out of automatic enrollment", async () => {
  await signups.recordDownloadSignup(request());
  await pool.query(
    "UPDATE shop.customers SET data=data||'{\"email\":\"later@example.com\"}',updated_at=now()",
  );
  await m.discoverMarketingContacts();
  expect(await count("marketing_contacts")).toBe(0);
  // Ordinary staff customers keep the existing owner-enrollment rule.
  await pool.query(
    "INSERT INTO shop.customers(id,data,match_key) VALUES($1,$2,'other')",
    [
      randomUUID(),
      JSON.stringify({ name: "Customer", email: "customer@example.com" }),
    ],
  );
  await m.discoverMarketingContacts();
  expect(
    (await pool.query("SELECT email,status FROM shop.marketing_contacts"))
      .rows,
  ).toEqual([{ email: "customer@example.com", status: "subscribed" }]);
});

it("rejects missing contact details, unavailable files and absent consent; quietly drops honeypot posts", async () => {
  for (const [overrides, code] of [
    [{ phone: "", email: "" }, "download_contact"],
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
    await expect(
      signups.recordDownloadSignup(request()),
    ).rejects.toMatchObject({ code: "download_unavailable" });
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

it("syncs phone-only signups to the Ghost companion as contacts", async () => {
  await signups.recordDownloadSignup(request());
  await pool.query("UPDATE shop.ghost_settings SET enabled=true");
  const synced: any[] = [];
  const client = {
    request: async () => ({ entries: [] }),
    syncCustomer: async (id: string, data: unknown) => {
      synced.push({ id, data });
    },
    syncNewsletter: async () => {},
  } as unknown as InstanceType<typeof GhostClient>;
  await ghost.runGhostJobs(client);
  const customer = (await pool.query("SELECT id FROM shop.customers")).rows[0];
  expect(synced).toEqual([
    {
      id: customer.id,
      data: {
        name: "Sample Reader",
        phone: "+12025550100",
        email: "",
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
