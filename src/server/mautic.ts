import { ShopError } from "./auth";
import { marketingFields, marketingSegments } from "@/domain/marketing";
export class MauticError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
export function mauticConfiguration() {
  const raw = process.env.MAUTIC_URL?.trim();
  if (
    !raw ||
    !process.env.MAUTIC_CLIENT_ID ||
    !process.env.MAUTIC_CLIENT_SECRET
  )
    throw new MauticError("not_configured");
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new MauticError("invalid_configuration");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (process.env.APP_ENV === "production" ? url.protocol !== "https:" : !local)
    throw new MauticError("environment_blocked");
  return {
    origin: url.origin,
    clientId: process.env.MAUTIC_CLIENT_ID,
    secret: process.env.MAUTIC_CLIENT_SECRET,
  };
}
export function mauticConfigured() {
  try {
    mauticConfiguration();
    return true;
  } catch {
    return false;
  }
}
export class MauticClient {
  private token = "";
  private expires = 0;
  constructor(private transport: typeof fetch = fetch) {}
  private async tokenValue() {
    if (this.token && Date.now() < this.expires) return this.token;
    const c = mauticConfiguration();
    const r = await this.transport(c.origin + "/oauth/v2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: c.clientId,
        client_secret: c.secret,
      }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!r.ok) throw new MauticError("authentication_failed");
    const d = await r.json();
    if (
      typeof d.access_token !== "string" ||
      !Number.isFinite(d.expires_in) ||
      d.expires_in <= 0
    )
      throw new MauticError("invalid_response");
    this.token = d.access_token;
    this.expires = Date.now() + Math.max(0, d.expires_in - 30) * 1000;
    return this.token;
  }
  async request(
    path: string,
    method = "GET",
    data?: unknown,
    retried = false,
  ): Promise<any> {
    const c = mauticConfiguration();
    let r: Response;
    try {
      r = await this.transport(c.origin + "/api/" + path, {
        method,
        headers: {
          Authorization: "Bearer " + (await this.tokenValue()),
          "Content-Type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
    } catch (e) {
      if (e instanceof MauticError) throw e;
      throw new MauticError("connection_failed");
    }
    if (r.status === 401 && !retried) {
      this.token = "";
      return this.request(path, method, data, true);
    }
    if (!r.ok)
      throw new MauticError(
        r.status === 429
          ? "rate_limited"
          : r.status === 401 || r.status === 403
            ? "permission_denied"
            : "request_failed",
      );
    try {
      return await r.json();
    } catch {
      throw new MauticError("invalid_response");
    }
  }
  async contact(id: number) {
    const d = await this.request(`contacts/${id}`);
    return this.validContact(d.contact);
  }
  private validContact(c: any) {
    if (
      !c ||
      !Number.isSafeInteger(c.id) ||
      !c.fields?.all?.email ||
      !c.doNotContact ||
      typeof c.doNotContact !== "object"
    )
      throw new MauticError("invalid_contact_response");
    const dnc = Object.values(c.doNotContact) as any[];
    if (
      dnc.some(
        (r) =>
          !r ||
          typeof r.channel !== "string" ||
          !Number.isInteger(Number(r.reason)),
      )
    )
      throw new MauticError("invalid_contact_response");
    return { ...c, doNotContact: dnc };
  }
  async find(email: string) {
    const d = await this.request(
      "contacts?" +
        new URLSearchParams({ search: "email:" + email, limit: "100" }),
    );
    if (
      !d.contacts ||
      typeof d.contacts !== "object" ||
      !Number.isFinite(Number(d.total))
    )
      throw new MauticError("invalid_response");
    const matches = Object.values(d.contacts).filter(
      (c: any) =>
        String(c.fields?.all?.email || "")
          .trim()
          .toLowerCase() === email,
    ) as any[];
    if (matches.length > 1 || Number(d.total) > 100)
      throw new MauticError("duplicate_contact_review");
    return matches[0] ? this.contact(matches[0].id) : null;
  }
  async create(fields: Record<string, unknown>) {
    const d = await this.request("contacts/new", "POST", fields);
    if (!Number.isSafeInteger(d.contact?.id))
      throw new MauticError("invalid_response");
    return this.contact(d.contact.id);
  }
  async update(id: number, fields: Record<string, unknown>) {
    await this.request(`contacts/${id}/edit`, "PATCH", fields);
  }
  async setup(apply = false) {
    const fieldResponse = await this.request("fields/contact?limit=1000"),
      segmentResponse = await this.request("segments?limit=1000");
    const fields = Object.values(fieldResponse.fields || {}) as any[],
      segments = Object.values(
        segmentResponse.lists || segmentResponse.segments || {},
      ) as any[];
    const missingFields = marketingFields.filter(
      ([alias]) => !fields.some((f) => f.alias === alias),
    );
    const wrong = marketingFields.filter(([alias, , type]) =>
      fields.some((f) => f.alias === alias && f.type !== type),
    );
    if (
      wrong.length ||
      fields.some(
        (f) =>
          marketingFields.some(([alias]) => alias === f.alias) &&
          f.isPubliclyUpdatable,
      )
    )
      throw new MauticError("field_type_review");
    for (const spec of marketingSegments) {
      const existing = segments.find((s) => s.alias === spec.alias);
      if (!existing) continue;
      const d = await this.request(`segments/${existing.id}`),
        filters = d.list?.filters;
      if (
        !Array.isArray(filters) ||
        filters.length !== (spec.welcome ? 2 : 1) ||
        !filters.some(
          (f) =>
            f.field === spec.field &&
            f.operator === "=" &&
            String(f.filter ?? f.properties?.filter) === "1",
        ) ||
        (spec.welcome &&
          !filters.some(
            (f) =>
              f.field === "ppshop_historical" &&
              f.operator === "=" &&
              String(f.filter ?? f.properties?.filter) === "0",
          ))
      )
        throw new MauticError("segment_filter_review");
    }
    const missingSegments = marketingSegments.filter(
      (s) => !segments.some((f) => f.alias === s.alias),
    );
    if (apply) {
      for (const [alias, label, type] of missingFields)
        await this.request("fields/contact/new", "POST", {
          alias,
          label,
          type,
          group: "core",
          isPublished: true,
          isPubliclyUpdatable: false,
          isUniqueIdentifer: false,
        });
      for (const s of missingSegments)
        await this.request("segments/new", "POST", {
          alias: s.alias,
          name: s.name,
          isPublished: true,
          isGlobal: true,
          isPreferenceCenter: false,
          filters: [
            {
              glue: "and",
              field: s.field,
              object: "lead",
              type: "boolean",
              operator: "=",
              properties: { filter: 1 },
              filter: 1,
              display: null,
            },
            ...(s.welcome
              ? [
                  {
                    glue: "and",
                    field: "ppshop_historical",
                    object: "lead",
                    type: "boolean",
                    operator: "=",
                    properties: { filter: 0 },
                    filter: 0,
                    display: null,
                  },
                ]
              : []),
          ],
        });
    }
    return {
      missingFields: missingFields.map((f) => f[0]),
      missingSegments: missingSegments.map((s) => s.alias),
      applied: apply,
    };
  }
}
export function publicMarketingError(e: unknown) {
  return e instanceof MauticError ? e.code : "processing_failed";
}
export function requireConfigured() {
  if (!mauticConfigured())
    throw new ShopError(
      "Mautic needs server configuration before enabling synchronization",
      409,
    );
}
