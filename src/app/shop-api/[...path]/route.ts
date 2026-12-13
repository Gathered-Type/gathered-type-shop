import { installedBookResources } from "@/server/book-resources";
import { originalReceiptIdentity } from "@/server/receipt-identity";
import { enabledStorefrontLocales } from "@/server/storefront-localization";
import { brandFilename } from "@/domain/brand-filename";
import { counterOrders, counterOperation } from "@/server/counter-orders";
import { currentCounterOrder } from "@/domain/counter-orders";
import {
  readSponsorshipEmailSettings,
  saveSponsorshipEmailSettings,
} from "@/server/sponsorship-email-settings";
import {
  sponsorshipEmailPreview,
  sponsorshipCommunication,
} from "@/server/sponsorship-communication";
import { catalogSearchWords } from "@/domain/search";
import {
  supportOverview,
  supportSettings,
  saveSupportSettings,
  generateSupportReport,
  savedSupportReport,
  supportReportCsv,
  retrySupportReport,
} from "@/server/support-finance";
import {
  recordBookShare,
  reverseBookShare,
  bookShareReport,
} from "@/server/book-share";
import { z } from "zod";
import { resellerRoute } from "@/server/reseller-api";
import { after } from "next/server";
import {
  analyticsReport,
  attributeAnalyticsOrder,
  saveAnalyticsSettings,
} from "@/server/analytics";
import { csv } from "@/domain/operations";
import { randomUUID } from "node:crypto";
import {
  requestNewsletter,
  confirmNewsletter,
  newsletterPreferences,
  saveNewsletterPreferences,
} from "@/server/marketing";
import {
  ghostStatus,
  saveGhostSettings,
  ghostContests,
  retryGhostJob,
  ghostEntryExport,
} from "@/server/ghost";
import { GhostClient } from "@/server/ghost-client";
import {
  recordDownloadSignup,
  openDownload,
  downloadCookie,
  accessSeconds,
  downloadAccess,
  downloadSignupExport,
} from "@/server/download-signups";
import {
  emailDeliveryStatus,
  saveEmailDeliverySettings,
  checkEmailProvider,
} from "@/server/email-delivery";
import { actor, sameOrigin, ShopError } from "@/server/auth";
import {
  availableMockupTemplates,
  renderMockup,
} from "@/server/book-mockups";
import { convertCoverPdf } from "@/server/book-cover-pdf";
import { COVER_PDF_MAX_BYTES } from "@/domain/book-cover-pdf";
import { pool } from "@/server/db";
import { databaseReady } from "@/server/readiness";
import {
  catalog,
  cashPolicy,
  taxPolicy,
  publicProduct,
  placeOrder,
  getOrder,
  makeQuote,
  enroll,
  posCatalog,
  importOfflineSale,
  staffOperation,
  sponsorshipResponse,
} from "@/server/commerce";
import {
  callback,
  startPayment,
  mockPayment,
  reconcile,
} from "@/server/payway";
import { cashSchema } from "@/domain/validation";
import { storefrontSettings } from "@/server/storefront";
import { storeDetails } from "@/server/receipts";
import { hosted } from "@/domain/payment-options";
import { startHosted } from "@/server/hosted-payments";
import { paymentOptions, enabledGateways, readyGateways } from "@/server/payment-options";
import { publicExternalPayment } from "@/domain/payment-options";
import { runJobs } from "@/server/jobs";
import {
  readDatabaseBackupSettings,
  runDatabaseBackup,
  saveDatabaseBackupSettings,
} from "@/server/database-backup";
import {
  changeOwnPassword,
  createStaff,
  listStaff,
  reinviteStaff,
  updateStaff,
} from "@/server/staff-accounts";
import { listPages, savePage } from "@/server/staff-pages";
import { clientAddress, rateLimit } from "@/server/rate-limit";
import { turnstileSiteKey, verifyHuman } from "@/server/turnstile";
import {
  listCustomers,
  customerDetail,
  lookupCustomers,
  saveCustomer,
} from "@/server/customers";
import { customerProfileSchema } from "@/domain/customers";
import {
  staffOrders,
  cashSessionDetails,
  stockMovements,
  salesExport,
} from "@/server/staff-queries";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const items = z
  .array(
    z.object({
      productId: z.string().min(1).max(100),
      quantity: z.number().int().min(1).max(1000),
      chosenPrice: z.number().int().min(0).optional(),
      sponsorship: z
        .object({
          reason: z.string().trim().min(10).max(3000),
          soughtElsewhere: z.boolean(),
        })
        .optional(),
    }),
  )
  .min(1)
  .max(100);
const cart = z.object({
  items,
  locale: z.enum(["en", "km"]),
  method: z.enum(["pickup", "delivery"]),
  coupon: z.string().max(100).optional(),
});
const customer = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(5).max(50),
  email: z.union([z.email(), z.literal("")]).optional(),
  organization: z.string().max(300).optional(),
  address: z.string().max(2000).optional(),
  city: z.string().max(300).optional(),
  notes: z.string().max(3000).optional(),
});
async function bodyBytes(req: Request, maxBytes: number) {
  if (!req.body) throw new ShopError("Request body required");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new ShopError("Request too large", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}
async function body(req: Request) {
  return JSON.parse(new TextDecoder().decode(await bodyBytes(req, 2_000_000)));
}
async function limited(req: Request, path: string) {
  const address = clientAddress(req.headers);
  await rateLimit(`${path}:${address}`, 120, 60);
  // Each web order holds its books, so one network cannot place many at once.
  // (The local beta's journeys all come from one address.)
  if (path === "orders" && process.env.APP_ENV === "production")
    await rateLimit(
      `orders-placed:${address}`,
      10,
      600,
      "Too many orders from this network. Wait a few minutes and try again.",
    );
}
function downloadResponse(data: unknown, contactId: string) {
  const secure = process.env.APP_ENV === "production" ? "; Secure" : "";
  return Response.json(data, {
    headers: {
      "Cache-Control": "private, no-store",
      "Set-Cookie": `${downloadCookie}=${downloadAccess(contactId)}; Max-Age=${accessSeconds}; Path=/; HttpOnly; SameSite=Lax${secure}`,
    },
  });
}
async function handler(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  try {
    const parts = (await params).path;
    const path = parts.join("/");
    const u = new URL(req.url);
    const post = req.method === "POST";
    if (post && path !== "payway/callback") sameOrigin(req);
    // Bank callbacks are authenticated by their HMAC, not a shared source IP.
    if (post && path !== "payway/callback") await limited(req, path);
    let result: unknown;
    if (path === "health/live") result = { ok: true };
    else if(path==="payments/options" && !post) result={gateways:await enabledGateways()};
    else if (path === "turnstile" && !post)
      result = { siteKey: turnstileSiteKey() };
    else if (path === "health/ready") {
      if (!(await databaseReady(pool)))
        throw new ShopError(
          "Shop setup is incomplete. Ask the administrator to check database migrations.",
          503,
          "not_ready",
        );
      result = { ok: true };
    } else if (path === "catalog" && !post) {
      result = {
        products: (await catalog())
          .filter((p) => p.active)
          .map((p) => publicProduct(p)),
      };
    } else if (path === "quote" && post) {
      const input = cart.parse(await body(req));
      result = await makeQuote(
        input.items,
        input.locale,
        input.method,
        input.coupon,
      );
    } else if (path === "orders" && post) {
      const { turnstile, ...input } = cart
        .extend({
          customer,
          newsletterOptIn: z.boolean().optional(),
          payment: z.enum(["payway", "person","stripe","paypal"]),
          displayLocale: z.string().min(2).max(64).optional(),
          key: z.uuid(),
          turnstile: z.string().max(2048).optional(),
        })
        .parse(await body(req));
      await verifyHuman(turnstile, clientAddress(req.headers), "checkout");
      result = await placeOrder(input);
      const orderId = (result as { order: { id: string } }).order.id;
      after(async () => {
        try {
          await attributeAnalyticsOrder(
            orderId,
            req.headers.get("x-shop-analytics-visit"),
            req.headers,
          );
        } catch {
          /* Analytics never changes the committed order or its response. */
        }
      });
    } else if (parts[0] === "staff-receipt" && parts[1] && !post) {
      const a = await actor(req.headers, [
        "admin",
        "manager",
        "fulfillment",
        "cashier",
      ]);
      // Historical imported orders preserve UUID-shaped source hashes, including
      // non-RFC version/variant bits. This authenticated read keeps those IDs.
      const order = await getOrder(z.guid().parse(parts[1]), undefined, a);
      if (
        a.role === "cashier" &&
        order.channel !== "pos" &&
        !currentCounterOrder(order)
      )
        throw new ShopError("Permission denied", 403);
      result = {
        id: order.id,
        reference: order.reference,
        locale: order.locale,
        customer: a.role === "cashier" ? undefined : order.customer,
        quote: order.quote,
        payment: order.payment,
        method: order.method,
        external_payment: publicExternalPayment(order.external_payment),
        sponsorship: order.sponsorship
          ? { status: order.sponsorship.status }
          : null,
        state: order.state,
        cash: order.cash,
        created_at: order.created_at,
        refunded: order.refunded,
        receipt: order.receipt ?? originalReceiptIdentity,
      };
    } else if (parts[0] === "orders" && parts[1] && !post) {
      const order = await getOrder(
        z.uuid().parse(parts[1]),
        req.headers.get("x-order-token") || "",
      );
      result = { ...order, receipt: order.receipt ?? originalReceiptIdentity };
    } else if (path === "sponsorship/respond" && post) {
      const d = z
        .object({
          orderId: z.uuid(),
          token: z.string().min(1),
          action: z.enum(["confirm", "cancel"]),
          version: z.number().int().min(1),
        })
        .parse(await body(req));
      result = await sponsorshipResponse(
        d.orderId,
        d.token,
        d.action,
        d.version,
      );
    } else if (path === "payments/start" && post) {
      const d = z
        .object({ orderId: z.uuid(), token: z.string() })
        .parse(await body(req));
      const order=await getOrder(d.orderId,d.token);
      result=hosted(order.method)? await startHosted(d.orderId,d.token) : await startPayment(d.orderId,d.token);
    } else if (path === "payments/check" && post) {
      const d = z
        .object({ orderId: z.uuid(), token: z.string() })
        .parse(await body(req));
      await getOrder(d.orderId, d.token);
      const attempts = await pool.query(
        "SELECT id FROM shop.attempts WHERE order_id=$1 AND state='pending' ORDER BY created_at DESC",
        [d.orderId],
      );
      for (const a of attempts.rows) await reconcile(a.id);
      result = await getOrder(d.orderId, d.token);
    } else if (path === "mock-payment" && post) {
      const d = z
        .object({
          attemptId: z.string(),
          token: z.string(),
          outcome: z.enum(["approved", "cancelled"]),
        })
        .parse(await body(req));
      result = await mockPayment(d.attemptId, d.token, d.outcome);
    } else if (path === "payway/callback" && post) {
      result = await callback(
        await body(req),
        req.headers.get("x-payway-hmac-sha512") || "",
      );
    } else if (parts[0] === "pos" && parts[1] === "orders") {
      const a = await actor(req.headers, ["admin", "manager", "cashier"]);
      if (post && parts.length === 2)
        result = await counterOperation(a, await body(req));
      else if (!post && parts.length <= 3)
        result = await counterOrders(
          a,
          u.searchParams.get("staffId"),
          Object.fromEntries(u.searchParams),
          parts[2] ? z.uuid().parse(parts[2]) : undefined,
        );
      else throw new ShopError("Not found", 404);
    } else if (path === "pos/enroll" && post) {
      const a = await actor(req.headers, ["admin", "manager", "cashier"]);
      const d = z
        .object({ name: z.string().min(1).max(100) })
        .parse(await body(req));
      result = { deviceId: await enroll(a, d.name), actor: a };
    } else if (path === "pos/order" && post) {
      const a = await actor(req.headers, ["admin", "manager", "cashier"]);
      const input = cart
        .extend({
          customer,
          method: z.literal("pickup"),
          customerId: z.uuid().optional(),
          payment: z.enum(["payway","stripe","paypal"]),
          key: z.uuid(),
          discount: z
            .object({
              type: z.enum(["percent", "fixed"]),
              amount: z.number().int().min(0).max(100000000),
              reason: z.string().min(1).max(300),
            })
            .optional(),
        })
        .parse(await body(req));
      result = await placeOrder({ ...input, channel: "pos" }, a);
    } else if (path === "pos/catalog" && !post) {
      const a = await actor(req.headers, ["admin", "manager", "cashier"]);
      result = await posCatalog(
        a,
        z.uuid().parse(u.searchParams.get("deviceId")),
      );
    } else if (path === "pos/sync" && post) {
      const a = await actor(req.headers, ["admin", "manager", "cashier"]);
      const d = z
        .object({
          events: z
            .array(
              z.object({
                schema: z.literal(1),
                eventId: z.uuid(),
                deviceId: z.uuid(),
                catalogId: z.uuid(),
                sessionId: z.uuid().optional(),
                staffId: z.string(),
                discount: z
                  .object({
                    type: z.enum(["percent", "fixed"]),
                    amount: z.number().int().min(0).max(100000000),
                    reason: z.string().min(1).max(300),
                  })
                  .optional(),
                occurredAt: z.iso.datetime(),
                quote: z.any(),
                cash: cashSchema,
                customer: z.any(),
                customerId: z.uuid().optional(),
              }),
            )
            .max(50),
        })
        .parse(await body(req));
      const results = [];
      for (const event of d.events) {
        try {
          results.push({
            eventId: event.eventId,
            ...(await importOfflineSale(event, a)),
          });
        } catch (e) {
          results.push({
            eventId: event.eventId,
            acknowledged: false,
            error: e instanceof Error ? e.message : "Sync failed",
          });
        }
      }
      result = { results };
    } else if (path === "customers/lookup" && !post) {
      result = await lookupCustomers(
        await actor(req.headers, ["admin", "manager", "cashier"]),
        z
          .string()
          .max(200)
          .parse(u.searchParams.get("q") || ""),
      );
    } else if (parts[0] === "customers") {
      const a = await actor(req.headers, ["admin", "manager", "fulfillment"]);
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .max(1000000)
        .parse(u.searchParams.get("offset") || 0);
      if (post && parts.length === 1) {
        const input = z
          .object({
            id: z.uuid(),
            version: z.number().int().min(0),
            data: customerProfileSchema,
            archived: z.boolean(),
          })
          .parse(await body(req));
        result = await saveCustomer(a, input);
      } else if (!post && parts.length === 2)
        result = await customerDetail(a, z.uuid().parse(parts[1]), offset);
      else if (!post && parts.length === 1)
        result = await listCustomers(
          a,
          z
            .string()
            .max(200)
            .parse(u.searchParams.get("q") || ""),
          offset,
          u.searchParams.get("archived") === "true",
          u.searchParams.get("sort") || "activity:desc",
        );
      else throw new ShopError("Not found", 404);
    } else if (path === "support-finance" && !post) {
      result = await supportOverview(
        await actor(req.headers),
        Object.fromEntries(u.searchParams),
      );
    } else if (path === "support-finance/settings") {
      const a = await actor(req.headers, ["admin", "manager"]);
      result = post
        ? await saveSupportSettings(a, await body(req))
        : await supportSettings(a);
    } else if (path === "support-finance/generate" && post) {
      result = await generateSupportReport(
        await actor(req.headers),
        await body(req),
      );
    } else if (path === "support-finance/retry" && post) {
      const d = z
        .object({ id: z.uuid() })
        .strict()
        .parse(await body(req));
      result = await retrySupportReport(await actor(req.headers), d.id);
    } else if (
      (path === "support-finance/report" ||
        path === "support-finance/export") &&
      !post
    ) {
      const report = await savedSupportReport(
        await actor(req.headers),
        z.uuid().parse(u.searchParams.get("id")),
      );
      if (path.endsWith("/export"))
        return new Response("\uFEFF" + supportReportCsv(report.snapshot), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${brandFilename(`support-${report.month}-r${report.revision}.csv`)}"`,
            "Cache-Control": "no-store",
          },
        });
      result = report;
    } else if (parts[0] === "resellers") {
      if (!post) sameOrigin(req);
      return await resellerRoute(req, parts.slice(1), body, bodyBytes);
    } else if (path === "book-share" && post) {
      result = await recordBookShare(await actor(req.headers), await body(req));
    } else if (path === "book-share/reverse" && post) {
      result = await reverseBookShare(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (
      (path === "book-share" || path === "book-share/export") &&
      !post
    ) {
      const a = await actor(req.headers);
      const report = await bookShareReport(
        a,
        Object.fromEntries(u.searchParams),
        path.endsWith("/export"),
      );
      if (typeof report === "string")
        return new Response(report, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${brandFilename("book-share.csv")}"`,
            "Cache-Control": "no-store",
          },
        });
      result = report;
    } else if (path === "operations" && post) {
      const a = await actor(req.headers);
      const d = z
        .object({ op: z.string().max(40), data: z.record(z.string(), z.any()) })
        .parse(await body(req));
      result = await staffOperation(a, d.op, d.data);
    } else if (path === "stock-movements" && !post) {
      const a = await actor(req.headers);
      result = await stockMovements(
        a,
        z.string().min(1).max(100).parse(u.searchParams.get("productId")),
        u.searchParams.get("before") || undefined,
      );
    } else if (path === "sales-export" && !post) {
      const a = await actor(req.headers, ["admin", "manager", "reader"]);
      return new Response(
        await salesExport(a, Object.fromEntries(u.searchParams)),
        {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${brandFilename("sales.csv")}"`,
            "Cache-Control": "no-store",
          },
        },
      );
    } else if (path === "analytics/settings" && post) {
      const a = await actor(req.headers, ["admin", "manager"]);
      result = await saveAnalyticsSettings(a, await body(req));
    } else if (
      ["analytics", "analytics/export", "analytics/monthly-export"].includes(
        path,
      ) &&
      !post
    ) {
      const a = await actor(req.headers, ["admin", "manager", "reader"]);
      const report = await analyticsReport(
        a,
        Object.fromEntries(u.searchParams),
      );
      if (path === "analytics/monthly-export")
        return new Response(
          csv([
            [
              "month",
              "range_from",
              "range_to",
              "books_sold",
              "returned_units",
              "book_sales_usd_cents_before_refunds",
              "delivery_usd_cents",
              "gross_order_sales_usd_cents",
              "order_refunds_usd_cents",
              "net_order_sales_usd_cents",
              "paid_orders",
              "net_tax_usd_cents",
              "net_order_sales_before_tax_usd_cents",
            ],
            ...report.monthly.map((r) => [
              r.month.slice(0, 7),
              r.from,
              r.to,
              r.units,
              r.returned,
              r.bookSales,
              r.shipping,
              r.gross,
              r.refunded,
              r.net,
              r.orders,
              r.tax,
              r.net - r.tax,
            ]),
          ]),
          {
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="${brandFilename("monthly-sales.csv")}"`,
              "Cache-Control": "no-store",
            },
          },
        );
      if (path === "analytics/export")
        return new Response(
          csv([
            [
              "business_day",
              "net_sales_usd_cents",
              "paid_orders",
              "visits",
              "page_views",
              "download_clicks",
              "new_buying_profiles",
            ],
            ...report.series.map((r) => [
              r.day,
              r.net,
              r.orders,
              r.visits,
              r.pageViews,
              r.downloads,
              r.newCustomers,
            ]),
          ]),
          {
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="${brandFilename("analytics.csv")}"`,
              "Cache-Control": "no-store",
            },
          },
        );
      result = report;
    } else if (path === "staff" && !post) {
      const a = await actor(req.headers);
      const allowed = ["admin", "manager"].includes(a.role);
      const [
        orderData,
        stock,
        worklist,
        audit,
        sessions,
        jobs,
        refunds,
        devices,
      ] = await Promise.all([
        staffOrders(a, Object.fromEntries(u.searchParams)),
        pool.query("SELECT * FROM shop.stock ORDER BY product_id"),
        allowed
          ? pool.query("SELECT * FROM shop.worklist ORDER BY resolved,id")
          : Promise.resolve({ rows: [] }),
        allowed || a.role === "reader"
          ? pool.query(
              allowed
                ? "SELECT * FROM shop.audit ORDER BY created_at DESC LIMIT 100"
                : "SELECT id,actor,action,target,created_at FROM shop.audit ORDER BY created_at DESC LIMIT 100",
            )
          : Promise.resolve({ rows: [] }),
        cashSessionDetails(a),
        allowed
          ? pool.query(
              "SELECT id,kind,state,tries,error FROM shop.outbox WHERE state<>'done'",
            )
          : Promise.resolve({ rows: [] }),
        allowed
          ? pool.query(
              "SELECT * FROM shop.refunds ORDER BY created_at DESC LIMIT 100",
            )
          : Promise.resolve({ rows: [] }),
        allowed
          ? pool.query("SELECT * FROM shop.devices ORDER BY created_at DESC")
          : Promise.resolve({ rows: [] }),
      ]);
      const [storefront, products] = await Promise.all([
        storefrontSettings(),
        catalog(),
      ]);
      result = {
        actor: a,
        storefront,
        storefrontBookLocales: allowed
          ? enabledStorefrontLocales().map(({ code, label, direction, channel }) => ({ code, label, direction, channel }))
          : [],
        mockupTemplates: allowed ? availableMockupTemplates() : [],
        khmerSearchWords: catalogSearchWords(
          products,
          storefront.khmerSearchEnabled,
        ),
        receipts: allowed ? await storeDetails() : undefined,
        paymentOptions: allowed ? {...await paymentOptions(),ready:readyGateways()} : undefined,
        initialExternalPaymentLabel: allowed ? installation.site.externalPayment.label : undefined,
        policy: await cashPolicy(),
        tax: await taxPolicy(),
        products: allowed ? products.map((product) => ({ ...product, resources: installedBookResources(product) })) : products,
        ...orderData,
        stock: stock.rows,
        worklist: worklist.rows,
        audit: audit.rows,
        sessions,
        jobs: jobs.rows,
        refunds: refunds.rows,
        attempts: allowed
          ? (
              await pool.query(
                "SELECT id,order_id,provider,state,amount,currency,environment,merchant_id,created_at,next_check_at,evidence FROM shop.attempts ORDER BY created_at DESC LIMIT 1000",
              )
            ).rows
          : [],
        devices: devices.rows,
      };
    } else if (path === "newsletter" && post) {
      const address = clientAddress(req.headers);
      if (process.env.APP_ENV === "production")
        await rateLimit(
          `newsletter-signup:${address}`,
          5,
          600,
        );
      await verifyHuman(req.headers.get("X-Turnstile-Token"), address, "newsletter");
      result = await requestNewsletter(await body(req));
    } else if (path === "downloads/signup" && post) {
      const input = await body(req);
      const address = clientAddress(req.headers);
      // Carrier NAT puts many phones behind one address; Turnstile
      // and the honeypot are the main bot defense.
      if (process.env.APP_ENV === "production")
        await rateLimit(
          `download-signup:${address}`,
          30,
          600,
          "Too many attempts. Wait a few minutes and try again.",
        );
      await verifyHuman(
        (input as { turnstile?: unknown } | null)?.turnstile,
        address,
        "download",
      );
      result = await recordDownloadSignup(input);
    } else if (path === "downloads/open" && post) {
      const { token } = z
        .object({ token: z.string().max(200) })
        .strict()
        .parse(await body(req));
      const { url, contactId } = await openDownload(token);
      return downloadResponse({ url }, contactId);
    } else if (path === "newsletter/confirm" && post) {
      const { contactId, ...confirmed } = await confirmNewsletter(
        z
          .object({ token: z.string().max(500) })
          .strict()
          .parse(await body(req)).token,
      );
      return downloadResponse(confirmed, contactId);
    } else if (path === "newsletter/preferences" && post) {
      result = await newsletterPreferences(
        z
          .object({ token: z.string().max(500) })
          .strict()
          .parse(await body(req)).token,
      );
    } else if (path === "newsletter/save" && post) {
      result = await saveNewsletterPreferences(await body(req));
    } else if (path === "sponsorship/emails" && !post) {
      result = await readSponsorshipEmailSettings(
        await actor(req.headers, ["admin", "manager"]),
      );
    } else if (path === "sponsorship/emails/settings" && post) {
      result = await saveSponsorshipEmailSettings(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (path === "sponsorship/email-preview" && post) {
      result = await sponsorshipEmailPreview(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (path === "sponsorship/communication" && !post) {
      result = await sponsorshipCommunication(
        await actor(req.headers, ["admin", "manager"]),
        u.searchParams.get("orderId") || "",
      );
    } else if (path === "email-delivery" && !post) {
      result = await emailDeliveryStatus(
        await actor(req.headers, ["admin", "manager"]),
      );
    } else if (path === "email-delivery/settings" && post) {
      result = await saveEmailDeliverySettings(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (
      (path === "email-delivery/check" || path === "email-delivery/test") &&
      post
    ) {
      result = await checkEmailProvider(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
        path.endsWith("/test"),
      );
    } else if (path === "ghost/entries.csv" && !post) {
      return new Response(
        await ghostEntryExport(
          await actor(req.headers, ["admin", "manager"]),
          u.searchParams.get("contest") || "",
        ),
        {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${brandFilename("contest-entries.csv")}"`,
            "Cache-Control": "no-store",
          },
        },
      );
    } else if (path === "ghost/downloads.csv" && !post) {
      return new Response(
        await downloadSignupExport(
          await actor(req.headers, ["admin", "manager"]),
        ),
        {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${brandFilename("download-signups.csv")}"`,
            "Cache-Control": "no-store",
          },
        },
      );
    } else if (path === "ghost" && !post) {
      result = await ghostStatus(
        await actor(req.headers, ["admin", "manager"]),
      );
    } else if (path === "ghost/settings" && post) {
      result = await saveGhostSettings(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (path === "ghost/check" && post) {
      await actor(req.headers, ["admin", "manager"]);
      result = await new GhostClient().check();
    } else if (path === "ghost/contests") {
      result = await ghostContests(
        await actor(req.headers, ["admin", "manager"]),
        post ? await body(req) : undefined,
      );
    } else if (path === "ghost/retry" && post) {
      result = await retryGhostJob(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (path === "jobs" && post) {
      if (
        req.headers.get("authorization") !==
          `Bearer ${process.env.JOB_TOKEN}` ||
        !process.env.JOB_TOKEN
      )
        throw new ShopError("Unauthorized", 401);
      result = await runJobs();
    } else if (path === "staff-accounts") {
      const a = await actor(req.headers);
      if (!post) result = await listStaff(a);
      else {
        const { action, ...d } = z
          .object({
            action: z.enum(["create", "update", "invite", "password"]),
          })
          .passthrough()
          .parse(await body(req));
        result =
          action === "create"
            ? await createStaff(a, d)
            : action === "update"
              ? await updateStaff(a, d)
              : action === "invite"
                ? await reinviteStaff(a, d)
                : await changeOwnPassword(a, d);
      }
    } else if (path === "book-cover-pdf" && post) {
      const a = await actor(req.headers, ["admin", "manager"]);
      if (
        req.headers.get("content-type")?.split(";")[0].trim() !==
        "application/pdf"
      )
        throw new ShopError("Upload the cover as a PDF file.", 415);
      result = await convertCoverPdf(
        a,
        () => bodyBytes(req, COVER_PDF_MAX_BYTES),
        Number(u.searchParams.get("page") || "1"),
      );
    } else if (path === "book-mockups" && post) {
      result = await renderMockup(
        await actor(req.headers, ["admin", "manager"]),
        await body(req),
      );
    } else if (path === "staff-pages") {
      const a = await actor(req.headers);
      result = post ? await savePage(a, await body(req)) : await listPages(a);
    } else if (path === "database-backups") {
      const a = await actor(req.headers, ["admin"]);
      if (!post) result = await readDatabaseBackupSettings(a);
      else {
        const data = z
          .object({
            action: z.enum(["save", "run"]),
            frequency: z.enum(["off", "daily", "weekly", "monthly"]).optional(),
            retention: z.number().int().min(1).max(365).optional(),
          })
          .parse(await body(req));
        if (data.action === "save") {
          if (!data.frequency || data.retention == null)
            throw new ShopError(
              "Choose how often to back up and how many backups to keep.",
              400,
              "validation",
            );
          result = await saveDatabaseBackupSettings(a, {
            frequency: data.frequency,
            retention: data.retention,
          });
        } else result = await runDatabaseBackup(a);
      }
    } else throw new ShopError("Not found", 404);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError)
      return Response.json(
        { error: e.issues[0]?.message, code: "validation" },
        { status: 400 },
      );
    if (e instanceof ShopError)
      return Response.json(
        { error: e.message, code: e.code },
        { status: e.status },
      );
    if (e instanceof SyntaxError)
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    console.error(
      "Shop request failed",
      e instanceof Error ? e.message : "unknown",
    );
    return Response.json(
      {
        error:
          "The operation could not be completed. Retry with the same request.",
        code: "operation_failed",
      },
      { status: 500 },
    );
  }
}
export const GET = handler;
export const POST = handler;
import installation from "@/server/installation.json";
