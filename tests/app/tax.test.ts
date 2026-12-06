import { expect, it } from "vitest";
import brand from "../../src/domain/brand.json" with { type: "json" };
import { product } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
import { percent, taxIncluded } from "../../src/domain/money";
import {
  describeTaxPolicy,
  formatTaxPercent,
  lineTotal,
  parseTaxPercent,
  taxLabel,
  taxModes,
  taxPolicyFrom,
  taxSummary,
  withShopTax,
} from "../../src/domain/tax";
import type { Quote } from "../../src/domain/types";

it("replaces every per-book rate with the shop rate without changing the stored book", () => {
  const stored = product({
    taxBps: 0,
    posTaxBps: 0,
    localePolicies: {
      km: {
        price: 350,
        posPrice: null,
        choices: [],
        posChoices: [],
        taxBps: 0,
        posTaxBps: 0,
      },
    },
  });
  const priced = withShopTax(stored, 1000);
  expect([priced.taxBps, priced.posTaxBps]).toEqual([1000, 1000]);
  expect(priced.localePolicies?.km).toMatchObject({
    taxBps: 1000,
    posTaxBps: 1000,
    price: 350,
  });
  expect(stored.taxBps).toBe(0);
  expect(stored.localePolicies?.km?.taxBps).toBe(0);
  expect(
    withShopTax(product({ localePolicies: undefined }), 1000).localePolicies,
  ).toBeUndefined();
});

it("keeps tax-inclusive prices and reports the shop rate as tax online, at POS and on delivery", () => {
  const book = withShopTax(
    product({ id: "b", price: 1100, taxBps: 0, posTaxBps: 0 }),
    1000,
  );
  for (const channel of ["web", "pos"] as const) {
    const q = quoteCart(
      [book],
      [{ productId: "b", quantity: 2 }],
      "en",
      "pickup",
      channel,
    );
    expect(q.total).toBe(2200);
    expect(q.tax).toBe(taxIncluded(2200, 1000));
  }
  const delivered = quoteCart(
    [book],
    [{ productId: "b", quantity: 1 }],
    "en",
    "delivery",
  );
  // Delivery is added before tax, as in WooCommerce: its tax uses the shop rate.
  expect(delivered.shippingTax).toBe(
    Math.round((delivered.shipping - delivered.shippingTax) * 0.1),
  );
});

it("reads percentages exactly and uses the configured fallback", () => {
  const samplePolicy = { mode: "included", rateBps: 1000 } as const;
  for (const [text, bps] of [
    ["10", 1000],
    ["7.5", 750],
    ["7.25", 725],
    ["0", 0],
    ["100", 10000],
    [" 10 ", 1000],
  ] as const)
    expect(parseTaxPercent(text)).toBe(bps);
  for (const text of ["", "abc", "-1", "100.01", "7.255", "10%", "1e1", "1000"])
    expect(parseTaxPercent(text)).toBeNull();
  expect(formatTaxPercent(750)).toBe("7.5%");
  expect(taxPolicyFrom(undefined)).toMatchObject(brand.operations.tax);
  expect(taxPolicyFrom(undefined, samplePolicy)).toEqual({
    ...samplePolicy,
    version: "tax-included-1000-v2",
  });
  expect(taxPolicyFrom({ rateBps: 750 }).rateBps).toBe(750);
  for (const rateBps of [-1, 10001, 7.5, "750"])
    expect(taxPolicyFrom({ rateBps }, samplePolicy).rateBps).toBe(1000);
  // A setting saved before tax modes existed means prices include tax.
  expect(taxPolicyFrom({ rateBps: 750 }).mode).toBe("included");
  expect(taxPolicyFrom({ mode: "added", rateBps: 750 })).toEqual({
    mode: "added",
    rateBps: 750,
    version: "tax-added-750-v2",
  });
  for (const mode of ["", "exclusive", null, 1, "ADDED"])
    expect(taxPolicyFrom({ mode, rateBps: 750 }).mode).toBe("included");
});

const book = (overrides = {}) =>
  product({ id: "b", sku: "B", price: 1100, ...overrides });
const quote = (
  products: ReturnType<typeof product>[],
  method: "pickup" | "delivery" = "pickup",
  channel: "web" | "pos" = "web",
  coupon?: Parameters<typeof quoteCart>[5],
) =>
  quoteCart(
    products,
    products.map((p, i) => ({ productId: p.id, quantity: i + 1 })),
    "en",
    method,
    channel,
    coupon,
  );
// Every receipt and report relies on these two identities in every mode.
function expectBalanced(q: Quote) {
  expect(q.total).toBe(
    q.lines.reduce((n, l) => n + lineTotal(q, l), 0) + q.shipping,
  );
  expect(q.tax).toBe(q.lines.reduce((n, l) => n + l.tax, 0) + q.shippingTax);
  const s = taxSummary(q);
  expect(s.beforeTax + s.tax).toBe(q.total);
  expect(s.books + s.delivery + (s.mode === "added" ? s.tax : 0)).toBe(q.total);
}

it("leaves quotes with tax included exactly as before, so queued POS sales still verify", () => {
  const b = book();
  const before = quote([withShopTax(b, 1000)], "delivery");
  const included = quote([withShopTax(b, 1000, "included")], "delivery");
  expect(included).toEqual(before);
  expect(JSON.stringify(included)).toBe(JSON.stringify(before));
  expect(included).not.toHaveProperty("taxMode");
  expect(included).not.toHaveProperty("taxRateBps");
  expect(withShopTax(b, 1000, "included")).not.toHaveProperty("taxMode");
  expect(included).toMatchObject({
    subtotal: 1100,
    shipping: 550,
    shippingTax: 50,
    tax: 100 + 50,
    total: 1650,
    version: "woo-inclusive-line-v2",
  });
  expect(
    quote([withShopTax(b, 1000, "included")], "pickup", "pos").version,
  ).toBe("woo-inclusive-line-v1");
  // A stored or client-sent mode never survives into a priced book.
  expect(
    withShopTax(book({ taxMode: "added" }), 1000, "included"),
  ).not.toHaveProperty("taxMode");
});

it("adds tax on top of book prices and delivery when the shop adds tax", () => {
  const b = withShopTax(book(), 1000, "added");
  expect(b.taxMode).toBe("added");
  for (const channel of ["web", "pos"] as const) {
    const q = quote([b], "pickup", channel);
    expect(q).toMatchObject({
      subtotal: 1100,
      tax: 110,
      total: 1210,
      taxMode: "added",
      taxRateBps: 1000,
      version: "tax-added-line-v1",
    });
    expect(q.lines[0]).toMatchObject({ gross: 1100, discount: 0, tax: 110 });
    expectBalanced(q);
  }
  const delivered = quote([b], "delivery");
  // $11.00 book + $5.00 delivery, each with 10% added.
  expect(delivered).toMatchObject({
    shipping: 550,
    shippingTax: 50,
    tax: 160,
    total: 1100 + 110 + 550,
  });
  expect(taxSummary(delivered)).toMatchObject({
    books: 1100,
    delivery: 500,
    tax: 160,
    beforeTax: 1600,
    total: 1760,
  });
  expectBalanced(delivered);
});

it("rounds added tax per line, after discounts, half up", () => {
  const a = withShopTax(book({ id: "a", sku: "A", price: 333 }), 750, "added");
  const c = withShopTax(book({ id: "c", sku: "C", price: 999 }), 750, "added");
  const q = quote([a, c], "delivery", "web", {
    code: "TEN",
    type: "percent",
    amount: 1000,
    minimum: 0,
  });
  for (const l of q.lines)
    expect(l.tax).toBe(percent(l.gross - l.discount, 750));
  // 333 × 7.5% = 24.975 → 25: tax rounds on each line, never on the order.
  expect(quote([a], "pickup", "web").lines[0].tax).toBe(25);
  expect(q.discount).toBe(percent(333 + 999 * 2, 1000));
  expectBalanced(q);
});

it("charges and reports no tax at all when the shop has no tax", () => {
  const b = withShopTax(book(), 1000, "none");
  for (const channel of ["web", "pos"] as const)
    for (const method of ["pickup", "delivery"] as const) {
      const q = quote([b], method, channel);
      expect(q).toMatchObject({
        tax: 0,
        shippingTax: 0,
        taxMode: "none",
        version: "tax-none-v1",
      });
      expect(q).not.toHaveProperty("taxRateBps");
      expect(q.lines[0].tax).toBe(0);
      expect(q.total).toBe(1100 + (method === "delivery" ? 500 : 0));
      expectBalanced(q);
    }
});

it("refuses a cart priced from two different tax settings", () => {
  expect(() =>
    quote([
      withShopTax(book({ id: "a", sku: "A" }), 1000, "included"),
      withShopTax(book({ id: "c", sku: "C" }), 1000, "added"),
    ]),
  ).toThrow("The shop's tax setting changed. Refresh and try again.");
});

it("labels receipts and staff screens for each way of handling tax", () => {
  const [included, added, none] = taxModes.map((mode) =>
    quote([withShopTax(book(), 750, mode)]),
  );
  expect(taxLabel(included)).toEqual({
    en: "Tax included",
    km: "រួមបញ្ចូលពន្ធ",
  });
  expect(taxLabel(added)).toEqual({ en: "Tax (7.5%)", km: "ពន្ធ (7.5%)" });
  expect(taxLabel(none)).toBeNull();
  expect(describeTaxPolicy({ mode: "included", rateBps: 1000 })).toBe(
    "Prices include 10% tax",
  );
  expect(describeTaxPolicy({ mode: "added", rateBps: 1000 })).toBe(
    "10% tax is added to prices",
  );
  expect(describeTaxPolicy({ mode: "none", rateBps: 1000 })).toBe(
    "No tax is charged",
  );
});
