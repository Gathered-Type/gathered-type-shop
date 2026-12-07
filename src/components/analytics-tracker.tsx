"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { storefrontNavigationEvent } from "./navigation-progress";
import {
  flushAnalytics,
  publicAnalyticsPage,
  trackAnalytics,
} from "@/lib/analytics-client";
export function AnalyticsTracker() {
  const pathname = usePathname(),
    last = useRef("");
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    const page = publicAnalyticsPage(pathname);
    if (!page) return;
    trackAnalytics("page_view");
    if (page.page === "checkout") trackAnalytics("checkout_start");
  }, [pathname]);
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const link = (event.target as Element)?.closest<HTMLAnchorElement>(
        "a[data-analytics-resource]",
      );
      if (link)
        trackAnalytics("download", {
          productId: link.dataset.analyticsProduct,
          resourceId: link.dataset.analyticsResource,
        });
    };
    const online = () => void flushAnalytics();
    const handoff = () => {
      if (publicAnalyticsPage(location.pathname)) void flushAnalytics(true);
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") handoff();
    };
    document.addEventListener("click", click);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", handoff);
    window.addEventListener(storefrontNavigationEvent, handoff);
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", handoff);
      window.removeEventListener(storefrontNavigationEvent, handoff);
    };
  }, []);
  return null;
}
