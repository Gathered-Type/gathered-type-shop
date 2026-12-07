import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import brand from "@/domain/brand.json";
import { isOrderable, listedInShop } from "@/domain/catalog";
import { donationText } from "@/domain/donation";
import {
  localizedBookPath,
  matchesTranslatedBook,
  translatedBook,
  type LanguageOption,
  type StorefrontLocale,
} from "@/domain/storefront-localization";
import { selectionPath } from "@/domain/storefront";
import type { Product } from "@/domain/types";
import { catalog, publicProduct } from "@/server/commerce";
import { enabledStorefrontLocales } from "@/server/storefront-localization";
import { shopOrigins, storefrontLink } from "@/server/storefront-urls";
import { storefrontSettings } from "@/server/storefront";
import { SelectionToggle } from "./selection-toggle";

function languages(product?: Product): LanguageOption[] {
  const existing = { km: "ខ្មែរ", en: "English" } as const;
  return [
    ...(["km", "en"] as const).map((code) => ({
      code,
      label: existing[code],
      href: storefrontLink(
        code,
        product?.visible.includes(code) && product.slug[code]
          ? `/product/${encodeURIComponent(product.slug[code])}`
          : "",
      ),
    })),
    ...enabledStorefrontLocales().map((pack) => ({
      code: pack.code,
      label: pack.label,
      href: (product && localizedBookPath(pack, product)) || `/${pack.code}`,
    })),
  ];
}

export async function LocalizedStorefront({
  locale,
  product,
  children,
}: {
  locale: StorefrontLocale;
  product?: Product;
  children: React.ReactNode;
}) {
  const { messages: m, code } = locale;
  const settings = await storefrontSettings();
  return (
    <div className="localized-shop" lang={code} dir={locale.direction}>
      {process.env.APP_ENV !== "production" ? (
        <div className="notice site-notice" data-ui="true">
          {m.beta}
        </div>
      ) : null}
      <header className="localized-shop-header">
        <Link href={`/${code}`} className="localized-shop-brand" aria-label={m.home}>
          <img src={brand.logo} width="140" height="78" alt={brand.name[locale.channel]} />
        </Link>
        <nav aria-label={m.languages}>
          {languages(product).map(({ code: target, label, href }) => (
            <a
              key={target}
              lang={target}
              hrefLang={target}
              href={href}
              aria-current={target === code ? "true" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        <Link href={selectionPath(code, settings.selectionMode)}>{m[settings.selectionMode].name}</Link>
      </header>
      <main id="main" className="localized-shop-main">
        {children}
      </main>
      <footer className="localized-shop-footer">
        <a href={`/${code}`}>{m.catalog}</a>
        <a href={`/${code}/orders`}>{locale.commerce.words.yourOrders}</a>
        {Object.entries(locale.pages).map(([slug, page]) => (
          <a key={slug} href={`/${code}/pages/${encodeURIComponent(slug)}`}>
            {page.title}
          </a>
        ))}
      </footer>
    </div>
  );
}

function price(product: Product, locale: StorefrontLocale, donationMode: boolean) {
  if (product.ebookOnly || product.price === 0) return locale.messages.free;
  const formatted = new Intl.NumberFormat(locale.code, { style: "currency", currency: brand.operations.accountingCurrency }).format(
    product.price / 100,
  );
  return donationMode ? `${donationText(locale.channel, locale)("perBook")} · ${formatted}` : formatted;
}

export async function LocalizedCatalog({ locale, query }: { locale: StorefrontLocale; query: string }) {
  const { code, messages: m, channel } = locale;
  const [books, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const collator = new Intl.Collator(code, { sensitivity: "base", numeric: true });
  const products = books
    .flatMap((book) => {
      const href = localizedBookPath(locale, book);
      if (!href || !listedInShop(book, channel, settings) || !matchesTranslatedBook(book, locale, query))
        return [];
      const title = translatedBook(book, locale).title;
      return [{ href, title, product: { ...book, ...book.localePolicies?.[channel] } }];
    })
    .sort((a, b) => collator.compare(a.title.text, b.title.text) || a.product.id.localeCompare(b.product.id));

  return (
    <LocalizedStorefront locale={locale}>
      <section className="localized-shop-intro">
        <h1>{m.headline}</h1>
        <p>{settings.donationMode ? donationText(channel, locale)("home") : m.intro}</p>
      </section>
      <form action={`/${code}`} role="search" className="localized-shop-search">
        <input
          type="search"
          name="q"
          defaultValue={query}
          aria-label={m.search}
          placeholder={m.search}
          maxLength={200}
        />
        <button className="button" type="submit">
          {m.searchButton}
        </button>
      </form>
      <h2>{m.catalog}</h2>
      {products.length ? (
        <ul className="localized-shop-grid">
          {products.map(({ href, title, product }) => (
            <li key={product.id}>
              <Link href={href}>
                {product.images[0] ? (
                  <img src={product.images[0]} width="240" height="240" alt="" loading="lazy" />
                ) : null}
                <bdi lang={title.lang}>{title.text}</bdi>
              </Link>
              <p>{price(product, locale, settings.donationMode)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p>{m.noResults}</p>
      )}
      {query ? <Link href={`/${code}`}>{m.all}</Link> : null}
    </LocalizedStorefront>
  );
}

async function productFor(locale: StorefrontLocale, slug: string) {
  return (await catalog()).find((product) => {
    const path = localizedBookPath(locale, product);
    return path === `/${locale.code}/product/${encodeURIComponent(slug)}`;
  });
}

export async function LocalizedProduct({ locale, slug }: { locale: StorefrontLocale; slug: string }) {
  const [found, settings] = await Promise.all([productFor(locale, slug), storefrontSettings()]);
  if (!found) notFound();
  const { code, channel, messages: m } = locale;
  const product = publicProduct({ ...found, ...found.localePolicies?.[channel] });
  const { title, description } = translatedBook(product, locale);
  const original = storefrontLink(channel, `/product/${encodeURIComponent(slug)}`);
  return (
    <LocalizedStorefront locale={locale} product={product}>
      <p>
        <Link href={`/${code}`}>{m.catalog}</Link>
      </p>
      <article className="localized-shop-product">
        {product.images.length ? (
          <div className="localized-shop-covers">
            {product.images.map((image) => (
              <img key={image} src={image} width="480" height="480" alt={title.text} lang={title.lang} />
            ))}
          </div>
        ) : null}
        <div>
          <h1 lang={title.lang} dir="auto">
            {title.text}
          </h1>
          {product.author ? <p dir="auto">{product.author}</p> : null}
          <p>{price(product, locale, settings.donationMode)}</p>
          {product.ebookOnly ? (
            <a href={original} hrefLang={channel}>
              {m.access}
            </a>
          ) : (
            <>
              <p>{isOrderable(product) ? m.available : m.unavailable}</p>
              <SelectionToggle
                product={product}
                locale={channel}
                showLabel
                localization={{
                  cart: m.cart,
                  favorites: m.favorites,
                  title: title.text,
                  storageError: m.storageError,
                }}
              />
            </>
          )}
          {description ? (
            <section>
              <h2>{m.details}</h2>
              <p lang={description.lang} dir="auto">
                {description.text}
              </p>
            </section>
          ) : null}
          {!product.ebookOnly ? (
            <p>
              <a href={original} hrefLang={channel}>
                {m.original}
              </a>
            </p>
          ) : null}
        </div>
      </article>
    </LocalizedStorefront>
  );
}

export function localizedMetadata(
  locale: StorefrontLocale,
  title: string,
  description: string,
  path = "",
): Metadata {
  return {
    title,
    description,
    alternates: { canonical: `${shopOrigins().app}/${locale.code}${path}` },
  };
}

export async function localizedProductMetadata(locale: StorefrontLocale, slug: string) {
  const product = await productFor(locale, slug);
  if (!product) notFound();
  const { title, description } = translatedBook(product, locale);
  return localizedMetadata(
    locale,
    title.text,
    description?.text || locale.messages.intro,
    `/product/${encodeURIComponent(slug)}`,
  );
}
