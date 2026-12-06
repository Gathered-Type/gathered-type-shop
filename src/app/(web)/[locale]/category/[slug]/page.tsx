import { catalogSearchWords } from "@/domain/search";
import { storefrontChannel } from "@/server/storefront-channel";
import { Footer } from "@/components/shop";
import { Catalog } from "@/components/catalog";
import { Header } from "@/components/header";
import { catalog, publicProduct } from "@/server/commerce";
import { categoryLabel } from "@/domain/discovery";
import { catalogDiscovery } from "@/server/catalog-discovery";
import { socialMetadata } from "@/server/seo";
import { listedInShop } from "@/domain/catalog";
import { storefrontSettings } from "@/server/storefront";
export const dynamic = "force-dynamic";
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: l, slug } = await params;
  const locale = storefrontChannel(l);
  const title = categoryLabel(decodeURIComponent(slug), locale);
  return socialMetadata(locale, {
    title,
    path: `/category/${encodeURIComponent(slug)}`,
  });
}
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: l } = await params;
  const locale = storefrontChannel(l);
  const [all, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const products = all
    .filter((p) => listedInShop(p, locale, settings))
    .map((p) => publicProduct({ ...p, ...p.localePolicies?.[locale] }));
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main">
        <Catalog
          products={products}
          khmerSearchEnabled={settings.khmerSearchEnabled}
          khmerSearchWords={catalogSearchWords(
            products,
            settings.khmerSearchEnabled,
          )}
          locale={locale}
          discovery={await catalogDiscovery(products, locale)}
        />
      </main>
      <Footer locale={locale} />
    </div>
  );
}
