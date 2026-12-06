import { getStorefrontLocale } from "@/server/storefront-localization";
import { LocalizedStorefront, localizedMetadata } from "@/components/localized-storefront";
import { storefrontChannel, storefrontSlug } from "@/server/storefront-channel";
import { getPayload } from "payload";
import config from "@payload-config";
import { notFound } from "next/navigation";
import { RichContent } from "@/components/content";
import type { ContentNode } from "@/domain/content";
import { Footer } from "@/components/shop";
import { Header } from "@/components/header";
import { cache } from "react";
import { socialMetadata } from "@/server/seo";
import type { Locale } from "@/domain/types";
export const dynamic = "force-dynamic";
const readPage = cache(async (locale: Locale, slug: string) => {
  const payload = await getPayload({ config });
  return (
    await payload.find({
      collection: "pages",
      locale,
      overrideAccess: false,
      where: {
        and: [{ slug: { equals: slug } }, { published: { equals: true } }],
      },
      limit: 1,
    })
  ).docs[0];
});
export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: l, slug: segment } = await params;
  const slug = storefrontSlug(segment);
  const translation = getStorefrontLocale(l);
  if (translation) {
    if (!Object.hasOwn(translation.pages, slug)) notFound();
    const page = translation.pages[slug];
    return localizedMetadata(
      translation,
      page.title,
      page.paragraphs[0] || "",
      `/pages/${encodeURIComponent(slug)}`,
    );
  }
  const locale = storefrontChannel(l);
  const page = await readPage(locale, slug);
  if (!page) notFound();
  return socialMetadata(locale, {
    title: page.title,
    description: page.body || undefined,
    path: `/pages/${encodeURIComponent(slug)}`,
  });
}
export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: l, slug: segment } = await params;
  const slug = storefrontSlug(segment);
  const translation = getStorefrontLocale(l);
  if (translation) {
    if (!Object.hasOwn(translation.pages, slug)) notFound();
    const page = translation.pages[slug];
    return (
      <LocalizedStorefront locale={translation}>
        <article className="prose">
          <h1>{page.title}</h1>
          {page.paragraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </article>
      </LocalizedStorefront>
    );
  }
  const locale = storefrontChannel(l);
  const page = await readPage(locale, slug);
  if (!page) notFound();
  return (
    <div lang={locale}>
      <Header locale={locale} beta={process.env.APP_ENV !== "production"} />
      <main id="main" className="prose">
        <h1>{page.title}</h1>
        <RichContent locale={locale} nodes={page.bodyContent as ContentNode[]} fallback={page.body} />
      </main>
      <Footer locale={locale} />
    </div>
  );
}
