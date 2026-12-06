import testBrand from "../../src/server/installation.json" with { type: "json" };

export { testBrand };

export const browserOrigin = (
  process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3210"
).replace(/\/$/, "");
export const mailpitOrigin = (
  process.env.PLAYWRIGHT_MAILPIT_URL || "http://127.0.0.1:18025"
).replace(/\/$/, "");

const namespace = testBrand.site.namespace;
export const cartKey = `${namespace}-cart-v1`;
export const orderKey = `${namespace}-order-key`;
export const orderHistoryKey = `${namespace}-orders-v1`;
export const payNowKey = `${namespace}-pay-now`;
export const analyticsOptOutKey = `${namespace}-analytics-opt-out-v1`;
export const bookShareStoragePrefix = `${namespace}-book-share`;
export const posDatabase = `${namespace}-pos`;
export const posWorkspaceKey = `${posDatabase}-workspace`;
export const posCachePrefix = `${posDatabase}-`;

export function shopImageAlt(locale: string) {
  return testBrand.site.seoName || testBrand.name[locale === "km" ? "km" : "en"];
}
