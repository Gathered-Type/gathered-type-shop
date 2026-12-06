import type { MetadataRoute } from "next";
import { catalog } from "@/server/commerce";
import { localeUrl } from "@/server/seo";
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return (await catalog())
    .filter((p) => p.active)
    .flatMap((p) =>
      p.visible.map((l) => ({
        url: localeUrl(l, `/product/${p.slug[l]}`),
        alternates: {
          languages: Object.fromEntries(
            p.visible.map((lang) => [
              lang,
              localeUrl(lang, `/product/${p.slug[lang]}`),
            ]),
          ),
        },
      })),
    );
}
