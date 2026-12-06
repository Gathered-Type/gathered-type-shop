import installation from "@/server/installation.json";
import { localizedBookPath } from "@/domain/storefront-localization";
import { enabledStorefrontLocales } from "@/server/storefront-localization";
import { shopOrigins } from "@/server/storefront-urls";
import { storefrontLink } from "@/server/storefront-urls";
import { catalog } from "@/server/commerce";
import { storefrontSettings } from "@/server/storefront";
import { listedInShop } from "@/domain/catalog";
import { collectionsFor } from "@/domain/discovery";
import { Header as ShopHeader } from "./storefront-header";
import type { Locale, Product } from "@/domain/types";
export async function Header(props: {
  locale: Locale;
  beta?: boolean;
  alternate?: string;
  product?: Product;
}) {
  const [all, settings] = await Promise.all([catalog(), storefrontSettings()]);
  const origins = shopOrigins();
  const products = all.filter((p) => listedInShop(p, props.locale, settings));
  const collections = collectionsFor(products, props.locale);
  const other = props.locale === "en" ? "km" : "en";
  const alternate = props.alternate || `/${other}`;
  const prefix = `/${other}`;
  const path =
    alternate === prefix ? "" : alternate.startsWith(prefix + "/") ? alternate.slice(prefix.length) : "";
  return (
    <ShopHeader
      {...props}
      alternate={storefrontLink(other, path)}
      alternateRoot={storefrontLink(other)}
      alternateFlag={installation.site.flags[other]}
      alternateCategories={collectionsFor(
        all.filter((p) => listedInShop(p, other, settings)),
        other,
      ).map((collection) => collection.key)}
      additionalLanguages={enabledStorefrontLocales().map((locale) => ({
        code: locale.code,
        label: locale.label,
        href:
          (origins[props.locale] === origins.app ? "" : origins.app) +
          ((props.product && localizedBookPath(locale, props.product)) || `/${locale.code}`),
      }))}
      collections={collections}
      total={products.length}
    />
  );
}
