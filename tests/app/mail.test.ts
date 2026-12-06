import { describe, expect, it } from "vitest";
import { localMailSink, mailReady, mailTransport } from "../../src/server/mail";

describe("beta mail sink", () => {
  it("allows this machine and internal container names", () => {
    for (const host of ["127.0.0.1", "localhost", "mail", "mailpit-x8k2q4"])
      expect(localMailSink(host)).toBe(true);
  });
  it("refuses real mail providers, addresses and empty settings", () => {
    for (const host of [
      "smtp.gmail.com",
      "email-smtp.us-east-1.amazonaws.com",
      "mail.shop.example.test",
      "10.0.1.5",
      "-mail",
      "",
      undefined,
    ])
      expect(localMailSink(host)).toBe(false);
  });
  it("signs in over TLS for production mail", () => {
    expect(
      mailTransport({
        APP_ENV: "production",
        SMTP_HOST: "smtp.purelymail.com",
        SMTP_PORT: "465",
        SMTP_USER: "orders@shop.example.test",
        SMTP_PASSWORD: "token",
      }),
    ).toEqual({
      host: "smtp.purelymail.com",
      port: 465,
      secure: true,
      requireTLS: true,
      auth: { user: "orders@shop.example.test", pass: "token" },
    });
    // Missing credentials do not stop the shop; sending reports them instead.
    const partial = {
      APP_ENV: "production",
      SMTP_HOST: "smtp.purelymail.com",
    };
    expect(() => mailTransport(partial)).not.toThrow();
    expect(() => mailReady(partial)).toThrow("SMTP_USER");
    expect(() => mailReady({ APP_ENV: "beta" })).not.toThrow();
  });
  it("keeps the beta sink unauthenticated and unencrypted", () => {
    expect(
      mailTransport({ APP_ENV: "beta", SMTP_HOST: "mail", SMTP_PORT: "1025" }),
    ).toEqual({ host: "mail", port: 1025, secure: false, requireTLS: false });
  });
});
