import { describe, it, expect } from "vitest";
import {
  parseMoney,
  cashSettlement,
  verifyCash,
  taxIncluded,
} from "../../src/domain/money";
import { quoteCart, shippingFee } from "../../src/domain/quote";
import { product } from "./fixtures";
describe("exact money, inclusive tax and shipping parity", () => {
  it("accepts exact USD/KHR and rejects fractional or scientific input", () => {
    expect(parseMoney("0.01")).toBe(1);
    expect(parseMoney("4200", "KHR")).toBe(4200);
    for (const x of ["-1", "1.001", "1e2", "NaN"])
      expect(() => parseMoney(x)).toThrow();
    expect(() => parseMoney("1.1", "KHR")).toThrow();
  });
  it("reconciles mixed tender and prevents unrepresentable change", () => {
    const c = cashSettlement(
      350,
      [
        { currency: "USD", amount: 300 },
        { currency: "KHR", amount: 4200 },
      ],
      4200,
    );
    expect(c.change).toEqual([{ currency: "USD", amount: 50 }]);
    verifyCash(350, c);
    expect(() =>
      cashSettlement(100, [{ currency: "KHR", amount: 4201 }], 4200, "USD"),
    ).toThrow("represented");
    expect(
      cashSettlement(100, [{ currency: "KHR", amount: 4201 }], 4200, "KHR")
        .change[0].amount,
    ).toBe(1);
    expect(() =>
      cashSettlement(101, [{ currency: "USD", amount: 100 }]),
    ).toThrow("less");
  });
  it("matches captured weight thresholds and exclusive shipping tax", () => {
    expect([0, 1000, 1001, 2000, 2001].map(shippingFee)).toEqual([
      500, 500, 600, 600, 700,
    ]);
    const q = quoteCart(
      [product()],
      [{ productId: "book", quantity: 1 }],
      "en",
      "delivery",
    );
    expect(q.shipping).toBe(550);
    expect(q.shippingTax).toBe(50);
    expect(q.total).toBe(900);
    expect(q.tax).toBe(82);
  });
  it("validates free/preset prices and channel overrides", () => {
    const p = product({ choices: [350, 150, 0], posPrice: 200, posTaxBps: 0 });
    expect(
      quoteCart(
        [p],
        [
          {
            productId: "book",
            quantity: 2,
            chosenPrice: 0,
            sponsorship: {
              reason: "I need help obtaining this book",
              soughtElsewhere: false,
            },
          },
        ],
        "km",
      ).total,
    ).toBe(0);
    expect(() =>
      quoteCart(
        [p],
        [{ productId: "book", quantity: 1, chosenPrice: 1 }],
        "en",
      ),
    ).toThrow("Explain your sponsorship");
    const pos = quoteCart(
      [product({ posPrice: 200, posTaxBps: 0 })],
      [{ productId: "book", quantity: 1 }],
      "en",
      "pickup",
      "pos",
    );
    expect(pos.total).toBe(200);
    expect(pos.tax).toBe(0);
  });
  it("allocates every discount cent deterministically", () => {
    const ps = [
      product({ id: "a", price: 101 }),
      product({ id: "b", price: 102 }),
      product({ id: "c", price: 103 }),
    ];
    const q = quoteCart(
      ps,
      ps.map((p) => ({ productId: p.id, quantity: 1 })),
      "en",
      "pickup",
      "web",
      { code: "TEST", type: "fixed", amount: 100, minimum: 0 },
    );
    expect(q.lines.reduce((n, l) => n + l.discount, 0)).toBe(100);
    expect(q.total).toBe(206);
    expect(q.tax).toBe(
      q.lines.reduce((n, l) => n + taxIncluded(l.gross - l.discount, 1000), 0),
    );
  });
  it("keeps locale pricing separate without another stock identity", () => {
    const p = product({
      localePolicies: {
        km: {
          price: 100,
          posPrice: null,
          choices: [],
          posChoices: [],
          taxBps: 0,
          posTaxBps: 0,
        },
      },
    });
    expect(quoteCart([p], [{ productId: p.id, quantity: 1 }], "km").total).toBe(
      100,
    );
    expect(quoteCart([p], [{ productId: p.id, quantity: 1 }], "en").total).toBe(
      350,
    );
  });
});
it("restricts per-book coupons and computes exact per-item discounts", () => {
  const a = product({ id: "a", price: 500 }),
    b = product({ id: "b", price: 100 }),
    c = product({ id: "c", price: 300 });
  const q = quoteCart(
    [a, b, c],
    [
      { productId: "a", quantity: 1 },
      { productId: "b", quantity: 2 },
      { productId: "c", quantity: 1 },
    ],
    "en",
    "pickup",
    "web",
    {
      code: "LEGACY",
      type: "perItem",
      amount: 100,
      minimum: 0,
      restricted: true,
      productIds: ["a", "b"],
    },
  );
  expect(q.lines.map((l) => l.discount)).toEqual([100, 200, 0]);
  expect(q.discount).toBe(300);
  expect(q.total).toBe(700);
});
it("does not tax delivery for a wholly exempt basket", () => {
  const q = quoteCart(
    [product({ taxBps: 0 })],
    [{ productId: "book", quantity: 1 }],
    "en",
    "delivery",
  );
  expect(q.shipping).toBe(500);
  expect(q.tax).toBe(0);
});
it("snapshots bundle component consumption for later returns", () => {
  const a = product({ id: "a" }),
    b = product({ id: "b" }),
    bundle = product({
      id: "bundle",
      managed: false,
      components: [
        { productId: "a", quantity: 2 },
        { productId: "b", quantity: 1 },
      ],
    });
  expect(
    quoteCart([a, b, bundle], [{ productId: "bundle", quantity: 1 }], "en")
      .lines[0].components,
  ).toEqual([
    { productId: "a", quantity: 2 },
    { productId: "b", quantity: 1 },
  ]);
  expect(() =>
    quoteCart(
      [
        product({
          id: "bundle",
          components: [{ productId: "bundle", quantity: 1 }],
        }),
      ],
      [{ productId: "bundle", quantity: 1 }],
      "en",
    ),
  ).toThrow("cycle");
});
it("blocks unmanaged out-of-stock web products without rejecting completed POS facts", () => {
  const p = product({ managed: false, stockStatus: "outofstock" }),
    items = [{ productId: p.id, quantity: 1 }];
  expect(() => quoteCart([p], items, "en")).toThrow("out of stock");
  expect(quoteCart([p], items, "en", "pickup", "pos").total).toBe(350);
  expect(
    quoteCart([{ ...p, stockStatus: "onbackorder" }], items, "en").total,
  ).toBe(350);
  const localized = product({
    managed: false,
    localePolicies: {
      km: {
        price: 350,
        posPrice: null,
        choices: [],
        posChoices: [],
        taxBps: 1000,
        posTaxBps: 0,
        stockStatus: "outofstock",
      },
    },
  });
  expect(() => quoteCart([localized], items, "km")).toThrow("out of stock");
  expect(quoteCart([localized], items, "en").total).toBe(350);
});
it("excludes virtual items from shipping weight and keeps offline POS v1 snapshots unchanged", () => {
  const virtual = product({ id: "digital", virtual: true, weightGrams: 9000 }),
    physical = product({ id: "paper", weightGrams: 500 });
  expect(
    quoteCart(
      [virtual],
      [{ productId: "digital", quantity: 1 }],
      "en",
      "delivery",
    ).shipping,
  ).toBe(0);
  const mixed = quoteCart(
    [virtual, physical],
    [
      { productId: "digital", quantity: 1 },
      { productId: "paper", quantity: 1 },
    ],
    "en",
    "delivery",
  );
  expect(mixed.shipping).toBe(550);
  expect(mixed.version).toBe("woo-inclusive-line-v2");
  const items = [{ productId: "digital", quantity: 1 }];
  expect(quoteCart([virtual], items, "en", "pickup", "pos")).toEqual(
    quoteCart([{ ...virtual, virtual: false }], items, "en", "pickup", "pos"),
  );
});

it("does not bypass an unavailable unmanaged item through a bundle", () => {
  const p = product({ managed: false, stockStatus: "outofstock" }),
    b = product({
      id: "bundle",
      components: [{ productId: "book", quantity: 1 }],
    });
  expect(() =>
    quoteCart([p, b], [{ productId: "bundle", quantity: 1 }], "en"),
  ).toThrow("Bundle component unavailable");
});
