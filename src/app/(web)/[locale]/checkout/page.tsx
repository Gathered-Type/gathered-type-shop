import brand from "@/server/installation.json";
import { catalog, publicProduct } from "@/server/commerce";
import { storefrontChannel } from "@/server/storefront-channel";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedStorefront } from "@/components/localized-storefront";
import { Footer } from "@/components/shop";
import { Header } from "@/components/header";
import { Checkout } from "@/components/checkout";
import { shopPickupContact } from "@/server/receipts";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const code = (await params).locale;
  const display = getStorefrontLocale(code);
  const locale = display?.channel || storefrontChannel(code);
  const [books, pickup] = await Promise.all([catalog(), shopPickupContact()]);
  const products = books.map((p) => publicProduct({ ...p, ...p.localePolicies?.[locale] }));
  const query = await searchParams,
    id = query["wc-quick-buy-now"];
  const legacySite = brand.site.legacySources[locale];
  const legacy =
    legacySite &&
    typeof id === "string" && /^\d+$/.test(id)
      ? books.find(
          (p) =>
            p.active &&
            p.visible.includes(locale) &&
            p.legacy?.some(
              (l) =>
                l.site === legacySite &&
                String(l.id) === id,
            ),
        )
      : undefined;
  const q = Number(query.quantity || 1),
    legacyItem = legacy
      ? {
          productId: legacy.id,
          quantity: Number.isSafeInteger(q) && q >= 1 && q <= 1000 ? q : 1,
        }
      : undefined;
  if (display)
    return (
      <LocalizedStorefront locale={display}>
        <div className="checkout-page">
          <Checkout
            products={products}
            locale={locale}
            display={display}
            legacyItem={legacyItem} pickup={pickup}
          />
        </div>
      </LocalizedStorefront>
    );
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main" className="checkout-page">
        <Checkout products={products} locale={locale} legacyItem={legacyItem} pickup={pickup} />
      </main>
      <Footer locale={locale} />
    </div>
  );
}
