import brand from "@/server/installation.json";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { ShopError } from "./auth";
import { isIP } from "node:net";
import { ghostFetch } from "./ghost-transport";

export function ghostConfiguration() {
  const url = new URL(process.env.GHOST_URL || "http://invalid.invalid");
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (process.env.APP_ENV === "production"
      ? url.protocol !== "https:"
      : !local) ||
    !process.env.GHOST_CONNECTOR_KEY ||
    process.env.GHOST_CONNECTOR_KEY.length < 32 ||
    !/^[a-f0-9]{24}:[a-f0-9]{64}$/.test(process.env.GHOST_ADMIN_KEY || "") ||
    !/^[a-f0-9]{24}$/.test(process.env.GHOST_SHOP_NEWSLETTER_EN || "") ||
    !/^[a-f0-9]{24}$/.test(process.env.GHOST_SHOP_NEWSLETTER_KM || "") ||
    process.env.GHOST_SHOP_NEWSLETTER_EN ===
      process.env.GHOST_SHOP_NEWSLETTER_KM ||
    (process.env.GHOST_ORIGIN_IP &&
      (process.env.APP_ENV !== "production" ||
        !isIP(process.env.GHOST_ORIGIN_IP)))
  )
    throw new ShopError(
      "Ghost connection needs server configuration",
      503,
      "ghost_configuration",
    );
  return {
    origin: url.origin,
    connectorKey: process.env.GHOST_CONNECTOR_KEY,
    adminKey: process.env.GHOST_ADMIN_KEY!,
    newsletters: {
      en: process.env.GHOST_SHOP_NEWSLETTER_EN!,
      km: process.env.GHOST_SHOP_NEWSLETTER_KM!,
    },
  };
}
export function ghostConfigured() {
  try {
    ghostConfiguration();
    return true;
  } catch {
    return false;
  }
}
export const contestSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
    title: z.string().trim().min(1).max(191),
    rulesUrl: z.url().startsWith("https://").max(500),
    startsAt: z.number().int().nonnegative(),
    endsAt: z.number().int().positive(),
    enabled: z.boolean(),
    version: z.number().int().nonnegative(),
  })
  .strict()
  .refine(
    (d) => d.endsAt > d.startsAt,
    "Closing time must follow opening time",
  );

export class GhostClient {
  constructor(private transport: typeof fetch = ghostFetch) {}
  async request(
    path: string,
    method = "GET",
    data?: unknown,
    admin = false,
  ): Promise<any> {
    const c = ghostConfiguration();
    let authorization = "Bearer " + c.connectorKey;
    if (admin) {
      const [id, secret] = c.adminKey.split(":");
      const b64 = (value: unknown) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
      const now = Math.floor(Date.now() / 1000);
      const body =
        b64({ alg: "HS256", typ: "JWT", kid: id }) +
        "." +
        b64({ iat: now, exp: now + 120, aud: "/admin/" });
      authorization =
        "Ghost " +
        body +
        "." +
        createHmac("sha256", Buffer.from(secret, "hex"))
          .update(body)
          .digest("base64url");
    }
    const r = await this.transport(
      c.origin + (admin ? "/ghost/api/admin/" : `${brand.site.connectorPath}/admin/`) + path,
      {
        method,
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          "Accept-Version": "v6.0",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!r.ok)
      throw new ShopError(
        "Ghost request failed; check the connection and retry",
        503,
        "ghost_http_" + r.status,
      );
    return r.status === 204 ? null : r.json();
  }
  async check() {
    const status = await this.request("status");
    if (status.contract !== 1)
      throw new ShopError("Ghost connector version mismatch", 409);
    const c = ghostConfiguration();
    const [news, fields] = await Promise.all([
      this.request("newsletters/?limit=all", "GET", undefined, true),
      this.request("members/metafields/custom/", "GET", undefined, true),
    ]);
    for (const id of Object.values(c.newsletters)) {
      if (
        !news.newsletters.some(
          (n: any) =>
            n.id === id && n.status === "active" && !n.subscribe_on_signup,
        )
      )
        throw new ShopError(
          "Prepare the two dedicated shop newsletters with automatic signup disabled",
          409,
        );
    }
    for (const key of ["company", "phone", "city", "language"]) {
      if (
        !fields.members_metafields.some(
          (f: any) =>
            f.key === key &&
            f.type === "short_text" &&
            f.access.member === "none",
        )
      )
        throw new ShopError(
          "Ghost's staff-only contact fields need setup",
          409,
        );
    }
    return status;
  }
  async syncNewsletter(data: any) {
    const email = z.email().max(191).parse(data.email);
    const result = await this.request(
      "members/?filter=" +
        encodeURIComponent(
          "email:'" +
            email.replaceAll("\\", "\\\\").replaceAll("'", "\\'") +
            "'",
        ) +
        "&include=metafields",
      "GET",
      undefined,
      true,
    );
    if (result.members.length > 1)
      throw new ShopError("Review duplicate Ghost members", 409);
    const old = result.members[0];
    // A global opt-out wins even if a legacy response still lists memberships.
    if (old?.subscribed === false || (!old && !data.subscribed)) return;
    const config = ghostConfiguration();
    const scope = Object.values(config.newsletters);
    const desired = data.subscribed
      ? data.languages.map((l: "en" | "km") => config.newsletters[l])
      : [];
    const existingIds = (old?.newsletters || []).map((n: any) => n.id);
    // Preserve global Ghost opt-outs and every newsletter outside the shop's scope.
    const newsletters = [
      ...(old?.newsletters || [])
        .map((n: any) => n.id)
        .filter((id: string) => !scope.includes(id)),
      ...(!old
        ? desired
        : old.subscribed
          ? desired.filter((id: string) => existingIds.includes(id))
          : []),
    ].map((id) => ({ id }));
    const payload = {
      email,
      ...(!old ? { name: data.name || undefined } : {}),
      newsletters,
      subscribed: newsletters.length > 0,
    };
    await this.request(
      old ? `members/${old.id}/` : "members/?send_email=false",
      old ? "PUT" : "POST",
      { members: [payload] },
      true,
    );
  }
  async syncCustomer(id: string, data: any) {
    await this.request("contacts/" + id, "POST", data);
    if (!data.email) return;
    const result = await this.request(
      "members/?include=metafields&filter=" +
        encodeURIComponent(
          "email:'" +
            String(data.email).replaceAll("\\", "\\\\").replaceAll("'", "\\'") +
            "'",
        ),
      "GET",
      undefined,
      true,
    );
    if (result.members.length > 1)
      throw new ShopError("Review duplicate Ghost members", 409);
    if (!result.members[0]) return; // Newsletter enrollment creates members separately.
    const current = result.members[0].metafields?.custom || {};
    const wanted = {
      company: data.company,
      phone: data.phone,
      city: data.city,
      language: data.locale,
    };
    const fields = Object.fromEntries(
      Object.entries(wanted).filter(([key, value]) => value && !current[key]),
    );
    if (Object.keys(fields).length)
      await this.request(
        `members/${result.members[0].id}/`,
        "PUT",
        { members: [{ metafields: { custom: fields } }] },
        true,
      );
  }
}
