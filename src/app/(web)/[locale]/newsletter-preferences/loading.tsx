"use client";

import { useParams } from "next/navigation";
import { LoadingRegion } from "@/components/ui/loading";

import {
  NewsletterPreferencesHeading,
  NewsletterPreferencesSkeleton,
} from "@/components/newsletter-preferences-loading";

export default function LoadingPreferences() {
  const params = useParams<{ locale: string }>();
  const locale = params.locale === "km" ? "km" : "en";
  return (
    <section className="prose newsletter-preferences">
      <NewsletterPreferencesHeading locale={locale} />
      <LoadingRegion
        label={locale === "km" ? "កំពុងផ្ទុក…" : "Loading your preferences…"}
        indicator={<NewsletterPreferencesSkeleton locale={locale} />}
      />
    </section>
  );
}
