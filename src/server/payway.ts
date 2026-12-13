import {
  createHmac,
  randomBytes,
  timingSafeEqual,
  randomUUID,
} from "node:crypto";
import brand from "@/server/installation.json";
import { pool, transaction } from "./db";
import { confirmPayment, getOrder, hash } from "./commerce";
import { storefrontOrderUrl, shopOrigins } from "./storefront-urls";
import { ShopError } from "./auth";
import { parseMoney } from "@/domain/money";
import { hosted } from "@/domain/payment-options";
import { enabledGateways } from "./payment-options";
import { reconcileHosted } from "./hosted-payments";
import { paywayRemark } from "./payway-remark";
const fields = [
  "req_time",
  "merchant_id",
  "tran_id",
  "amount",
  "items",
  "shipping",
  "firstname",
  "lastname",
  "email",
  "phone",
  "type",
  "payment_option",
  "return_url",
  "cancel_url",
  "continue_success_url",
  "return_deeplink",
  "currency",
  "custom_fields",
  "return_params",
  "payout",
  "lifetime",
  "additional_params",
  "google_pay_token",
  "skip_success_page",
];
export const sign = (value: string, key: string) =>
  createHmac("sha512", key).update(value).digest("base64");
export const purchaseSignature = (
  values: Record<string, string>,
  key: string,
) => sign(fields.map((k) => values[k] || "").join(""), key);
export function environment() {
  const provider = process.env.PAYMENT_PROVIDER || "mock";
  const env = process.env.PAYWAY_ENV || "sandbox";
  if (
    !["mock", "payway"].includes(provider) ||
    !["sandbox", "production"].includes(env)
  )
    throw new ShopError("Invalid payment configuration", 503);
  if (
    process.env.APP_ENV === "production" &&
    (provider !== "payway" || env !== "production")
  )
    throw new ShopError("Production payment configuration is incomplete", 503);
  if (process.env.APP_ENV !== "production" && env === "production")
    throw new ShopError("Live payments are disabled in beta", 503);
  return { provider, env };
}
function config() {
  const { provider, env } = environment();
  const merchant = process.env.PAYWAY_MERCHANT_ID,
    key = process.env.PAYWAY_API_KEY;
  if (provider === "payway" && (!merchant || !key))
    throw new ShopError(
      "ABA PayWay credentials have not been configured",
      503,
      "payment_setup",
    );
  const option = process.env.PAYWAY_PAYMENT_OPTION ?? "abapay_khqr";
  if (!["", "abapay_khqr", "cards", "alipay", "wechat"].includes(option))
    throw new ShopError("Unsupported hosted PayWay payment option", 503);
  return {
    provider,
    env,
    merchant: merchant || "",
    key: key || "",
    option,
    base:
      env === "production"
        ? "https://checkout.payway.com.kh"
        : "https://checkout-sandbox.payway.com.kh",
  };
}
const timestamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 14);
export async function startPayment(orderId: string, token: string) {
  await getOrder(orderId, token);
  if(!(await enabledGateways()).includes("payway")) throw new ShopError("Payment option unavailable",409);
  const cfg = config();
  return transaction(async (db) => {
    const o = (
      await db.query("SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE", [
        orderId,
      ])
    ).rows[0];
    if (
      !o ||
      !["unpaid", "pending"].includes(o.payment) ||
      o.state === "cancelled" ||
      o.quote.total === 0 ||
      o.method !== "payway" ||
      (o.sponsorship && o.sponsorship.status !== "accepted")
    )
      throw new ShopError("Order does not need an ABA payment");
    const old = (
      await db.query(
        "SELECT * FROM shop.attempts WHERE order_id=$1 AND state='pending' ORDER BY created_at DESC LIMIT 1",
        [orderId],
      )
    ).rows[0];
    if (
      old &&
      (old.provider !== cfg.provider ||
        old.environment !== cfg.env ||
        (old.merchant_id && old.merchant_id !== cfg.merchant))
    )
      throw new ShopError(
        "Payment environment or merchant changed; resolve the existing attempt",
        409,
      );
    if (old && Date.now() - new Date(old.created_at).getTime() >= 30 * 60_000)
      throw new ShopError(
        "This payment window has expired. Check payment status or contact the shop before trying again.",
        409,
      );
    // Never renew a potentially payable bank transaction by assigning another ID.
    if (old?.request) {
      if (
        purchaseSignature(old.request.values, cfg.key) !==
        old.request.values.hash
      )
        throw new ShopError(
          "Payment signing key changed; resolve the existing attempt",
          409,
        );
      return old.request;
    }
    if (old?.provider === "payway")
      throw new ShopError(
        "The existing bank attempt needs merchant review before retrying",
        409,
      );
    if (
      !old &&
      (
        await db.query(
          "SELECT 1 FROM shop.reservations WHERE order_id=$1 AND (state!='active' OR expires_at<now()) LIMIT 1",
          [orderId],
        )
      ).rowCount
    )
      throw new ShopError(
        "The order reservation has expired. Contact the shop before paying.",
        409,
      );
    const id = `${brand.orderReferencePrefix}${randomBytes(9).toString("hex")}`;
    const attempt =
      old ||
      (
        await db.query(
          "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment,merchant_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
          [
            id,
            orderId,
            cfg.provider,
            o.quote.total,
            "USD",
            cfg.env,
            cfg.provider === "payway" ? cfg.merchant : null,
          ],
        )
      ).rows[0];
    const app = shopOrigins().app;
    const returnPage = storefrontOrderUrl(o, token);
    if (cfg.provider === "mock")
      return {
        provider: "mock",
        attemptId: attempt.id,
        action: `/shop-api/mock-payment`,
        values: { attemptId: attempt.id, token },
        returnPage,
      };
    const money = (n: number) =>
      `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
    const values: Record<string, string> = {
      req_time: timestamp(),
      merchant_id: cfg.merchant,
      tran_id: attempt.id,
      // Charge the authoritative total once, including delivery and tax. ABA
      // rejects an empty shipping field ("Wrong shipping price"), so it is a
      // valid zero.
      amount: money(o.quote.total),
      // ABA's Telegram notification shows a single item's name as its remark,
      // but left the remark blank for a book plus a delivery item. Send the
      // whole order as one item named with its summary, priced at the amount
      // charged. Items are only a description to ABA.
      items: Buffer.from(
        JSON.stringify([
          {
            name: paywayRemark(o.quote, o.reference, o.locale),
            quantity: 1,
            price: money(o.quote.total),
          },
        ]),
      ).toString("base64"),
      shipping: "0.00",
      firstname: Array.from(
        o.customer.name
          .replace(/[^\p{L}\p{M}\s]/gu, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
        .slice(0, 100)
        .join(""),
      lastname: "",
      email: o.customer.email?.length <= 50 ? o.customer.email : "",
      phone: o.customer.phone.replace(/[^\d+]/g, "").slice(0, 20),
      type: "purchase",
      payment_option: cfg.option,
      return_url: Buffer.from(`${app}/shop-api/payway/callback`).toString(
        "base64",
      ),
      cancel_url: returnPage,
      continue_success_url: returnPage,
      return_deeplink: "",
      currency: "USD",
      custom_fields: Buffer.from(
        JSON.stringify({
          order: o.reference,
          channel: o.channel,
          locale: o.locale,
          shipping: money(o.quote.shipping),
          tax: money(o.quote.tax),
        }),
      ).toString("base64"),
      return_params: "",
      payout: "",
      lifetime: "30",
      additional_params: "",
      google_pay_token: "",
      skip_success_page: "1",
      view_type: "hosted_view",
      payment_gate: "0",
    };
    values.hash = purchaseSignature(values, cfg.key);
    const descriptor = {
      provider: "payway",
      attemptId: attempt.id,
      action: `${cfg.base}/api/payment-gateway/v1/payments/purchase`,
      values,
      returnPage,
    };
    await db.query(
      "UPDATE shop.attempts SET request=$2,merchant_id=$3 WHERE id=$1",
      [attempt.id, JSON.stringify(descriptor), cfg.merchant],
    );
    await db.query(
      "INSERT INTO shop.outbox(id,dedupe,kind,data) VALUES($1,$2,'payment-check',$3) ON CONFLICT(dedupe) DO NOTHING",
      [
        randomUUID(),
        `start:${attempt.id}`,
        JSON.stringify({ attemptId: attempt.id }),
      ],
    );
    return descriptor;
  });
}
export function verifyCallback(
  data: Record<string, unknown>,
  signature: string,
  key: string,
) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const value = Object.entries(data)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) =>
      v === null || v === false
        ? ""
        : v === true
          ? "1"
          : typeof v === "object"
            ? JSON.stringify(v)
                .replace(/\//g, "\\/")
                .replace(
                  /[\u0080-\uffff]/g,
                  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
                )
            : String(v),
    )
    .join("");
  const a = Buffer.from(sign(value, key));
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function callback(
  data: Record<string, unknown>,
  signature: string,
) {
  const cfg = config();
  if (cfg.provider !== "payway" || !verifyCallback(data, signature, cfg.key))
    throw new ShopError("Invalid callback signature", 401);
  const id = String(data.tran_id || "");
  const exists = await pool.query(
    "SELECT id FROM shop.attempts WHERE id=$1 AND environment=$2 AND provider='payway' AND merchant_id=$3",
    [id, cfg.env, cfg.merchant],
  );
  if (!exists.rowCount) throw new ShopError("Unknown payment", 404);
  await transaction(async (db) => {
    const digest = hash(data);
    await db.query(
      "INSERT INTO shop.payment_callbacks(digest,attempt_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [digest, id, JSON.stringify(data)],
    );
    await db.query(
      "INSERT INTO shop.outbox(id,dedupe,kind,data) VALUES($1,$2,'payment-check',$3) ON CONFLICT(dedupe) DO NOTHING",
      [
        randomUUID(),
        `callback:${id}:${digest}`,
        JSON.stringify({ attemptId: id }),
      ],
    );
  });
  return { accepted: true };
}
export async function reconcile(id: string, transport: typeof fetch = fetch) {
  const a = (await pool.query("SELECT * FROM shop.attempts WHERE id=$1", [id]))
    .rows[0];
  if (!a) throw new ShopError("Payment not found", 404);
  if (a.state === "confirmed") return { state: "confirmed" };
  const old =
    Date.now() - new Date(a.created_at).getTime() >= 7 * 24 * 3600_000;
  // Advance even a configuration mismatch so older unresolved attempts cannot
  // monopolize every worker batch after a merchant configuration change.
  await pool.query(
    "UPDATE shop.attempts SET next_check_at=now()+$2::interval WHERE id=$1",
    [id, old ? "1 day" : "1 minute"],
  );
  if(hosted(a.provider))return reconcileHosted(a,transport);
  const cfg=config();
  if (
    a.environment !== cfg.env ||
    a.provider !== cfg.provider ||
    (cfg.provider === "payway" && a.merchant_id !== cfg.merchant)
  )
    throw new ShopError("Payment environment mismatch", 409);
  if (cfg.provider === "mock") return { state: "pending" };
  const req_time = timestamp();
  const body = {
    req_time,
    merchant_id: cfg.merchant,
    tran_id: id,
    hash: sign(req_time + cfg.merchant + id, cfg.key),
  };
  async function check(details: boolean) {
    if (details) {
      // ABA's transaction-detail limit is shared across workers and browsers.
      const r = await pool.query(
        "INSERT INTO shop.rate_limits(key,count,until) VALUES($1,1,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET count=CASE WHEN shop.rate_limits.until<now() THEN 1 ELSE shop.rate_limits.count+1 END,until=CASE WHEN shop.rate_limits.until<now() THEN now()+interval '1 minute' ELSE shop.rate_limits.until END RETURNING count",
        [`payway-details:${cfg.env}:${cfg.merchant}`],
      );
      if (r.rows[0].count > 10)
        throw new ShopError(
          "ABA history checks are busy. Please try again in a minute.",
          503,
        );
    }
    const response = await transport(
      `${cfg.base}/api/payment-gateway/v1/payments/${details ? "transaction-detail" : "check-transaction-2"}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      },
    );
    if (!response.ok)
      throw new ShopError("ABA status temporarily unavailable", 503);
    const result = await response.json();
    if (result?.status?.tran_id === id)
      await pool.query(
        "UPDATE shop.attempts SET evidence=COALESCE(evidence,'{}'::jsonb)||jsonb_build_object('lastProviderCheck',$2::jsonb) WHERE id=$1 AND state!='confirmed'",
        [id, JSON.stringify({ checkedAt: new Date().toISOString(), result })],
      );
    if (result?.status?.code !== "00" || result?.status?.tran_id !== id)
      // The normal state until the customer pays; the order page waits quietly.
      throw new ShopError(
        "ABA transaction not yet verified",
        409,
        "payment_pending",
      );
    if (details && result.data?.transaction_id !== id)
      throw new ShopError("ABA transaction reference mismatch", 409);
    return result;
  }
  let result = await check(old);
  let p = result.data;
  if (p?.payment_status === "REFUNDED" && p.payment_status_code === 4) {
    await pool.query(
      "INSERT INTO shop.worklist(id,kind,detail) VALUES($1,'payment-refund-reconciliation',$2) ON CONFLICT DO NOTHING",
      [
        `bank-refund:${id}`,
        JSON.stringify({
          orderId: a.order_id,
          attemptId: id,
          reason:
            "Bank reports a refund before the shop recorded a confirmed payment; reconcile the original payment and refund in the merchant portal.",
        }),
      ],
    );
    return { state: "pending" };
  }
  if (
    (p?.payment_status === "DECLINED" && p.payment_status_code === 3) ||
    (p?.payment_status === "CANCELLED" && p.payment_status_code === 7)
  ) {
    await pool.query(
      "UPDATE shop.attempts SET state='failed',evidence=$2 WHERE id=$1 AND state!='confirmed'",
      [id, JSON.stringify(result)],
    );
    return { state: "failed" };
  }
  if (p?.payment_status !== "APPROVED" || p.payment_status_code !== 0)
    return { state: "pending" };
  // The status API exposes payer currency, not always original currency.
  // Obtain explicit original currency if cross-currency payment was used.
  if (!p.original_currency && p.payment_currency !== a.currency) {
    result = await check(true);
    p = result.data;
    if (p?.payment_status !== "APPROVED" || p.payment_status_code !== 0)
      return { state: "pending" };
  }
  const currency = p.original_currency || p.payment_currency;
  if (currency !== a.currency)
    throw new ShopError(
      "Provider currency does not match expected payment",
      409,
    );
  let amount: number;
  try {
    amount = parseMoney(String(p.original_amount));
  } catch {
    throw new ShopError("Invalid ABA transaction amount", 409);
  }
  return confirmPayment(id, {
    amount,
    currency,
    reference: result.status.tran_id,
    status: "confirmed",
    environment: cfg.env,
    providerResult: result,
  });
}
export async function mockPayment(id: string, token: string, outcome: string) {
  const cfg = environment();
  if (cfg.provider !== "mock" || process.env.APP_ENV === "production")
    throw new ShopError("Test payments disabled", 404);
  const a = (await pool.query("SELECT * FROM shop.attempts WHERE id=$1", [id]))
    .rows[0];
  if (!a) throw new ShopError("Payment not found", 404);
  if (a.provider !== "mock" || a.environment !== cfg.env)
    throw new ShopError("Payment environment mismatch", 409);
  await getOrder(a.order_id, token);
  if (outcome !== "approved") return { state: "pending" };
  return confirmPayment(id, {
    amount: a.amount,
    currency: a.currency,
    reference: id,
    status: "confirmed",
    environment: a.environment,
  });
}
