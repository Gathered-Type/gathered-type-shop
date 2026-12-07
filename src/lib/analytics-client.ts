import brand from "@/domain/brand.json" with { type: "json" };
import type { AnalyticsEvent } from "@/domain/analytics";
const SESSION = `${brand.site.namespace}-analytics-visit-v1`,
  QUEUE = `${brand.site.namespace}-analytics-queue-v1`;
export const ANALYTICS_OPT_OUT = `${brand.site.namespace}-analytics-opt-out-v1`;
const TAB_OPT_OUT = `${brand.site.namespace}-analytics-tab-opt-out-v1`;
let sending = false;
let optedOutInMemory = false;
let timer: ReturnType<typeof setTimeout> | undefined;
export function analyticsAllowed() {
  if (typeof window === "undefined") return false;
  if (optedOutInMemory) return false;
  try {
    return (
      navigator.doNotTrack !== "1" &&
      !(navigator as Navigator & { globalPrivacyControl?: boolean })
        .globalPrivacyControl &&
      localStorage.getItem(ANALYTICS_OPT_OUT) !== "true" &&
      sessionStorage.getItem(TAB_OPT_OUT) !== "true"
    );
  } catch {
    return false;
  }
}
export function publicAnalyticsPage(
  pathname: string,
): { locale: "en" | "km"; page: AnalyticsEvent["page"] } | null {
  const match = /^\/(en|km)(?:\/(.*))?$/.exec(pathname);
  if (!match) return null;
  const rest = match[2] || "";
  const page = !rest
    ? "home"
    : /^product\/[^/]+$/.test(rest)
      ? "product"
      : /^category\/.+/.test(rest)
        ? "category"
        : /^(favorites|cart)$/.test(rest)
          ? "selection"
          : rest === "checkout"
            ? "checkout"
            : /^pages\/[^/]+$/.test(rest)
              ? "content"
              : null;
  return page ? { locale: match[1] as "en" | "km", page } : null;
}
function source(): AnalyticsEvent["source"] {
  try {
    if (!document.referrer) return "direct";
    const host = new URL(document.referrer).hostname;
    const crossStore = brand.site.storefrontHosts.some((hostname) => hostname === host);
    if (host === location.hostname || crossStore)
      return "internal";
    if (
      /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com|baidu\.com)$/.test(
        host,
      )
    )
      return "search";
    if (
      /(^|\.)(facebook\.com|instagram\.com|t\.co|twitter\.com|x\.com|youtube\.com|tiktok\.com|t\.me|linkedin\.com)$/.test(
        host,
      )
    )
      return "social";
  } catch {
    return "direct";
  }
  return "referral";
}
function visit(locale: "en" | "km") {
  const now = Date.now();
  const saved = JSON.parse(sessionStorage.getItem(SESSION) || "null");
  if (
    saved?.locale === locale &&
    now - saved.lastSeen < 30 * 60 * 1000 &&
    now - saved.started < 24 * 3600 * 1000 &&
    /^[0-9a-f-]{36}$/.test(saved.id)
  ) {
    saved.lastSeen = now;
    sessionStorage.setItem(SESSION, JSON.stringify(saved));
    return saved;
  }
  const next = {
    id: crypto.randomUUID(),
    locale,
    lastSeen: now,
    started: now,
    source: source(),
    device:
      innerWidth < 700 ? "mobile" : innerWidth < 1100 ? "tablet" : "desktop",
  };
  sessionStorage.setItem(SESSION, JSON.stringify(next));
  return next;
}
export function analyticsVisitId(): string | null {
  if (!analyticsAllowed()) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION) || "null");
    return saved &&
      typeof saved.id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        saved.id,
      ) &&
      Number.isFinite(saved.lastSeen) &&
      Number.isFinite(saved.started) &&
      Date.now() - saved.started < 24 * 3600 * 1000 &&
      Date.now() >= saved.lastSeen &&
      Date.now() - saved.lastSeen < 30 * 60 * 1000
      ? saved.id
      : null;
  } catch {
    return null;
  }
}
function pending(): AnalyticsEvent[] {
  try {
    const q = JSON.parse(sessionStorage.getItem(QUEUE) || "[]");
    return Array.isArray(q) ? q.slice(-100) : [];
  } catch {
    return [];
  }
}
export function setAnalyticsPreference(allow: boolean) {
  optedOutInMemory = !allow;
  let failure: unknown;
  try {
    localStorage.setItem(ANALYTICS_OPT_OUT, String(!allow));
  } catch (e) {
    failure = e;
  }
  try {
    if (allow) sessionStorage.removeItem(TAB_OPT_OUT);
    else sessionStorage.setItem(TAB_OPT_OUT, "true");
  } catch (e) {
    failure ||= e;
  }
  if (!allow) {
    try {
      sessionStorage.removeItem(SESSION);
      sessionStorage.removeItem(QUEUE);
    } catch (e) {
      failure ||= e;
    }
  }
  window.dispatchEvent(new Event("shop-analytics-preference"));
  if (failure) throw failure;
}
function scheduleFlush() {
  clearTimeout(timer);
  timer = setTimeout(() => void flushAnalytics(), 150);
}
export function trackAnalytics(
  kind: AnalyticsEvent["kind"],
  details: { productId?: string; resourceId?: string } = {},
) {
  if (!analyticsAllowed()) return;
  const page = publicAnalyticsPage(location.pathname);
  if (!page) return;
  try {
    const v = visit(page.locale);
    const productId =
      details.productId ||
      (page.page === "product"
        ? document.querySelector<HTMLElement>("[data-analytics-product]")
            ?.dataset.analyticsProduct
        : undefined);
    const event: AnalyticsEvent = {
      id: crypto.randomUUID(),
      visitId: v.id,
      locale: page.locale,
      page: page.page,
      kind,
      source: v.source,
      device: v.device,
      ...(productId ? { productId } : {}),
      ...(details.resourceId ? { resourceId: details.resourceId } : {}),
    };
    sessionStorage.setItem(
      QUEUE,
      JSON.stringify([...pending(), event].slice(-100)),
    );
    scheduleFlush();
  } catch {
    /* Analytics must never interrupt shopping or durable cart writes. */
  }
}
export async function flushAnalytics(beacon = false) {
  if ((!beacon && sending) || !analyticsAllowed()) return;
  const batch = pending().slice(0, 25);
  if (!batch.length) return;
  try {
    const body = JSON.stringify({ events: batch });
    if (beacon) {
      navigator.sendBeacon?.(
        "/analytics-api/events",
        new Blob([body], { type: "application/json" }),
      );
      return;
    }
    sending = true;
    const r = await fetch("/analytics-api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    });
    if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) {
      // A successful response also acknowledges deliberately ignored/bot events.
      const ids = new Set(batch.map((e) => e.id));
      const remaining = pending().filter((event) => !ids.has(event.id));
      sessionStorage.setItem(QUEUE, JSON.stringify(remaining));
      if (remaining.length) scheduleFlush();
    }
  } catch {
    /* Retain the bounded anonymous batch for the next activity/online event. */
  } finally {
    if (!beacon) sending = false;
  }
}
