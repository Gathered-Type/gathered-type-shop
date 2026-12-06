import brand from "@/server/installation.json";
import type { Locale, Product } from "@/domain/types";
import type { Metadata } from "next";
import { titleOf } from "@/domain/types";
import { words } from "@/components/i18n";
import { contentText, withoutResourceLinks } from "@/domain/book-resources";
export { storefrontUrl as localeUrl } from "./storefront-urls";
import { storefrontUrl as localeUrl } from "./storefront-urls";
export function metaDescription(text: string | undefined, fallback: string) {
  const clean = (text || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean || fallback);
  return chars.length > 180
    ? chars.slice(0, 177).join("") + "…"
    : chars.join("");
}
export function socialMetadata(
  locale: Locale,
  options: {
    title?: string;
    description?: string;
    path?: string;
    cover?: string;
  } = {},
): Metadata {
  const title = options.title || words[locale].headline;
  const description = metaDescription(options.description, words[locale].intro);
  const url = localeUrl(locale, options.path || "");
  const siteName = brand.site.seoName || brand.name[locale];
  const image = {
    url: new URL(options.cover || brand.social[locale], url).href,
    alt: options.cover ? title : `${siteName} · ${words[locale].headline}`,
    ...(!options.cover ? { width: 1200, height: 630, type: "image/png" } : {}),
  };
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName,
      title: `${title} · ${siteName}`,
      description,
      url,
      locale: locale === "km" ? "km_KH" : "en_US",
      alternateLocale: [locale === "km" ? "en_US" : "km_KH"],
      images: [image],
    },
    twitter: {
      // The square book photo stays whole in a summary card.
      card: options.cover ? "summary" : "summary_large_image",
      title: `${title} · ${siteName}`,
      description,
      images: [image],
    },
  };
}
export function productMetadata(p: Product, locale: Locale): Metadata {
  const other = locale === "en" ? "km" : "en";
  const body = withoutResourceLinks(p.content?.[locale] || p.content?.[other]);
  const description = metaDescription(
    p.description[locale] ||
      p.description[other] ||
      body?.map(contentText).join(" "),
    `${titleOf(p, locale)}${p.author ? ` · ${p.author}` : ""}. ${p.ebookOnly ? words[locale].ebookHelp : words[locale].intro}`,
  );
  return {
    ...socialMetadata(locale, {
      title: titleOf(p, locale),
      description,
      path: `/product/${encodeURIComponent(p.slug[locale] || "")}`,
      cover: p.images[0],
    }),
    alternates: alternates(p, locale),
  };
}
export function alternates(p: Product, locale: Locale) {
  const languages = Object.fromEntries(
    p.visible.map((l) => [l, localeUrl(l, `/product/${p.slug[l]}`)]),
  );
  return {
    canonical: localeUrl(locale, `/product/${p.slug[locale]}`),
    languages,
  };
}
