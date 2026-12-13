import { installedBookResources, verifiedReadingFiles } from "./book-resources";
import { resourceUrl, withoutResourceLinks } from "@/domain/book-resources";
import { signupGated } from "@/domain/download-signups";
import { requestConfirmation } from "./marketing";
import { originalReceiptIdentity } from "./receipt-identity";
import brand from "@/server/installation.json";
import { compareStockProductIds } from "./stock-lock-order";
import {
  sponsorshipEmailSettings,
  sponsorshipEmailSnapshot,
} from "./sponsorship-email-settings";
import {
  SPONSORSHIP_EMAIL_DEFAULTS_CHANGED,
  emailCopySchema,
  type SponsorshipEmailSnapshot,
} from "@/domain/sponsorship-emails";
import { catalogSearchWords } from "@/domain/search";
import { canApplyPosDiscount } from "@/domain/pos-discounts";
import {
  supportBasis,
  recordOrderSupport,
  recordSupportReturn,
} from "./support-ledger";
import { signupPhone } from "@/domain/download-signups";
import { addSponsorshipNote } from "./sponsorship-notes";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { PoolClient } from "pg";
import { pool, transaction } from "./db";
import { publicationDates } from "@/domain/catalog";
import { storefrontSettings } from "./storefront";
import { storefrontOrderUrl } from "./storefront-urls";
import { getStorefrontLocale } from "./storefront-localization";
import { resolveOrderCustomer } from "./customers";
import {
  receiptIdentity,
  normalizeReceiptIdentity,
  storeDetails,
} from "./receipts";
import { storeDetailsSchema } from "@/domain/store-details";
import { ShopError, requireRole } from "./auth";
import { currentCounterOrder } from "@/domain/counter-orders";
import { quoteCart as calculateQuote, type Coupon } from "@/domain/quote";
import { cashSchema, productSchema } from "@/domain/validation";
import { isTaxMode, taxPolicyFrom, withShopTax } from "@/domain/tax";
import { integer, verifyCash, rounded } from "@/domain/money";
import { fulfillmentOptions, isPaid } from "@/domain/operations";
import { z } from "zod";
import { paymentOptions, enabledGateways } from "./payment-options";
import {
  paymentOptionsSchema,
  publicExternalPayment,
  isExternalPayment,
} from "@/domain/payment-options";
import {
  fulfillmentReplay,
  recordFulfillment,
  undoFulfillment,
  currentFulfillmentUndo,
} from "./fulfillment-undo";
import {
  additionalBookLanguage,
  validateBookIdentity,
  validateUnifiedPrice,
  validateEbook,
  withBookSlugs,
} from "@/domain/book-authoring";
import {
  sponsorshipEligible,
  isEnglishOnly,
  type Sponsorship,
} from "@/domain/sponsorship";
import type {
  Actor,
  CartItem,
  Customer,
  Locale,
  OfflineSale,
  Order,
  Product,
  Quote,
} from "@/domain/types";
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object")
    return `{${Object.entries(x)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(x);
}
export const hash = (x: unknown) =>
  createHash("sha256").update(canonical(x)).digest("hex");
export const orderToken = (id: string) =>
  createHmac("sha256", process.env.PAYLOAD_SECRET!)
    .update(`order:${id}`)
    .digest("base64url");
function quoteCart(...args: Parameters<typeof calculateQuote>): Quote {
  try {
    return calculateQuote(...args);
  } catch (e) {
    throw new ShopError((e as Error).message);
  }
}
export async function catalog(
  db: Pick<PoolClient, "query"> = pool,
): Promise<Product[]> {
  const [{ rows }, tax] = await Promise.all([
    db.query(
      "SELECT p.id,p.sku,p.data,p.version,s.on_hand-s.reserved AS available FROM shop.products p LEFT JOIN shop.stock s ON s.product_id=p.id ORDER BY p.id",
    ),
    taxPolicy(db),
  ]);
  // Every book is priced with the shop's one tax mode and rate.
  // Quotes, POS catalogs and sponsorship snapshots all start here; a prepared
  // till keeps the setting it was prepared with, so its queued sales still
  // verify.
  const products: Product[] = rows.map((r) =>
    withShopTax(
      {
        ...r.data,
        id: r.id,
        sku: r.sku,
        version: r.version,
        available: r.available,
      },
      tax.rateBps,
      tax.mode,
    ),
  );
  const map = new Map(products.map((p) => [p.id, p]));
  function availability(p: Product, seen = new Set<string>()): number {
    if (seen.has(p.id)) return 0;
    if (!p.components.length)
      return p.managed
        ? (p.available ?? 0)
        : p.stockStatus === "outofstock"
          ? 0
          : 1000000;
    const next = new Set(seen).add(p.id);
    return Math.min(
      ...p.components.map((c) =>
        map.has(c.productId)
          ? Math.floor(availability(map.get(c.productId)!, next) / c.quantity)
          : 0,
      ),
    );
  }
  return products.map((p) => ({ ...p, available: availability(p) }));
}
export function publicProduct(p: Product, showDownloads = false): Product {
  return {
    id: p.id,
    sku: p.sku,
    bookLanguage: p.bookLanguage,
    originalTitle: p.originalTitle,
    ebookOnly: p.ebookOnly,
    preview: p.preview,
    resources: showDownloads
      ? p.resources
      : installedBookResources(p).map((r) =>
          signupGated(r) && resourceUrl(r.url) ? { ...r, url: "" } : r,
        ),
    title: p.title,
    slug: p.slug,
    description: p.description,
    storefrontCopy: p.storefrontCopy,
    content:
      showDownloads || !p.content
        ? p.content
        : {
            en: withoutResourceLinks(p.content.en),
            km: withoutResourceLinks(p.content.km),
          },
    publishedAt: p.publishedAt,
    stockStatus: p.stockStatus,
    virtual: p.virtual,
    author: p.author,
    pages: p.pages,
    attributes: p.attributes,
    categories: p.categories,
    localeCategories: p.localeCategories,
    images: p.images,
    visible: p.visible,
    active: p.active,
    homeHidden: p.homeHidden,
    price: p.price,
    posPrice: null,
    choices: isEnglishOnly(p) ? [] : p.choices,
    posChoices: [],
    taxBps: p.taxBps,
    posTaxBps: 0,
    ...(p.taxMode ? { taxMode: p.taxMode } : {}),
    weightGrams: p.weightGrams,
    managed: p.managed,
    backorder: p.backorder,
    components: p.components,
    barcodes: p.barcodes,
    version: p.version,
    available:
      !p.managed && p.stockStatus === "outofstock"
        ? 0
        : (p.available || 0) > 0
          ? 1
          : 0,
    localePolicies: p.localePolicies
      ? Object.fromEntries(
          Object.entries(p.localePolicies).map(([l, v]) => [
            l,
            {
              ...v,
              choices: isEnglishOnly(p) ? [] : v.choices,
              posPrice: null,
              posChoices: [],
              posTaxBps: 0,
            },
          ]),
        )
      : undefined,
  };
}
export async function audit(
  db: PoolClient,
  a: Actor,
  action: string,
  target: string,
  detail: unknown = {},
) {
  await db.query("INSERT INTO shop.audit VALUES($1,$2,$3,$4,$5,now())", [
    randomUUID(),
    a.id,
    action,
    target,
    JSON.stringify(detail),
  ]);
}
async function couponFor(db: PoolClient, code?: string) {
  if (!code) return undefined;
  const { rows } = await db.query(
    "SELECT * FROM shop.coupons WHERE code=$1 FOR UPDATE",
    [code.toUpperCase()],
  );
  const c = rows[0];
  if (!c) throw new ShopError("Coupon not found");
  if (c.data.maxUses && c.used >= c.data.maxUses)
    throw new ShopError("Coupon has reached its limit");
  return { ...c.data, code: c.code } as Coupon;
}
export async function makeQuote(
  items: CartItem[],
  locale: Locale,
  method: "pickup" | "delivery",
  coupon?: string,
  channel: "web" | "pos" = "web",
) {
  return transaction(async (db) => {
    const products = await catalog(db);
    const q = quoteCart(
      products,
      items,
      locale,
      method,
      channel,
      await couponFor(db, coupon),
    );
    if (channel === "web") await checkStock(db, q, products);
    return q;
  });
}
function quantities(q: Quote, _products: Product[]) {
  const totals = new Map<string, { quantity: number; stockRequired: number }>();
  for (const l of q.lines) {
    const parts = l.components.length
      ? l.components
      : l.managed
        ? [{ productId: l.productId, quantity: 1 }]
        : [];
    for (const p of parts) {
      const old = totals.get(p.productId);
      const quantity = p.quantity * l.quantity;
      totals.set(p.productId, {
        quantity: (old?.quantity || 0) + quantity,
        // Only this contribution's policy can authorize its backordered units.
        stockRequired: (old?.stockRequired || 0) + (l.backorder ? 0 : quantity),
      });
    }
  }
  return [...totals].sort(([a], [b]) => compareStockProductIds(a, b));
}
export async function move(
  db: PoolClient,
  id: string,
  qty: number,
  operation: string,
  reason: string,
  a: Actor,
) {
  await db.query(
    "INSERT INTO shop.movements(id,product_id,quantity,reason,operation_id,actor) VALUES($1,$2,$3,$4,$5,$6)",
    [randomUUID(), id, qty, reason, operation, a.id],
  );
  await db.query(
    "UPDATE shop.stock SET on_hand=on_hand+$2,version=version+1 WHERE product_id=$1",
    [id, qty],
  );
}
async function checkStock(db: PoolClient, q: Quote, products: Product[]) {
  const needed = quantities(q, products);
  for (const [id, { stockRequired }] of needed) {
    const { rows } = await db.query(
      "SELECT * FROM shop.stock WHERE product_id=$1 FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw new ShopError("Inventory not configured", 409);
    if (stockRequired > 0 && rows[0].on_hand - rows[0].reserved < stockRequired)
      throw new ShopError("Not enough stock. Update your cart.", 409, "stock");
  }
  return needed;
}
function currentStockPolicy(
  q: Quote,
  products: Product[],
  locale: Locale,
): Quote {
  return {
    ...q,
    lines: q.lines.map((l) => {
      const base = products.find((p) => p.id === l.productId);
      const p = base
        ? { ...base, ...base.localePolicies?.[locale] }
        : undefined;
      if (
        !p?.active ||
        p.ebookOnly ||
        !p.visible.includes(locale) ||
        (!p.managed && p.stockStatus === "outofstock")
      )
        throw new ShopError(
          "A book is no longer available. Contact the shop or cancel this request.",
          409,
          "stock",
        );
      return { ...l, backorder: p.backorder };
    }),
  };
}
async function reserve(
  db: PoolClient,
  orderId: string,
  q: Quote,
  products: Product[],
) {
  for (const [id, { quantity }] of await checkStock(db, q, products)) {
    await db.query(
      "UPDATE shop.stock SET reserved=reserved+$2,version=version+1 WHERE product_id=$1",
      [id, quantity],
    );
    await db.query(
      "INSERT INTO shop.reservations VALUES($1,$2,$3,'active',now()+interval '7 days')",
      [orderId, id, quantity],
    );
  }
}
// The caller holds the order lock. Expiry releases a hold, not the order: staff
// can renew it at the saved price if the inventory is still available.
async function renewExpiredOrderReservations(
  db: PoolClient,
  order: Order,
  a: Actor,
  source = "office-payment",
) {
  const reservations = (
    await db.query(
      'SELECT * FROM shop.reservations WHERE order_id=$1 ORDER BY product_id COLLATE "C" FOR UPDATE',
      [order.id],
    )
  ).rows;
  const expected = quantities(order.quote, []);
  if (reservations.length !== expected.length)
    throw new ShopError("Inventory reservations need manager review", 409);
  if (
    !reservations.some(
      (r) =>
        r.state !== "active" || new Date(r.expires_at).getTime() <= Date.now(),
    )
  )
    return;
  for (const [id, { quantity, stockRequired }] of expected) {
    const r = reservations.find((r) => r.product_id === id);
    if (
      !r ||
      r.quantity !== quantity ||
      !["active", "expired", "released"].includes(r.state)
    )
      throw new ShopError("Inventory reservations need manager review", 409);
    const s = (
      await db.query(
        "SELECT * FROM shop.stock WHERE product_id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (
      !s ||
      s.on_hand - s.reserved + (r.state === "active" ? quantity : 0) <
        stockRequired
    )
      throw new ShopError(
        "Not enough stock to collect this order. Review inventory before payment.",
        409,
      );
    if (r.state !== "active")
      await db.query(
        "UPDATE shop.stock SET reserved=reserved+$2,version=version+1 WHERE product_id=$1",
        [id, quantity],
      );
  }
  await db.query(
    "UPDATE shop.reservations SET state='active',expires_at=now()+interval '7 days' WHERE order_id=$1",
    [order.id],
  );
  await audit(db, a, "reservation-renewed", order.id, {
    source,
    days: 7,
    previous: reservations.map((r) => ({
      productId: r.product_id,
      quantity: r.quantity,
      state: r.state,
      expiresAt: r.expires_at,
    })),
  });
}
async function consume(db: PoolClient, order: Order, a: Actor) {
  const { rows } = await db.query(
    'SELECT * FROM shop.reservations WHERE order_id=$1 ORDER BY product_id COLLATE "C" FOR UPDATE',
    [order.id],
  );
  let late = order.state === "cancelled";
  for (const r of rows) {
    // Retain verified money after cancellation without using released stock.
    // A manager can consume it later by explicitly reopening fulfillment.
    if (order.state === "cancelled" || r.state === "consumed") continue;
    await db.query(
      "SELECT product_id FROM shop.stock WHERE product_id=$1 FOR UPDATE",
      [r.product_id],
    );
    if (r.state === "active")
      await db.query(
        "UPDATE shop.stock SET reserved=reserved-$2 WHERE product_id=$1",
        [r.product_id, r.quantity],
      );
    else late = true;
    await move(db, r.product_id, -r.quantity, `sale:${order.id}`, "sale", a);
    await db.query(
      "UPDATE shop.reservations SET state='consumed' WHERE order_id=$1 AND product_id=$2",
      [order.id, r.product_id],
    );
  }
  await db.query(
    "UPDATE shop.orders SET payment='confirmed',exception=CASE WHEN $2 THEN 'Late payment: check inventory and fulfillment' ELSE exception END WHERE id=$1",
    [order.id, late],
  );
  if (order.state !== "cancelled") await recordOrderSupport(db, order.id);
  await emailIntent(db, order.id, "paid");
}
async function emailIntent(
  db: PoolClient,
  id: string,
  event: string,
  savedCopy?: SponsorshipEmailSnapshot,
) {
  let copy = savedCopy;
  if (!copy && (event.startsWith("sponsorship-") || event === "paid")) {
    const row = (
      await db.query(
        "SELECT locale,sponsorship->>'decision' AS decision,sponsorship IS NOT NULL AS sponsored FROM shop.orders WHERE id=$1",
        [id],
      )
    ).rows[0];
    if (row.sponsored)
      copy = await sponsorshipEmailSnapshot(
        db,
        event,
        row.locale,
        row.decision,
      );
  }
  await db.query(
    "INSERT INTO shop.outbox(id,dedupe,kind,data) VALUES($1,$2,'order-email',$3) ON CONFLICT(dedupe) DO NOTHING",
    [
      randomUUID(),
      `${id}:${event}`,
      JSON.stringify({
        orderId: id,
        event,
        ...(copy ? { sponsorshipEmail: copy } : {}),
      }),
    ],
  );
  // Independent intents keep a failed staff send from replaying customer mail.
  // Counter sales need no staff inbox alert. Checkout requests and later web
  // payments do, even when the customer did not provide an email address.
  if (["sponsorship-requested", "placed", "paid"].includes(event))
    await db.query(
      "INSERT INTO shop.outbox(id,dedupe,kind,data) SELECT $1,$2,'staff-order-email',$3 FROM shop.orders WHERE id=$4 AND channel='web' AND NOT ($5='placed' AND payment='confirmed') ON CONFLICT(dedupe) DO NOTHING",
      [
        randomUUID(),
        `${id}:${event}:staff`,
        JSON.stringify({ orderId: id, event }),
        id,
        event,
      ],
    );
}
type StoredSponsorship = Sponsorship & {
  snapshot: Product[];
  items: CartItem[];
  reviewHash?: string;
};
function acceptedBeforeCancellation(o: Order): boolean {
  // acceptedAt is written only by transactional customer confirmation. A
  // cancellation ends fulfillment, but does not undo that historical consent.
  return (
    o.state === "cancelled" &&
    o.sponsorship?.status === "cancelled" &&
    !!o.sponsorship.acceptedAt
  );
}
export function publicSponsorship(s: StoredSponsorship): Sponsorship {
  const { snapshot, items, reviewHash, reviewedBy, ...publicFields } = s;
  return publicFields;
}
export function sponsorshipDecisionDraft(o: Order, data: any) {
  const s = o.sponsorship as StoredSponsorship | undefined;
  if (
    !s ||
    o.state === "cancelled" ||
    !["pending", "offered", "expired"].includes(s.status)
  )
    throw new ShopError("This sponsorship request is no longer open", 409);
  if (
    !["approved", "declined"].includes(data.decision) ||
    !Number.isSafeInteger(data.version)
  )
    throw new ShopError("Choose a decision and the current request version");
  const emailMessage =
    data.emailMessage === undefined
      ? undefined
      : emailCopySchema.shape.message.parse(data.emailMessage);
  const note = emailMessage ?? String(data.note || "").trim();
  if (note.length > 3000)
    throw new ShopError("Keep the sponsorship message within 3000 characters");
  const prices: Record<string, number> = {};
  if (
    data.prices &&
    Object.keys(data.prices).some(
      (id) => !s.lines.some((l) => l.productId === id),
    )
  )
    throw new ShopError("Only requested books can have a sponsorship price");
  for (const line of s.lines) {
    const price =
      data.decision === "declined"
        ? line.regularUnit
        : data.prices?.[line.productId];
    if (!Number.isSafeInteger(price) || price < 0)
      throw new ShopError(
        "Offered price must be a nonnegative amount in cents",
      );
    if (price > line.regularUnit)
      throw new ShopError("Offered price exceeds the regular book price");
    prices[line.productId] = price;
  }
  const offeredQuote = quoteCart(
    s.snapshot,
    s.items,
    o.locale,
    o.quote.method,
    "web",
    undefined,
    prices,
  );
  return { s: s!, note, prices, offeredQuote, emailMessage };
}
async function reviewSponsorship(
  db: PoolClient,
  a: Actor,
  o: Order,
  data: any,
) {
  const { s, note, prices, offeredQuote, emailMessage } =
    sponsorshipDecisionDraft(o, data);
  const reviewHash = hash({
    actor: a.id,
    version: data.version,
    decision: data.decision,
    note,
    prices,
    ...(emailMessage !== undefined ? { emailMessage } : {}),
    ...(data.emailTemplateVersion !== undefined
      ? { emailTemplateVersion: data.emailTemplateVersion }
      : {}),
  });
  if (s.status === "offered" && s.reviewHash === reviewHash)
    return { ok: true };
  if (s.version !== data.version)
    throw new ShopError(
      "Sponsorship request changed. Refresh before reviewing it.",
      409,
    );
  const current = await catalog(db);
  if (data.decision === "approved")
    for (const l of s.lines) {
      const p = current.find((p) => p.id === l.productId);
      if (!p || !sponsorshipEligible({ ...p, ...p.localePolicies?.[o.locale] }))
        throw new ShopError(
          "Sponsorship is no longer available for this book",
          409,
        );
    }
  if (data.decision === "approved")
    await checkStock(
      db,
      currentStockPolicy(offeredQuote, current, o.locale),
      current,
    );
  const emailSettings = await sponsorshipEmailSettings(db);
  if (
    data.emailTemplateVersion !== undefined &&
    data.emailTemplateVersion !== emailSettings.version
  )
    throw new ShopError(SPONSORSHIP_EMAIL_DEFAULTS_CHANGED, 409);
  const emailStage = data.decision === "declined" ? "declined" : "approved";
  const savedCopy: SponsorshipEmailSnapshot = {
    stage: emailStage,
    version: emailSettings.version,
    copy: {
      ...emailSettings.templates[emailStage][o.locale],
      ...(emailMessage !== undefined ? { message: emailMessage } : {}),
    },
  };
  const next: StoredSponsorship = {
    ...s,
    status: "offered",
    version: s.version + 1,
    offeredQuote,
    decision: data.decision,
    note,
    reviewedAt: new Date().toISOString(),
    reviewedBy: a.id,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
    reviewHash,
  };
  await db.query(
    "UPDATE shop.orders SET sponsorship=$2,quote=$3,state='awaiting-confirmation' WHERE id=$1",
    [o.id, JSON.stringify(next), JSON.stringify(offeredQuote)],
  );
  await emailIntent(db, o.id, `sponsorship-offer-${next.version}`, savedCopy);
  await audit(db, a, "sponsorship-review", o.id, {
    version: next.version,
    decision: next.decision,
    prices,
    note,
  });
  return { ok: true };
}
export async function sponsorshipResponse(
  id: string,
  token: string,
  action: "confirm" | "cancel",
  version: number,
) {
  await getOrder(id, token);
  return transaction(async (db) => {
    const o = (
      await db.query("SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE", [id])
    ).rows[0] as Order;
    const s = o.sponsorship as StoredSponsorship | undefined;
    if (!s)
      throw new ShopError("No sponsorship request exists for this order", 409);
    if (action === "cancel") {
      if (s.status === "cancelled") return { ok: true };
      if (!["pending", "offered", "expired"].includes(s.status))
        throw new ShopError("This order can no longer be cancelled here", 409);
      await db.query(
        "UPDATE shop.orders SET state='cancelled',sponsorship=$2 WHERE id=$1",
        [id, JSON.stringify({ ...s, status: "cancelled" })],
      );
      await emailIntent(db, id, "sponsorship-cancelled");
      await audit(
        db,
        { id: "customer", role: "reader" },
        "sponsorship-cancel",
        id,
      );
      return { ok: true };
    }
    if (s.status === "accepted" && s.version === version) return { ok: true };
    if (
      s.status !== "offered" ||
      s.version !== version ||
      !s.offeredQuote ||
      o.state !== "awaiting-confirmation"
    )
      throw new ShopError(
        "Refresh the order to see its current sponsorship offer",
        409,
      );
    if (!s.expiresAt || Date.parse(s.expiresAt) <= Date.now())
      throw new ShopError(
        "This sponsorship offer has expired. Contact the shop for a new offer.",
        409,
      );
    const current = await catalog(db);
    const reservationQuote = currentStockPolicy(
      s.offeredQuote,
      current,
      o.locale,
    );
    const reservationLines = reservationQuote.lines.map((l) => {
      const p = current.find((p) => p.id === l.productId)!;
      if (
        s.lines.some((r) => r.productId === p.id) &&
        l.unit < s.lines.find((r) => r.productId === p.id)!.regularUnit &&
        isEnglishOnly(p)
      )
        throw new ShopError(
          "English-only books cannot have a sponsorship price",
          409,
        );
      return l;
    });
    // Recheck live stock policy without repricing or rewriting the saved offer.
    await reserve(
      db,
      id,
      { ...s.offeredQuote, lines: reservationLines },
      current,
    );
    const next = {
      ...s,
      status: "accepted" as const,
      acceptedAt: new Date().toISOString(),
    };
    await db.query(
      "UPDATE shop.orders SET state='placed',sponsorship=$2,method=CASE WHEN $3=0 THEN 'free' ELSE method END WHERE id=$1",
      [id, JSON.stringify(next), s.offeredQuote.total],
    );
    if (s.offeredQuote.total === 0)
      await consume(
        db,
        { ...o, quote: s.offeredQuote },
        { id: "customer", role: "reader" },
      );
    await emailIntent(db, id, "sponsorship-confirmed");
    await audit(
      db,
      { id: "customer", role: "reader" },
      "sponsorship-confirm",
      id,
      { version },
    );
    return { ok: true };
  });
}
export async function placeOrder(
  input: {
    items: CartItem[];
    locale: Locale;
    method: "pickup" | "delivery";
    payment: "payway" | "person" | "stripe" | "paypal";
    customer: Customer;
    coupon?: string;
    key: string;
    channel?: "web" | "pos";
    customerId?: string;
    newsletterOptIn?: boolean;
    displayLocale?: string;
    discount?: OfflineSale["discount"];
  },
  a?: Actor,
) {
  if (input.customerId)
    requireRole(a || { id: "guest", role: "reader" }, [
      "admin",
      "manager",
      "cashier",
    ]);
  if (
    input.displayLocale &&
    (input.channel === "pos" ||
      getStorefrontLocale(input.displayLocale)?.channel !== input.locale)
  )
    throw new ShopError("Unsupported storefront language for this order");
  const requestHash = hash(input);
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `order:${input.key}`,
    ]);
    const existing = await db.query(
      "SELECT * FROM shop.orders WHERE idempotency_key=$1",
      [input.key],
    );
    if (existing.rowCount) {
      if (existing.rows[0].request_hash !== requestHash)
        throw new ShopError("Order key already used for another request", 409);
      if (existing.rows[0].sponsorship)
        existing.rows[0].sponsorship = publicSponsorship(
          existing.rows[0].sponsorship,
        );
      return {
        order: existing.rows[0] as Order,
        token: orderToken(existing.rows[0].id),
      };
    }
    const products = await catalog(db);
    const coupon = await couponFor(db, input.coupon);
    const discountAllowed =
      !input.discount ||
      (a && canApplyPosDiscount(a.role, await cashPolicy(db)));
    if (
      input.discount &&
      (input.channel !== "pos" ||
        !a ||
        !discountAllowed ||
        !input.discount.reason?.trim() ||
        !Number.isSafeInteger(input.discount.amount) ||
        input.discount.amount < 0 ||
        (input.discount.type === "percent" && input.discount.amount > 10000))
    )
      throw new ShopError(
        "This account cannot apply discounts. Ask a manager or refresh POS access.",
        403,
      );
    const q = quoteCart(
      products,
      input.items,
      input.locale,
      input.method,
      input.channel || "web",
      input.discount
        ? {
            code: `POS: ${input.discount.reason}`,
            type: input.discount.type,
            amount: input.discount.amount,
            minimum: 0,
          }
        : coupon,
    );
    if ((q.total>0 || q.requiresSponsorship) && input.payment!=="person" && !(await enabledGateways(db)).includes(input.payment))
      throw new ShopError("Payment option unavailable. Refresh to choose another.",409);
    const review = !!q.requiresSponsorship;
    // Requests do not reserve stock, but unavailable books must not enter review.
    if (review) await checkStock(db, q, products);
    if (
      review &&
      (input.channel === "pos" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customer.email || ""))
    )
      throw new ShopError(
        "An email address is required for sponsorship decisions",
      );
    if (
      (input.channel || "web") === "web" &&
      input.method === "delivery" &&
      q.requiresShipping &&
      (!input.customer.address?.trim() || !input.customer.city?.trim())
    )
      throw new ShopError("Delivery address and city / province required");
    if (review && !signupPhone(input.customer.phone || ""))
      throw new ShopError(
        brand.site.copy.sponsorshipPhoneRequired,
      );
    const id = randomUUID();
    const token = orderToken(id);
    const prefix = brand.orderReferencePrefix;
    if (!/^[A-Z0-9]{2}$/.test(prefix))
      throw Error(
        "Order reference prefix must be two uppercase letters or digits",
      );
    const reference = `${prefix}-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`;
    const { donationMode } = await storefrontSettings(db);
    const { rows } = await db.query(
      "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,method,receipt,display_locale,donation_mode) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'unpaid',$10,$11,$12,$13) RETURNING *",
      [
        id,
        reference,
        input.key,
        requestHash,
        hash(token),
        input.channel || "web",
        input.locale,
        JSON.stringify(input.customer),
        JSON.stringify(q),
        q.total === 0 ? "free" : input.payment,
        JSON.stringify(await receiptIdentity(db)),
        input.displayLocale || null,
        donationMode,
      ],
    );
    await db.query("UPDATE shop.orders SET support_basis=$2 WHERE id=$1", [
      id,
      JSON.stringify(supportBasis(products, q, input.locale)),
    ]);
    const order = rows[0] as Order;
    if (input.channel !== "pos" && input.newsletterOptIn === true) {
      if (!input.customer.email)
        throw new ShopError("Email is required for book news");
      await requestConfirmation(
        db,
        input.customer.email,
        input.locale,
        "shop-checkout-v1",
      );
    }
    if (review) {
      const needed = new Set(input.items.map((i) => i.productId));
      for (let previous = -1; previous !== needed.size; ) {
        previous = needed.size;
        for (const p of products)
          if (needed.has(p.id))
            for (const c of p.components) needed.add(c.productId);
      }
      const snapshot = products
        .filter((p) => needed.has(p.id))
        .map((p) => ({
          id: p.id,
          sku: p.sku,
          title: p.title,
          slug: p.slug,
          description: {},
          author: "",
          categories: p.categories,
          bookLanguage: p.bookLanguage,
          homeHidden: p.homeHidden,
          images: [],
          visible: p.visible,
          active: p.active,
          price: p.price,
          posPrice: null,
          choices: p.choices,
          posChoices: [],
          taxBps: p.taxBps,
          posTaxBps: 0,
          // The offer is priced with the tax setting of the request.
          ...(p.taxMode ? { taxMode: p.taxMode } : {}),
          weightGrams: p.weightGrams,
          managed: p.managed,
          backorder: p.backorder,
          components: p.components,
          barcodes: [],
          version: p.version,
          stockStatus: p.stockStatus,
          virtual: p.virtual,
          localePolicies: p.localePolicies,
        }));
      const regularItems = input.items.map(({ productId, quantity }) => ({
        productId,
        quantity,
      }));
      const s: StoredSponsorship = {
        status: "pending",
        version: 1,
        requestedAt: new Date().toISOString(),
        lines: input.items
          .filter((i) => i.sponsorship)
          .map((i) => ({
            productId: i.productId,
            regularUnit: quoteCart(
              products,
              [{ productId: i.productId, quantity: 1 }],
              input.locale,
            ).lines[0].unit,
            requestedUnit: i.chosenPrice!,
            reason: i.sponsorship!.reason.trim(),
            soughtElsewhere: i.sponsorship!.soughtElsewhere,
          })),
        regularQuote: quoteCart(
          products,
          regularItems,
          input.locale,
          input.method,
        ),
        requestedQuote: q,
        snapshot,
        items: input.items,
      };
      await db.query(
        "UPDATE shop.orders SET sponsorship=$2,state='awaiting-review',method=$3 WHERE id=$1",
        [id, JSON.stringify(s), input.payment],
      );
      order.sponsorship = publicSponsorship(s);
      order.state = "awaiting-review";
      order.method = input.payment;
    } else await reserve(db, id, q, products);
    if (coupon)
      await db.query("UPDATE shop.coupons SET used=used+1 WHERE code=$1", [
        coupon.code,
      ]);
    if (q.total === 0 && !review)
      await consume(db, order, {
        id: a?.id || "guest",
        role: a?.role || "reader",
      });
    await emailIntent(db, id, review ? "sponsorship-requested" : "placed");
    order.customer_id = await resolveOrderCustomer(
      db,
      input.customer,
      input.locale,
      input.customerId,
    );
    await db.query("UPDATE shop.orders SET customer_id=$2 WHERE id=$1", [
      id,
      order.customer_id,
    ]);
    return {
      order: {
        ...order,
        payment: q.total === 0 && !review ? "confirmed" : order.payment,
      },
      token,
    };
  });
}
export async function getOrder(
  id: string,
  token?: string,
  a?: Actor,
): Promise<Order> {
  const { rows } = await pool.query("SELECT * FROM shop.orders WHERE id=$1", [
    id,
  ]);
  const o = rows[0];
  if (!o) throw new ShopError("Order not found", 404);
  if (!a) {
    const actual = Buffer.from(hash(token || ""));
    const expected = Buffer.from(o.token_hash);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new ShopError("Order not found", 404);
  }
  delete o.token_hash;
  delete o.request_hash;
  delete o.idempotency_key;
  if (!a || !["admin", "manager"].includes(a.role))
    o.external_payment = publicExternalPayment(o.external_payment);
  if (o.sponsorship) o.sponsorship = publicSponsorship(o.sponsorship);
  return o;
}
export async function confirmPayment(
  attemptId: string,
  evidence: {
    amount: number;
    currency: string;
    reference: string;
    status: "confirmed" | "pending" | "failed";
    environment: string;
    providerResult?: Record<string, unknown>;
  },
) {
  return transaction(async (db) => {
    // Order first, as in cancellation/startPayment, then its attempt.
    const parent = (
      await db.query("SELECT order_id FROM shop.attempts WHERE id=$1", [
        attemptId,
      ])
    ).rows[0];
    if (!parent) throw new ShopError("Unknown payment", 404);
    const o = (
      await db.query("SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE", [
        parent.order_id,
      ])
    ).rows[0] as Order;
    if (
      o.sponsorship &&
      o.sponsorship.status !== "accepted" &&
      !acceptedBeforeCancellation(o)
    )
      throw new ShopError(
        "Sponsorship must be reviewed and confirmed before payment",
        409,
      );
    const { rows } = await db.query(
      "SELECT * FROM shop.attempts WHERE id=$1 FOR UPDATE",
      [attemptId],
    );
    const attempt = rows[0];
    if (!attempt) throw new ShopError("Unknown payment", 404);
    if (
      evidence.reference !== attempt.id ||
      evidence.amount !== attempt.amount ||
      evidence.currency !== attempt.currency ||
      evidence.environment !== attempt.environment
    )
      throw new ShopError(
        "Provider result does not match expected payment",
        409,
        "payment_mismatch",
      );
    if (attempt.state === "confirmed") return { state: "confirmed" };
    if (evidence.status !== "confirmed") {
      await db.query("UPDATE shop.attempts SET evidence=$2 WHERE id=$1", [
        attemptId,
        JSON.stringify(evidence),
      ]);
      return { state: "pending" };
    }
    if (["confirmed", "partially-refunded", "refunded"].includes(o.payment)) {
      // Money received twice is evidence to retain, never another stock sale.
      await db.query(
        "UPDATE shop.attempts SET state='confirmed',evidence=$2 WHERE id=$1",
        [attemptId, JSON.stringify(evidence)],
      );
      await db.query(
        "UPDATE shop.orders SET exception=concat_ws('; ',exception,'Duplicate bank payment: manager review required') WHERE id=$1",
        [o.id],
      );
      await db.query(
        "INSERT INTO shop.worklist(id,kind,detail) VALUES($1,'duplicate-payment',$2) ON CONFLICT DO NOTHING",
        [
          `payment:${attemptId}`,
          JSON.stringify({
            orderId: o.id,
            attemptId,
            amount: evidence.amount,
            currency: evidence.currency,
          }),
        ],
      );
      await audit(
        db,
        { id: attempt.provider, role: "admin" },
        "duplicate-payment",
        o.id,
        { attemptId },
      );
      return { state: "confirmed", duplicate: true };
    }
    await consume(db, o, { id: attempt.provider, role: "admin" });
    await db.query(
      "UPDATE shop.attempts SET state='confirmed',evidence=$2 WHERE id=$1",
      [attemptId, JSON.stringify(evidence)],
    );
    await audit(
      db,
      { id: attempt.provider, role: "admin" },
      "payment-confirmed",
      o.id,
      { attemptId },
    );
    return { state: "confirmed" };
  });
}
export async function expireReservations() {
  await pool.query(
    "UPDATE shop.orders SET state='offer-expired',sponsorship=jsonb_set(sponsorship,'{status}','\"expired\"') WHERE sponsorship->>'status'='offered' AND (sponsorship->>'expiresAt')::timestamptz<=now()",
  );
  const orders = await pool.query(
    "SELECT DISTINCT order_id FROM shop.reservations WHERE state='active' AND expires_at<now()",
  );
  // Release each order separately so stock locks never span an expiry batch.
  for (const { order_id: id } of orders.rows) {
    await transaction(async (db) => {
      const o = (
        await db.query("SELECT * FROM shop.orders WHERE id=$1 FOR UPDATE", [id])
      ).rows[0];
      if (o.payment === "confirmed") return;
      const rs = await db.query(
        "SELECT * FROM shop.reservations WHERE order_id=$1 AND state='active' AND expires_at<now() ORDER BY product_id COLLATE \"C\" FOR UPDATE",
        [id],
      );
      for (const r of rs.rows) {
        await db.query(
          "UPDATE shop.stock SET reserved=reserved-$2,version=version+1 WHERE product_id=$1",
          [r.product_id, r.quantity],
        );
        await db.query(
          "UPDATE shop.reservations SET state='expired' WHERE order_id=$1 AND product_id=$2",
          [id, r.product_id],
        );
      }
    });
  }
  return orders.rowCount;
}
export async function enroll(a: Actor, name: string) {
  requireRole(a, ["admin", "manager", "cashier"]);
  const id = randomUUID();
  await pool.query(
    "INSERT INTO shop.devices(id,staff_id,name,expires_at) VALUES($1,$2,$3,now()+interval '7 days')",
    [id, a.id, name],
  );
  return id;
}
/** The saved tax setting falls back to the installation profile. */
export async function taxPolicy(db: Pick<PoolClient, "query"> = pool) {
  const row = (await db.query("SELECT data FROM shop.settings WHERE key='tax'"))
    .rows[0];
  return taxPolicyFrom(row?.data);
}
export async function cashPolicy(db: Pick<PoolClient, "query"> = pool) {
  const row = (
    await db.query("SELECT data FROM shop.settings WHERE key='cash'")
  ).rows[0];
  const data = row?.data || brand.operations.cash;
  return {
    ...data,
    changeCurrency: data.changeCurrency ?? brand.operations.cash.changeCurrency,
    tillManagementEnabled: data.tillManagementEnabled === true,
    cashierDiscountsEnabled: data.cashierDiscountsEnabled !== false,
    version: `fx-${data.rate}-v1`,
  };
}
export async function posCatalog(a: Actor, deviceId: string) {
  requireRole(a, ["admin", "manager", "cashier"]);
  // Online authentication renews the same staff/device identity. Revocation
  // remains authoritative; queued sales and their old catalogs stay intact.
  const d = (
    await pool.query(
      "UPDATE shop.devices SET expires_at=now()+interval '7 days' WHERE id=$1 AND staff_id=$2 AND NOT revoked RETURNING *",
      [deviceId, a.id],
    )
  ).rows[0];
  if (!d) throw new ShopError("Device needs enrollment", 403);
  const [products, currentPolicy, identity, sessions, storefront] =
    await Promise.all([
      catalog(),
      cashPolicy(),
      receiptIdentity(),
      pool.query(
        "SELECT id,device_id,staff_id,opening,created_at FROM shop.cash_sessions WHERE device_id=$1 AND staff_id=$2 AND closed_at IS NULL ORDER BY created_at DESC LIMIT 1",
        [deviceId, a.id],
      ),
      storefrontSettings(),
    ]);
  const id = randomUUID();
  const expiresAt = new Date(
    Math.min(
      Date.now() + currentPolicy.offlineHours * 3600_000,
      new Date(d.expires_at).getTime(),
    ),
  ).toISOString();
  const policy = {
    tillManagementEnabled: currentPolicy.tillManagementEnabled,
    receipt: identity,
    legacyReceipt: originalReceiptIdentity,
    changeCurrency: currentPolicy.changeCurrency,
    khmerSearchEnabled: storefront.khmerSearchEnabled,
    donationMode: storefront.donationMode,
    khmerSearchWords: catalogSearchWords(
      products,
      storefront.khmerSearchEnabled,
    ),
    rate: currentPolicy.rate,
    version: currentPolicy.version,
    expiresAt,
    staffId: a.id,
    canDiscount: canApplyPosDiscount(a.role, currentPolicy),
    cashierDiscountsEnabled: currentPolicy.cashierDiscountsEnabled,
  };
  await pool.query(
    "INSERT INTO shop.catalogs(id,device_id,staff_id,products,policy,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
    [
      id,
      deviceId,
      a.id,
      JSON.stringify(products),
      JSON.stringify(policy),
      expiresAt,
    ],
  );
  return {
    id,
    products,
    policy,
    deviceId,
    session: currentPolicy.tillManagementEnabled
      ? sessions.rows[0] || null
      : null,
  };
}
export async function importOfflineSale(sale: OfflineSale, a: Actor) {
  requireRole(a, ["admin", "manager", "cashier"]);
  const digest = hash(sale);
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      sale.eventId,
    ]);
    const old = (
      await db.query("SELECT * FROM shop.sync_events WHERE event_id=$1", [
        sale.eventId,
      ])
    ).rows[0];
    if (old) {
      if (old.payload_hash !== digest)
        throw new ShopError(
          "Event ID reused with changed sale",
          409,
          "event_changed",
        );
      if (old.staff_id !== a.id && a.role !== "admin" && a.role !== "manager")
        throw new ShopError("Sale belongs to another staff member", 403);
      return old.result;
    }
    const d = (
      await db.query("SELECT * FROM shop.devices WHERE id=$1 AND NOT revoked", [
        sale.deviceId,
      ])
    ).rows[0];
    if (!d || (d.staff_id !== a.id && !["admin", "manager"].includes(a.role)))
      throw new ShopError("Device is not authorized", 403);
    const c = (
      await db.query(
        "SELECT * FROM shop.catalogs WHERE id=$1 AND device_id=$2",
        [sale.catalogId, sale.deviceId],
      )
    ).rows[0];
    if (!c || c.staff_id !== sale.staffId)
      throw new ShopError("Unknown catalog authorization", 409);
    const session = sale.sessionId
      ? (
          await db.query(
            "SELECT * FROM shop.cash_sessions WHERE id=$1 AND device_id=$2 FOR UPDATE",
            [sale.sessionId, sale.deviceId],
          )
        ).rows[0]
      : null;
    if (sale.sessionId && !session)
      throw new ShopError("Cash session not found", 409);
    if (c.policy.tillManagementEnabled === true && !session)
      throw new ShopError("This catalog requires a cash session", 409);
    const occurred = Date.parse(sale.occurredAt);
    if (
      !Number.isFinite(occurred) ||
      occurred > Date.now() + 300000 ||
      occurred < Date.parse(c.created_at) - 300000 ||
      occurred > Date.parse(c.expires_at) ||
      occurred > Date.parse(d.expires_at)
    )
      throw new ShopError(
        "Sale is outside its offline authorization; manager recovery required",
        409,
      );
    if (
      sale.discount &&
      (!c.policy.canDiscount ||
        !sale.discount.reason ||
        sale.discount.amount < 0 ||
        !Number.isSafeInteger(sale.discount.amount) ||
        (sale.discount.type === "percent" && sale.discount.amount > 10000))
    )
      throw new ShopError("Discount was not authorized by this catalog", 403);
    const q = quoteCart(
      c.products,
      sale.quote.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        chosenPrice: l.unit,
      })),
      "en",
      "pickup",
      "pos",
      sale.discount
        ? {
            code: `POS: ${sale.discount.reason}`,
            type: sale.discount.type,
            amount: sale.discount.amount,
            minimum: 0,
          }
        : undefined,
    );
    if (hash(q) !== hash(sale.quote))
      throw new ShopError(
        "Sale totals do not match its saved catalog",
        409,
        "sale_mismatch",
      );
    if (
      sale.cash.rate !== c.policy.rate ||
      sale.cash.version !== c.policy.version
    )
      throw new ShopError("Exchange policy mismatch", 409);
    verifyCash(q.total, sale.cash);
    const id = randomUUID();
    const reference = `POS-${sale.eventId.replaceAll("-", "").toUpperCase()}`;
    const shortages: string[] = [];
    for (const [pid, { quantity }] of quantities(q, c.products)) {
      const stock = (
        await db.query(
          "SELECT * FROM shop.stock WHERE product_id=$1 FOR UPDATE",
          [pid],
        )
      ).rows[0];
      if (!stock)
        throw new ShopError(
          "Missing stock item: manager recovery required",
          409,
        );
      if (stock.on_hand - stock.reserved < quantity) shortages.push(pid);
      await move(db, pid, -quantity, `sale:${id}`, "offline-sale", a);
    }
    const exception =
      [
        shortages.length
          ? `Offline stock shortage: ${shortages.join(", ")}`
          : "",
        session?.closed_at
          ? "Sale arrived after cash session close: reconcile drawer"
          : "",
      ]
        .filter(Boolean)
        .join("; ") || null;
    await db.query(
      "INSERT INTO shop.orders(id,reference,idempotency_key,request_hash,token_hash,channel,locale,customer,quote,payment,fulfillment,method,cash,exception,created_at,receipt,donation_mode) VALUES($1,$2,$3,$4,$5,'pos','en',$6,$7,'confirmed','collected','cash',$8,$9,$10,$11,$12)",
      [
        id,
        reference,
        sale.eventId,
        digest,
        hash(orderToken(id)),
        JSON.stringify(sale.customer),
        JSON.stringify(q),
        JSON.stringify({
          ...sale.cash,
          ...(sale.sessionId ? { sessionId: sale.sessionId } : {}),
        }),
        exception,
        sale.occurredAt,
        c.policy.receipt ? JSON.stringify(c.policy.receipt) : null,
        c.policy.donationMode === true,
      ],
    );
    await db.query("UPDATE shop.orders SET support_basis=$2 WHERE id=$1", [
      id,
      JSON.stringify(supportBasis(c.products, q, "en")),
    ]);
    await recordOrderSupport(db, id, new Date(sale.occurredAt));
    const customerId = await resolveOrderCustomer(
      db,
      sale.customer,
      "en",
      sale.customerId,
    );
    await db.query("UPDATE shop.orders SET customer_id=$2 WHERE id=$1", [
      id,
      customerId,
    ]);
    // The email intent commits with the acknowledged sale. A repeated import
    // returns its existing sync result without adding another intent.
    if (sale.customer.email) await emailIntent(db, id, "paid");
    const result = { orderId: id, reference, exception, acknowledged: true };
    await db.query(
      "INSERT INTO shop.sync_events(event_id,device_id,staff_id,payload_hash,payload,result) VALUES($1,$2,$3,$4,$5,$6)",
      [
        sale.eventId,
        sale.deviceId,
        a.id,
        digest,
        JSON.stringify(sale),
        JSON.stringify(result),
      ],
    );
    await audit(db, a, "offline-sale", id, {
      eventId: sale.eventId,
      exception,
    });
    return result;
  });
}
export async function staffOperation(
  a: Actor,
  op: string,
  data: Record<string, any>,
  counterOnly = false,
) {
  return transaction(async (db) => {
    if (op === "receipt-settings") {
      requireRole(a, ["admin", "manager"]);
      const identity = await normalizeReceiptIdentity(data);
      await db.query("SELECT pg_advisory_xact_lock(90871322)");
      const before = await storeDetails(db);
      const next = storeDetailsSchema.parse({
        ...identity,
        // Older staff clients can update receipt fields without resetting hours.
        officeHoursEn:
          data.officeHoursEn === undefined
            ? before.officeHoursEn
            : data.officeHoursEn,
        officeHoursKm:
          data.officeHoursKm === undefined
            ? before.officeHoursKm
            : data.officeHoursKm,
      });
      if (next.version !== before.version)
        throw new ShopError(
          "Store details changed. Review the latest saved details before saving.",
          409,
        );
      const after = { ...next, version: before.version + 1 };
      await db.query(
        "INSERT INTO shop.settings(key,data) VALUES('receipts',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
        [JSON.stringify(after)],
      );
      // Logo bytes remain in the settings/snapshots, not multiplied into audit entries.
      await audit(db, a, op, "receipts", {
        before: { ...before, logo: hash(before.logo) },
        after: { ...after, logo: hash(after.logo) },
      });
      return after;
    }
    if (op === "payment-options") {
      requireRole(a, ["admin", "manager"]);
      const next = paymentOptionsSchema.parse(data);
      const reason = z.string().trim().min(1).max(500).parse(data.reason);
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('settings:payment-options',0))",
      );
      const before = await paymentOptions(db);
      if (next.version !== before.version)
        throw new ShopError(
          "Payment options changed. Refresh and review the saved options before saving.",
          409,
        );
      if (before.methods.some((m) => !next.methods.some((n) => n.id === m.id)))
        throw new ShopError(
          "Disable a payment option instead of deleting its history.",
          409,
        );
      const after = { ...next,gateways:next.gateways??before.gateways, version: before.version + 1 };
      await db.query(
        "INSERT INTO shop.settings(key,data) VALUES('payment-options',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
        [JSON.stringify(after)],
      );
      await audit(db, a, op, "payment-options", { before, after, reason });
      return { ok: true };
    }
    if (op === "storefront-settings") {
      requireRole(a, ["admin", "manager"]);
      if (
        data.donationMode !== undefined &&
        typeof data.donationMode !== "boolean"
      )
        throw new ShopError("Choose whether to enable donation mode.");
      if (
        data.selectionMode !== undefined &&
        !["favorites", "cart"].includes(data.selectionMode)
      )
        throw new ShopError("Choose Favorites or Cart");
      if (
        data.hideOutOfStock !== undefined &&
        typeof data.hideOutOfStock !== "boolean"
      )
        throw new ShopError("Choose whether to hide out-of-stock books.");
      if (
        data.khmerSearchEnabled !== undefined &&
        typeof data.khmerSearchEnabled !== "boolean"
      )
        throw new ShopError("Choose whether to enable Khmer search.");
      if (
        data.downloadSignup !== undefined &&
        typeof data.downloadSignup !== "boolean"
      )
        throw new ShopError("Choose whether downloads ask for a signup.");
      if (
        data.lowStockThreshold !== undefined &&
        (!Number.isSafeInteger(data.lowStockThreshold) ||
          data.lowStockThreshold < 0 ||
          data.lowStockThreshold > 1_000_000)
      )
        throw new ShopError(
          "Low-stock threshold must be a whole number from 0 to 1,000,000.",
        );
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('settings:storefront',0))",
      );
      const before = await storefrontSettings(db);
      // Older clients changing selection style preserve the inventory settings.
      const settings = {
        ...before,
        ...(data.donationMode !== undefined
          ? { donationMode: data.donationMode }
          : {}),
        ...(data.selectionMode !== undefined
          ? { selectionMode: data.selectionMode }
          : {}),
        ...(data.hideOutOfStock !== undefined
          ? { hideOutOfStock: data.hideOutOfStock }
          : {}),
        ...(data.lowStockThreshold !== undefined
          ? { lowStockThreshold: data.lowStockThreshold }
          : {}),
        ...(data.khmerSearchEnabled !== undefined
          ? { khmerSearchEnabled: data.khmerSearchEnabled }
          : {}),
        ...(data.downloadSignup !== undefined
          ? { downloadSignup: data.downloadSignup }
          : {}),
      };
      await db.query(
        "INSERT INTO shop.settings(key,data) VALUES('storefront',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
        [JSON.stringify(settings)],
      );
      await audit(db, a, op, "storefront", { before, after: settings });
      return { ok: true };
    }
    if (op === "tax-policy") {
      requireRole(a, ["admin", "manager"]);
      if (!isTaxMode(data.mode))
        throw new ShopError(
          "Choose whether prices include tax, tax is added, or there is no tax.",
        );
      if (
        !Number.isSafeInteger(data.rateBps) ||
        data.rateBps < 0 ||
        data.rateBps > 10000
      )
        throw new ShopError(
          "Enter a tax rate from 0% to 100%, with at most two decimal places.",
        );
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('settings:tax',0))",
      );
      const before = await taxPolicy(db);
      const after = { mode: data.mode, rateBps: data.rateBps };
      await db.query(
        "INSERT INTO shop.settings(key,data) VALUES('tax',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
        [JSON.stringify(after)],
      );
      await audit(db, a, op, "tax-policy", {
        before: { mode: before.mode, rateBps: before.rateBps },
        after,
      });
      return { ok: true, ...taxPolicyFrom(after) };
    }
    if (op === "cash-policy") {
      requireRole(a, ["admin", "manager"]);
      if (
        !Number.isSafeInteger(data.rate) ||
        data.rate < 1000 ||
        data.rate > 10000 ||
        !Number.isSafeInteger(data.offlineHours) ||
        data.offlineHours < 1 ||
        data.offlineHours > 168 ||
        !data.reason
      )
        throw new ShopError(
          "Enter a valid rate, authorization duration, and reason",
        );
      if (
        data.tillManagementEnabled !== undefined &&
        typeof data.tillManagementEnabled !== "boolean"
      )
        throw new ShopError("Till management must be on or off");
      if (
        data.cashierDiscountsEnabled !== undefined &&
        typeof data.cashierDiscountsEnabled !== "boolean"
      )
        throw new ShopError("Cashier discounts must be on or off");
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('settings:cash',0))",
      );
      const before = await cashPolicy(db);
      const after = {
        rate: data.rate,
        offlineHours: data.offlineHours,
        tillManagementEnabled:
          data.tillManagementEnabled ?? before.tillManagementEnabled,
        cashierDiscountsEnabled:
          data.cashierDiscountsEnabled ?? before.cashierDiscountsEnabled,
      };
      await db.query(
        "INSERT INTO shop.settings(key,data) VALUES('cash',$1) ON CONFLICT(key) DO UPDATE SET data=$1",
        [JSON.stringify(after)],
      );
      await audit(db, a, op, "cash-policy", {
        before,
        after,
        reason: data.reason,
      });
      return { ok: true };
    }
    if (op === "history-exclude") {
      requireRole(a, ["admin", "manager"]);
      if (!data.reason || !data.canonicalOrderId)
        throw new ShopError("Record the original order and review evidence");
      const original = (
        await db.query("SELECT id,legacy FROM shop.orders WHERE id=$1", [
          data.canonicalOrderId,
        ])
      ).rows[0];
      const copy = (
        await db.query(
          "SELECT id,legacy FROM shop.orders WHERE id=$1 FOR UPDATE",
          [data.orderId],
        )
      ).rows[0];
      if (!original?.legacy || !copy?.legacy || original.id === copy.id)
        throw new ShopError("Both records must be distinct historical orders");
      await db.query(
        "UPDATE shop.orders SET reporting_excluded=true,exception=$2 WHERE id=$1",
        [
          copy.id,
          `Reviewed historical duplicate of ${original.id}: ${data.reason}`,
        ],
      );
      await audit(db, a, op, copy.id, data);
      return { ok: true };
    }
    if (op === "stock") {
      requireRole(a, ["admin", "manager"]);
      z.object({
        key: z.uuid(),
        reason: z.string().trim().min(1).max(1000),
      }).parse(data);
      const qty = Number(data.quantity);
      if (!Number.isSafeInteger(qty) || Math.abs(qty) > 100000 || !data.reason)
        throw new ShopError("Enter a quantity and reason");
      const current = (
        await db.query(
          "SELECT * FROM shop.stock WHERE product_id=$1 FOR UPDATE",
          [data.productId],
        )
      ).rows[0];
      if (!current) throw new ShopError("Stock item not found", 404);
      const prior = (
        await db.query(
          "SELECT quantity,reason FROM shop.movements WHERE product_id=$1 AND operation_id=$2",
          [data.productId, data.key],
        )
      ).rows[0];
      if (prior) {
        if (prior.quantity !== qty || prior.reason !== data.reason)
          throw new ShopError(
            "Stock operation key reused with different input",
            409,
          );
        return { ok: true };
      }
      const p = (
        await db.query("SELECT data FROM shop.products WHERE id=$1", [
          data.productId,
        ])
      ).rows[0]?.data;
      if (p?.ebookOnly || !p?.managed || p.components?.length)
        throw new ShopError(
          "Receive or count a tracked individual book. Bundle stock comes from its components.",
        );
      if (
        data.expectedVersion !== undefined &&
        current.version !== data.expectedVersion
      )
        throw new ShopError(
          "Inventory changed since this count. Reload and review the adjustment.",
          409,
        );
      const old = await db.query(
        "SELECT 1 FROM shop.movements WHERE product_id=$1 AND operation_id=$2",
        [data.productId, data.key],
      );
      if (!old.rowCount)
        await move(
          db,
          data.productId,
          qty,
          String(data.key),
          String(data.reason),
          a,
        );
      await audit(db, a, op, data.productId, { qty, reason: data.reason });
      return { ok: true };
    }
    if (op === "session-open") {
      requireRole(a, ["admin", "manager", "cashier"]);
      const device = (
        await db.query(
          "SELECT * FROM shop.devices WHERE id=$1 AND staff_id=$2 AND NOT revoked AND expires_at>now()",
          [data.deviceId, a.id],
        )
      ).rows[0];
      if (!device) throw new ShopError("Invalid device", 403);
      integer(data.opening.USD);
      integer(data.opening.KHR);
      const old = (
        await db.query("SELECT * FROM shop.cash_sessions WHERE id=$1", [
          data.id,
        ])
      ).rows[0];
      if (old) {
        if (
          old.device_id !== data.deviceId ||
          hash(old.opening) !== hash(data.opening)
        )
          throw new ShopError("Session ID already used", 409);
        return old;
      }
      const { rows } = await db.query(
        "INSERT INTO shop.cash_sessions(id,device_id,staff_id,opening) VALUES($1,$2,$3,$4) RETURNING *",
        [data.id, data.deviceId, a.id, JSON.stringify(data.opening)],
      );
      return rows[0];
    }
    if (op === "cash-movement") {
      requireRole(a, ["admin", "manager"]);
      z.object({
        id: z.uuid(),
        sessionId: z.uuid(),
        reason: z.string().trim().min(1).max(1000),
      }).parse(data);
      if (
        !["USD", "KHR"].includes(data.currency) ||
        !Number.isSafeInteger(data.amount) ||
        !data.amount ||
        Math.abs(data.amount) > 100_000_000 ||
        !data.reason
      )
        throw new ShopError("Invalid cash movement");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `cash:${data.id}`,
      ]);
      const prior = (
        await db.query("SELECT * FROM shop.cash_movements WHERE id=$1", [
          data.id,
        ])
      ).rows[0];
      if (prior) {
        if (
          prior.session_id !== data.sessionId ||
          prior.currency !== data.currency ||
          prior.amount !== data.amount ||
          prior.reason !== data.reason
        )
          throw new ShopError(
            "Cash movement key reused with different input",
            409,
          );
        return { ok: true };
      }
      const open = await db.query(
        "SELECT id FROM shop.cash_sessions WHERE id=$1 AND closed_at IS NULL FOR UPDATE",
        [data.sessionId],
      );
      if (!open.rowCount)
        throw new ShopError("Cash session is closed or missing", 409);
      await db.query(
        "INSERT INTO shop.cash_movements(id,session_id,currency,amount,reason,actor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING",
        [
          data.id,
          data.sessionId,
          data.currency,
          data.amount,
          data.reason,
          a.id,
        ],
      );
      await audit(db, a, op, data.sessionId, data);
      return { ok: true };
    }
    if (op === "session-close") {
      requireRole(a, ["admin", "manager"]);
      z.object({
        counted: z.object({
          USD: z.number().int().min(0).max(100_000_000),
          KHR: z.number().int().min(0).max(100_000_000),
        }),
        reason: z.string().max(1000).optional(),
      }).parse(data);
      const s = (
        await db.query(
          "SELECT * FROM shop.cash_sessions WHERE id=$1 FOR UPDATE",
          [data.id],
        )
      ).rows[0];
      if (!s) throw new ShopError("Session not found");
      if (s.closed_at) {
        if (
          hash(s.closing.counted) !== hash(data.counted) ||
          (s.closing.reason || "") !== (data.reason || "")
        )
          throw new ShopError(
            "Session was already closed with a different count",
            409,
          );
        return { expected: s.closing.expected, variance: s.variance };
      }
      integer(data.counted.USD);
      integer(data.counted.KHR);
      const expected = { ...s.opening };
      const orders = await db.query(
        "SELECT cash FROM shop.orders WHERE cash->>'sessionId'=$1",
        [data.id],
      );
      for (const { cash } of orders.rows) {
        for (const t of cash.tenders) expected[t.currency] += t.amount;
        for (const t of cash.change) expected[t.currency] -= t.amount;
      }
      const ms = await db.query(
        "SELECT * FROM shop.cash_movements WHERE session_id=$1",
        [data.id],
      );
      for (const m of ms.rows) expected[m.currency] += m.amount;
      const variance = {
        USD: data.counted.USD - expected.USD,
        KHR: data.counted.KHR - expected.KHR,
      };
      if ((variance.USD || variance.KHR) && !data.reason?.trim())
        throw new ShopError("Variance needs a reason");
      await db.query(
        "UPDATE shop.cash_sessions SET closed_at=now(),closing=$2,variance=$3 WHERE id=$1",
        [
          data.id,
          JSON.stringify({
            counted: data.counted,
            expected,
            reason: data.reason,
          }),
          JSON.stringify(variance),
        ],
      );
      await audit(db, a, op, data.id, { variance, reason: data.reason });
      return { expected, variance };
    }
    if (op === "product") {
      requireRole(a, ["admin", "manager"]);
      // Stored books carry the shop's tax rate; any rate a client sends is
      // ignored.
      let p = withShopTax(
        withBookSlugs(productSchema.parse(data.product) as Product),
        (await taxPolicy(db)).rateBps,
      );
      integer(p.price);
      integer(p.weightGrams);
      if (p.posPrice !== null) integer(p.posPrice);
      for (const n of [...p.choices, ...p.posChoices]) integer(n);
      if (!p.sku || (!additionalBookLanguage(p.bookLanguage) && !p.title.en && !p.title.km))
        throw new ShopError("SKU and title required");
      if (
        p.components.some(
          (c) =>
            c.productId === p.id ||
            !Number.isSafeInteger(c.quantity) ||
            c.quantity < 1,
        )
      )
        throw new ShopError("Invalid bundle");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `book:${p.id}`,
      ]);
      const old = (
        await db.query("SELECT * FROM shop.products WHERE id=$1 FOR UPDATE", [
          p.id,
        ])
      ).rows[0];
      // Older editors may omit this optional field. Only an explicit list (even
      // an empty one) replaces staff-curated file metadata.
      if (old?.data.resources !== undefined && p.resources === undefined)
        p = { ...p, resources: old.data.resources };
      if (old?.data.ebookOnly !== undefined && p.ebookOnly === undefined)
        p = { ...p, ebookOnly: old.data.ebookOnly };
      if (old?.data.storefrontCopy)
        p = {
          ...p,
          storefrontCopy: { ...old.data.storefrontCopy, ...p.storefrontCopy },
        };
      try {
        const language = additionalBookLanguage(p.bookLanguage);
        if (language && language !== old?.data.bookLanguage && !getStorefrontLocale(language))
          throw Error("Choose an enabled storefront language for this book.");
        validateBookIdentity(p, !old);
        validateUnifiedPrice(p);
        validateEbook(p, verifiedReadingFiles);
      } catch (e) {
        throw new ShopError((e as Error).message);
      }
      const initialStock = data.initialStock ?? 0;
      integer(initialStock, "Opening stock");
      if (
        initialStock > 1_000_000 ||
        (initialStock && (p.ebookOnly || !p.managed || p.components.length))
      )
        throw new ShopError(
          "Opening stock requires a tracked individual book and a valid quantity.",
        );
      const reason = String(data.stockReason || "").trim();
      if (initialStock && !reason)
        throw new ShopError(
          "Enter a delivery reference or reason for the opening stock.",
        );
      const publishedAt = publicationDates(p, old?.data);
      p = { ...p, publishedAt };
      const creationHash = hash({
        product: { ...p, version: 1 },
        initialStock,
        stockReason: reason,
      });
      if (old && data.create) {
        const created = (
          await db.query(
            "SELECT detail->>'creationHash' AS hash FROM shop.audit WHERE action='product' AND target=$1 AND detail ? 'creationHash' ORDER BY created_at LIMIT 1",
            [p.id],
          )
        ).rows[0];
        if (created?.hash === creationHash) return { ok: true };
        throw new ShopError(
          "This book has already been created with different details. Return to the catalog and edit its saved record.",
          409,
        );
      }
      const initial = (
        await db.query(
          "SELECT quantity,reason FROM shop.movements WHERE product_id=$1 AND operation_id=$2",
          [p.id, `initial:${p.id}`],
        )
      ).rows[0];
      // A lost create response may replay the same product and opening stock.
      if (
        old &&
        hash({ ...old.data, version: 1 }) === hash({ ...p, version: 1 }) &&
        (!initialStock ||
          (initial?.quantity === initialStock && initial.reason === reason))
      )
        return { ok: true };
      if (old && initialStock)
        throw new ShopError(
          "Opening stock was already recorded. Use Update stock in Catalog for further changes.",
          409,
        );
      const duplicate = (
        await db.query(
          "SELECT id FROM shop.products WHERE lower(sku)=lower($1) AND id!=$2",
          [p.sku, p.id],
        )
      ).rows[0];
      if (duplicate)
        throw new ShopError(
          "This SKU is already used by another book. Edit that book or enter a different SKU.",
          409,
        );
      for (const locale of p.visible) {
        if (old?.data.slug?.[locale] === p.slug[locale]) continue;
        if (
          (
            await db.query(
              "SELECT id FROM shop.products WHERE data->'slug'->>$1=$2 AND id!=$3",
              [locale, p.slug[locale], p.id],
            )
          ).rowCount
        )
          throw new ShopError(
            `${locale === "en" ? "English" : "Khmer"} URL slug is already used. Enter a different URL slug.`,
            409,
          );
      }
      const codes = [
        ...new Set(
          [p.sku, ...p.barcodes]
            .map((x) => x.replace(/[-\s]/g, "").toUpperCase())
            .filter(Boolean),
        ),
      ];
      if (
        (
          await db.query(
            "SELECT code FROM shop.barcodes WHERE code=ANY($1::text[]) AND product_id!=$2",
            [codes, p.id],
          )
        ).rowCount
      )
        throw new ShopError(
          "A barcode is already assigned to another book. Check the SKU and barcode aliases.",
          409,
        );
      for (const c of p.components) {
        if (
          !(
            await db.query("SELECT id FROM shop.products WHERE id=$1", [
              c.productId,
            ])
          ).rowCount
        )
          throw new ShopError("Unknown bundle component");
      }
      const candidates = (await catalog(db))
        .filter((x) => x.id !== p.id)
        .concat({ ...p, active: true });
      if (
        p.ebookOnly &&
        candidates.some(
          (parent) =>
            parent.active &&
            parent.components.some((c) => c.productId === p.id),
        )
      )
        throw new ShopError(
          "Remove this book from published physical bundles before marking it eBook only.",
        );
      if (!p.ebookOnly)
        quoteCart(
          candidates,
          [
            {
              productId: p.id,
              quantity: 1,
              chosenPrice:
                (p.posChoices.length ? p.posChoices : p.choices)[0] ??
                p.posPrice ??
                p.price,
            },
          ],
          p.visible[0] || "en",
          "pickup",
          "pos",
        );
      if (old && old.version !== p.version)
        throw new ShopError("Catalog changed. Reload before saving.", 409);
      await db.query(
        "INSERT INTO shop.products(id,sku,data) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET sku=$2,data=$3,version=shop.products.version+1,updated_at=now()",
        [p.id, p.sku, JSON.stringify(p)],
      );
      await db.query(
        "INSERT INTO shop.stock(product_id) VALUES($1) ON CONFLICT DO NOTHING",
        [p.id],
      );
      await db.query("DELETE FROM shop.barcodes WHERE product_id=$1", [p.id]);
      for (const code of codes)
        await db.query(
          "INSERT INTO shop.barcodes(code,product_id) VALUES($1,$2)",
          [code, p.id],
        );
      if (initialStock)
        await move(db, p.id, initialStock, `initial:${p.id}`, reason, a);
      await audit(db, a, op, p.id, {
        before: old?.data,
        after: p,
        initialStock,
        stockReason: reason,
        ...(!old ? { creationHash } : {}),
      });
      return { ok: true };
    }
    if (op === "attempt-close") {
      requireRole(a, ["admin", "manager"]);
      if (!data.reference)
        throw new ShopError(
          "Record merchant-portal evidence that this attempt is closed and unpaid",
        );
      const attempt = (
        await db.query("SELECT * FROM shop.attempts WHERE id=$1 FOR UPDATE", [
          data.id,
        ])
      ).rows[0];
      if (!attempt || attempt.state === "confirmed")
        throw new ShopError("Attempt cannot be closed");
      await db.query(
        "UPDATE shop.attempts SET state='failed',evidence=$2 WHERE id=$1",
        [
          data.id,
          JSON.stringify({
            manualClosedUnpaid: true,
            reference: data.reference,
            actor: a.id,
          }),
        ],
      );
      await audit(db, a, op, data.id, { reference: data.reference });
      return { ok: true };
    }
    if (op === "device-revoke") {
      requireRole(a, ["admin", "manager"]);
      await db.query("UPDATE shop.devices SET revoked=true WHERE id=$1", [
        data.id,
      ]);
      await audit(db, a, op, data.id);
      return { ok: true };
    }
    if (op === "worklist") {
      requireRole(a, ["admin", "manager"]);
      if (!data.reason) throw new ShopError("Reason required");
      await db.query(
        "UPDATE shop.worklist SET resolved=true,resolution=$2 WHERE id=$1",
        [data.id, JSON.stringify({ reason: data.reason, actor: a.id })],
      );
      await audit(db, a, op, data.id, { reason: data.reason });
      return { ok: true };
    }
    if (op === "job-retry") {
      requireRole(a, ["admin", "manager"]);
      z.object({
        id: z.uuid(),
        reason: z.string().trim().min(1).max(1000),
      }).parse(data);
      const job = (
        await db.query("SELECT * FROM shop.outbox WHERE id=$1 FOR UPDATE", [
          data.id,
        ])
      ).rows[0];
      if (!job || job.state !== "failed")
        throw new ShopError("Only failed jobs can be queued again", 409);
      await db.query(
        "UPDATE shop.outbox SET state='pending',tries=0,next_at=now(),error=NULL WHERE id=$1",
        [data.id],
      );
      await audit(db, a, op, data.id, {
        reason: data.reason,
        previousError: job.error,
      });
      return { ok: true };
    }
    if (op === "coupon") {
      requireRole(a, ["admin", "manager"]);
      const c = data.coupon as Coupon;
      integer(c.amount);
      integer(c.minimum);
      if (c.type === "percent" && c.amount > 10000)
        throw new ShopError("Discount exceeds 100%");
      await db.query(
        "INSERT INTO shop.coupons(code,data) VALUES($1,$2) ON CONFLICT(code) DO UPDATE SET data=$2",
        [c.code.toUpperCase(), JSON.stringify(c)],
      );
      await audit(db, a, op, c.code);
      return { ok: true };
    }
    requireRole(
      a,
      ["fulfillment", "fulfillment-undo"].includes(op)
        ? ["admin", "manager", "fulfillment", "cashier"]
        : ["person-paid", "office-payway", "office-cash"].includes(op)
          ? ["admin", "manager", "cashier"]
          : ["admin", "manager"],
    );
    const o = (
      await db.query(
        "SELECT *,xmin::text AS row_version FROM shop.orders WHERE id=$1 FOR UPDATE",
        [data.orderId],
      )
    ).rows[0] as Order & { row_version: string };
    if (!o) throw new ShopError("Order not found", 404);
    if (counterOnly && !currentCounterOrder(o))
      throw new ShopError("Ask a manager to review this order in Staff", 409);
    if (a.role === "cashier" && !currentCounterOrder(o))
      throw new ShopError("Ask a manager to review this order", 403);
    if (op === "reopen-unpaid") {
      const d = z
        .object({ key: z.uuid(), reason: z.string().trim().min(1).max(500) })
        .parse(data);
      const previous = (
        await db.query("SELECT * FROM shop.audit WHERE id=$1", [d.key])
      ).rows[0];
      if (previous) {
        if (
          previous.action !== op ||
          previous.actor !== a.id ||
          previous.target !== o.id ||
          previous.detail.reason !== d.reason
        )
          throw new ShopError(
            "Reopen identifier already used for different details",
            409,
          );
        return { ok: true, replayed: true };
      }
      if (
        o.state !== "cancelled" ||
        !["unpaid", "pending"].includes(o.payment) ||
        o.sponsorship ||
        o.legacy ||
        o.historical ||
        o.exception ||
        o.reporting_excluded ||
        o.channel !== "web"
      )
        throw new ShopError(
          "Only an ordinary cancelled unpaid web order can be reopened. Review payments and sponsorship separately.",
          409,
        );
      await renewExpiredOrderReservations(db, o, a, "undo-cancellation");
      await db.query("UPDATE shop.orders SET state='placed' WHERE id=$1", [
        o.id,
      ]);
      await db.query(
        "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
        [d.key, a.id, op, o.id, JSON.stringify({ reason: d.reason })],
      );
      return { ok: true };
    }
    if (op === "sponsorship-note") return addSponsorshipNote(db, a, o, data);
    if (op === "sponsorship-review") return reviewSponsorship(db, a, o, data);
    if (op === "fulfillment-undo") return undoFulfillment(db, a, o, data);
    if (
      o.sponsorship &&
      o.sponsorship.status !== "accepted" &&
      op !== "cancel" &&
      !(
        ["refund", "exception-resolve"].includes(op) &&
        acceptedBeforeCancellation(o)
      )
    )
      throw new ShopError(
        "Sponsorship must be reviewed and confirmed before this operation",
        409,
      );
    if (op === "fulfillment") {
      const replay = await fulfillmentReplay(db, a, o, data.key, data.state);
      if (replay) return replay;
      if (data.state === o.fulfillment && o.state === "placed")
        return { ok: true, undo: await currentFulfillmentUndo(db, a, o) };
      // A pre-upgrade client has no event identity: after a correction, a
      // delayed request is indistinguishable from fresh intent. Require refresh.
      if (
        !data.key &&
        (
          await db.query(
            "SELECT 1 FROM shop.audit WHERE action='fulfillment-undo' AND target=$1 LIMIT 1",
            [o.id],
          )
        ).rowCount
      )
        throw new ShopError(
          "Refresh the staff workspace before changing this corrected order. An older request cannot overwrite its undo.",
          409,
        );
      if (
        o.exception &&
        ["dispatched", "collected", "delivered"].includes(data.state)
      )
        throw new ShopError(
          "Resolve the order exception before handing over books",
          409,
        );
      if (
        o.state === "placed" &&
        ["dispatched", "collected", "delivered"].includes(data.state) &&
        o.payment !== "confirmed"
      )
        throw new ShopError("Collect payment before handing over books");
      if (!fulfillmentOptions(o).includes(data.state))
        throw new ShopError(
          "This fulfillment status is unavailable for the current order, payment, or delivery method. Refresh and review.",
          409,
        );
      if (
        ["dispatched", "collected", "delivered"].includes(data.state) &&
        o.payment !== "confirmed"
      )
        throw new ShopError("Collect payment before handing over books");
      await db.query("UPDATE shop.orders SET fulfillment=$2 WHERE id=$1", [
        o.id,
        data.state,
      ]);
      return {
        ok: true,
        undo: await recordFulfillment(db, a, o, data.state, data.key),
      };
    } else if (op === "external-paid") {
      const d = z
        .object({
          key: z.uuid(),
          methodId: z.string().min(1).max(64),
          reference: z.string().trim().min(1).max(200),
          expectedTotal: z.number().int().positive(),
          confirmed: z.literal(true),
        })
        .parse(data);
      const prior = (
        await db.query("SELECT * FROM shop.audit WHERE id=$1", [d.key])
      ).rows[0];
      if (prior) {
        if (
          prior.action !== op ||
          prior.actor !== a.id ||
          prior.target !== o.id ||
          prior.detail.methodId !== d.methodId ||
          prior.detail.reference !== d.reference ||
          prior.detail.amount !== d.expectedTotal
        )
          throw new ShopError(
            "Payment request identifier already used for different details.",
            409,
          );
        return { ok: true, replayed: true };
      }
      if (
        o.channel !== "web" ||
        o.state !== "placed" ||
        o.legacy ||
        o.historical ||
        o.reporting_excluded ||
        o.exception ||
        !["unpaid", "pending"].includes(o.payment) ||
        !["person", "payway"].includes(o.method) ||
        o.quote.total <= 0 ||
        d.expectedTotal !== o.quote.total ||
        ["collected", "dispatched", "delivered"].includes(o.fulfillment)
      )
        throw new ShopError(
          "Review the current unpaid order and its full total before recording external payment.",
          409,
        );
      // Lock order first, matching ABA initiation/callbacks. Never hide a payable bank attempt.
      if (
        (
          await db.query(
            "SELECT 1 FROM shop.attempts WHERE order_id=$1 AND state<>'failed' LIMIT 1",
            [o.id],
          )
        ).rowCount
      )
        throw new ShopError(
          "This order has an unresolved ABA payment attempt. Verify its status before recording another payment method.",
          409,
        );
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('settings:payment-options',0))",
      );
      const method = (await paymentOptions(db)).methods.find(
        (m) => m.id === d.methodId && m.enabled,
      );
      if (!method)
        throw new ShopError(
          "This payment option is disabled or no longer available. Review Settings.",
          409,
        );
      await renewExpiredOrderReservations(db, o, a, "external-payment");
      const snapshot = {
        methodId: method.id,
        label: method.label,
        reference: d.reference,
        amount: o.quote.total,
        currency: "USD",
        recordedAt: new Date().toISOString(),
        recordedBy: a.id,
      };
      await consume(db, o, a);
      await db.query(
        "UPDATE shop.orders SET method='external',external_payment=$2 WHERE id=$1",
        [o.id, JSON.stringify(snapshot)],
      );
      await db.query(
        "INSERT INTO shop.audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)",
        [d.key, a.id, op, o.id, JSON.stringify(snapshot)],
      );
      return { ok: true };
    } else if (op === "office-cash") {
      if (
        !currentCounterOrder(o) ||
        o.channel !== "web" ||
        !["person", "payway"].includes(o.method) ||
        !["unpaid", "pending"].includes(o.payment) ||
        ["collected", "dispatched", "delivered"].includes(o.fulfillment)
      )
        throw new ShopError("Review this order before collecting cash", 409);
      if (
        (
          await db.query(
            "SELECT 1 FROM shop.attempts WHERE order_id=$1 AND state<>'failed' LIMIT 1",
            [o.id],
          )
        ).rowCount
      )
        throw new ShopError(
          "An ABA payment may still receive money. Verify its status before switching to cash.",
          409,
        );
      if (o.method === "person") return { ok: true };
      await db.query("UPDATE shop.orders SET method='person' WHERE id=$1", [
        o.id,
      ]);
      await audit(db, a, op, o.id, { previousMethod: o.method });
      return { ok: true };
    } else if (op === "office-payway") {
      if (!(await enabledGateways(db)).includes("payway"))
        throw new ShopError("Payment option unavailable", 409);
      if (
        o.channel !== "web" ||
        o.state !== "placed" ||
        o.historical ||
        o.legacy ||
        o.exception ||
        !["person", "payway"].includes(o.method) ||
        !["unpaid", "pending"].includes(o.payment) ||
        o.quote.total <= 0 ||
        ["collected", "dispatched", "delivered"].includes(o.fulfillment)
      )
        throw new ShopError(
          "Review this order before collecting an office ABA payment",
          409,
        );
      const attempts = await db.query(
        "SELECT id FROM shop.attempts WHERE order_id=$1",
        [o.id],
      );
      if (o.method === "person" && attempts.rowCount)
        throw new ShopError(
          "Resolve the existing bank attempt before changing payment method",
          409,
        );
      // A new office payment can renew an expired hold at the saved price. Never
      // renew a bank attempt that could still receive money, or assign it a new ID.
      if (!attempts.rowCount) await renewExpiredOrderReservations(db, o, a);
      await db.query("UPDATE shop.orders SET method='payway' WHERE id=$1", [
        o.id,
      ]);
      await audit(db, a, op, o.id, { previousMethod: o.method });
      return {
        ok: true,
        paymentUrl: storefrontOrderUrl(o, orderToken(o.id)),
      };
    } else if (op === "person-paid") {
      if (o.state !== "placed")
        throw new ShopError(
          "Cancelled or inactive orders cannot collect cash",
          409,
        );
      data.cash = cashSchema.parse(data.cash);
      const handover = z.enum(["collected"]).optional().parse(data.handover);
      const replay =
        o.method === "person" &&
        isPaid(o) &&
        hash(o.cash) === hash({ ...data.cash, sessionId: data.sessionId });
      const priorCashHandover =
        replay && handover
          ? (
              await db.query(
                "SELECT 1 FROM shop.audit WHERE target=$1 AND action='fulfillment' AND detail->>'source'='person-paid' AND detail->>'state'='collected' LIMIT 1",
                [o.id],
              )
            ).rowCount
          : 0;
      if (priorCashHandover)
        return {
          ok: true,
          replayed: true,
          undo: await currentFulfillmentUndo(db, a, o),
        };
      if (replay && (!handover || o.fulfillment === handover))
        return {
          ok: true,
          undo: handover ? await currentFulfillmentUndo(db, a, o) : null,
        };
      if (
        handover &&
        (o.exception ||
          !fulfillmentOptions({ ...o, payment: "confirmed" }).includes(
            handover,
          ))
      )
        throw new ShopError(
          "Review the order before recording payment and pickup",
          409,
        );
      if (
        !replay &&
        (o.method !== "person" || !["unpaid", "pending"].includes(o.payment))
      )
        throw new ShopError("Order cannot be collected again");
      if (replay && o.payment !== "confirmed")
        throw new ShopError("Refunded orders cannot be handed over", 409);
      if (!replay) {
        verifyCash(o.quote.total, data.cash);
        const policy = await cashPolicy(db);
        if (
          data.cash.rate !== policy.rate ||
          data.cash.version !== policy.version
        )
          throw new ShopError("Unsupported rate");
        const session = (
          await db.query(
            "SELECT id,staff_id FROM shop.cash_sessions WHERE id=$1 AND closed_at IS NULL FOR UPDATE",
            [data.sessionId || null],
          )
        ).rows[0];
        if ((policy.tillManagementEnabled || data.sessionId) && !session)
          throw new ShopError("Select an open cash session");
        if (session && a.role === "cashier" && session.staff_id !== a.id)
          throw new ShopError("Select your own open cash session", 403);
        data.cash = {
          ...data.cash,
          ...(data.sessionId ? { sessionId: data.sessionId } : {}),
        };
        await renewExpiredOrderReservations(db, o, a);
        await consume(db, o, a);
        await db.query("UPDATE shop.orders SET cash=$2 WHERE id=$1", [
          o.id,
          JSON.stringify(data.cash),
        ]);
      }
      if (handover) {
        const saved = (
          await db.query("SELECT exception FROM shop.orders WHERE id=$1", [
            o.id,
          ])
        ).rows[0];
        if (saved.exception)
          throw new ShopError(
            "Stock needs review. Record payment separately and resolve the exception before pickup.",
            409,
          );
        await db.query("UPDATE shop.orders SET fulfillment=$2 WHERE id=$1", [
          o.id,
          handover,
        ]);
        const undo = await recordFulfillment(
          db,
          a,
          { ...o, payment: "confirmed" },
          handover,
          undefined,
          "person-paid",
        );
        await audit(db, a, op, o.id, data);
        return { ok: true, undo };
      }
    } else if (op === "cancel") {
      if (o.state === "cancelled")
        return {
          ok: true,
          reopen:
            !o.sponsorship &&
            ["unpaid", "pending"].includes(o.payment) &&
            !o.legacy &&
            o.channel === "web"
              ? { orderId: o.id, reference: o.reference }
              : null,
        };
      if (isPaid(o) && o.quote.total > o.refunded)
        throw new ShopError(
          "Paid orders need a complete refund before cancellation",
        );
      if (
        o.sponsorship?.acceptedAt &&
        isPaid(o) &&
        o.quote.lines.some(
          (line) => (o.returned[line.productId] || 0) < line.quantity,
        )
      )
        throw new ShopError(
          "Record the book return disposition before cancelling a paid sponsorship. Its return controls are locked after cancellation.",
          409,
        );
      const rs = await db.query(
        "SELECT * FROM shop.reservations WHERE order_id=$1 AND state='active' ORDER BY product_id COLLATE \"C\" FOR UPDATE",
        [o.id],
      );
      for (const r of rs.rows) {
        await db.query(
          "UPDATE shop.stock SET reserved=reserved-$2,version=version+1 WHERE product_id=$1",
          [r.product_id, r.quantity],
        );
        await db.query(
          "UPDATE shop.reservations SET state='released' WHERE order_id=$1 AND product_id=$2",
          [o.id, r.product_id],
        );
      }
      await db.query("UPDATE shop.orders SET state='cancelled' WHERE id=$1", [
        o.id,
      ]);
      if (o.sponsorship) {
        await db.query(
          "UPDATE shop.orders SET sponsorship=jsonb_set(sponsorship,'{status}','\"cancelled\"') WHERE id=$1",
          [o.id],
        );
        await emailIntent(db, o.id, "sponsorship-cancelled");
      }
      await audit(db, a, op, o.id, data);
      return {
        ok: true,
        reopen:
          !o.sponsorship &&
          ["unpaid", "pending"].includes(o.payment) &&
          !o.legacy &&
          o.channel === "web"
            ? { orderId: o.id, reference: o.reference }
            : null,
      };
    } else if (op === "refund") {
      // Cash payout evidence is calculated below; callers cannot supply it.
      delete data.cash;
      z.object({
        key: z.uuid(),
        amount: z.number().int().min(1).max(100_000_000),
        reason: z.string().trim().min(1).max(1000),
        cashCurrency: z.enum(["USD", "KHR"]).optional(),
      }).parse(data);
      integer(data.amount);
      const old = await db.query("SELECT * FROM shop.refunds WHERE id=$1", [
        data.key,
      ]);
      if (old.rowCount) {
        if (
          old.rows[0].order_id !== o.id ||
          old.rows[0].amount !== data.amount ||
          old.rows[0].reason !==
            `${data.reason}${data.externalReference ? " / " + data.externalReference : ""}` ||
          (old.rows[0].cash?.tenders[0]?.currency || "USD") !==
            (data.cashCurrency || "USD") ||
          (old.rows[0].cash && old.rows[0].cash.sessionId !== data.sessionId)
        )
          throw new ShopError("Refund key already used", 409);
        return old.rows[0];
      }
      if (!["confirmed", "partially-refunded"].includes(o.payment))
        throw new ShopError("Invalid refund");
      if (o.refunded + data.amount > o.quote.total)
        throw new ShopError("Refund exceeds remaining payment");
      if (["payway","stripe","paypal"].includes(o.method) && !String(data.externalReference || "").trim())
        throw new ShopError(
          "Perform bank refund in merchant portal and record its reference",
        );
      if (isExternalPayment(o) && !String(data.externalReference || "").trim())
        throw new ShopError(
          "Arrange the external refund first and record its reference. This does not pay cash from the shop.",
        );
      const refundTax =
        rounded(
          BigInt(o.quote.tax) * BigInt(o.refunded + data.amount),
          BigInt(o.quote.total),
        ) - Number((o as Order & { refunded_tax: number }).refunded_tax || 0);
      if (!["payway","stripe","paypal"].includes(o.method) && !isExternalPayment(o)) {
        const policy = await cashPolicy(db);
        const session = (
          await db.query(
            "SELECT id FROM shop.cash_sessions WHERE id=$1 AND closed_at IS NULL FOR UPDATE",
            [data.sessionId || null],
          )
        ).rows[0];
        if ((policy.tillManagementEnabled || data.sessionId) && !session)
          throw new ShopError("Cash refunds need an open cash session");
        const rate = policy.rate;
        const currency = data.cashCurrency || "USD";
        const scaled = BigInt(data.amount) * BigInt(rate);
        if (currency === "KHR" && scaled % 100n)
          throw new ShopError(
            "This refund cannot be paid exactly in KHR at the current rate. Use USD.",
          );
        const amount = currency === "USD" ? data.amount : Number(scaled / 100n);
        integer(amount);
        data.cash = {
          tenders: [{ currency, amount }],
          change: [],
          rate,
          version: `fx-${rate}-v1`,
          ...(data.sessionId ? { sessionId: data.sessionId } : {}),
        };
        if (session)
          await db.query(
            "INSERT INTO shop.cash_movements(id,session_id,currency,amount,reason,actor) VALUES($1,$2,$3,$4,$5,$6)",
            [
              data.key,
              data.sessionId,
              currency,
              -amount,
              `Refund ${o.reference}: ${data.reason}`,
              a.id,
            ],
          );
      }
      await db.query(
        "INSERT INTO shop.refunds(id,order_id,amount,method,reason,state,actor) VALUES($1,$2,$3,$4,$5,'recorded',$6)",
        [
          data.key,
          o.id,
          data.amount,
          o.method,
          `${data.reason}${data.externalReference ? " / " + data.externalReference : ""}`,
          a.id,
        ],
      );
      await db.query("UPDATE shop.refunds SET tax=$2 WHERE id=$1", [
        data.key,
        refundTax,
      ]);
      if (data.cash)
        await db.query("UPDATE shop.refunds SET cash=$2 WHERE id=$1", [
          data.key,
          JSON.stringify(data.cash),
        ]);
      await db.query(
        "UPDATE shop.orders SET refunded=refunded+$2,payment=$3,refunded_tax=refunded_tax+$4 WHERE id=$1",
        [
          o.id,
          data.amount,
          o.refunded + data.amount === o.quote.total
            ? "refunded"
            : "partially-refunded",
          refundTax,
        ],
      );
    } else if (op === "return") {
      z.object({
        key: z.uuid(),
        quantity: z.number().int().min(1).max(1000),
        restock: z.boolean(),
        reason: z.string().trim().min(1).max(1000),
      }).parse(data);
      const prior = (
        await db.query("SELECT * FROM shop.returns WHERE id=$1", [data.key])
      ).rows[0];
      if (prior) {
        if (
          prior.order_id !== o.id ||
          prior.product_id !== data.productId ||
          prior.quantity !== data.quantity ||
          prior.restock !== data.restock ||
          prior.reason !== data.reason
        )
          throw new ShopError("Return key already used", 409);
        return prior;
      }
      if (!isPaid(o))
        throw new ShopError("An unpaid order has no sold goods to return", 409);
      if (
        o.state === "cancelled" &&
        (
          await db.query(
            "SELECT 1 FROM shop.reservations WHERE order_id=$1 AND state!='consumed' LIMIT 1",
            [o.id],
          )
        ).rowCount
      )
        throw new ShopError(
          "This cancelled order has no consumed stock to return",
          409,
        );
      const qty = Number(data.quantity);
      const line = o.quote.lines.find((l) => l.productId === data.productId);
      if (
        !line ||
        !Number.isSafeInteger(qty) ||
        qty < 1 ||
        qty + (o.returned[data.productId] || 0) > line.quantity ||
        !data.reason
      )
        throw new ShopError("Invalid return quantity");
      const returned = {
        ...o.returned,
        [data.productId]: (o.returned[data.productId] || 0) + qty,
      };
      if (data.restock) {
        const products = await catalog(db);
        const q = { ...o.quote, lines: [{ ...line, quantity: qty }] };
        for (const [pid, { quantity }] of quantities(q, products))
          await move(
            db,
            pid,
            quantity,
            `return:${data.key}`,
            "return-restock",
            a,
          );
      }
      await db.query(
        "INSERT INTO shop.returns(id,order_id,product_id,quantity,restock,reason,actor) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          data.key,
          o.id,
          data.productId,
          qty,
          Boolean(data.restock),
          data.reason,
          a.id,
        ],
      );
      await recordSupportReturn(
        db,
        o.id,
        data.productId,
        o.returned[data.productId] || 0,
        qty,
        data.key,
        data.reason,
      );
      await db.query("UPDATE shop.orders SET returned=$2 WHERE id=$1", [
        o.id,
        JSON.stringify(returned),
      ]);
    } else if (op === "exception-resolve") {
      z.object({
        expectedException: z.string().min(1),
        reason: z.string().trim().min(1).max(2000),
      }).parse(data);
      if (o.exception !== data.expectedException)
        throw new ShopError(
          "This exception changed. Refresh and review before resolving it.",
          409,
        );
      const resume =
        o.state === "cancelled" &&
        o.payment === "confirmed" &&
        data.resumeFulfillment === true;
      if (resume) {
        // Consumption can skip already-consumed lines. Lock the full set before
        // consuming so the shortage check never acquires an earlier stock lock.
        await db.query(
          `SELECT product_id FROM shop.stock WHERE product_id=ANY($1::text[])
           ORDER BY product_id COLLATE "C" FOR UPDATE`,
          [quantities(o.quote, []).map(([id]) => id)],
        );
        await consume(db, { ...o, state: "placed" }, a);
      }
      for (const [pid] of quantities(o.quote, [])) {
        const s = (
          await db.query(
            "SELECT on_hand,reserved FROM shop.stock WHERE product_id=$1 FOR UPDATE",
            [pid],
          )
        ).rows[0];
        if (s && s.on_hand - s.reserved < 0)
          throw new ShopError(
            "Correct the stock shortage using Update stock in Catalog before resolving this exception.",
            409,
          );
      }
      if (
        o.state === "cancelled" &&
        o.payment !== "refunded" &&
        isPaid(o) &&
        !(o.payment === "confirmed" && data.resumeFulfillment === true)
      )
        throw new ShopError(
          "Refund this cancelled paid order, or explicitly reopen it for fulfillment before resolving the exception.",
          409,
        );
      await db.query(
        "UPDATE shop.orders SET exception=NULL,state=CASE WHEN $2 THEN 'placed' ELSE state END,sponsorship=CASE WHEN $2 AND sponsorship IS NOT NULL THEN jsonb_set(sponsorship,'{status}','\"accepted\"') ELSE sponsorship END WHERE id=$1",
        [o.id, resume],
      );
    } else throw new ShopError("Unknown operation", 404);
    await audit(db, a, op, o.id, data);
    return { ok: true };
  });
}
