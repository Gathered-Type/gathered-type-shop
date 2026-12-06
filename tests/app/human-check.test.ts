import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw Error("Set TEST_DATABASE_URL to a separate *_test database.");
process.env.DATABASE_URL = url;
const { turnstileSiteKey, verifyHuman } =
  await import("../../src/server/turnstile");
const { clientAddress, rateLimit } =
  await import("../../src/server/rate-limit");
const { checkPassword, guardStaffAuth } =
  await import("../../src/server/staff-guard");
const { pool } = await import("../../src/server/db");
const live = {
  APP_ENV: "production",
  APP_URL: "https://shop.example.test",
  SHOP_KM_URL: "https://shop.example.test",
  SHOP_EN_URL: "https://en.shop.example.test",
  TURNSTILE_SITE_KEY: "0x4AAAAAAAsite",
  TURNSTILE_SECRET_KEY: "0x4AAAAAAAsecret",
};
// A stand-in for Cloudflare's siteverify that records what it was sent.
function cloudflare(answer: unknown, sent: any[] = []) {
  return (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(answer));
  }) as unknown as typeof fetch;
}
const passed = (o = {}) => ({
  success: true,
  action: "staff-login",
  hostname: "shop.example.test",
  ...o,
});
describe("Cloudflare Turnstile", () => {
  it("stays off until both keys are set", async () => {
    expect(turnstileSiteKey({})).toBeNull();
    expect(turnstileSiteKey({ TURNSTILE_SITE_KEY: "x" })).toBeNull();
    expect(turnstileSiteKey({ TURNSTILE_SECRET_KEY: "x" })).toBeNull();
    expect(turnstileSiteKey(live)).toBe(live.TURNSTILE_SITE_KEY);
    // Nothing is asked of Cloudflare while it is off.
    const sent: any[] = [];
    await verifyHuman(
      undefined,
      "203.0.113.9",
      "staff-login",
      {},
      cloudflare(passed(), sent),
    );
    expect(sent).toHaveLength(0);
  });
  it("accepts a token Cloudflare passed for this page and domain", async () => {
    const sent: any[] = [];
    await verifyHuman(
      "token",
      "203.0.113.9",
      "staff-login",
      live,
      cloudflare(passed(), sent),
    );
    await verifyHuman(
      "token",
      "203.0.113.9",
      "checkout",
      live,
      cloudflare(
        passed({ action: "checkout", hostname: "en.shop.example.test" }),
      ),
    );
    expect(sent[0]).toEqual({
      secret: live.TURNSTILE_SECRET_KEY,
      response: "token",
      remoteip: "203.0.113.9",
    });
  });
  it("refuses missing, failed, borrowed and oversized tokens", async () => {
    const refuse = (token: unknown, answer: unknown) =>
      expect(
        verifyHuman(
          token,
          "203.0.113.9",
          "staff-login",
          live,
          cloudflare(answer),
        ),
      ).rejects.toMatchObject({ status: 400, code: "human_check" });
    await refuse(undefined, passed());
    await refuse("", passed());
    await refuse("x".repeat(2049), passed());
    await refuse("token", {
      success: false,
      "error-codes": ["invalid-input-response"],
    });
    // A token made for another form, or on another site, is not accepted.
    await refuse("token", passed({ action: "checkout" }));
    await refuse("token", passed({ hostname: "evil.example" }));
  });
  it("refuses when Cloudflare cannot be reached", async () => {
    await expect(
      verifyHuman("token", "local", "staff-login", live, (async () => {
        throw Error("offline");
      }) as unknown as typeof fetch),
    ).rejects.toMatchObject({ status: 503, code: "human_check_unavailable" });
  });
  it("the public newsletter route checks the token before recording consent", async () => {
    const { POST } = await import("../../src/app/shop-api/[...path]/route");
    vi.stubEnv("TURNSTILE_SITE_KEY", live.TURNSTILE_SITE_KEY);
    vi.stubEnv("TURNSTILE_SECRET_KEY", live.TURNSTILE_SECRET_KEY);
    const email = randomUUID() + "@example.test";
    try {
      const response = await POST(new Request("https://shop.example.test/shop-api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent: true, locale: "km" }),
      }), { params: Promise.resolve({ path: ["newsletter"] }) });
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe("human_check");
      expect((await pool.query("SELECT 1 FROM shop.marketing_contacts WHERE email=$1", [email])).rowCount).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("requires live verification on production newsletter and download signups", async () => {
    for (const action of ["newsletter", "download"]) {
      for (const env of [
        { APP_ENV: "production" },
        { ...live, TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" },
        { ...live, TURNSTILE_SITE_KEY: "" },
      ]) {
        await expect(verifyHuman("token", "local", action, env)).rejects.toMatchObject({ status: 503 });
      }
      await expect(verifyHuman(undefined, "local", action, live)).rejects.toMatchObject({ status: 400 });
      await verifyHuman(
        "token",
        "local",
        action,
        live,
        cloudflare({
          success: true,
          action,
          hostname: "shop.example.test",
        }),
      );
    }
  });
  it("accepts Cloudflare's test keys on any page", async () => {
    const sent: any[] = [];
    await verifyHuman(
      "XXXX.DUMMY.TOKEN.XXXX",
      "local",
      "staff-login",
      {
        TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
        TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
      },
      cloudflare({ success: true, hostname: "example.com", action: "" }, sent),
    );
    // No address is sent for requests from this machine.
    expect(sent[0].remoteip).toBeUndefined();
  });
});
describe("attempt limits", () => {
  afterAll(() => pool.end());
  it("uses Cloudflare's visitor address before the client's own claims", () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(
      clientAddress(
        h({
          "cf-connecting-ip": "198.51.100.7",
          "x-real-ip": "172.70.1.1",
          "x-forwarded-for": "10.0.0.1, 172.70.1.1",
        }),
      ),
    ).toBe("198.51.100.7");
    expect(
      clientAddress(
        h({ "x-real-ip": "172.70.1.1", "x-forwarded-for": "10.0.0.1" }),
      ),
    ).toBe("172.70.1.1");
    expect(
      clientAddress(h({ "x-forwarded-for": " 10.0.0.1 , 172.70.1.1" })),
    ).toBe("10.0.0.1");
    expect(clientAddress(h({}))).toBe("local");
  });
  it("refuses attempts over the limit until the window passes", async () => {
    await pool.query("CREATE SCHEMA IF NOT EXISTS shop");
    await pool.query(
      "CREATE TABLE IF NOT EXISTS shop.rate_limits(key text PRIMARY KEY, count integer NOT NULL DEFAULT 1, until timestamptz NOT NULL)",
    );
    const key = `test:${randomUUID()}`;
    for (let i = 0; i < 3; i++) await rateLimit(key, 3, 60);
    await expect(rateLimit(key, 3, 60, "Slow down")).rejects.toMatchObject({
      status: 429,
      message: "Slow down",
    });
    // Another network has its own count.
    await rateLimit(`${key}:other`, 3, 60);
    await pool.query(
      "UPDATE shop.rate_limits SET until=now()-interval '1 second' WHERE key=$1",
      [key],
    );
    await rateLimit(key, 3, 60);
  });
  it("limits staff sign-in per network in production, before asking Cloudflare", async () => {
    const headers = new Headers({
      "cf-connecting-ip": `192.0.2.${Math.floor(Math.random() * 250)}`,
    });
    await pool.query("DELETE FROM shop.rate_limits WHERE key LIKE 'staff-%'");
    const env = { APP_ENV: "production" };
    for (let i = 0; i < 20; i++)
      await guardStaffAuth("login", headers, undefined, env);
    await expect(
      guardStaffAuth("login", headers, undefined, env),
    ).rejects.toMatchObject({
      status: 429,
    });
    // One person's inbox gets at most three reset emails an hour.
    for (let i = 0; i < 3; i++)
      await guardStaffAuth(
        "forgotPassword",
        new Headers({ "cf-connecting-ip": `198.18.0.${i}` }),
        "Staff@Example.test",
        env,
      );
    await expect(
      guardStaffAuth(
        "forgotPassword",
        new Headers({ "cf-connecting-ip": "198.18.0.9" }),
        "staff@example.test ",
        env,
      ),
    ).rejects.toMatchObject({ status: 429 });
    // With Turnstile on, a sign-in without a token is refused.
    await expect(
      guardStaffAuth("login", new Headers(), undefined, live),
    ).rejects.toMatchObject({ status: 400, data: { code: "human_check" } });
  });
  it("requires staff passwords of at least ten characters", () => {
    expect(() => checkPassword("short")).toThrow(/at least 10/);
    expect(() => checkPassword("x".repeat(201))).toThrow();
    expect(() => checkPassword(12345678901)).toThrow();
    expect(() => checkPassword("long-enough-1")).not.toThrow();
    // Updates that leave the password alone are not affected.
    expect(() => checkPassword(undefined)).not.toThrow();
  });
});
