import { expect, it } from "vitest";
import { product } from "./fixtures";
import {
  isOrderable,
  listedInShop,
  outOfStock,
  stockAlert,
} from "../../src/domain/catalog";
import {
  defaultStorefrontSettings,
  normalizeStorefrontSettings,
} from "../../src/domain/storefront";

it("hides unavailable physical books by default without removing eBooks or changing backorder policy", () => {
  const settings = defaultStorefrontSettings;
  for (const available of [-1, 0]) {
    const p = product({ available, backorder: true });
    expect(outOfStock(p)).toBe(true);
    expect(listedInShop(p, "en", settings)).toBe(false);
    expect(listedInShop(p, "km", { hideOutOfStock: false })).toBe(true);
    expect(isOrderable(p)).toBe(true);
    expect(listedInShop({ ...p, ebookOnly: true }, "km", settings)).toBe(true);
  }
  expect(listedInShop(product({ available: 1 }), "en", settings)).toBe(true);
  expect(
    listedInShop(product({ active: false, available: 1 }), "en", settings),
  ).toBe(false);
  expect(
    listedInShop(product({ visible: ["km"], available: 1 }), "en", settings),
  ).toBe(false);
});

it("uses shared available stock, derived bundle counts and explicit unmanaged availability", () => {
  expect(outOfStock(product({ managed: false }))).toBe(false);
  expect(
    outOfStock(product({ managed: false, stockStatus: "outofstock" })),
  ).toBe(true);
  expect(
    outOfStock(
      product({
        managed: false,
        components: [{ productId: "child", quantity: 2 }],
        available: 0,
      }),
    ),
  ).toBe(true);
  expect(
    stockAlert(
      product({
        components: [{ productId: "child", quantity: 2 }],
        available: 25,
      }),
      100,
    ),
  ).toBe("low");
  const p = product({
    managed: false,
    localePolicies: {
      km: {
        price: 0,
        posPrice: null,
        choices: [],
        posChoices: [],
        taxBps: 0,
        posTaxBps: 0,
        stockStatus: "outofstock",
      },
    },
  });
  expect(listedInShop(p, "en", defaultStorefrontSettings)).toBe(true);
  expect(listedInShop(p, "km", defaultStorefrontSettings)).toBe(false);
});

it("flags the inclusive threshold and keeps out-of-stock, digital, unmanaged and archived states distinct", () => {
  for (const available of [-5, 0])
    expect(stockAlert(product({ available }), 100)).toBe("out");
  for (const available of [1, 99, 100])
    expect(stockAlert(product({ available }), 100)).toBe("low");
  expect(stockAlert(product({ available: 101 }), 100)).toBeNull();
  expect(stockAlert(product({ available: 1 }), 0)).toBeNull();
  expect(
    stockAlert(product({ ebookOnly: true, available: 0 }), 100),
  ).toBeNull();
  expect(stockAlert(product({ managed: false, available: 1 }), 100)).toBeNull();
  expect(stockAlert(product({ active: false, available: 0 }), 100)).toBeNull();
});

it("fills old saved settings with enabled hiding, the 100-copy threshold and download signups", () => {
  expect(normalizeStorefrontSettings()).toEqual({
    donationMode: false,
    selectionMode: "favorites",
    hideOutOfStock: true,
    lowStockThreshold: 100,
    downloadSignup: true,
    khmerSearchEnabled: true,
  });
  expect(normalizeStorefrontSettings({ selectionMode: "cart" })).toEqual({
    ...defaultStorefrontSettings,
    selectionMode: "cart",
  });
  expect(
    normalizeStorefrontSettings({
      hideOutOfStock: false,
      lowStockThreshold: 0,
    }),
  ).toMatchObject({ hideOutOfStock: false, lowStockThreshold: 0 });
  expect(
    normalizeStorefrontSettings({ lowStockThreshold: -1 }).lowStockThreshold,
  ).toBe(100);
  expect(
    normalizeStorefrontSettings({ downloadSignup: false }).downloadSignup,
  ).toBe(false);
  expect(
    normalizeStorefrontSettings({ downloadSignup: "no" as never })
      .downloadSignup,
  ).toBe(true);
});
