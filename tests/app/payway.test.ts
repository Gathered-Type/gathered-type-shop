import { it, expect, afterEach } from "vitest";
import phpCallback from "../fixtures/payway/php-callback.json";
import phpPurchase from "../fixtures/payway/php-purchase.json";
import {
  sign,
  purchaseSignature,
  verifyCallback,
  environment,
} from "../../src/server/payway";
const original = { ...process.env };
afterEach(() => {
  for (const k of ["APP_ENV", "PAYMENT_PROVIDER", "PAYWAY_ENV"]) {
    if (original[k] === undefined) delete process.env[k];
    else process.env[k] = original[k];
  }
});
it("matches the RFC 4231 SHA-512 HMAC vector", () => {
  const actual = Buffer.from(
    sign("Hi There", Buffer.alloc(20, 0x0b) as unknown as string),
    "base64",
  ).toString("hex");
  expect(actual).toBe(
    "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854",
  );
});
it("signs purchase fields in provider order regardless of object order", () => {
  const a = {
    amount: "3.50",
    tran_id: "TEST123",
    merchant_id: "test",
    req_time: "20370412120000",
    currency: "USD",
  };
  expect(purchaseSignature(a, "test-key")).toBe(
    sign("20370412120000testTEST1233.50USD", "test-key"),
  );
  expect(purchaseSignature({ ...a, amount: "3.51" }, "test-key")).not.toBe(
    purchaseSignature(a, "test-key"),
  );
});
it("rejects modified callbacks and wrong signing secrets", () => {
  const body = {
    tran_id: "TEST123",
    status: "0",
    original_amount: 3.5,
    original_currency: "USD",
  };
  const sig = sign("3.5USD0TEST123", "test-key");
  expect(verifyCallback(body, sig, "test-key")).toBe(true);
  expect(verifyCallback({ ...body, original_amount: 1 }, sig, "test-key")).toBe(
    false,
  );
  expect(verifyCallback(body, sig, "wrong-key")).toBe(false);
  expect(verifyCallback(body, "", "test-key")).toBe(false);
});
it("matches ABA's PHP callback algorithm for Khmer, nested JSON, booleans and null", () => {
  expect(
    verifyCallback(phpCallback.payload, phpCallback.signature, phpCallback.key),
  ).toBe(true);
  expect(
    verifyCallback(
      { ...phpCallback.payload, first_name: "altered" },
      phpCallback.signature,
      phpCallback.key,
    ),
  ).toBe(false);
  expect(verifyCallback(null as any, "", phpCallback.key)).toBe(false);
  expect(verifyCallback([] as any, "", phpCallback.key)).toBe(false);
});
it("matches the full ABA purchase formula computed independently in PHP", () => {
  expect(purchaseSignature(phpPurchase.values, phpPurchase.key)).toBe(
    phpPurchase.signature,
  );
});
it("rejects misspelled payment providers and environments", () => {
  process.env.APP_ENV = "beta";
  process.env.PAYMENT_PROVIDER = "paywy";
  process.env.PAYWAY_ENV = "sandbox";
  expect(() => environment()).toThrow("Invalid payment configuration");
  process.env.PAYMENT_PROVIDER = "payway";
  process.env.PAYWAY_ENV = "sandbx";
  expect(() => environment()).toThrow("Invalid payment configuration");
});
it("blocks production bank configuration in beta and mock payments in production", () => {
  process.env.APP_ENV = "beta";
  process.env.PAYWAY_ENV = "production";
  expect(() => environment()).toThrow("disabled");
  process.env.APP_ENV = "production";
  process.env.PAYWAY_ENV = "sandbox";
  process.env.PAYMENT_PROVIDER = "mock";
  expect(() => environment()).toThrow("incomplete");
});
