import brand from "../../src/server/installation.json";
import { expect, it, afterEach } from "vitest";
import {
  allowedShopOrigins,
  localeForHost,
  shopOrigins,
  storefrontLink,
  storefrontUrl,
} from "../../src/server/storefront-urls";
import { sameOrigin } from "../../src/server/auth";
const previous = { ...process.env };
afterEach(() => {
  for (const k of ["APP_ENV", "APP_URL", "SHOP_KM_URL", "SHOP_EN_URL"]) {
    if (previous[k] === undefined) delete process.env[k];
    else process.env[k] = previous[k];
  }
});
it("keeps one-host local previews relative without pointing at live storefronts", () => {
  const local = { APP_ENV: "local", APP_URL: "http://localhost:3210" };
  expect(storefrontLink("en", "/product/book", local)).toBe("/en/product/book");
  expect(storefrontUrl("km", "/orders/id#token", local)).toBe(
    "http://localhost:3210/km/orders/id#token",
  );
  expect(allowedShopOrigins(local)).toEqual(["http://localhost:3210"]);
});
it("keeps the main domain Khmer and en subdomain English, including translated product and protected order URLs", () => {
  const prod = { APP_ENV: "production", APP_URL: "https://shop.example.test", SHOP_KM_URL: "https://shop.example.test", SHOP_EN_URL: "https://en.shop.example.test" };
  expect(localeForHost("shop.example.test", prod)).toBe("km");
  expect(localeForHost("EN.SHOP.EXAMPLE.TEST", prod)).toBe("en");
  expect(storefrontLink("en", "/product/translated-book", prod)).toBe(
    "https://en.shop.example.test/en/product/translated-book",
  );
  expect(storefrontUrl("km", "/orders/id#private-token", prod)).toBe(
    "https://shop.example.test/km/orders/id#private-token",
  );
  expect(allowedShopOrigins(prod)).toEqual([
    "https://shop.example.test",
    "https://en.shop.example.test",
  ]);
});
it("supports an isolated two-host beta without using production URLs", () => {
  const beta = {
    APP_ENV: "beta",
    APP_URL: "https://km.beta.test",
    SHOP_KM_URL: "https://km.beta.test",
    SHOP_EN_URL: "https://english.beta.test",
  };
  expect(localeForHost("english.beta.test", beta)).toBe("en");
  expect(storefrontUrl("en", "/orders/id", beta)).toBe(
    "https://english.beta.test/en/orders/id",
  );
  expect(allowedShopOrigins(beta)).toEqual([
    "https://km.beta.test",
    "https://english.beta.test",
  ]);
});
it("rejects partial, credential-bearing, wildcard, path and non-HTTPS production origin configuration", () => {
  for (const url of [
    "https://user:pass@shop.test",
    "https://*.shop.test",
    "https://shop.test/path",
    "https://shop.test/?q=x",
    "http://shop.test",
  ]) {
    expect(() =>
      shopOrigins({ APP_ENV: "production", APP_URL: url }),
    ).toThrow();
  }
  expect(() => shopOrigins({ SHOP_KM_URL: "https://km.beta.test" })).toThrow(
    "both",
  );
});
it("accepts checkout origins for both configured shops and rejects lookalikes, foreign schemes and other hosts", () => {
  Object.assign(process.env, {
    APP_ENV: "production",
    APP_URL: "https://shop.example.test",
    SHOP_KM_URL: "https://shop.example.test",
    SHOP_EN_URL: "https://en.shop.example.test",
  });
  for (const origin of [
    "https://shop.example.test",
    "https://en.shop.example.test",
  ])
    expect(() =>
      sameOrigin(
        new Request(origin + "/shop-api/orders", {
          headers: { Origin: origin },
        }),
      ),
    ).not.toThrow();
  for (const origin of [
    "https://en.shop.example.test.evil.test",
    "https://evil.test",
    "http://en.shop.example.test",
    "null",
  ])
    expect(() =>
      sameOrigin(
        new Request("https://shop.example.test/shop-api/orders", {
          headers: { Origin: origin },
        }),
      ),
    ).toThrow("Origin not allowed");
});
it("uses the installation origins or the configured production app", () => {
  const app = "https://books.example.test";
  expect(shopOrigins({ APP_ENV: "production", APP_URL: app })).toEqual({
    app,
    en: brand.site.productionOrigins.en || app,
    km: brand.site.productionOrigins.km || app,
  });
});
