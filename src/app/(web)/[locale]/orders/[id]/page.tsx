import { storefrontChannel } from "@/server/storefront-channel";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedStorefront } from "@/components/localized-storefront";
import { Footer } from "@/components/shop";
import { Header } from "@/components/header";
import { OrderStatus } from "@/components/checkout";
import { shopPickupContact } from "@/server/receipts";
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const p = await params;
  const display = getStorefrontLocale(p.locale);
  const locale = display?.channel || storefrontChannel(p.locale);
  const pickup = await shopPickupContact();
  if (display)
    return (
      <LocalizedStorefront locale={display}>
        <OrderStatus id={p.id} locale={locale} display={display} pickup={pickup} />
      </LocalizedStorefront>
    );
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main">
        <OrderStatus id={p.id} locale={locale} pickup={pickup} />
      </main>
      <Footer locale={locale} />
    </div>
  );
}
