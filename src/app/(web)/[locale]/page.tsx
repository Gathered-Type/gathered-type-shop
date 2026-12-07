import brand from "@/server/installation.json";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedCatalog, localizedMetadata } from "@/components/localized-storefront";
import { catalogSearchWords } from "@/domain/search";
import { localeForHost } from "@/server/storefront-urls";
import { storefrontSettings } from "@/server/storefront";
import { donationText } from "@/domain/donation";
import { listedInShop } from "@/domain/catalog";
import { selectionPath } from "@/domain/storefront";
import { featuredBooks } from "@/server/book-images";
import { headers } from "next/headers";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getPayload } from "payload";
import config from "@payload-config";
import { titleOf } from "@/domain/types";
import { catalogDiscovery } from "@/server/catalog-discovery";
import { localeUrl, socialMetadata } from "@/server/seo";
import { catalog, publicProduct } from "@/server/commerce";
import { language } from "@/components/i18n";
import { Newsletter, Footer } from "@/components/shop";
import { Hero } from "@/components/storefront-hero";
import { Catalog } from "@/components/catalog";
import { Header } from "@/components/header";
export const dynamic = "force-dynamic";
export default async function Home({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requested = (await params).locale;
  const translation = getStorefrontLocale(requested);
  if (translation) {
    const { q } = await searchParams;
    return <LocalizedCatalog locale={translation} query={typeof q === "string" ? q.slice(0, 200) : ""} />;
  }
  if (!["en", "km"].includes(requested)) {
    const legacyLocale = localeForHost((await headers()).get("host"));
    if (requested === "shop") permanentRedirect(`/${legacyLocale}`);
    if (["cart", "favorites"].includes(requested))
      redirect(selectionPath(legacyLocale, (await storefrontSettings()).selectionMode));
    if (requested === "checkout") {
      const query = await searchParams,
        id = query["wc-quick-buy-now"],
        qty = query.quantity;
      const q = new URLSearchParams();
      if (typeof id === "string" && /^\d+$/.test(id)) {
        q.set("wc-quick-buy-now", id);
        if (typeof qty === "string" && /^\d+$/.test(qty)) q.set("quantity", qty);
      }
      permanentRedirect(`/${legacyLocale}/checkout${q.size ? "?" + q : ""}`);
    }
    const payload = await getPayload({ config });
    const page = await payload.find({
      collection: "pages",
      where: {
        and: [{ slug: { equals: requested } }, { published: { equals: true } }],
      },
      overrideAccess: false,
      limit: 1,
    });
    if (page.totalDocs) permanentRedirect(`/${legacyLocale}/pages/${requested}`);
    notFound();
  }
  const locale = language(requested);
  const [all, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const products = all
    .filter((p) => listedInShop(p, locale, settings))
    .map((p) => publicProduct({ ...p, ...p.localePolicies?.[locale] }))
    .sort((a, b) => titleOf(a, locale).localeCompare(titleOf(b, locale), locale));
  const [featured, discovery] = await Promise.all([
    featuredBooks(products, locale),
    catalogDiscovery(products, locale),
  ]);
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main">
        <Hero products={featured} locale={locale} />
        <Catalog
          products={products}
          khmerSearchEnabled={settings.khmerSearchEnabled}
          khmerSearchWords={catalogSearchWords(products, settings.khmerSearchEnabled)}
          locale={locale}
          context="home"
          discovery={discovery}
        />
        <section className="ordering">
          <h2>{locale === "en" ? "Books, your way" : "សៀវភៅសម្រាប់អ្នក"}</h2>
          <div>
            <p>
              {settings.donationMode ? donationText(locale)("home") : locale === "en"
                ? brand.site.copy.welcome.en
                : "ជ្រើសរើសសៀវភៅ មកយកនៅការិយាល័យ ឬរៀបចំការដឹកជញ្ជូន។"}
            </p>
            <p>
              {locale === "en"
                ? brand.site.copy.checkout.en
                : "បង់ប្រាក់តាម ABA Pay / KHQR ឬដោយផ្ទាល់។ អ្នកអាចស្នើសុំការឧបត្ថម្ភសម្រាប់សៀវភៅខ្មែរមួយចំនួន។ សំណើទាំងអស់ត្រូវការការពិនិត្យ និងអនុម័ត។"}
            </p>
          </div>
        </section>
        <Newsletter locale={locale} />
      </main>
      <Footer locale={locale} />
    </div>
  );
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const code = (await params).locale;
  const translation = getStorefrontLocale(code);
  if (translation)
    return localizedMetadata(translation, translation.messages.headline, translation.messages.intro);
  const l = language(code);
  return {
    ...socialMetadata(l),
    alternates: {
      canonical: localeUrl(l),
      languages: { en: localeUrl("en"), km: localeUrl("km") },
    },
  };
}
