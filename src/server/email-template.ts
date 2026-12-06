import brand from "@/server/installation.json";
import { readFileSync } from "node:fs";
import type { Attachment } from "nodemailer/lib/mailer";
import type { Locale } from "@/domain/types";
import { pickupPhoneHref } from "@/domain/pickup";
import { originalReceiptIdentity } from "./receipt-identity";
import { type ReceiptIdentity } from "@/domain/receipts";

export const emailLogoCid = `${brand.site.namespace}-shop-logo`;
export const escapeEmail = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]!,
  );
let originalLogo: Buffer | undefined;
let configuredLogo: Buffer | undefined;
export function emailLogo(logo?: string): Attachment[] {
  if (logo === "") return [];
  const content =
    logo === undefined
      ? (configuredLogo ??= readFileSync(`public${brand.logo}`))
      : logo === originalReceiptIdentity.logo
        ? (originalLogo ??= readFileSync(`public${originalReceiptIdentity.logo}`))
        : /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(logo) && logo.length <= 350000
          ? Buffer.from(logo.split(",")[1], "base64")
          : null;
  if (!content || content.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return [];
  return [
    {
      filename: "shop-logo.png",
      content,
      contentType: "image/png",
      cid: emailLogoCid,
      contentDisposition: "inline",
    },
  ];
}

type Action = { label: string; url: string };
type EmailContent = {
  locale?: Locale;
  display?: { code: string; direction: "ltr" | "rtl"; text: (en: string, km: string) => string };
  shop?: ReceiptIdentity;
  category: string;
  title: string;
  reference?: string;
  greeting?: string;
  paragraphs: string[];
  details?: [string, string][];
  note?: { title: string; text: string };
  action?: Action;
  secondary?: Action;
  pickup?: {
    title: string;
    address: string;
    hours: string;
    hoursLabel: string;
    phone: string;
    phoneLabel: string;
    directions?: Action;
  };
};

// Table layout and inline CSS work without scripts, web fonts, remote images or
// an email client's stylesheet support. Every dynamic value is escaped here.
export function emailMessage(c: EmailContent) {
  const shop = c.shop ?? {
      ...originalReceiptIdentity,
      displayName: brand.name[c.locale ?? "en"],
    },
    km = c.locale === "km";
  const t = c.display?.text || ((en: string, khmer: string) => (km ? khmer : en));
  const e = escapeEmail,
    attachments = emailLogo(c.shop?.logo);
  const actionText = (a: Action) => `${a.label}:\n${a.url}`;
  const text = [
    shop.displayName,
    c.category,
    c.title,
    c.reference,
    c.greeting,
    ...c.paragraphs,
    c.pickup &&
      [
        c.pickup.title,
        c.pickup.address,
        c.pickup.hours && `${c.pickup.hoursLabel}: ${c.pickup.hours}`,
        c.pickup.phone && `${c.pickup.phoneLabel}: ${c.pickup.phone}`,
        c.pickup.directions && actionText(c.pickup.directions),
      ]
        .filter(Boolean)
        .join("\n"),
    ...(c.details || []).map(([k, v]) => `${k}: ${v}`),
    c.note && `${c.note.title}\n${c.note.text}`,
    c.action && actionText(c.action),
    c.secondary && actionText(c.secondary),
    shop.legalName,
    shop.address,
    shop.phone,
    shop.email,
  ]
    .filter(Boolean)
    .join("\n\n");
  const link = (a: Action) => {
    const u = new URL(a.url);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
      throw Error("Invalid email action URL");
    return e(a.url);
  };
  const html = `<!doctype html>
<html lang="${e(c.display?.code || (km ? "km" : "en"))}"${c.display ? ` dir="${c.display.direction}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(c.title)}</title></head>
<body style="margin:0;background:#f6f7f8;color:#242424;font-family:Montserrat,Khmer,sans-serif;font-size:16px;line-height:1.8;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(c.title)} · ${e(c.paragraphs[0] || "")}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f7f8;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#fff;border-top:5px solid #cc4723;">
<tr><td style="padding:28px 24px 20px;border-bottom:1px solid #dfe1e5;">
${attachments.length ? `<img src="cid:${emailLogoCid}" alt="${e(shop.displayName)}" width="140" style="display:block;max-width:140px;height:auto;max-height:90px;object-fit:contain;margin:0 0 12px;">` : ""}
<div style="font-size:18px;font-weight:bold;">${e(shop.displayName)}</div></td></tr>
<tr><td style="padding:28px 24px;word-break:break-word;overflow-wrap:anywhere;">
<p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#843019;letter-spacing:1px;">${e(c.category)}</p>
<h1 style="font-size:26px;line-height:1.5;margin:0 0 12px;">${e(c.title)}</h1>
${c.reference ? `<p style="margin:0 0 24px;color:#60636a;">${e(t("Reference", "លេខយោង"))}: <strong>${e(c.reference)}</strong></p>` : ""}
${c.greeting ? `<p>${e(c.greeting)}</p>` : ""}
${c.paragraphs.map((p) => `<p style="margin:0 0 16px;">${e(p)}</p>`).join("")}
${
  c.pickup
    ? `<div style="padding:20px;background:#f6f7f8;margin:24px 0;border-radius:8px;">
<h2 style="font-size:20px;line-height:1.5;margin:0 0 12px;">${e(c.pickup.title)}</h2>
<p style="margin:0 0 12px;white-space:pre-line;">${e(c.pickup.address)}</p>
${c.pickup.hours ? `<p style="margin:0 0 12px;white-space:pre-line;"><strong>${e(c.pickup.hoursLabel)}:</strong><br>${e(c.pickup.hours)}</p>` : ""}
${c.pickup.phone ? `<p style="margin:0 0 12px;"><strong>${e(c.pickup.phoneLabel)}:</strong> ${pickupPhoneHref(c.pickup.phone) ? `<a href="${e(pickupPhoneHref(c.pickup.phone)!)}" style="color:#843019;">${e(c.pickup.phone)}</a>` : e(c.pickup.phone)}</p>` : ""}
${c.pickup.directions ? `<a href="${link(c.pickup.directions)}" style="display:inline-block;padding:10px 0;color:#843019;font-weight:bold;">${e(c.pickup.directions.label)}</a>` : ""}</div>`
    : ""
}
${c.action ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;"><tr><td bgcolor="#843019" style="border-radius:4px;"><a href="${link(c.action)}" style="display:inline-block;padding:14px 22px;color:#fff;text-decoration:none;font-weight:bold;">${e(c.action.label)}</a></td></tr></table>` : ""}
${c.details?.length ? `<table width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:24px 0;">${c.details.map(([k, v]) => `<tr><th scope="row" align="left" valign="top" style="padding:12px 8px 12px 0;border-bottom:1px solid #dfe1e5;font-weight:normal;width:60%;">${e(k)}</th><td align="right" valign="top" style="padding:12px 0;border-bottom:1px solid #dfe1e5;white-space:pre-line;">${e(v)}</td></tr>`).join("")}</table>` : ""}
${c.note ? `<div style="padding:16px;background:#f9eee9;margin:24px 0;"><strong>${e(c.note.title)}</strong><p style="margin:8px 0 0;white-space:pre-line;">${e(c.note.text)}</p></div>` : ""}
${c.secondary ? `<p><a href="${link(c.secondary)}" style="color:#843019;">${e(c.secondary.label)}</a></p>` : ""}
${c.action ? `<p style="font-size:13px;color:#60636a;">${e(t("If the button does not work, copy this link into your browser:", "ប្រសិនបើប៊ូតុងមិនដំណើរការ សូមចម្លងតំណនេះទៅកម្មវិធីរុករក៖"))}<br><a href="${link(c.action)}" style="color:#843019;word-break:break-all;">${e(c.action.url)}</a></p>` : ""}
</td></tr><tr><td style="padding:20px 24px;border-top:1px solid #dfe1e5;color:#60636a;font-size:13px;white-space:pre-line;">${[shop.legalName || shop.displayName, shop.address, shop.phone, shop.email].filter(Boolean).map(e).join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html, attachments };
}
