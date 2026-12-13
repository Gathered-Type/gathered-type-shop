import { createHash } from "node:crypto";
import type { Gateway } from "@/domain/payment-options";
import installation from "./installation.json";
import type { PoolClient } from "pg";
import { pool } from "./db";
import { paymentOptionsSchema } from "@/domain/payment-options";

export async function paymentOptions(db: Pick<PoolClient, "query"> = pool) {
  const row = (
    await db.query("SELECT data FROM shop.settings WHERE key='payment-options'")
  ).rows[0];
  return paymentOptionsSchema.parse(
    row?.data ?? { version: 0, methods: [installation.site.externalPayment] },
  );
}

export function gatewayConfig(provider: "stripe" | "paypal") {
  const live = process.env.APP_ENV === "production";
  const environment = live ? "production" : "sandbox";
  if (provider === "stripe") {
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret?.startsWith(live ? "sk_live_" : "sk_test_")) return;
    return {
      secret,
      environment,
      merchant: createHash("sha256").update(secret).digest("hex"),
    };
  }
  const merchant = process.env.PAYPAL_CLIENT_ID,
    secret = process.env.PAYPAL_CLIENT_SECRET;
  if (merchant && secret && process.env.PAYPAL_ENV === environment)
    return { secret, environment, merchant };
}
export function readyGateways() {
  const ready: Gateway[] = [];
  if (
    (process.env.APP_ENV !== "production" &&
      (process.env.PAYMENT_PROVIDER || "mock") === "mock") ||
    (process.env.PAYMENT_PROVIDER === "payway" &&
      process.env.PAYWAY_MERCHANT_ID &&
      process.env.PAYWAY_API_KEY)
  )
    ready.push("payway");
  for (const key of ["stripe", "paypal"] as const)
    if (gatewayConfig(key)) ready.push(key);
  return ready;
}
export async function enabledGateways(db: Pick<PoolClient, "query"> = pool) {
  const { gateways = ["payway"] } = await paymentOptions(db);
  return readyGateways().filter((g) => gateways.includes(g));
}
