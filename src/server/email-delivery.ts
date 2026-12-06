import brand from "@/server/installation.json";
import nodemailer, {
  type SendMailOptions,
  type SMTPTransportOptions,
} from "nodemailer";
import type { EmailAdapter } from "payload";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  emailDeliverySchema,
  emailProviderSchema,
  type EmailProvider,
} from "@/domain/email-delivery";
import type { Actor } from "@/domain/types";
import { pool, transaction } from "./db";
import { ShopError, requireRole } from "./auth";
import { emailProviderConfig, ShopMailError } from "./mail";
import { rateLimit } from "./rate-limit";
import { emailMessage, emailLogo, emailLogoCid } from "./email-template";
import { shopOrigins } from "./storefront-urls";
type Environment = Record<string, string | undefined>;
type Transport = {
  sendMail(message: SendMailOptions): Promise<{
    accepted?: readonly unknown[];
    rejected?: readonly unknown[];
  }>;
  verify(): Promise<unknown>;
};
export type MailFactory = (options: SMTPTransportOptions) => Transport;
const defaultFactory: MailFactory = (options) =>
  nodemailer.createTransport(options);
const providers = ["purelymail", "ses"] as const;
async function settings() {
  return (
    await pool.query("SELECT * FROM shop.email_delivery_settings WHERE id=true")
  ).rows[0];
}
function enabled(s: any, p: EmailProvider) {
  return p === "ses" ? s.ses_enabled : s.purelymail_enabled;
}
async function audit(
  a: Actor,
  action: string,
  target: string,
  detail: unknown,
) {
  await pool.query(
    "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
    [randomUUID(), a.id, action, target, JSON.stringify(detail)],
  );
}
async function health(provider: EmailProvider, error?: ShopMailError) {
  try {
    await pool.query(
      "INSERT INTO shop.email_delivery_health(provider,last_accepted_at,last_failure_at,error_code) VALUES($1,CASE WHEN $2::text IS NULL THEN now() ELSE NULL END,CASE WHEN $2::text IS NOT NULL THEN now() ELSE NULL END,$2) ON CONFLICT(provider) DO UPDATE SET last_accepted_at=COALESCE(EXCLUDED.last_accepted_at,shop.email_delivery_health.last_accepted_at),last_failure_at=COALESCE(EXCLUDED.last_failure_at,shop.email_delivery_health.last_failure_at),error_code=EXCLUDED.error_code",
      [provider, error?.code || null],
    );
  } catch {
    console.warn("Email provider health could not be recorded");
  }
}
async function deliver(
  provider: EmailProvider,
  message: SendMailOptions,
  factory: MailFactory,
  env: Environment,
) {
  try {
    const c = emailProviderConfig(provider, env);
    const headers = c.configurationSet
      ? [
          ...(Array.isArray(message.headers)
            ? message.headers
            : Object.entries(message.headers || {}).map(([key, value]) => ({
                key,
                value,
              }))),
          { key: "X-SES-CONFIGURATION-SET", value: c.configurationSet },
        ]
      : message.headers;
    const result = await factory(c.transport).sendMail({
      ...message,
      headers,
      from: { name: brand.name.en, address: c.from },
      // Payload's reset hook returns HTML only; supply the same embedded logo.
      ...(typeof message.html === "string" &&
      message.html.includes(`cid:${emailLogoCid}`) &&
      !message.attachments?.some((a) => a.cid === emailLogoCid)
        ? { attachments: [...(message.attachments || []), ...emailLogo()] }
        : {}),
      ...(!message.replyTo &&
      env.MAIL_REPLY_TO &&
      z.email().safeParse(env.MAIL_REPLY_TO).success
        ? { replyTo: env.MAIL_REPLY_TO }
        : {}),
    });
    if (
      (Array.isArray(result?.rejected) && result.rejected.length) ||
      (Array.isArray(result?.accepted) && !result.accepted.length)
    )
      throw new ShopMailError("delivery_failed");
    await health(provider);
    return result;
  } catch (error) {
    const safe =
      error instanceof ShopMailError
        ? error
        : new ShopMailError("delivery_failed");
    await health(provider, safe);
    throw safe;
  }
}
export async function staffNotificationEmail(env: Environment = process.env) {
  const s = await settings();
  if (!s || s.active_provider === "none")
    throw new ShopMailError("delivery_disabled");
  const provider = emailProviderSchema.parse(s.active_provider);
  const recipient =
    env.STAFF_NOTIFICATION_EMAIL ||
    env.MAIL_REPLY_TO ||
    emailProviderConfig(provider, env).from;
  if (!z.email().safeParse(recipient).success)
    throw new ShopMailError("not_configured");
  return recipient;
}
// Resolve the saved route for every message; no cached SMTP route survives a setting change.
export async function sendShopEmail(
  message: SendMailOptions,
  factory = defaultFactory,
  env: Environment = process.env,
) {
  const s = await settings();
  if (!s || s.active_provider === "none")
    throw new ShopMailError("delivery_disabled");
  const provider = emailProviderSchema.parse(s.active_provider);
  if (!enabled(s, provider)) throw new ShopMailError("delivery_disabled");
  return deliver(provider, message, factory, env);
}
// Payload resets and the shop's jobs/invitations use the same runtime selector.
// Construction performs no database query, connection check or test send.
export const shopEmailAdapter: EmailAdapter = () => ({
  name: "shop-email-modules",
  defaultFromAddress: process.env.MAIL_FROM || "shop@localhost.test",
  defaultFromName: brand.name.en,
  sendEmail: async (message) => {
    try {
      return await sendShopEmail(message);
    } catch (error) {
      // A deliberate pause must not turn a public reset into an account-existence oracle.
      // Reset links are ephemeral; the user requests a new one after delivery resumes.
      if (error instanceof ShopMailError && error.code === "delivery_disabled")
        return { paused: true };
      throw error;
    }
  },
});
export async function emailDeliveryStatus(
  a: Actor,
  env: Environment = process.env,
) {
  requireRole(a, ["admin", "manager"]);
  const [s, h, q] = await Promise.all([
    settings(),
    pool.query("SELECT * FROM shop.email_delivery_health"),
    pool.query(
      "SELECT (SELECT count(*)::int FROM shop.outbox WHERE kind IN ('order-email','staff-order-email') AND state='pending') AS orders,(SELECT count(*)::int FROM shop.marketing_jobs WHERE kind='confirmation' AND state='pending') AS confirmations",
    ),
  ]);
  return {
    settings: {
      version: s.version,
      activeProvider: s.active_provider,
      purelymailEnabled: s.purelymail_enabled,
      sesEnabled: s.ses_enabled,
    },
    local: env.APP_ENV !== "production",
    queue: q.rows[0],
    providers: providers.map((provider) => {
      try {
        const c = emailProviderConfig(provider, env);
        return {
          provider,
          enabled: enabled(s, provider),
          configured: true,
          host: c.transport.host,
          port: c.transport.port,
          from: c.from,
          health: h.rows.find((r) => r.provider === provider) || null,
        };
      } catch (error) {
        return {
          provider,
          enabled: enabled(s, provider),
          configured: false,
          code: error instanceof ShopMailError ? error.code : "not_configured",
          health: h.rows.find((r) => r.provider === provider) || null,
        };
      }
    }),
  };
}
export async function saveEmailDeliverySettings(
  a: Actor,
  input: unknown,
  factory = defaultFactory,
  env: Environment = process.env,
) {
  requireRole(a, ["admin", "manager"]);
  const d = emailDeliverySchema.parse(input),
    old = await settings();
  if (old.version !== d.version)
    throw new ShopError(
      "Email settings changed. Refresh and review before saving.",
      409,
    );
  for (const provider of providers) {
    const on = provider === "ses" ? d.sesEnabled : d.purelymailEnabled;
    if (on && (!enabled(old, provider) || d.activeProvider === provider)) {
      const c = emailProviderConfig(provider, env);
      if (d.activeProvider === provider && old.active_provider !== provider) {
        try {
          await factory(c.transport).verify();
        } catch {
          throw new ShopMailError("connection_failed");
        }
      }
    }
  }
  return transaction(async (db) => {
    const s = (
      await db.query(
        "SELECT version FROM shop.email_delivery_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    if (s.version !== d.version)
      throw new ShopError(
        "Email settings changed. Refresh and review before saving.",
        409,
      );
    await db.query(
      "UPDATE shop.email_delivery_settings SET active_provider=$1,purelymail_enabled=$2,ses_enabled=$3,version=version+1 WHERE id=true",
      [d.activeProvider, d.purelymailEnabled, d.sesEnabled],
    );
    await db.query(
      "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,'email-settings','email',$3)",
      [
        randomUUID(),
        a.id,
        JSON.stringify({
          activeProvider: d.activeProvider,
          purelymailEnabled: d.purelymailEnabled,
          sesEnabled: d.sesEnabled,
          reason: d.reason,
        }),
      ],
    );
    return { ok: true };
  });
}
async function ownEmail(a: Actor) {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import("payload"),
    import("@/payload.config"),
  ]);
  const p = await getPayload({ config }),
    user = await p.findByID({
      collection: "users",
      id: a.id,
      overrideAccess: true,
    });
  if (user.disabled || !z.email().safeParse(user.email).success)
    throw new ShopError(
      "The signed-in staff account needs a valid email address",
      409,
    );
  return user.email;
}
export async function checkEmailProvider(
  a: Actor,
  input: unknown,
  sendTest: boolean,
  factory = defaultFactory,
  env: Environment = process.env,
  recipient = ownEmail,
) {
  requireRole(a, ["admin", "manager"]);
  const d = z
      .object({
        provider: emailProviderSchema,
        version: z.number().int().positive(),
        reason: z.string().trim().min(1).max(1000),
      })
      .strict()
      .parse(input),
    s = await settings();
  if (s.version !== d.version)
    throw new ShopError("Email settings changed. Refresh before testing.", 409);
  if (!enabled(s, d.provider))
    throw new ShopError(
      "Enable and save this email module before testing it.",
      409,
    );
  await rateLimit(
    "email-check:" + a.id,
    5,
    3600,
    "Wait before running another email test.",
  );
  await audit(
    a,
    sendTest ? "email-test-requested" : "email-check-requested",
    d.provider,
    { reason: d.reason },
  );
  try {
    if (sendTest)
      await deliver(
        d.provider,
        {
          to: await recipient(a),
          subject: `${brand.name.en} · Email delivery test`,
          ...emailMessage({
            category: "Staff settings",
            title: "Email delivery test",
            paragraphs: [
              `This test was requested by a signed-in shop manager using ${d.provider}.`,
              "If you can read this message, it has reached this mailbox. Return to Email delivery settings to review the saved provider and its status.",
            ],
            action: {
              label: "Open email delivery settings",
              url: `${shopOrigins(env).app}/staff#settings/email`,
            },
          }),
        },
        factory,
        env,
      );
    else {
      const c = emailProviderConfig(d.provider, env);
      await factory(c.transport).verify();
    }
    await audit(
      a,
      sendTest ? "email-test-accepted" : "email-check-passed",
      d.provider,
      {},
    );
    return { ok: true, local: env.APP_ENV !== "production", sent: sendTest };
  } catch (error) {
    const safe =
      error instanceof ShopMailError
        ? error
        : new ShopMailError(sendTest ? "delivery_failed" : "connection_failed");
    await audit(a, "email-check-failed", d.provider, { code: safe.code });
    throw safe;
  }
}
