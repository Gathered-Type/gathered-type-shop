import brand from "../../src/server/installation.json";
import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { MailFactory } from "../../src/server/email-delivery";
import { emailProviderConfig } from "../../src/server/mail";
import * as pdfRenderer from "../../src/server/receipt-pdf";
import { receiptOrder } from "./receipt-fixture";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.PAYLOAD_SECRET = "email-delivery-test-only-secret";
process.env.PAYMENT_PROVIDER = "mock";
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = "11025";
process.env.MAIL_FROM = "shop@localhost.test";
const { pool } = await import("../../src/server/db");
const m = await import("../../src/server/email-delivery");
const marketing = await import("../../src/server/marketing");
const { runJobs } = await import("../../src/server/jobs");
const manager = { id: "email-manager", role: "manager" as const },
  reader = { id: "email-reader", role: "reader" as const };
const production = {
  APP_ENV: "production",
  SMTP_HOST: "smtp.purelymail.com",
  SMTP_PORT: "587",
  SMTP_USER: "orders@example.test",
  SMTP_PASSWORD: "private-purelymail-password",
  MAIL_FROM: "orders@example.test",
  SES_SMTP_HOST: "email-smtp.ap-southeast-1.amazonaws.com",
  SES_SMTP_USER: "private-ses-user",
  SES_SMTP_PASSWORD: "private-ses-password",
  SES_FROM: "ses@example.test",
  SES_CONFIGURATION_SET: "ShopTransactional",
};
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile("database/" + f, "utf8"));
});
beforeEach(async () => {
  vi.restoreAllMocks();
  await pool.query(
    "TRUNCATE shop.orders,shop.outbox,shop.marketing_jobs,shop.marketing_contacts,shop.consents,shop.email_delivery_health,shop.rate_limits,shop.audit CASCADE",
  );
  await pool.query(
    "UPDATE shop.email_delivery_settings SET version=1,active_provider='purelymail',purelymail_enabled=true,ses_enabled=false",
  );
  await pool.query("UPDATE shop.marketing_settings SET enabled=false");
});
afterAll(async () => {
  vi.restoreAllMocks();
  await pool.end();
});
function smtp() {
  const sent: any[] = [],
    options: any[] = [];
  const verify = vi.fn(async () => true),
    sendMail = vi.fn(async (message: any) => {
      sent.push(message);
      return { accepted: [message.to], rejected: [] };
    });
  const factory: MailFactory = (value) => {
    options.push(value);
    return { verify, sendMail };
  };
  return { factory, sent, options, verify, sendMail };
}
const selection = (patch: any = {}) => ({
  version: 1,
  activeProvider: "ses",
  purelymailEnabled: true,
  sesEnabled: true,
  confirmPause: false,
  reason: "Review shop delivery route",
  ...patch,
});
async function orderEmail() {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,state,method) VALUES($1::uuid,$1::text,$1::text,'hash','hash','web','en',$2,$3,'confirmed','placed','pickup')",
    [
      id,
      JSON.stringify({ name: "Test buyer", email: "buyer@example.test" }),
      JSON.stringify({
        total: 123,
        subtotal: 123,
        discount: 0,
        shipping: 0,
        currency: "USD",
        lines: [],
        tax: 0,
        method: "pickup",
      }),
    ],
  );
  await pool.query(
    "INSERT INTO shop.outbox(id,kind,dedupe,data) VALUES($1::uuid,'order-email',$1::text,$2)",
    [randomUUID(), JSON.stringify({ orderId: id, event: "placed" })],
  );
  return id;
}

it("delivers a real branded PDF attachment and preserves its Message-ID across SMTP failure and retry", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const id = await orderEmail(),
    saved = receiptOrder();
  await pool.query(
    "UPDATE shop.orders SET receipt=$2,quote=$3,cash=$4,method='cash' WHERE id=$1",
    [
      id,
      JSON.stringify(saved.receipt),
      JSON.stringify(saved.quote),
      JSON.stringify(saved.cash),
    ],
  );
  s.sendMail.mockRejectedValueOnce(Error("SMTP failed after rendering"));
  await runJobs();
  expect(
    (await pool.query("SELECT state,tries FROM shop.outbox")).rows[0],
  ).toEqual({ state: "pending", tries: 1 });
  const first = s.sendMail.mock.calls[0][0];
  expect(first.attachments).toHaveLength(2);
  expect(first.html).toContain(`src="cid:${brand.site.namespace}-shop-logo"`);
  expect(first.attachments[1]).toMatchObject({
    cid: `${brand.site.namespace}-shop-logo`,
    contentDisposition: "inline",
  });
  expect(first.attachments[0]).toMatchObject({
    contentType: "application/pdf",
    contentDisposition: "attachment",
    filename: `receipt-${id}.pdf`,
  });
  expect(first.attachments[0].content.subarray(0, 5).toString()).toBe("%PDF-");
  expect(first.subject).toContain(saved.receipt!.displayName);
  expect(first.text).toContain(saved.receipt!.legalName);
  // The current settings do not replace the saved identity on retry.
  await pool.query(
    "INSERT INTO shop.settings(key,data) VALUES('receipts',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
    [JSON.stringify({ ...saved.receipt, legalName: "New business identity" })],
  );
  await pool.query("UPDATE shop.outbox SET next_at=now()");
  await runJobs();
  expect(s.sent[0].messageId).toBe(first.messageId);
  expect(s.sent[0].text).toContain(saved.receipt!.legalName);
  expect(s.sent[0].text).not.toContain("New business identity");
  expect(
    (await pool.query("SELECT state FROM shop.outbox")).rows[0].state,
  ).toBe("done");
  await runJobs();
  expect(s.sendMail).toHaveBeenCalledTimes(2);
});

it("retains failed PDFs for retry without sending a bare email or changing the sale", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const id = await orderEmail();
  const before = (
    await pool.query("SELECT payment,quote FROM shop.orders WHERE id=$1", [id])
  ).rows[0];
  const render = vi
    .spyOn(pdfRenderer, "receiptPdf")
    .mockRejectedValueOnce(Error("Font unavailable"));
  await runJobs();
  expect(s.sendMail).not.toHaveBeenCalled();
  expect(
    (await pool.query("SELECT state,tries FROM shop.outbox")).rows[0],
  ).toEqual({ state: "pending", tries: 1 });
  expect(
    (
      await pool.query("SELECT payment,quote FROM shop.orders WHERE id=$1", [
        id,
      ])
    ).rows[0],
  ).toEqual(before);
  render.mockRestore();
  await pool.query("UPDATE shop.outbox SET next_at=now()");
  await runJobs();
  expect(s.sent[0].attachments).toHaveLength(2);
});

it("skips PDF work for absent emails, stale sponsorship updates and deliberately paused delivery", async () => {
  const render = vi.spyOn(pdfRenderer, "receiptPdf");
  const id = await orderEmail();
  await pool.query(
    "UPDATE shop.email_delivery_settings SET active_provider='none'",
  );
  await runJobs();
  expect(render).not.toHaveBeenCalled();
  await pool.query(
    "UPDATE shop.email_delivery_settings SET active_provider='purelymail'",
  );
  await pool.query(
    "UPDATE shop.orders SET customer=customer-'email' WHERE id=$1",
    [id],
  );
  await pool.query("UPDATE shop.outbox SET next_at=now()");
  await runJobs();
  expect(render).not.toHaveBeenCalled();
  for (const email of [
    "not-an-email",
    { address: "unexpected@example.test" },
  ]) {
    await pool.query(
      "UPDATE shop.orders SET customer=jsonb_set(customer,'{email}',$2::jsonb) WHERE id=$1",
      [id, JSON.stringify(email)],
    );
    await pool.query("UPDATE shop.outbox SET state='pending',next_at=now()");
    await runJobs();
    expect(render).not.toHaveBeenCalled();
  }
  await pool.query(
    'UPDATE shop.orders SET customer=jsonb_set(customer,\'{email}\',\'"buyer@example.test"\'),sponsorship=\'{"status":"offered","version":2}\' WHERE id=$1',
    [id],
  );
  await pool.query(
    "UPDATE shop.outbox SET state='pending',next_at=now(),data=jsonb_set(data,'{event}','\"sponsorship-offer-1\"')",
  );
  await runJobs();
  expect(render).not.toHaveBeenCalled();
});
it("builds distinct authenticated TLS transports and reuses existing Purelymail variables", () => {
  const pure = emailProviderConfig("purelymail", production),
    ses = emailProviderConfig("ses", production);
  expect(pure.transport).toMatchObject({
    host: "smtp.purelymail.com",
    port: 587,
    secure: false,
    requireTLS: true,
    auth: { user: production.SMTP_USER, pass: production.SMTP_PASSWORD },
  });
  expect(ses.transport).toMatchObject({
    host: production.SES_SMTP_HOST,
    port: 587,
    requireTLS: true,
    auth: {
      user: production.SES_SMTP_USER,
      pass: production.SES_SMTP_PASSWORD,
    },
  });
  expect(
    emailProviderConfig("ses", { ...production, SES_SMTP_PORT: "465" })
      .transport.secure,
  ).toBe(true);
  expect(ses.configurationSet).toBe("ShopTransactional");
  for (const env of [
    { ...production, SES_SMTP_HOST: "attacker.example" },
    { ...production, SES_SMTP_PORT: "25" },
    { ...production, SES_SMTP_PASSWORD: "" },
    { ...production, SES_FROM: "bad\nHeader: bad" },
    { ...production, MAIL_REPLY_TO: "bad\nReply-To: invalid" },
  ])
    expect(() => emailProviderConfig("ses", env)).toThrow();
});
it("routes both nonproduction modules exclusively to an unauthenticated local sink", () => {
  const env = {
    ...production,
    APP_ENV: "beta",
    SMTP_HOST: "mail",
    SMTP_PORT: "1025",
    MAIL_FROM: "beta@example.test",
  };
  for (const provider of ["purelymail", "ses"] as const) {
    const c = emailProviderConfig(provider, env);
    expect(c.local).toBe(true);
    expect(c.transport.host).toBe("mail");
    expect(c.transport.auth).toBeUndefined();
    expect(c.configurationSet).toBeUndefined();
    expect(() =>
      emailProviderConfig(provider, {
        ...env,
        SMTP_HOST: production.SES_SMTP_HOST,
      }),
    ).toThrow("local mail sink");
  }
});
it("resolves each saved route at send time and snapshots the selected sender and SES header", async () => {
  const s = smtp();
  await m.sendShopEmail(
    { to: "reader@example.test", from: "old@example.test", subject: "Order" },
    s.factory,
    production,
  );
  await m.saveEmailDeliverySettings(
    manager,
    selection(),
    s.factory,
    production,
  );
  await m.sendShopEmail(
    {
      to: "reader@example.test",
      subject: "Confirmation",
      headers: { "X-Shop-Test": "yes" },
    },
    s.factory,
    production,
  );
  expect(s.verify).toHaveBeenCalledTimes(1);
  expect(s.options.map((v) => v.host)).toEqual([
    "smtp.purelymail.com",
    production.SES_SMTP_HOST,
    production.SES_SMTP_HOST,
  ]);
  expect(s.sent[0].from.address).toBe(production.MAIL_FROM);
  expect(s.sent[1].from.address).toBe(production.SES_FROM);
  expect(s.sent[1].headers).toContainEqual({
    key: "X-SES-CONFIGURATION-SET",
    value: "ShopTransactional",
  });
  expect(
    (await pool.query("SELECT * FROM shop.audit WHERE action='email-settings'"))
      .rowCount,
  ).toBe(1);
});
it("keeps the old provider when authentication fails or a concurrent setting wins", async () => {
  const s = smtp();
  s.verify.mockRejectedValueOnce(Error("private auth failure"));
  await expect(
    m.saveEmailDeliverySettings(manager, selection(), s.factory, production),
  ).rejects.toThrow("connection failed");
  expect(
    (await m.emailDeliveryStatus(manager, production)).settings.activeProvider,
  ).toBe("purelymail");
  const results = await Promise.allSettled([
    m.saveEmailDeliverySettings(manager, selection(), s.factory, production),
    m.saveEmailDeliverySettings(manager, selection(), s.factory, production),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
});
it("requires a deliberate pause and forbids disabled selections, credential writes and readers", async () => {
  const s = smtp();
  await expect(
    m.saveEmailDeliverySettings(
      manager,
      selection({ sesEnabled: false }),
      s.factory,
    ),
  ).rejects.toThrow("Enable");
  await expect(
    m.saveEmailDeliverySettings(
      manager,
      selection({ activeProvider: "none", sesEnabled: false }),
      s.factory,
    ),
  ).rejects.toThrow("Confirm");
  await expect(
    m.saveEmailDeliverySettings(
      manager,
      selection({ SES_SMTP_PASSWORD: "forged" }),
      s.factory,
    ),
  ).rejects.toThrow();
  await expect(m.emailDeliveryStatus(reader)).rejects.toThrow("Permission");
  await expect(
    m.saveEmailDeliverySettings(reader, selection(), s.factory),
  ).rejects.toThrow("Permission");
  await m.saveEmailDeliverySettings(
    manager,
    selection({
      activeProvider: "none",
      sesEnabled: false,
      purelymailEnabled: false,
      confirmPause: true,
    }),
    s.factory,
    { APP_ENV: "production" },
  );
  expect(s.verify).not.toHaveBeenCalled();
  await expect(
    m.sendShopEmail({ to: "reader@example.test" }, s.factory),
  ).rejects.toThrow("paused");
  expect(s.sendMail).not.toHaveBeenCalled();
});
it("preserves paused order jobs without exhausting retries and sends through the resumed route", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  await orderEmail();
  await m.saveEmailDeliverySettings(
    manager,
    selection({
      activeProvider: "none",
      sesEnabled: false,
      confirmPause: true,
    }),
    s.factory,
  );
  for (let i = 0; i < 11; i++) {
    await pool.query("UPDATE shop.outbox SET next_at=now()");
    await runJobs();
  }
  const paused = (await pool.query("SELECT state,tries FROM shop.outbox"))
    .rows[0];
  expect(paused).toEqual({ state: "pending", tries: 0 });
  expect(s.sendMail).not.toHaveBeenCalled();
  await m.saveEmailDeliverySettings(
    manager,
    selection({ version: 2 }),
    s.factory,
  );
  await pool.query("UPDATE shop.outbox SET next_at=now()");
  await runJobs();
  expect(
    (await pool.query("SELECT state FROM shop.outbox")).rows[0].state,
  ).toBe("done");
  expect(s.sent[0].to).toBe("buyer@example.test");
});
it("retains confirmation jobs without attempts while email is paused and resumes their normal renderer", async () => {
  const s = smtp();
  await marketing.requestNewsletter({
    email: "subscriber@example.test",
    locale: "km",
    consent: true,
  });
  await m.saveEmailDeliverySettings(
    manager,
    selection({
      activeProvider: "none",
      sesEnabled: false,
      confirmPause: true,
    }),
    s.factory,
  );
  const send = vi.fn(async (mail: any) => {
    await m.sendShopEmail(mail, s.factory);
  });
  await marketing.runMarketingJobs(send);
  expect(send).not.toHaveBeenCalled();
  expect(
    (await pool.query("SELECT tries FROM shop.marketing_jobs")).rows[0].tries,
  ).toBe(0);
  await m.saveEmailDeliverySettings(
    manager,
    selection({ version: 2 }),
    s.factory,
  );
  await marketing.runMarketingJobs(send);
  expect(s.sent[0].text).toContain("#confirm.");
  expect(s.sent[0].to).toBe("subscriber@example.test");
});
it("sanitizes SMTP failures, retains retryable jobs and never tries a second provider", async () => {
  const s = smtp();
  s.sendMail.mockRejectedValue(
    Error("private-ses-password and SMTP recipient details"),
  );
  await expect(
    m.sendShopEmail({ to: "reader@example.test" }, s.factory, production),
  ).rejects.toThrow("could not accept");
  expect(s.sendMail).toHaveBeenCalledTimes(1);
  const status = JSON.stringify(
    await m.emailDeliveryStatus(manager, production),
  );
  expect(status).toContain("delivery_failed");
  expect(status).not.toContain("private-");
  expect(status).not.toContain("SMTP recipient");
});
it("shares the runtime selector with Payload without querying or connecting during adapter construction", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const adapter = m.shopEmailAdapter({ payload: {} as any });
  expect(s.sendMail).not.toHaveBeenCalled();
  expect(s.verify).not.toHaveBeenCalled();
  await m.saveEmailDeliverySettings(manager, selection(), s.factory);
  await adapter.sendEmail({
    to: "staff@example.test",
    subject: "Reset",
    text: "Private link",
  });
  expect(s.sent[0].subject).toBe("Reset");
  await m.saveEmailDeliverySettings(
    manager,
    selection({ version: 2, activeProvider: "none", confirmPause: true }),
    s.factory,
  );
  await expect(
    adapter.sendEmail({ to: "staff@example.test", subject: "Reset" }),
  ).resolves.toEqual({ paused: true });
});
it("limits explicit provider checks and sends fixed tests only to the authenticated staff address", async () => {
  const s = smtp(),
    resolve = vi.fn(async () => "operator@example.test"),
    data = { provider: "purelymail", version: 1, reason: "Verify delivery" };
  await expect(
    m.checkEmailProvider(reader, data, true, s.factory, process.env, resolve),
  ).rejects.toThrow("Permission");
  await expect(
    m.checkEmailProvider(
      manager,
      { ...data, to: "customer@example.test" },
      true,
      s.factory,
      process.env,
      resolve,
    ),
  ).rejects.toThrow();
  await m.checkEmailProvider(
    manager,
    data,
    false,
    s.factory,
    process.env,
    resolve,
  );
  expect(s.sent).toHaveLength(0);
  await m.checkEmailProvider(
    manager,
    data,
    true,
    s.factory,
    process.env,
    resolve,
  );
  expect(s.sent[0].to).toBe("operator@example.test");
  expect(resolve).toHaveBeenCalledWith(manager);
  for (let i = 0; i < 3; i++)
    await m.checkEmailProvider(
      manager,
      data,
      false,
      s.factory,
      process.env,
      resolve,
    );
  await expect(
    m.checkEmailProvider(manager, data, true, s.factory, process.env, resolve),
  ).rejects.toThrow("Wait");
  expect(s.sent).toHaveLength(1);
});
it("returns SMTP acceptance even if secondary health recording fails", async () => {
  const s = smtp();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await pool.query(
    "ALTER TABLE shop.email_delivery_health RENAME TO email_delivery_health_unavailable",
  );
  try {
    await expect(
      m.sendShopEmail({ to: "reader@example.test" }, s.factory),
    ).resolves.toMatchObject({ accepted: ["reader@example.test"] });
    expect(s.sendMail).toHaveBeenCalledTimes(1);
  } finally {
    await pool.query(
      "ALTER TABLE shop.email_delivery_health_unavailable RENAME TO email_delivery_health",
    );
  }
});
it("allows an in-flight send to finish but blocks the next message after disabling", async () => {
  const s = smtp();
  s.sendMail.mockImplementationOnce(async (message) => {
    await pool.query(
      "UPDATE shop.email_delivery_settings SET active_provider='none'",
    );
    return { accepted: [message.to], rejected: [] };
  });
  await m.sendShopEmail({ to: "first@example.test" }, s.factory);
  await expect(
    m.sendShopEmail({ to: "second@example.test" }, s.factory),
  ).rejects.toThrow("paused");
  expect(s.sendMail).toHaveBeenCalledTimes(1);
});

it("retries staff alerts independently with a stable ID and preserves customer Reply-To", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const id = await orderEmail();
  const staffJob = randomUUID();
  await pool.query(
    "INSERT INTO shop.outbox(id,kind,dedupe,data) VALUES($1::uuid,'staff-order-email',$1::text,$2)",
    [staffJob, JSON.stringify({ orderId: id, event: "paid" })],
  );
  // The customer acknowledgement succeeds; only the independently queued staff send fails.
  s.sendMail.mockImplementation(async (message: any) => {
    if (
      message.to === "shop@localhost.test" &&
      !s.sent.some((m) => m.to === "shop@localhost.test")
    ) {
      s.sent.push(message);
      throw Error("Staff delivery failed");
    }
    s.sent.push(message);
    return { accepted: [message.to], rejected: [] };
  });
  await runJobs();
  expect(
    (await pool.query("SELECT state FROM shop.outbox WHERE id=$1", [staffJob]))
      .rows[0].state,
  ).toBe("pending");
  const first = s.sent.find((m) => m.to === "shop@localhost.test");
  expect(first.from.name).toBe(brand.name.en);
  expect(first.replyTo).toBe("buyer@example.test");
  expect(first.html).toContain(`/staff#orders/${id}`);
  expect(first.html).not.toContain(`/en/orders/${id}#`);
  expect(first.attachments).toHaveLength(1);
  expect(first.attachments[0].contentDisposition).toBe("inline");
  await pool.query("UPDATE shop.outbox SET next_at=now() WHERE id=$1", [
    staffJob,
  ]);
  await runJobs();
  const staff = s.sent.filter((m) => m.to === "shop@localhost.test");
  expect(staff).toHaveLength(2);
  expect(staff[1].messageId).toBe(first.messageId);
  expect(s.sent.filter((m) => m.to === "buyer@example.test")).toHaveLength(1);
});

it("retains paused staff alerts, sends without customer email, and skips superseded work", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const id = await orderEmail();
  await pool.query("DELETE FROM shop.outbox");
  await pool.query(
    "UPDATE shop.orders SET customer=customer-'email' WHERE id=$1",
    [id],
  );
  const jobId = randomUUID();
  await pool.query(
    "INSERT INTO shop.outbox(id,kind,dedupe,data) VALUES($1::uuid,'staff-order-email',$1::text,$2)",
    [jobId, JSON.stringify({ orderId: id, event: "paid" })],
  );
  await pool.query(
    "UPDATE shop.email_delivery_settings SET active_provider='none'",
  );
  await runJobs();
  expect(s.sent).toHaveLength(0);
  expect(
    (await pool.query("SELECT state,tries FROM shop.outbox")).rows[0],
  ).toEqual({ state: "pending", tries: 0 });
  await pool.query(
    "UPDATE shop.email_delivery_settings SET active_provider='purelymail'",
  );
  await pool.query("UPDATE shop.outbox SET next_at=now()");
  await runJobs();
  expect(s.sent).toHaveLength(1);
  expect(s.sent[0].to).toBe("shop@localhost.test");
  for (const event of ["placed", "sponsorship-requested"]) {
    await pool.query(
      "UPDATE shop.outbox SET state='pending',next_at=now(),data=$1",
      [JSON.stringify({ orderId: id, event })],
    );
    await runJobs();
  }
  await pool.query("UPDATE shop.orders SET state='cancelled' WHERE id=$1", [
    id,
  ]);
  await pool.query(
    "UPDATE shop.outbox SET state='pending',next_at=now(),data=$1",
    [JSON.stringify({ orderId: id, event: "paid" })],
  );
  await runJobs();
  expect(s.sent).toHaveLength(1);
});

it("validates the staff inbox override and keeps the existing provider fallback", async () => {
  expect(
    await m.staffNotificationEmail({
      ...production,
      STAFF_NOTIFICATION_EMAIL: "staff@example.test",
      MAIL_REPLY_TO: "reply@example.test",
    }),
  ).toBe("staff@example.test");
  expect(
    await m.staffNotificationEmail({
      ...production,
      MAIL_REPLY_TO: "reply@example.test",
    }),
  ).toBe("reply@example.test");
  expect(await m.staffNotificationEmail(production)).toBe(
    "orders@example.test",
  );
  await expect(
    m.staffNotificationEmail({
      ...production,
      STAFF_NOTIFICATION_EMAIL: "bad\nBcc: injected@example.test",
    }),
  ).rejects.toThrow("configuration");
});

it("retains a staff intent for retry if its order record is unexpectedly missing", async () => {
  const s = smtp();
  vi.spyOn(nodemailer, "createTransport").mockImplementation(s.factory as any);
  const jobId = randomUUID();
  await pool.query(
    "INSERT INTO shop.outbox(id,kind,dedupe,data) VALUES($1::uuid,'staff-order-email',$1::text,$2)",
    [jobId, JSON.stringify({ orderId: randomUUID(), event: "paid" })],
  );
  await runJobs();
  expect(s.sent).toHaveLength(0);
  expect(
    (
      await pool.query("SELECT state,tries FROM shop.outbox WHERE id=$1", [
        jobId,
      ])
    ).rows[0],
  ).toEqual({ state: "pending", tries: 1 });
});
