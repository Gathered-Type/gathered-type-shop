import brand from "@/server/installation.json";
import { headers } from "next/headers";
import { analyticsSettings, ignoredAnalytics } from "@/server/analytics";
import { PublicGoogleTag } from "./public-google-tag";

export async function GoogleTag() {
  const id = process.env.GOOGLE_TAG_ID ?? brand.site.googleTagId;
  if (process.env.APP_ENV !== "production" || !id || !/^G-[A-Z0-9]+$/.test(id)) return null;
  try {
    const requestHeaders = await headers();
    const [settings, ignored] = await Promise.all([
      analyticsSettings(),
      ignoredAnalytics(requestHeaders),
    ]);
    if (!settings.enabled || ignored) return null;
    return <PublicGoogleTag id={id} />;
  } catch {
    // Optional analytics must not interrupt checkout or Staff during an outage.
    return null;
  }
}
