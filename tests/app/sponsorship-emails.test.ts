import { beforeAll, beforeEach, afterAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { product } from "./fixtures";
import {
  defaultSponsorshipEmailSettings,
  sponsorshipEmailStages,
  sponsorshipEmailStage,
  emailCopySchema,
} from "../../src/domain/sponsorship-emails";
import { orderEmail } from "../../src/server/order-email";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Use a separate *_test database");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "local";
process.env.PAYMENT_PROVIDER = "mock";
process.env.PAYLOAD_SECRET = "sponsorship-email-test-secret-32-bytes";
const commerce = await import("../../src/server/commerce");
const settings = await import("../../src/server/sponsorship-email-settings");
const communication =
  await import("../../src/server/sponsorship-communication");
const { pool } = await import("../../src/server/db");
const manager = {
  id: "email-manager",
  role: "manager" as const,
  name: "Email manager",
};
const book = product({ id: "email-book", bookLanguage: "km", price: 500 });
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS shop CASCADE");
  for (const f of (await readdir("database"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(await readFile(`database/${f}`, "utf8"));
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    book.id,
    book.sku,
    JSON.stringify(book),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,50,0,1)", [book.id]);
});
beforeEach(async () => {
  await pool.query("DELETE FROM shop.settings WHERE key='sponsorship-emails'");
});
afterAll(() => pool.end());
function defaults() {
  return structuredClone(defaultSponsorshipEmailSettings);
}
async function save(d = defaults()) {
  return settings.saveSponsorshipEmailSettings(manager, {
    ...d,
    reason: "Local email defaults test",
  });
}
async function order(locale: "en" | "km" = "en") {
  return commerce.placeOrder({
    key: randomUUID(),
    locale,
    method: "pickup",
    payment: "person",
    customer: {
      name: "Email preview customer",
      phone: "+12025550100",
      email: "preview@example.test",
    },
    items: [
      {
        productId: book.id,
        quantity: 2,
        chosenPrice: 100,
        sponsorship: {
          reason: "Our church needs help obtaining these books.",
          soughtElsewhere: false,
        },
      },
    ],
  });
}
async function job(orderId: string, event: string) {
  return (
    await pool.query(
      "SELECT * FROM shop.outbox WHERE kind='order-email' AND data->>'orderId'=$1 AND data->>'event'=$2",
      [orderId, event],
    )
  ).rows[0];
}

it("limits settings, previews and activity to managers/admins and validates every language/stage", async () => {
  for (const role of ["cashier", "reader", "fulfillment"] as const) {
    const a = { id: role, role };
    await expect(settings.readSponsorshipEmailSettings(a)).rejects.toThrow(
      "Permission",
    );
    await expect(
      settings.saveSponsorshipEmailSettings(a, {
        ...defaults(),
        reason: "test",
      }),
    ).rejects.toThrow("Permission");
    await expect(
      communication.sponsorshipEmailPreview(a, { stage: "requested" }),
    ).rejects.toThrow("Permission");
    await expect(
      communication.sponsorshipCommunication(a, "missing"),
    ).rejects.toThrow("Permission");
  }
  expect(
    (
      await settings.readSponsorshipEmailSettings({
        id: "admin",
        role: "admin",
      })
    ).settings,
  ).toEqual(defaults());
  for (const bad of [
    { heading: "bad\r\nBcc: a@example.test", message: "Body" },
    { heading: "", message: "Body" },
    { heading: "Title", message: "" },
    { heading: "Title", message: "x".repeat(3001) },
    { heading: "Title", message: "bad\0text" },
  ])
    expect(emailCopySchema.safeParse(bad).success).toBe(false);
  const d = defaults();
  d.templates.cancelled.km.message = "";
  await expect(save(d)).rejects.toThrow();
  expect((await settings.sponsorshipEmailSettings()).version).toBe(0);
});

it("audits complete bilingual defaults, rejects stale/concurrent saves, and queues no emails", async () => {
  const d = defaults();
  d.templates.approved.en.message = "We are glad to help your church.";
  const mailBefore = (
    await pool.query("SELECT count(*)::int AS n FROM shop.outbox")
  ).rows[0].n;
  const results = await Promise.allSettled([save(d), save(d)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  const current = await settings.sponsorshipEmailSettings();
  expect(current.version).toBe(1);
  expect(current.templates.approved.en.message).toBe(
    d.templates.approved.en.message,
  );
  expect(current.templates.approved.km).toEqual(d.templates.approved.km);
  await expect(save(d)).rejects.toThrow("defaults changed");
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM shop.outbox")).rows[0].n,
  ).toBe(mailBefore);
  const audit = (
    await pool.query(
      "SELECT detail FROM shop.audit WHERE action='sponsorship-email-settings' ORDER BY created_at DESC LIMIT 1",
    )
  ).rows[0].detail;
  expect(audit.before.version).toBe(0);
  expect(audit.after.version).toBe(1);
  expect(audit.reason).toBe("Local email defaults test");
});

it("snapshots queued wording and never rewrites legacy jobs after a defaults change", async () => {
  const d = defaults();
  d.templates.requested.km.message = "សារដើមសម្រាប់ការសាកល្បង។";
  const first = (await save(d)).settings;
  const o = await order("km");
  const queued = await job(o.order.id, "sponsorship-requested");
  expect(queued.data.sponsorshipEmail).toMatchObject({
    stage: "requested",
    version: 1,
    copy: first.templates.requested.km,
  });
  first.templates.requested.km.message = "សារថ្មីសម្រាប់ការសាកល្បង។";
  await save(first);
  expect((await job(o.order.id, "sponsorship-requested")).data).toEqual(
    queued.data,
  );
  const mail = orderEmail(
    await commerce.getOrder(o.order.id, o.token),
    "sponsorship-requested",
    "https://example.invalid/sponsorship-preview",
    queued.data.sponsorshipEmail,
  );
  expect(mail.text).toContain(d.templates.requested.km.message);
  expect(mail.text).not.toContain(first.templates.requested.km.message);
  const next = await order("km");
  expect(
    (await job(next.order.id, "sponsorship-requested")).data.sponsorshipEmail
      .version,
  ).toBe(2);
  const legacy = orderEmail(
    await commerce.getOrder(o.order.id, o.token),
    "sponsorship-requested",
    "https://example.invalid/sponsorship-preview",
  );
  expect(legacy.text).toContain(defaults().templates.requested.km.message);
});

it.each(["en", "km"] as const)(
  "previews the actual %s decision mail without writes or private notes and preserves exact quotes",
  async (locale) => {
    const d = defaults();
    d.templates.approved[locale] = {
      heading: "Custom heading <safe>",
      message: "Custom introduction <script>not executable</script>",
    };
    await save(d);
    const o = await order(locale);
    await commerce.staffOperation(manager, "sponsorship-note", {
      orderId: o.order.id,
      key: randomUUID(),
      text: "PRIVATE STAFF NOTE",
    });
    const before = await commerce.getOrder(o.order.id, o.token);
    const counts = (
      await pool.query(
        "SELECT (SELECT count(*) FROM shop.audit) AS audit,(SELECT count(*) FROM shop.outbox) AS mail,(SELECT sum(reserved) FROM shop.stock) AS reserved",
      )
    ).rows[0];
    const draft = {
      version: 1,
      decision: "approved" as const,
      note: "PUBLIC: We can help with these books.",
      prices: { [book.id]: 200 },
    };
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      const preview = await communication.sponsorshipEmailPreview(manager, {
        orderId: o.order.id,
        decisionDraft: draft,
      });
      expect(preview.recipient).toBe("preview@example.test");
      expect(preview.locale).toBe(locale);
      expect(preview.subject).toContain("Sponsorship");
      expect(preview.text).toContain("$4.00");
      expect(preview.text).toContain(draft.note);
      expect(preview.html).toContain("&lt;script&gt;");
      expect(preview.html).not.toContain("<script>");
      expect(preview.html).toContain("data:image/png;base64,");
      expect(JSON.stringify(preview)).not.toContain("PRIVATE STAFF NOTE");
      expect(JSON.stringify(preview)).not.toContain(o.token);
      expect(JSON.stringify(preview)).not.toContain("token_hash");
      expect(await commerce.getOrder(o.order.id, o.token)).toEqual(before);
      expect(
        (
          await pool.query(
            "SELECT (SELECT count(*) FROM shop.audit) AS audit,(SELECT count(*) FROM shop.outbox) AS mail,(SELECT sum(reserved) FROM shop.stock) AS reserved",
          )
        ).rows[0],
      ).toEqual(counts);
      await commerce.staffOperation(manager, "sponsorship-review", {
        orderId: o.order.id,
        ...draft,
        emailTemplateVersion: preview.templateVersion,
      });
      const queued = await job(o.order.id, "sponsorship-offer-2");
      const actual = orderEmail(
        await commerce.getOrder(o.order.id, o.token),
        "sponsorship-offer-2",
        "https://example.invalid/sponsorship-preview",
        queued.data.sponsorshipEmail,
      );
      expect(actual.text).toBe(preview.text);
      expect(actual.subject).toBe(preview.subject);
    } finally {
      clock.mockRestore();
    }
  },
);

it("requires a fresh template version for decisions and retains replay safety after later edits", async () => {
  const o = await order();
  const draft = {
    version: 1,
    decision: "approved",
    note: "An offer for our customer",
    prices: { [book.id]: 200 },
  };
  const preview = await communication.sponsorshipEmailPreview(manager, {
    orderId: o.order.id,
    decisionDraft: draft,
  });
  await save();
  await expect(
    commerce.staffOperation(manager, "sponsorship-review", {
      orderId: o.order.id,
      ...draft,
      emailTemplateVersion: preview.templateVersion,
    }),
  ).rejects.toThrow("Email defaults changed");
  expect(
    (await commerce.getOrder(o.order.id, o.token)).sponsorship!.version,
  ).toBe(1);
  const fresh = await communication.sponsorshipEmailPreview(manager, {
    orderId: o.order.id,
    decisionDraft: draft,
  });
  const command = {
    orderId: o.order.id,
    ...draft,
    emailTemplateVersion: fresh.templateVersion,
  };
  await commerce.staffOperation(manager, "sponsorship-review", command);
  const queued = await job(o.order.id, "sponsorship-offer-2");
  await save(await settings.sponsorshipEmailSettings());
  await commerce.staffOperation(manager, "sponsorship-review", command);
  expect(
    (await commerce.getOrder(o.order.id, o.token)).sponsorship!.version,
  ).toBe(2);
  expect((await job(o.order.id, "sponsorship-offer-2")).data).toEqual(
    queued.data,
  );
  await expect(
    communication.sponsorshipEmailPreview(manager, {
      orderId: o.order.id,
      decisionDraft: draft,
    }),
  ).rejects.toThrow("Request changed");
});

it("uses custom defaults for every stage, retains protected instructions and supports honest historical status", async () => {
  const d = defaults();
  for (const stage of sponsorshipEmailStages)
    for (const locale of ["en", "km"] as const)
      d.templates[stage][locale] = {
        heading: `Custom ${stage}`,
        message: `Custom ${stage} ${locale} body`,
      };
  await save(d);
  for (const stage of sponsorshipEmailStages)
    for (const locale of ["en", "km"] as const) {
      const preview = await communication.sponsorshipEmailPreview(manager, {
        stage,
        locale,
      });
      expect(preview.example).toBe(true);
      expect(preview.subject).toContain(`Custom ${stage}`);
      expect(preview.subject).toContain("Sponsorship");
      expect(preview.text).toContain(`Custom ${stage} ${locale} body`);
      expect(preview.text).toContain(
        "https://example.invalid/sponsorship-preview",
      );
      if (stage === "approved" || stage === "declined")
        expect(preview.text).toContain(
          locale === "en" ? "Offer valid until" : "សុពលភាពតម្លៃរហូតដល់",
        );
    }
  const o = await order();
  await commerce.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "declined",
    note: "PUBLIC: Regular prices remain available",
    prices: {},
  });
  expect(
    (await job(o.order.id, "sponsorship-offer-2")).data.sponsorshipEmail.stage,
  ).toBe("declined");
  await commerce.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  expect(
    (await job(o.order.id, "sponsorship-confirmed")).data.sponsorshipEmail.copy
      .message,
  ).toBe("Custom confirmed en body");
  const cancelled = await order();
  await commerce.sponsorshipResponse(
    cancelled.order.id,
    cancelled.token,
    "cancel",
    1,
  );
  expect(
    (await job(cancelled.order.id, "sponsorship-cancelled")).data
      .sponsorshipEmail.stage,
  ).toBe("cancelled");
  const entry = await job(cancelled.order.id, "sponsorship-requested");
  await pool.query(
    'UPDATE shop.outbox SET state=\'done\',data=jsonb_set(data,\'{delivery}\',\'{"outcome":"skipped","reason":"superseded"}\') WHERE id=$1',
    [entry.id],
  );
  const activity = await communication.sponsorshipCommunication(
    manager,
    cancelled.order.id,
  );
  expect(activity.messages.find((m) => m.id === entry.id)).toMatchObject({
    state: "done",
    outcome: "skipped",
    reason: "superseded",
  });
  expect(JSON.stringify(activity)).not.toContain("snapshot");
  expect(sponsorshipEmailStage("sponsorship-offer-2", "declined")).toBe(
    "declined",
  );
  expect(sponsorshipEmailStage("paid")).toBe("paid");
});

it("freezes sponsored receipts while retaining ordinary, cancelled, refunded and legacy payment wording", async () => {
  const d = defaults();
  d.templates.paid.en = {
    heading: "Custom sponsorship receipt",
    message: "Thank you for sharing these books with your church.",
  };
  await save(d);
  const o = await order();
  await commerce.staffOperation(manager, "sponsorship-review", {
    orderId: o.order.id,
    version: 1,
    decision: "approved",
    note: "We can supply these books at no cost.",
    prices: { [book.id]: 0 },
  });
  await commerce.sponsorshipResponse(o.order.id, o.token, "confirm", 2);
  const queued = await job(o.order.id, "paid");
  expect(queued.data.sponsorshipEmail).toMatchObject({
    stage: "paid",
    version: 1,
    copy: d.templates.paid.en,
  });
  const newer = await settings.sponsorshipEmailSettings();
  newer.templates.paid.en.heading = "Later receipt wording";
  await save(newer);
  const accepted = await commerce.getOrder(o.order.id, o.token);
  const render = (current = accepted, copy = queued.data.sponsorshipEmail) =>
    orderEmail(current, "paid", "https://example.invalid/receipt", copy);
  expect(render().subject).toContain("Custom sponsorship receipt");
  expect(render().text).toContain("Balance due: $0.00");
  expect(render().text).not.toContain("Later receipt wording");
  expect(
    orderEmail(accepted, "paid", "https://example.invalid/receipt").subject,
  ).toContain("Free order confirmed");
  expect(render({ ...accepted, sponsorship: undefined }).subject).toContain(
    "Free order confirmed",
  );
  expect(render({ ...accepted, state: "cancelled" }).subject).toContain(
    "Cancelled order",
  );
  expect(render({ ...accepted, payment: "refunded" }).subject).toContain(
    "refund update",
  );
  const freeBook = product({
    id: "ordinary-free-book",
    sku: "ORDINARY-FREE",
    price: 0,
  });
  await pool.query("INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3)", [
    freeBook.id,
    freeBook.sku,
    JSON.stringify(freeBook),
  ]);
  await pool.query("INSERT INTO shop.stock VALUES($1,10,0,1)", [freeBook.id]);
  const ordinary = await commerce.placeOrder({
    key: randomUUID(),
    locale: "en",
    method: "pickup",
    payment: "person",
    customer: {
      name: "Ordinary free customer",
      phone: "+12025550100",
      email: "free@example.test",
    },
    items: [{ productId: freeBook.id, quantity: 1 }],
  });
  expect(
    (await job(ordinary.order.id, "paid")).data.sponsorshipEmail,
  ).toBeUndefined();
});

it.each([
  ["approved", "en"],
  ["approved", "km"],
  ["declined", "en"],
  ["declined", "km"],
] as const)(
  "sends the default %s %s decision without requiring a staff-written message, and safely edits one decision",
  async (decision, locale) => {
    const d = defaults();
    d.templates[decision][locale].message = `DEFAULT ${decision} ${locale}`;
    await save(d);
    const first = await order(locale);
    const draft = {
      version: 1,
      decision,
      note: "",
      prices: decision === "approved" ? { [book.id]: 100 } : {},
    };
    const preview = await communication.sponsorshipEmailPreview(manager, {
      orderId: first.order.id,
      decisionDraft: draft,
    });
    expect(preview.message).toBe(d.templates[decision][locale].message);
    await commerce.staffOperation(manager, "sponsorship-review", {
      orderId: first.order.id,
      ...draft,
      emailTemplateVersion: preview.templateVersion,
    });
    const queued = await job(first.order.id, "sponsorship-offer-2");
    expect(queued.data.sponsorshipEmail.copy.message).toBe(preview.message);
    expect(
      (await commerce.getOrder(first.order.id, first.token)).sponsorship!.note,
    ).toBe("");
    const second = await order(locale);
    const edited = {
      ...draft,
      emailMessage: `EDITED ${decision} ${locale} <safe>`,
    };
    const email = await communication.sponsorshipEmailPreview(manager, {
      orderId: second.order.id,
      decisionDraft: edited,
    });
    expect(email.message).toBe(edited.emailMessage);
    expect(email.html).toContain("&lt;safe&gt;");
    expect(email.text.split(edited.emailMessage)).toHaveLength(2);
    const command = {
      orderId: second.order.id,
      ...edited,
      emailTemplateVersion: email.templateVersion,
    };
    await commerce.staffOperation(manager, "sponsorship-review", command);
    const saved = await job(second.order.id, "sponsorship-offer-2");
    const current = await commerce.getOrder(second.order.id, second.token);
    expect(current.sponsorship!.note).toBe(edited.emailMessage);
    expect(saved.data.sponsorshipEmail.copy.message).toBe(edited.emailMessage);
    const mail = orderEmail(
      current,
      "sponsorship-offer-2",
      "https://example.invalid/sponsorship-preview",
      saved.data.sponsorshipEmail,
    );
    expect(mail.text.replace(/Offer valid until:[^\n]+/, "DATE")).toBe(
      email.text.replace(/Offer valid until:[^\n]+/, "DATE"),
    );
    const newer = await settings.sponsorshipEmailSettings();
    await save(newer);
    await commerce.staffOperation(manager, "sponsorship-review", command);
    expect((await job(second.order.id, "sponsorship-offer-2")).data).toEqual(
      saved.data,
    );
    expect(
      (await settings.sponsorshipEmailSettings()).templates[decision][locale]
        .message,
    ).toBe(d.templates[decision][locale].message);
    for (const bad of ["", "x".repeat(3001), "bad\0text"])
      await expect(
        communication.sponsorshipEmailPreview(manager, {
          orderId: first.order.id,
          decisionDraft: { ...draft, version: 2, emailMessage: bad },
        }),
      ).rejects.toThrow();
  },
);
