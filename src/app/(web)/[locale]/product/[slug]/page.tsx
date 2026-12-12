import { additionalBookLanguage, bookLanguageName } from "@/domain/book-authoring";
import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedProduct, localizedProductMetadata } from "@/components/localized-storefront";
import { storefrontChannel, storefrontSlug } from "@/server/storefront-channel";
import { productMetadata, localeUrl } from "@/server/seo";
import { cookies } from "next/headers";
import { downloadCookie, hasDownloadAccess } from "@/server/download-signups";
import { notFound } from "next/navigation";
import { StorefrontLink as Link } from "@/components/navigation-progress";
import { catalog, publicProduct } from "@/server/commerce";
import { isNewBook, isOrderable, pageCount } from "@/domain/catalog";
import { RichContent } from "@/components/content";
import { titleOf } from "@/domain/types";
import { words } from "@/components/i18n";
import { Footer } from "@/components/shop";
import { ProductForm } from "@/components/product-form";
import { Header } from "@/components/header";
import { imageBackground } from "@/server/book-images";
import { categoriesFor } from "@/domain/categories";
import { categoryKey, categoryLabel } from "@/domain/discovery";
import { ArrowLeft, Tags } from "lucide-react";
import { BookGallery } from "@/components/book-gallery";
import { BookResources } from "@/components/book-resources";
import { installedBookResources } from "@/server/book-resources";
import { withoutResourceLinks } from "@/domain/book-resources";
import { serializeJsonLd } from "@/domain/structured-data";
import { storefrontSettings } from "@/server/storefront";
export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: l, slug } = await params;
  const translation = getStorefrontLocale(l);
  if (translation) return localizedProductMetadata(translation, storefrontSlug(slug));
  const locale = storefrontChannel(l);
  const p = (await catalog()).find(
    (p) =>
      p.active &&
      p.visible.includes(locale) &&
      decodeURIComponent(p.slug[locale] || "") === decodeURIComponent(slug),
  );
  if (!p) notFound();
  return productMetadata(p, locale);
}
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: l, slug } = await params;
  const translation = getStorefrontLocale(l);
  if (translation) return <LocalizedProduct locale={translation} slug={storefrontSlug(slug)} />;
  const locale = storefrontChannel(l);
  const all = await catalog();
  const found = all.find(
    (p) =>
      p.active &&
      p.visible.includes(locale) &&
      decodeURIComponent(p.slug[locale] || "") === decodeURIComponent(slug),
  );
  if (!found) notFound();
  const settings = await storefrontSettings();
  const downloadSignup =
    settings.downloadSignup &&
    !(await hasDownloadAccess((await cookies()).get(downloadCookie)?.value));
  const p = publicProduct(
    { ...found, ...found.localePolicies?.[locale] },
    !downloadSignup,
  );
  const other = locale === "en" ? "km" : "en";
  const originalLanguage = additionalBookLanguage(p.bookLanguage);
  const w = words[locale];
  const content = p.content?.[locale] || p.content?.[other];
  const backgrounds = await Promise.all(p.images.map(imageBackground));
  const categories = [
    ...new Map(categoriesFor(p, locale).map((category) => [categoryKey(category), category])).values(),
  ];
  return (
    <div lang={locale}>
      <Header
        locale={locale}
        product={p}
        beta={process.env.APP_ENV !== "production"}
        alternate={p.visible.includes(other) ? `/${other}/product/${p.slug[other]}` : `/${other}`}
      />
      <main id="main" className="product-page">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd({
              "@context": "https://schema.org",
              "@type": "Book",
              name: titleOf(p, locale),
              description: p.description[locale],
              image: p.images.map((url) => new URL(url, localeUrl(locale)).href),
              sku: p.sku,
              ...(p.pages ? { numberOfPages: p.pages } : {}),
              ...(p.ebookOnly
                ? {
                    bookFormat: "https://schema.org/EBook",
                    isAccessibleForFree: true,
                  }
                : {
                    offers: {
                      "@type": "Offer",
                      price: (p.price / 100).toFixed(2),
                      priceCurrency: "USD",
                      url: localeUrl(locale, `/product/${p.slug[locale]}`),
                      availability: isOrderable(p)
                        ? "https://schema.org/InStock"
                        : "https://schema.org/OutOfStock",
                    },
                  }),
            }),
          }}
        />
        <Link href={`/${locale}#books`} className="back-link">
          <ArrowLeft size={17} /> {w.back}
        </Link>
        <nav className="breadcrumbs" aria-label={locale === "en" ? "Breadcrumb" : "ទីតាំងទំព័រ"}>
          <Link href={`/${locale}`}>{locale === "en" ? "Home" : "ទំព័រដើម"}</Link>
          <span>/</span>
          <Link href={`/${locale}#books`}>{w.catalog}</Link>
          <span>/</span>
          <span aria-current="page">{titleOf(p, locale)}</span>
        </nav>
        <div className="product-grid">
          <div className="product-heading">
            <h1 lang={titleOf(p, locale) === p.originalTitle ? originalLanguage : undefined}>{titleOf(p, locale)}</h1>
            {p.author ? <p>{p.author}</p> : null}
            {p.bookLanguage ? (
              <p>
                {locale === "en" ? "Book language: " : "ភាសាសៀវភៅ៖ "}
                {originalLanguage
                  ? bookLanguageName(originalLanguage, locale)
                  : p.bookLanguage === "en"
                  ? locale === "en"
                    ? "English"
                    : "អង់គ្លេស"
                  : p.bookLanguage === "km"
                    ? locale === "en"
                      ? "Khmer"
                      : "ខ្មែរ"
                    : locale === "en"
                      ? "Khmer and English"
                      : "ខ្មែរ និងអង់គ្លេស"}
              </p>
            ) : null}
          </div>
          <BookGallery
            isNew={isNewBook(p, locale)}
            images={p.images}
            backgrounds={backgrounds}
            title={titleOf(p, locale)}
            locale={locale}
          />
          <div className="product-purchase">
            <ProductForm product={p} locale={locale} downloadSignup={downloadSignup} />
            {categories.length ? (
              <nav
                className="product-categories"
                aria-label={locale === "en" ? "Book categories" : "ប្រភេទសៀវភៅ"}
              >
                <span>
                  <Tags size={16} aria-hidden />
                  {locale === "en" ? "Categories" : "ប្រភេទ"}
                </span>
                <ul>
                  {categories.map((c) => (
                    <li key={c}>
                      <Link href={`/${locale}/category/${encodeURIComponent(categoryKey(c))}`}>
                        {categoryLabel(c, locale)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
          </div>
          <div className="product-detail">
            <h2>{w.details}</h2>
            <RichContent
              locale={locale}
              nodes={withoutResourceLinks(content)}
              fallback={content ? undefined : p.description[locale] || p.description.en || p.description.km}
            />
            {!p.ebookOnly ? (
              <BookResources
                resources={installedBookResources(p)}
                locale={locale}
                productId={p.id}
                signup={downloadSignup}
              />
            ) : null}
            {p.components.length ? (
              <p>
                {locale === "en" ? "This set contains" : "ឈុតនេះរួមមាន"}{" "}
                {p.components.reduce((n, c) => n + c.quantity, 0)} {w.found}.
              </p>
            ) : null}
            {p.components.length ? (
              <ul>
                {p.components.map((c) => {
                  const child = all.find((p) => p.id === c.productId);
                  return child?.active && child.visible.includes(locale) ? (
                    <li key={c.productId}>
                      {c.quantity} ×{" "}
                      <Link href={`/${locale}/product/${child.slug[locale]}`}>{titleOf(child, locale)}</Link>
                    </li>
                  ) : null;
                })}
              </ul>
            ) : null}
            {p.pages || (p.attributes && Object.values(p.attributes).some(Boolean)) ? (
              <dl className="book-specs">
                {p.pages ? (
                  <div>
                    <dt>{locale === "en" ? "Pages" : "ចំនួនទំព័រ"}</dt>
                    <dd>{pageCount(p.pages, locale)}</dd>
                  </div>
                ) : null}
                {Object.entries(p.attributes || {})
                  .filter(([, v]) => v)
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
              </dl>
            ) : null}
            <p className="muted">SKU {p.sku}</p>
          </div>
        </div>
      </main>
      <Footer locale={locale} />
    </div>
  );
}
