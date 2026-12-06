import { headers } from "next/headers";
import { catalog } from "@/server/commerce";
import { storefrontSettings } from "@/server/storefront";
import { listedInShop } from "@/domain/catalog";
import { collectionsFor } from "@/domain/discovery";
import { localeForHost, storefrontLink } from "@/server/storefront-urls";
import { featuredBooks } from "@/server/book-images";
import { titleOf, type Locale, type Product } from "@/domain/types";
import { MissingPage } from "@/components/missing-page";
// A missing page offers the newest books in that shop, the way the homepage does.
async function latest(products: Product[], locale: Locale) {
  return (await featuredBooks(products, locale)).slice(0, 4).map((book) => ({
    id: book.id,
    title: titleOf(book, locale),
    href: `/${locale}/product/${book.slug[locale] || book.slug.en}`,
    image: book.images[0],
    background: book.imageBackground,
    fit: book.imageFit,
  }));
}
export default async function NotFound() {
  const [all, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const h = await headers();
  const en = all.filter((p) => listedInShop(p, "en", settings)),
    km = all.filter((p) => listedInShop(p, "km", settings));
  return (
    <MissingPage
      flags={installation.site.flags}
      fallbackLocale={localeForHost(h.get("host"))}
      beta={process.env.APP_ENV !== "production"}
      menus={{
        en: {
          collections: collectionsFor(en, "en"),
          total: en.length,
          root: storefrontLink("en"),
          books: await latest(en, "en"),
        },
        km: {
          collections: collectionsFor(km, "km"),
          total: km.length,
          root: storefrontLink("km"),
          books: await latest(km, "km"),
        },
      }}
    />
  );
}
import installation from "@/server/installation.json";
