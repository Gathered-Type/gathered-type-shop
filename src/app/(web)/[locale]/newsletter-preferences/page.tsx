import { NewsletterPreferences } from "@/components/newsletter-preferences";
import { storefrontChannel } from "@/server/storefront-channel";
export const metadata = {
  title: "Book-news email preferences",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = storefrontChannel((await params).locale);
  return <NewsletterPreferences locale={locale} />;
}
