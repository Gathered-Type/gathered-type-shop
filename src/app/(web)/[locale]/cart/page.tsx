import { storefrontSettings } from "@/server/storefront";
import { selectionPath } from "@/domain/storefront";
import { catalog, publicProduct } from "@/server/commerce";
import { storefrontChannel } from "@/server/storefront-channel";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedStorefront } from "@/components/localized-storefront";
import { Footer } from "@/components/shop";
import { Header } from "@/components/header";
import { Cart } from "@/components/cart";
export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const code = (await params).locale;
  const display = getStorefrontLocale(code);
  const locale = display?.channel || storefrontChannel(code);
  const [all, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const products = all
    .filter((p) => p.active && p.visible.includes(locale))
    .map((p) => publicProduct({ ...p, ...p.localePolicies?.[locale] }));
  if (display)
    return (
      <LocalizedStorefront locale={display}>
        <Cart products={products} locale={locale} display={display} />
      </LocalizedStorefront>
    );
  return (
    <div lang={locale}>
      <Header
        locale={locale}
        beta={process.env.APP_ENV !== "production"}
        alternate={selectionPath(locale === "en" ? "km" : "en", settings.selectionMode)}
      />
      <Cart products={products} locale={locale} />
      <Footer locale={locale} />
    </div>
  );
}
