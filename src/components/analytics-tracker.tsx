"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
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
    const visibility = () => {
      if (document.visibilityState === "hidden") void flushAnalytics(true);
    };
    document.addEventListener("click", click);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  return null;
}
