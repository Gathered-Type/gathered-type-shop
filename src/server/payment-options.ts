import installation from "./installation.json";
import type { PoolClient } from "pg";
import { pool } from "./db";
import { paymentOptionsSchema } from "@/domain/payment-options";

export async function paymentOptions(db: Pick<PoolClient, "query"> = pool) {
  const row = (
    await db.query("SELECT data FROM shop.settings WHERE key='payment-options'")
  ).rows[0];
  return paymentOptionsSchema.parse(row?.data ?? { version: 0, methods: [installation.site.externalPayment] });
}
