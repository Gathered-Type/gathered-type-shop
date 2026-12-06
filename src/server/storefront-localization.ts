import type { Order } from "@/domain/types";
import {
  canonicalStorefrontCode,
  type StorefrontLocale,
  type StorefrontTranslation,
} from "@/domain/storefront-localization";
import es from "@/storefront-locales/es";

const translations: Record<string, StorefrontTranslation> = { es };
type Settings = Record<string, string | undefined>;

export function enabledStorefrontLocales(env: Settings = process.env): StorefrontLocale[] {
  const codes = new Set(
    env.SHOP_STOREFRONT_LOCALES?.split(",")
      .map((code) => code.trim())
      .filter(Boolean),
  );
  return [...codes].map((code) => {
    if (canonicalStorefrontCode(code) !== code || !Object.hasOwn(translations, code))
      throw new Error(`No storefront translation is registered for "${code}"`);
    return { ...translations[code], code };
  });
}

export function getStorefrontLocale(code: string, env: Settings = process.env) {
  return enabledStorefrontLocales(env).find((locale) => locale.code === code);
}

export function defaultStorefrontLocale(env: Settings = process.env) {
  const code = env.SHOP_STOREFRONT_DEFAULT;
  if (!code || code === "en" || code === "km") return code || undefined;
  if (getStorefrontLocale(code, env)) return code;
  throw new Error(`SHOP_STOREFRONT_DEFAULT must name an enabled storefront locale ("${code}")`);
}

export function orderDocumentLocale(
  order: Pick<Order, "channel" | "locale" | "display_locale">,
  env: Settings = process.env,
) {
  if (order.channel !== "web" || !order.display_locale) return;
  const display = getStorefrontLocale(order.display_locale, env);
  if (display?.localizedDocuments && display.channel === order.locale) return display;
}
