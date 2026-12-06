"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { googleTagUrl, updateGoogleTag } from "@/lib/google-tag";
import { publicAnalyticsPage } from "@/lib/analytics-client";

export function PublicGoogleTag({ id }: { id: string }) {
  const pathname = usePathname();
  const [load, setLoad] = useState(false);
  useEffect(() => {
    const update = () => setLoad(updateGoogleTag(id, true, location.pathname));
    update();
    window.addEventListener("shop-analytics-preference", update);
    window.addEventListener("storage", update);
    window.addEventListener("popstate", update);
    // Disable before Next handles a link to a private route, rather than waiting
    // for the route to finish rendering with an already-loaded Google script.
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link ||
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const url = new URL(link.href, location.href);
      if (url.origin === location.origin && !publicAnalyticsPage(url.pathname))
        updateGoogleTag(id, false, url.pathname);
    };
    document.addEventListener("click", click, true);
    return () => {
      updateGoogleTag(id, false, pathname);
      window.removeEventListener("shop-analytics-preference", update);
      window.removeEventListener("storage", update);
      window.removeEventListener("popstate", update);
      document.removeEventListener("click", click, true);
    };
  }, [id, pathname]);
  return load ? (
    <Script
      id="shop-google-tag"
      src={googleTagUrl(id)}
      strategy="afterInteractive"
    />
  ) : null;
}
