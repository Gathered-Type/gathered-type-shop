import { storefrontChannel } from "@/server/storefront-channel";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedStorefront } from "@/components/localized-storefront";
import { Footer } from "@/components/shop";
import { Header } from "@/components/header";
import { YourOrders } from "@/components/your-orders";
export const metadata = { robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const code = (await params).locale;
  const display = getStorefrontLocale(code);
  const locale = display?.channel || storefrontChannel(code);
  if (display)
    return (
      <LocalizedStorefront locale={display}>
        <div className="your-orders-page">
          <YourOrders locale={locale} display={display} />
        </div>
      </LocalizedStorefront>
    );
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main" className="your-orders-page">
        <YourOrders locale={locale} />
      </main>
      <Footer locale={locale} />
    </div>
  );
}
