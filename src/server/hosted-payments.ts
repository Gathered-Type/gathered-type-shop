import { randomUUID } from "node:crypto";
import { pool, transaction } from "./db";
import { getOrder, confirmPayment } from "./commerce";
import { ShopError } from "./auth";
import { storefrontOrderUrl } from "./storefront-urls";
import { enabledGateways, gatewayConfig } from "./payment-options";
import { hosted } from "@/domain/payment-options";

type Gateway = "stripe" | "paypal";
type Attempt = {
  id: string;
  order_id: string;
  amount: number;
  provider: Gateway;
  merchant_id: string;
  environment: string;
  created_at: Date;
  state: string;
  request?: { remote: string; redirect: string };
};
const usd = (cents: number) =>
  Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0");
function verify(ok: unknown): asserts ok {
  if (!ok)
    throw new ShopError(
      "Provider evidence does not match this payment",
      409,
      "payment_mismatch",
    );
}
function provider(a: Attempt, transport: typeof fetch) {
  const cfg = gatewayConfig(a.provider);
  if (
    !cfg ||
    cfg.environment !== a.environment ||
    cfg.merchant !== a.merchant_id
  )
    throw new ShopError(
      "Check this payment provider account and environment",
      503,
      "payment_setup",
    );
  const live = cfg.environment === "production";
  const base =
    a.provider === "stripe"
      ? "https://api.stripe.com/v1"
      : live
        ? "https://api-m.paypal.com"
        : "https://api-m.sandbox.paypal.com";
  async function call(
    path: string,
    auth: string,
    body?: string,
    headers: Record<string, string> = {},
  ) {
    try {
      const res = await transport(base + path, {
        method: body ? "POST" : "GET",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
        headers: {
          Authorization: auth,
          "Content-Type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body,
      });
      if (res.ok) return await res.json();
    } catch {}
    throw new ShopError(
      "Payment provider unavailable. Check the saved order before retrying.",
      503,
      "payment_pending",
    );
  }
  let bearer = "";
  return async (path: string, body?: Record<string, unknown>, key?: string) => {
    if (a.provider === "stripe")
      return call(
        path,
        "Bearer " + cfg.secret,
        body
          ? new URLSearchParams(body as Record<string, string>).toString()
          : undefined,
        key ? { "Idempotency-Key": key } : {},
      );
    if (!bearer) {
      const response = await call(
        "/v1/oauth2/token",
        "Basic " +
          Buffer.from(cfg.merchant + ":" + cfg.secret).toString("base64"),
        "grant_type=client_credentials",
      );
      verify(
        typeof response.access_token === "string" && response.access_token,
      );
      bearer = "Bearer " + response.access_token;
    }
    return call(
      "/v2/checkout/orders" + path,
      bearer,
      body ? JSON.stringify(body) : undefined,
      {
        "Content-Type": "application/json",
        ...(key ? { "PayPal-Request-Id": key } : {}),
      },
    );
  };
}

export async function startHosted(
  orderId: string,
  token: string,
  transport = fetch,
) {
  const order = await getOrder(orderId, token);
  const a: Attempt = await transaction(async (db) => {
    const o = (
      await db.query("SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE", [
        orderId,
      ])
    ).rows[0];
    if (
      !o ||
      !hosted(o.method) ||
      !["unpaid", "pending"].includes(o.payment) ||
      o.state === "cancelled" ||
      !Number.isSafeInteger(o.quote.total) ||
      o.quote.total < 1 ||
      (o.sponsorship && o.sponsorship.status !== "accepted")
    )
      throw new ShopError("Order is not payable", 409);
    const cfg = gatewayConfig(o.method);
    if (!cfg || !(await enabledGateways(db)).includes(o.method))
      throw new ShopError("Payment option unavailable", 409);
    if (
      (
        await db.query(
          "SELECT 1 FROM shop.reservations WHERE order_id=$1 AND (state!='active' OR expires_at<now()) LIMIT 1",
          [orderId],
        )
      ).rowCount
    )
      throw new ShopError("This reservation expired. Contact the shop.", 409);
    const previous = (
      await db.query(
        "SELECT * FROM shop.attempts WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1",
        [orderId],
      )
    ).rows[0];
    if (previous) {
      verify(
        previous.provider === o.method &&
          previous.state === "pending" &&
          previous.amount === o.quote.total &&
          previous.currency === "USD",
      );
      if (Date.now() - new Date(previous.created_at).getTime() >= 30 * 60000)
        throw new ShopError(
          "Check the existing payment with the shop before retrying.",
          409,
        );
      return previous;
    }
    const id = randomUUID();
    const row = await db.query(
      "INSERT INTO shop.attempts(id,order_id,provider,amount,currency,environment,merchant_id) VALUES($1,$2,$3,$4,'USD',$5,$6) RETURNING *",
      [id, orderId, o.method, o.quote.total, cfg.environment, cfg.merchant],
    );
    await db.query("UPDATE shop.orders SET payment='pending' WHERE id=$1", [
      orderId,
    ]);
    return row.rows[0];
  });
  // Commit the stable provider request ID before contacting the processor.
  const request = provider(a, transport);
  const back = storefrontOrderUrl(order, "").split("#")[0];
  let data = a.request;
  if (!data) {
    if (a.provider === "stripe") {
      const r = await request(
        "/checkout/sessions",
        {
          mode: "payment",
          client_reference_id: a.id,
          success_url: back,
          cancel_url: back,
          "payment_method_types[0]": "card",
          "line_items[0][quantity]": "1",
          "line_items[0][price_data][currency]": "usd",
          "line_items[0][price_data][product_data][name]":
            "Order " + order.reference,
          "line_items[0][price_data][unit_amount]": String(a.amount),
        },
        a.id,
      );
      verify(
        /^cs_(live|test)_[a-zA-Z0-9]+$/.test(r.id) &&
          r.livemode === (a.environment === "production"),
      );
      data = { remote: r.id, redirect: r.url };
    } else {
      const r = await request(
        "",
        {
          intent: "CAPTURE",
          purchase_units: [
            {
              reference_id: a.id,
              amount: { currency_code: "USD", value: usd(a.amount) },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                user_action: "PAY_NOW",
                shipping_preference: "NO_SHIPPING",
                return_url: back,
                cancel_url: back,
              },
            },
          },
        },
        a.id,
      );
      verify(/^[A-Z0-9]+$/.test(r.id));
      data = {
        remote: r.id,
        redirect: r.links?.find((l: { rel: string }) =>
          ["payer-action", "approve"].includes(l.rel),
        )?.href,
      };
    }
    const origin =
      a.provider === "stripe"
        ? "https://checkout.stripe.com"
        : a.environment === "production"
          ? "https://www.paypal.com"
          : "https://www.sandbox.paypal.com";
    verify(
      typeof data.redirect === "string" &&
        data.redirect.startsWith(origin + "/"),
    );
    const saved = await pool.query(
      "UPDATE shop.attempts SET request=COALESCE(request,$2::jsonb) WHERE id=$1 AND state='pending' RETURNING request",
      [a.id, JSON.stringify(data)],
    );
    verify(saved.rows[0]?.request.remote === data.remote);
  }
  return { provider: a.provider, redirect: data.redirect };
}

export async function reconcileHosted(a: Attempt, transport: typeof fetch) {
  if (!a.request)
    throw new ShopError("Checkout has not opened yet", 409, "payment_pending");
  const request = provider(a, transport);
  const remote = a.request.remote;
  let receipt: string;
  const pending = () =>
    new ShopError("Waiting for payment", 409, "payment_pending");
  if (a.provider === "stripe") {
    const r = await request("/checkout/sessions/" + encodeURIComponent(remote));
    verify(
      r.id === remote &&
        r.client_reference_id === a.id &&
        r.mode === "payment" &&
        r.livemode === (a.environment === "production") &&
        r.currency === "usd" &&
        r.amount_total === a.amount,
    );
    if (r.payment_status !== "paid" || r.status !== "complete") throw pending();
    receipt = r.payment_intent;
  } else {
    const path = "/" + encodeURIComponent(remote);
    let r = await request(path);
    const checkUnit = (info: typeof r) => {
      const u = info.purchase_units?.[0];
      verify(
        info.id === remote &&
          info.intent === "CAPTURE" &&
          info.purchase_units?.length === 1 &&
          u.reference_id === a.id &&
          u.amount?.currency_code === "USD" &&
          u.amount.value === usd(a.amount),
      );
    };
    checkUnit(r);
    if (r.status === "APPROVED") {
      // Only capture a buyer-approved order while the reservation is still active.
      const authorized = await pool.query(
        `SELECT 1 FROM shop.orders o WHERE o.id=$1 AND o.state!='cancelled' AND o.method='paypal'
       AND o.payment='pending' AND NOT EXISTS(SELECT 1 FROM shop.reservations WHERE order_id=o.id AND (state!='active' OR expires_at<now()))`,
        [a.order_id],
      );
      if (!authorized.rowCount) throw pending();
      await request(path + "/capture", {}, "cap-" + a.id.replaceAll("-", ""));
      r = await request(path);
      checkUnit(r);
    }
    if (r.status !== "COMPLETED") throw pending();
    const captures = r.purchase_units[0].payments?.captures;
    const capture = captures?.[0];
    verify(
      captures?.length === 1 &&
        capture?.status === "COMPLETED" &&
        capture.amount?.currency_code === "USD" &&
        capture.amount.value === usd(a.amount),
    );
    receipt = capture.id;
  }
  verify(typeof receipt === "string" && receipt.length > 0);
  return confirmPayment(a.id, {
    providerResult: { provider: a.provider, remote, receipt },
    amount: a.amount,
    currency: "USD",
    environment: a.environment,
    reference: a.id,
    status: "confirmed",
  });
}
