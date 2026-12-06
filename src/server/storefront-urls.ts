import brand from "@/server/installation.json";
import { getStorefrontLocale } from "./storefront-localization";
import type { Locale, Order } from "@/domain/types";
type Settings = Record<string, string | undefined>;
function origin(value: string, production: boolean) {
  const u = new URL(value);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    (production && u.protocol !== "https:") ||
    u.username ||
    u.password ||
    u.hostname.includes("*") ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw Error("Storefront URLs must be exact HTTP(S) origins, with HTTPS in production");
  return u.origin;
}
export function shopOrigins(env: Settings = process.env) {
  const production = env.APP_ENV === "production";
  const defaults = brand.site.productionOrigins;
  if (production && !env.APP_URL && !defaults.app)
    throw Error("Configure APP_URL for this shop in production");
  const app = origin(env.APP_URL || (production && defaults.app) || "http://localhost:3210", production);
  if (Boolean(env.SHOP_KM_URL) !== Boolean(env.SHOP_EN_URL))
    throw Error("Configure both SHOP_KM_URL and SHOP_EN_URL together");
  const km = origin(env.SHOP_KM_URL || (production && defaults.km) || app, production);
  const en = origin(env.SHOP_EN_URL || (production && defaults.en) || app, production);
  return { app, km, en };
}
export function allowedShopOrigins(env: Settings = process.env) {
  return [...new Set(Object.values(shopOrigins(env)))];
}
export function storefrontUrl(locale: Locale, path = "", env: Settings = process.env) {
  if (path && !path.startsWith("/")) throw Error("Storefront paths must begin with /");
  return `${shopOrigins(env)[locale]}/${locale}${path}`;
}
export function storefrontLink(locale: Locale, path = "", env: Settings = process.env) {
  const origins = shopOrigins(env);
  return origins.km === origins.en ? `/${locale}${path}` : storefrontUrl(locale, path, env);
}
export function localeForHost(host: string | null, env: Settings = process.env): Locale {
  const origins = shopOrigins(env);
  const normalized = (host || "").toLowerCase();
  if (origins.en !== origins.km && normalized === new URL(origins.en).host) return "en";
  if (origins.en !== origins.km && normalized === new URL(origins.km).host) return "km";
  if (brand.site.legacyEnglishHosts && normalized.startsWith("en.")) return "en";
  const configured = env.SHOP_STOREFRONT_DEFAULT || brand.site.defaultLocale;
  return configured === "km" ? "km" : "en";
}

export function storefrontOrderUrl(
  order: Pick<Order, "id" | "locale" | "display_locale">,
  token: string,
  env: Settings = process.env,
) {
  const display = order.display_locale && getStorefrontLocale(order.display_locale, env);
  const path = `/orders/${order.id}`;
  const url =
    display && display.channel === order.locale
      ? `${shopOrigins(env).app}/${display.code}${path}`
      : storefrontUrl(order.locale, path, env);
  return `${url}#${token}`;
}
