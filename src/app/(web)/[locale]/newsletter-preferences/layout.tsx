import type { ReactNode } from "react";
import { Header } from "@/components/header";
import { storefrontChannel } from "@/server/storefront-channel";
import { Footer } from "@/components/shop";
import "@/components/marketing.css";

export default async function PreferencesLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = storefrontChannel((await params).locale);
  return (
    <>
      <Header locale={locale} />
      <main id="main">{children}</main>
      <Footer locale={locale} />
    </>
  );
}
