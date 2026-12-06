import { AnalyticsPreferences } from "@/components/analytics-preferences";
import { Header } from "@/components/header";
import { Footer } from "@/components/shop";
import { storefrontChannel } from "@/server/storefront-channel";
export const metadata = {
  title: "Analytics preferences",
  robots: { index: false, follow: false },
};
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = storefrontChannel((await params).locale);
  return (
    <>
      <Header locale={locale} />
      <main id="main">
        <AnalyticsPreferences locale={locale} />
      </main>
      <Footer locale={locale} />
    </>
  );
}
