import brand from "@/server/installation.json";
import { z } from "zod";
import type { Actor, Locale, Order, Product } from "@/domain/types";
import {
  emailCopySchema,
  sponsorshipEmailStages,
  sponsorshipEmailStage,
} from "@/domain/sponsorship-emails";
import type { SponsorshipEmailStage } from "@/domain/sponsorship-emails";
import { withShopTax } from "@/domain/tax";
import { receiptDocumentKind, receiptIdentitySchema } from "@/domain/receipts";
import { quoteCart } from "@/domain/quote";
import { pool } from "./db";
import { requireRole, ShopError } from "./auth";
import { sponsorshipDecisionDraft, taxPolicy } from "./commerce";
import { sponsorshipEmailSettings } from "./sponsorship-email-settings";
import { orderEmail } from "./order-email";
import { shopPickupContact } from "./receipts";

const previewSchema = z
  .object({
    orderId: z.string().min(1).max(100).optional(),
    stage: z.enum(sponsorshipEmailStages).optional(),
    locale: z.enum(["en", "km"]).optional(),
    copy: emailCopySchema.optional(),
    decisionDraft: z
      .object({
        version: z.number().int().positive(),
        decision: z.enum(["approved", "declined"]),
        note: z.string().trim().max(3000),
        emailMessage: emailCopySchema.shape.message.optional(),
        prices: z.record(z.string(), z.number().int().nonnegative()),
      })
      .strict()
      .optional(),
  })
  .strict();
async function sampleOrder(
  locale: Locale,
  stage: SponsorshipEmailStage,
): Promise<Order> {
  const base: Product = {
    id: "preview-book",
    sku: "EXAMPLE",
    bookLanguage: "km",
    title: { en: "Example Khmer book", km: "សៀវភៅឧទាហរណ៍" },
    slug: {},
    description: {},
    author: "",
    categories: [],
    images: [],
    visible: ["en", "km"],
    active: true,
    price: 500,
    posPrice: null,
    choices: [],
    posChoices: [],
    taxBps: 1000,
    posTaxBps: 0,
    weightGrams: 500,
    managed: false,
    backorder: false,
    components: [],
    barcodes: [],
    version: 1,
  };
  const tax = await taxPolicy();
  const p = withShopTax(base, tax.rateBps, tax.mode);
  const regular = quoteCart([p], [{ productId: p.id, quantity: 2 }], locale);
  const quote = quoteCart(
    [p],
    [
      {
        productId: p.id,
        quantity: 2,
        chosenPrice: 100,
        sponsorship: {
          reason: "Example request for help buying books.",
          soughtElsewhere: false,
        },
      },
    ],
    locale,
  );
  const offered = quoteCart(
    [p],
    [
      {
        productId: p.id,
        quantity: 2,
        chosenPrice: 200,
        sponsorship: {
          reason: "Example request for help buying books.",
          soughtElsewhere: false,
        },
      },
    ],
    locale,
  );
  const finalQuote = ["approved", "confirmed", "paid"].includes(stage)
    ? offered
    : stage === "declined"
      ? regular
      : quote;
  const receipt = (
    await pool.query("SELECT data FROM shop.settings WHERE key='receipts'")
  ).rows[0];
  return {
    id: "email-preview",
    reference: "EXAMPLE-REQUEST",
    channel: "web",
    locale,
    customer: {
      name: locale === "en" ? "Example requester" : "អ្នកស្នើសុំឧទាហរណ៍",
      email: "requester@example.test",
      phone: brand.site.copy.examplePhone.replaceAll(" ", ""),
    },
    quote: finalQuote,
    ...(receipt ? { receipt: receiptIdentitySchema.parse(receipt.data) } : {}),
    payment: stage === "paid" ? "confirmed" : "unpaid",
    fulfillment: "unfulfilled",
    state:
      stage === "requested"
        ? "awaiting-review"
        : stage === "cancelled"
          ? "cancelled"
          : ["confirmed", "paid"].includes(stage)
            ? "placed"
            : "awaiting-confirmation",
    method: "person",
    created_at: new Date().toISOString(),
    exception: null,
    refunded: 0,
    returned: {},
    sponsorship: {
      status:
        stage === "requested"
          ? "pending"
          : stage === "cancelled"
            ? "cancelled"
            : ["confirmed", "paid"].includes(stage)
              ? "accepted"
              : "offered",
      version: stage === "requested" ? 1 : 2,
      decision: stage === "declined" ? "declined" : "approved",
      ...(stage !== "requested"
        ? {
            offeredQuote: finalQuote,
            expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
          }
        : {}),
      requestedAt: new Date().toISOString(),
      lines: [],
      regularQuote: regular,
      requestedQuote: quote,
    },
  };
}
export async function sponsorshipEmailPreview(a: Actor, input: unknown) {
  requireRole(a, ["admin", "manager"]);
  const d = previewSchema.parse(input);
  const settings = await sponsorshipEmailSettings();
  let o: Order;
  let stage: SponsorshipEmailStage;
  if (d.orderId) {
    if (!d.decisionDraft || d.copy || d.stage || d.locale)
      throw new ShopError(
        "Preview the decision using this request's saved language and current defaults",
      );
    o = (await pool.query("SELECT * FROM shop.orders WHERE id=$1", [d.orderId]))
      .rows[0];
    if (!o?.sponsorship)
      throw new ShopError("Sponsorship request not found", 404);
    if (o.sponsorship.version !== d.decisionDraft.version)
      throw new ShopError(
        "Request changed. Reopen it before previewing a decision.",
        409,
      );
    const offer = sponsorshipDecisionDraft(o, d.decisionDraft);
    stage = d.decisionDraft.decision === "declined" ? "declined" : "approved";
    o = {
      ...o,
      state: "awaiting-confirmation",
      quote: offer.offeredQuote,
      sponsorship: {
        ...o.sponsorship,
        status: "offered",
        decision: d.decisionDraft.decision,
        note: offer.note,
        version: o.sponsorship.version + 1,
        offeredQuote: offer.offeredQuote,
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      },
    };
  } else {
    if (!d.stage || d.decisionDraft)
      throw new ShopError("Choose a sponsorship email stage");
    stage = d.stage;
    o = await sampleOrder(d.locale || "en", stage);
  }
  const event =
    stage === "paid"
      ? "paid"
      : stage === "approved" || stage === "declined"
        ? `sponsorship-offer-${o.sponsorship!.version}`
        : `sponsorship-${stage}`;
  const copy = {
    ...(d.copy || settings.templates[stage][o.locale]),
    ...(d.decisionDraft?.emailMessage !== undefined
      ? { message: d.decisionDraft.emailMessage }
      : {}),
  };
  const mail = orderEmail(
    o,
    event,
    "https://example.invalid/sponsorship-preview",
    { stage, version: settings.version, copy },
    await shopPickupContact(),
  );
  let html = mail.html;
  for (const asset of mail.attachments)
    if (asset.cid && Buffer.isBuffer(asset.content))
      html = html.replaceAll(
        `cid:${asset.cid}`,
        `data:image/png;base64,${asset.content.toString("base64")}`,
      );
  return {
    message: copy.message,
    subject: mail.subject,
    html,
    text: mail.text,
    recipient: o.customer.email || "No email address",
    locale: o.locale,
    stage,
    templateVersion: settings.version,
    attachment: receiptDocumentKind(o),
    example: !d.orderId,
  };
}
export async function sponsorshipCommunication(a: Actor, orderId: string) {
  requireRole(a, ["admin", "manager"]);
  z.string().min(1).max(100).parse(orderId);
  const o = (
    await pool.query(
      "SELECT id,customer,locale,sponsorship FROM shop.orders WHERE id=$1",
      [orderId],
    )
  ).rows[0];
  if (!o?.sponsorship)
    throw new ShopError("Sponsorship request not found", 404);
  const [messages, delivery] = await Promise.all([
    pool.query(
      "SELECT id,state,tries,created_at,data->>'event' AS event,data->'delivery' AS delivery,data->'sponsorshipEmail'->>'stage' AS stage FROM shop.outbox WHERE kind='order-email' AND data->>'orderId'=$1 ORDER BY created_at,id",
      [orderId],
    ),
    pool.query(
      "SELECT active_provider FROM shop.email_delivery_settings WHERE id=true",
    ),
  ]);
  return {
    recipient: o.customer.email || "",
    validEmail: z.email().safeParse(o.customer.email).success,
    locale: o.locale,
    paused: !delivery.rows[0] || delivery.rows[0].active_provider === "none",
    local: process.env.APP_ENV !== "production",
    messages: messages.rows.map((m) => ({
      id: m.id,
      stage:
        m.stage ||
        (/^sponsorship-offer-/.test(m.event)
          ? "offer"
          : sponsorshipEmailStage(m.event) || m.event),
      state: m.state,
      tries: m.tries,
      createdAt: new Date(m.created_at).toISOString(),
      outcome: m.delivery?.outcome,
      reason: m.delivery?.reason,
    })),
  };
}
