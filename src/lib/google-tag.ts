import { analyticsAllowed, publicAnalyticsPage } from "./analytics-client";

export const googleTagUrl = (id: string) =>
  `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
type GoogleWindow = Window & {
  dataLayer?: IArguments[];
  gtag?: (...args: unknown[]) => void;
  [key: `ga-disable-${string}`]: boolean | undefined;
};
const configured = new Set<string>();

/** The disable flag also stops an already-loaded tag after an opt-out/private navigation. */
export function updateGoogleTag(id: string, enabled: boolean, pathname: string) {
  const target = window as unknown as GoogleWindow;
  const allow =
    enabled && !!publicAnalyticsPage(pathname) && analyticsAllowed();
  target[`ga-disable-${id}`] = !allow;
  if (!allow) return false;
  if (!configured.has(id)) {
    target.dataLayer ||= [];
    target.gtag ||= function () {
      target.dataLayer!.push(arguments);
    };
    if (!configured.size) target.gtag("js", new Date());
    target.gtag("config", id, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    configured.add(id);
  }
  return true;
}
