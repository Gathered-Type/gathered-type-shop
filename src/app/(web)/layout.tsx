import { headers } from "next/headers";
import { enabledStorefrontLocales, getStorefrontLocale } from "@/server/storefront-localization";
import brand from "@/server/installation.json";
import "./style.css";
import { storefrontSettings } from "@/server/storefront";
import { NavigationProgress } from "@/components/navigation-progress";
import { SelectionProvider } from "@/components/selection";
import { AnalyticsTracker } from "@/components/analytics-tracker";
import { GoogleTag } from "@/components/google-tag";
import { socialMetadata } from "@/server/seo";
import { shopOrigins } from "@/server/storefront-urls";
export const dynamic = "force-dynamic";
import type { Metadata, Viewport } from "next";
export const metadata: Metadata = {
  ...socialMetadata("en"),
  metadataBase: new URL(shopOrigins().app),
  title: { default: brand.name.en, template: `%s · ${brand.name.en}` },
  description: brand.site.copy.description,
  robots:
    process.env.APP_ENV === "production" ? { index: true, follow: true } : { index: false, follow: false },
  referrer: "same-origin",
  icons: {
    icon: [
      { url: brand.favicon, sizes: "32x32", type: "image/png" },
      { url: brand.icon, sizes: "512x512", type: "image/png" },
    ],
    apple: brand.appleIcon,
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
  interactiveWidget: "resizes-content",
};
export default async function Layout({ children }: { children: React.ReactNode }) {
  const settings = await storefrontSettings();
  const code = (await headers()).get("x-shop-storefront-language") || "en";
  const translation = getStorefrontLocale(code);
  const lang = translation?.code || brand.site.documentLanguage || (code === "km" ? "km" : "en");
  const direction = translation?.direction || (brand.site.documentLanguage ? undefined : "ltr");
  return (
    <html lang={lang} dir={direction} data-scroll-behavior="smooth">
      <body>
        <SelectionProvider mode={settings.selectionMode} donationMode={settings.donationMode}>
          <NavigationProgress storefrontLocales={enabledStorefrontLocales().map(({ code }) => code)} />
          <AnalyticsTracker />
          <GoogleTag />
          <a href="#main" className="skip">
            {translation?.messages.skip || (lang === "km" ? brand.site.copy.skipKhmer : "Skip to content")}
          </a>
          {children}
        </SelectionProvider>
      </body>
    </html>
  );
}
