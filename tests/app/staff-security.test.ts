import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BasePayload,
  getPayload,
  JWTAuthentication,
  jwtSign,
  type Payload,
  type PayloadRequest,
  type SanitizedCollectionConfig,
  type SanitizedConfig,
} from "payload";

// Exercise the application's actual sanitized users collection, REST handlers,
// local API, login and password hashing. Only infrastructure is replaced: no
// database, mail transport, editor or native image adapter is initialized.
vi.mock("@payloadcms/db-postgres", () => ({ postgresAdapter: () => ({}) }));
vi.mock("@payloadcms/richtext-lexical", () => ({ lexicalEditor: () => undefined }));
vi.mock("@payloadcms/email-nodemailer", () => ({
  nodemailerAdapter: () => undefined,
}));
vi.mock("sharp", () => ({ default: undefined }));
vi.mock("payload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("payload")>()),
  getPayload: vi.fn(),
}));
vi.mock("../../src/server/db", () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }) },
}));

let config: SanitizedConfig;
let users: SanitizedCollectionConfig;
beforeAll(async () => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("APP_URL", "https://shop.invalid");
  vi.stubEnv("SHOP_KM_URL", "https://shop.invalid");
  vi.stubEnv("SHOP_EN_URL", "https://shop.invalid");
  vi.stubEnv(
    "PAYLOAD_SECRET",
    "dummy-staff-security-secret-only-11111111111111111111",
  );
  vi.stubEnv(
    "DATABASE_URL",
    "postgres://unused:unused@127.0.0.1/staff_security_test",
  );
  vi.stubEnv("SMTP_HOST", "localhost");
  vi.stubEnv("TURNSTILE_SITE_KEY", "");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "");
  config = await (await import("../../src/payload.config")).default;
  users = config.collections.find((collection) => collection.slug === "users")!;
});
afterAll(() => vi.unstubAllEnvs());

type Document = Record<string, any> & { id: number };
type Query = Record<string, any>;
function matches(doc: Document, where: Query = {}): boolean {
  return Object.entries(where).every(([field, predicate]) => {
    if (field === "and") return predicate.every((w: Query) => matches(doc, w));
    if (field === "or") return predicate.some((w: Query) => matches(doc, w));
    return Object.entries(predicate).every(([operator, value]) => {
      if (operator === "equals") return String(doc[field]) === String(value);
      if (operator === "not_equals") return String(doc[field]) !== String(value);
      if (operator === "exists") return Boolean(value) === (doc[field] != null);
      if (operator === "greater_than") return doc[field] > String(value);
      throw Error(`Unsupported fixture predicate ${operator}`);
    });
  });
}
function fixture() {
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 3600_000).toISOString();
  const docs = new Map<number, Document>(
    ["reader", "admin"].map((role, index) => [
      index + 1,
      {
        id: index + 1,
        name: `Dummy ${role}`,
        email: `${role}@staff.invalid`,
        role,
        disabled: false,
        sessions: [
          { id: `session-${index + 1}`, createdAt: now, expiresAt: future },
        ],
        loginAttempts: 0,
        lockUntil: null,
        createdAt: now,
        updatedAt: now,
      },
    ]),
  );
  function select({ collection, id, where }: Query) {
    expect(collection).toBe("users");
    return [...docs.values()].find(
      (doc) => (id == null || String(doc.id) === String(id)) && matches(doc, where),
    );
  }
  const payload = new BasePayload();
  payload.config = config;
  payload.secret = config.secret;
  payload.collections = { users: { config: users } } as Payload["collections"];
  payload.logger = {
    error: (error: unknown) => {
      throw error;
    },
    warn: vi.fn(),
    info: vi.fn(),
  } as unknown as Payload["logger"];
  payload.db = {
    name: "staff-security-memory",
    defaultIDType: "number",
    async findOne(args: Query) {
      return structuredClone(select(args) ?? null);
    },
    async find(args: Query) {
      expect(args.collection).toBe("users");
      const found = [...docs.values()].filter((doc) => matches(doc, args.where));
      return { docs: structuredClone(found), totalDocs: found.length };
    },
    async updateOne(args: Query) {
      const previous = select(args);
      if (!previous) return null;
      const data = structuredClone(args.data);
      for (const [field, value] of Object.entries(data)) {
        if (value && typeof value === "object" && "$inc" in value)
          data[field] = (previous[field] || 0) + Number(value.$inc);
      }
      const updated = { ...previous, ...data, id: previous.id };
      docs.set(previous.id, updated);
      return structuredClone(updated);
    },
    async create(args: Query) {
      expect(args.collection).toBe("users");
      const doc = { ...structuredClone(args.data), id: docs.size + 1 };
      docs.set(doc.id, doc);
      return structuredClone(doc);
    },
  } as unknown as Payload["db"];
  vi.mocked(getPayload).mockResolvedValue(payload);

  // Keep JWT's privileged user lookup and session checks on the real local API.
  const jwtUserLookup = vi.spyOn(payload, "findByID");
  async function signedToken(id = 1, secret = payload.secret) {
    const { token } = await jwtSign({
      fieldsToSign: { id, collection: "users", sid: `session-${id}` },
      secret,
      tokenExpiration: 60,
    });
    return token;
  }
  async function authenticate(token: string) {
    const { user } = await JWTAuthentication({
      headers: new Headers({
        Authorization: `JWT ${token}`,
        DisableAutologin: "true",
      }),
      payload,
    });
    return user;
  }
  async function identity(id = 1) {
    const user = await authenticate(await signedToken(id));
    expect(jwtUserLookup).toHaveBeenLastCalledWith(expect.objectContaining({
      collection: "users", id, overrideAccess: true,
    }));
    expect(user).toMatchObject({
      id,
      role: docs.get(id)!.role,
      disabled: docs.get(id)!.disabled,
      collection: "users",
      _strategy: "local-jwt",
      _sid: `session-${id}`,
    });
    return user;
  }
  function request(
    user: PayloadRequest["user"],
    data: Record<string, unknown>,
    path: string,
    id?: number,
  ): PayloadRequest {
    return Object.assign(
      new Request(`https://shop.invalid/api/users/${path}`, {
        method: id == null ? "POST" : "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://shop.invalid",
        },
        body: JSON.stringify(data),
      }),
      {
        payload,
        user,
        routeParams: {
          collection: "users",
          ...(id == null ? {} : { id: String(id) }),
        },
        payloadAPI: "REST",
        context: {},
        query: {},
        payloadUploadSizes: {},
        locale: "en",
        fallbackLocale: "en",
        searchParams: new URLSearchParams(),
        t: (key: string) => key,
      },
    ) as unknown as PayloadRequest;
  }
  function handler(method: "post" | "patch", path: string) {
    if (!users.endpoints) throw Error("Missing users endpoints");
    const endpoint = users.endpoints.find(
      (e) => e.method === method && e.path === path,
    );
    if (!endpoint) throw Error(`Missing users endpoint ${method} ${path}`);
    return endpoint.handler;
  }
  const patch = (
    user: PayloadRequest["user"],
    data: Record<string, unknown>,
    id = 1,
  ) =>
    handler("patch", "/:id")(request(user, data, String(id), id));
  const unlock = (user: PayloadRequest["user"]) => handler("post", "/unlock")(
    request(user, { email: "admin@staff.invalid" }, "unlock"),
  );
  const reset = (token: string, password: string) => handler("post", "/reset-password")(
    request(null, { token, password }, "reset-password"),
  );
  async function initialPassword(password = "Initial-dummy-password-1") {
    Object.assign(docs.get(1)!, {
      resetPasswordToken: "dummy-initial-reset-token",
      resetPasswordExpiration: future,
    });
    expect((await reset("dummy-initial-reset-token", password)).status).toBe(200);
    return password;
  }
  return {
    payload, docs, future, signedToken, authenticate, identity,
    patch, unlock, reset, initialPassword,
  };
}

describe("staff JWT fixture", () => {
  it("requires a valid signature, persisted user and matching session", async () => {
    const f = fixture();
    const token = await f.signedToken();
    await f.identity();
    await expect(f.authenticate(await f.signedToken(
      1, "different-dummy-staff-secret-11111111111111111111",
    ))).resolves.toBeNull();
    f.docs.get(1)!.sessions = [];
    await expect(f.authenticate(token)).resolves.toBeNull();
    f.docs.delete(1);
    await expect(f.authenticate(token)).resolves.toBeNull();
  });
});

describe("staff unlock authorization", () => {
  it.each(["reader", "cashier", "fulfillment", "manager"])(
    "denies active and disabled %s sessions without changing the target lock",
    async (role) => {
      for (const disabled of [false, true]) {
        const f = fixture();
        Object.assign(f.docs.get(1)!, { role, disabled });
        Object.assign(f.docs.get(2)!, { loginAttempts: 8, lockUntil: f.future });
        const user = await f.identity();
        expect(user?.disabled).toBe(disabled);
        await expect(f.unlock(user)).rejects.toMatchObject({ status: 403 });
        expect(f.docs.get(2)).toMatchObject({
          loginAttempts: 8,
          lockUntil: f.future,
        });
      }
    },
  );
  it("allows an active admin and denies a disabled admin or anonymous caller", async () => {
    const f = fixture();
    Object.assign(f.docs.get(1)!, { role: "admin", disabled: true });
    Object.assign(f.docs.get(2)!, { loginAttempts: 8, lockUntil: f.future });
    await expect(f.unlock(await f.identity())).rejects.toMatchObject({
      status: 403,
    });
    await expect(f.unlock(null)).rejects.toMatchObject({ status: 403 });
    expect(f.docs.get(2)).toMatchObject({ loginAttempts: 8, lockUntil: f.future });
    f.docs.get(1)!.disabled = false;
    expect((await f.unlock(await f.identity())).status).toBe(200);
    expect(f.docs.get(2)).toMatchObject({ loginAttempts: 0, lockUntil: null });
  });
});

describe("staff password transitions", () => {
  it.each(["reader", "admin"])(
    "keeps the recovery email fixed during a generic %s update",
    async (role) => {
      const f = fixture();
      f.docs.get(1)!.role = role;
      await expect(
        f.patch(await f.identity(), { email: "replacement@staff.invalid" }),
      ).rejects.toMatchObject({ status: 403 });
      expect(f.docs.get(1)!.email).toBe("reader@staff.invalid");
    },
  );
  it("denies raw REST password updates, including admin and forged body claims", async () => {
    const f = fixture();
    for (const role of ["reader", "admin"]) {
      f.docs.get(1)!.role = role;
      const before = structuredClone(f.docs.get(1));
      await expect(
        f.patch(await f.identity(), {
          password: "Unconfirmed-password-2",
          current: "Claimed-current-password",
          passwordVerified: true,
          context: { passwordVerified: true },
          token: "claimed-reset-token",
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(f.docs.get(1)).toEqual(before);
    }
  });
  it("also denies local/bulk API and server-function-style context claims", async () => {
    const f = fixture();
    const before = structuredClone([...f.docs.values()]);
    const context = JSON.parse(
      '{"passwordVerified":true,"confirmedPasswordChange":true}',
    );
    for (const data of [
      { password: "Unconfirmed-password-2" },
      { email: "replacement@staff.invalid" },
    ]) {
      await expect(
        f.payload.update({
          collection: "users", id: 1, data, context, overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        f.payload.update({
          collection: "users", where: {}, data, context, overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 403 });
    }
    expect([...f.docs.values()]).toEqual(before);
  });
  it("preserves own profile updates, role/disabled protection and record ownership", async () => {
    const f = fixture();
    const user = await f.identity();
    expect((await f.patch(user, {
      name: "Updated reader", role: "admin", disabled: true,
    })).status).toBe(200);
    expect(f.docs.get(1)).toMatchObject({
      name: "Updated reader", role: "reader", disabled: false,
    });
    await expect(f.patch(user, { name: "Other account" }, 2)).rejects.toMatchObject({
      status: 403,
    });
    f.docs.get(1)!.disabled = true;
    await expect(
      f.patch(await f.identity(), { name: "Disabled account" }),
    ).rejects.toMatchObject({ status: 403 });
    expect((await f.patch(await f.identity(2), {
      name: "Admin updated reader", role: "cashier", disabled: false,
    })).status).toBe(200);
    expect(f.docs.get(1)).toMatchObject({
      name: "Admin updated reader", role: "cashier", disabled: false,
    });
  });
  it("changes the password through the current-password-confirmed, audited domain operation", async () => {
    const f = fixture();
    const current = await f.initialPassword();
    const next = "Confirmed-dummy-password-2";
    const { changeOwnPassword } = await import("../../src/server/staff-accounts");
    const { pool } = await import("../../src/server/db");
    vi.mocked(pool.query).mockClear();
    await expect(
      changeOwnPassword({ id: "1", role: "reader" }, { current, next }),
    ).resolves.toEqual({ ok: true });
    expect(pool.query).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(["1", "staff-password"]),
    );
    await expect(
      f.payload.login({
        collection: "users",
        data: { email: "reader@staff.invalid", password: current },
      }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      f.payload.login({
        collection: "users",
        data: { email: "reader@staff.invalid", password: next },
      }),
    ).resolves.toMatchObject({ user: { id: 1 } });
  });
  it("keeps staff signed in for a week through server-side sessions", () => {
    expect(users.auth.tokenExpiration).toBe(7 * 24 * 3600);
    expect(users.auth.useSessions).not.toBe(false);
  });
  it("keeps the session that changes the password signed in and ends the others", async () => {
    const f = fixture();
    const current = await f.initialPassword();
    const signIn = (password: string) =>
      f.payload.login({
        collection: "users",
        data: { email: "reader@staff.invalid", password },
      });
    // The reset link's own sign-in is one session; two devices add two more.
    const before = f.docs.get(1)!.sessions.length;
    const here = await signIn(current);
    const there = await signIn(current);
    expect(f.docs.get(1)!.sessions).toHaveLength(before + 2);
    const me = await f.authenticate(here.token!);
    // Payload adds the session id to the authenticated user at runtime.
    const sid = (me as { _sid?: string } | null)?._sid;
    expect(sid).toBeTruthy();
    // The shop's actor() records the session from Payload's own authentication.
    f.payload.auth = vi.fn().mockResolvedValue({ user: me });
    const { actor, sessionOf } = await import("../../src/server/auth");
    const a = await actor(new Headers({ Authorization: `JWT ${here.token}` }));
    expect(a).toEqual({
      id: "1",
      role: "reader",
      name: "Dummy reader",
    });
    expect(sessionOf(a)).toBe(sid);
    const { changeOwnPassword } = await import("../../src/server/staff-accounts");
    await changeOwnPassword(a, { current, next: "Confirmed-dummy-password-3" });
    // Only this device's session remains: not the other device, nor the
    // sign-in that confirmed the current password.
    expect(f.docs.get(1)!.sessions.map((x: { id: string }) => x.id)).toEqual([
      sid,
    ]);
    expect(await f.authenticate(here.token!)).toMatchObject({ id: 1 });
    expect(await f.authenticate(there.token!)).toBeNull();
  });
  it("ends every session when a password changes without a signed-in session", async () => {
    const f = fixture();
    const current = await f.initialPassword();
    await f.payload.login({
      collection: "users",
      data: { email: "reader@staff.invalid", password: current },
    });
    const { setOwnPassword } = await import("../../src/server/staff-password");
    await setOwnPassword(f.payload, "1", current, "Confirmed-dummy-password-4");
    expect(f.docs.get(1)!.sessions).toEqual([]);
  });
  it("denies an incorrect current password or disabled account without replacing the hash", async () => {
    const f = fixture();
    const current = await f.initialPassword();
    const hash = f.docs.get(1)!.hash;
    const { changeOwnPassword } = await import("../../src/server/staff-accounts");
    const { pool } = await import("../../src/server/db");
    vi.mocked(pool.query).mockClear();
    await expect(
      changeOwnPassword({ id: "1", role: "reader" }, {
        current: "Incorrect-current-password", next: "Unconfirmed-password-2",
      }),
    ).rejects.toMatchObject({ status: 400 });
    f.docs.get(1)!.disabled = true;
    await expect(
      changeOwnPassword({ id: "1", role: "reader" }, {
        current, next: "Unconfirmed-password-2",
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(f.docs.get(1)!.hash).toBe(hash);
    expect(pool.query).not.toHaveBeenCalled();
  });
  it("binds confirmed authorization to one account/password and consumes it once", async () => {
    const f = fixture();
    const current = await f.initialPassword();
    const next = "Confirmed-dummy-password-2";
    const update = f.payload.update.bind(f.payload);
    vi.spyOn(f.payload, "update").mockImplementationOnce(async (options) => {
      await expect(update({ ...options, id: 2 })).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        update({ ...options, data: { password: "Different-dummy-password-2" } }),
      ).rejects.toMatchObject({ status: 403 });
      const result = await update(options);
      await expect(
        update({ ...options, data: { password: next } }),
      ).rejects.toMatchObject({ status: 403 });
      return result;
    });
    const { changeOwnPassword } = await import("../../src/server/staff-accounts");
    await expect(
      changeOwnPassword({ id: "1", role: "reader" }, { current, next }),
    ).resolves.toEqual({ ok: true });
  });
  it("preserves bootstrap creation and verified one-use reset/invite tokens", async () => {
    const f = fixture();
    const bootstrap = await f.payload.create({
      collection: "users",
      data: {
        email: "bootstrap@staff.invalid",
        name: "Bootstrap",
        role: "admin",
        password: "Bootstrap-dummy-password-1",
      },
      overrideAccess: true,
    });
    await expect(
      f.payload.login({
        collection: "users",
        data: { email: bootstrap.email, password: "Bootstrap-dummy-password-1" },
      }),
    ).resolves.toMatchObject({ user: { id: bootstrap.id, role: "admin" } });
    const token = await f.payload.forgotPassword({
      collection: "users",
      data: { email: "reader@staff.invalid" },
      disableEmail: true,
      expiration: 7 * 24 * 3600_000,
    });
    expect(typeof token).toBe("string");
    const before = structuredClone(f.docs.get(1));
    await expect(
      f.reset("invalid-token", "Reset-dummy-password-2"),
    ).rejects.toMatchObject({ status: 403 });
    expect(f.docs.get(1)).toEqual(before);
    expect((await f.reset(token!, "Reset-dummy-password-2")).status).toBe(200);
    await expect(
      f.payload.login({
        collection: "users",
        data: { email: "reader@staff.invalid", password: "Reset-dummy-password-2" },
      }),
    ).resolves.toMatchObject({ user: { id: 1, role: "reader" } });
    await expect(
      f.reset(token!, "Replay-dummy-password-3"),
    ).rejects.toMatchObject({ status: 403 });
    f.docs.get(1)!.resetPasswordExpiration = new Date(
      Date.now() - 1000,
    ).toISOString();
    await expect(
      f.reset(token!, "Expired-dummy-password-3"),
    ).rejects.toMatchObject({ status: 403 });
  });
  // Keep this last: it reloads modules, which also resets this file's mocks.
  it("accepts a confirmed change issued by a separately loaded copy of the module", async () => {
    // Next can load the Payload config and the shop API as separate module
    // graphs. The guard loaded with the config must honor the one-use grant
    // issued by the copy the shop API loaded.
    const f = fixture();
    const current = await f.initialPassword();
    vi.resetModules();
    const { setOwnPassword } = await import("../../src/server/staff-password");
    await setOwnPassword(f.payload, "1", current, "Confirmed-dummy-password-5");
    await expect(
      f.payload.login({
        collection: "users",
        data: { email: "reader@staff.invalid", password: "Confirmed-dummy-password-5" },
      }),
    ).resolves.toMatchObject({ user: { id: 1 } });
  });
});
