// Outside production, email may only reach a local sink: this machine, or an
// internal container name such as `mail` or a Mailpit service. A real
// mail provider's hostname always has dots, so a copied production SMTP setting
// is refused.
import type { SMTPTransportOptions } from "nodemailer";
import { z } from "zod";
import type { EmailProvider } from "@/domain/email-delivery";
import { ShopError } from "./auth";
export class ShopMailError extends ShopError {
  constructor(
    code:
      | "delivery_disabled"
      | "not_configured"
      | "environment_blocked"
      | "delivery_failed"
      | "connection_failed",
  ) {
    super(
      {
        delivery_disabled: "Shop email delivery is paused in Staff Settings.",
        not_configured:
          "The email provider needs valid server configuration.",
        environment_blocked:
          "Nonproduction email must use the local mail sink.",
        delivery_failed:
          "The selected email provider could not accept this message. Review its configuration and try again.",
        connection_failed:
          "The email provider connection failed. Review its configuration and try again.",
      }[code],
      503,
      code,
    );
  }
}
export function localMailSink(host: string | undefined) {
  const name = (host || "").trim().toLowerCase();
  return (
    name === "127.0.0.1" ||
    name === "localhost" ||
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)
  );
}

export function emailProviderConfig(
  provider: EmailProvider,
  env: Record<string, string | undefined> = process.env,
): {
  transport: SMTPTransportOptions;
  from: string;
  configurationSet?: string;
  local: boolean;
} {
  const local = env.APP_ENV !== "production";
  const from =
    (local
      ? env.MAIL_FROM
      : (provider === "ses" ? env.SES_FROM : env.PURELYMAIL_FROM) ||
        env.MAIL_FROM) || (local ? "shop@localhost.test" : "");
  if (!z.email().safeParse(from).success)
    throw new ShopMailError("not_configured");
  if (env.MAIL_REPLY_TO && !z.email().safeParse(env.MAIL_REPLY_TO).success)
    throw new ShopMailError("not_configured");
  const host = local
    ? env.SMTP_HOST || "127.0.0.1"
    : provider === "ses"
      ? env.SES_SMTP_HOST || ""
      : env.PURELYMAIL_SMTP_HOST || env.SMTP_HOST || "smtp.purelymail.com";
  const port = Number(
    local
      ? env.SMTP_PORT || 11025
      : provider === "ses"
        ? env.SES_SMTP_PORT || 587
        : env.PURELYMAIL_SMTP_PORT || env.SMTP_PORT || 587,
  );
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new ShopMailError("not_configured");
  if (local && !localMailSink(host))
    throw new ShopMailError("environment_blocked");
  const user =
    provider === "ses"
      ? env.SES_SMTP_USER
      : env.PURELYMAIL_SMTP_USER || env.SMTP_USER;
  const pass =
    provider === "ses"
      ? env.SES_SMTP_PASSWORD
      : env.PURELYMAIL_SMTP_PASSWORD || env.SMTP_PASSWORD;
  if (
    !local &&
    (!(provider === "ses"
      ? /^email-smtp(?:-fips)?\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/.test(host)
      : host === "smtp.purelymail.com") ||
      ![465, 587].includes(port) ||
      !user ||
      !pass)
  )
    throw new ShopMailError("not_configured");
  const configurationSet =
    !local && provider === "ses" ? env.SES_CONFIGURATION_SET : undefined;
  if (configurationSet && !/^[A-Za-z0-9_-]{1,64}$/.test(configurationSet))
    throw new ShopMailError("not_configured");
  return {
    from,
    local,
    configurationSet,
    transport: {
      host,
      port,
      secure: !local && port === 465,
      requireTLS: !local,
      ...(!local ? { auth: { user: user!, pass: pass! } } : {}),
      connectionTimeout: 5000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  };
}
// Legacy parser exports remain compatible with existing tooling. Application
// messages use emailProviderConfig through the runtime email-delivery router.
export function mailTransport(
  env: Record<string, string | undefined> = process.env,
) {
  const port = Number(env.SMTP_PORT || 11025);
  return {
    host: env.SMTP_HOST || "127.0.0.1",
    port,
    secure: port === 465,
    requireTLS: env.APP_ENV === "production",
    ...(env.SMTP_USER
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
  };
}
// The shop still starts without mail settings; order emails then fail with
// this message and stay queued for retry until the settings are entered.
export function mailReady(
  env: Record<string, string | undefined> = process.env,
) {
  if (
    env.APP_ENV === "production" &&
    (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.MAIL_FROM)
  )
    throw Error(
      "Production email needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD and MAIL_FROM",
    );
}
