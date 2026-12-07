"use client";
import brand from "@/domain/brand.json";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import { watchLoadingMotion } from "./ui/loading-motion";

export const storefrontNavigationEvent = `${brand.site.namespace}:navigation`;
const ceiling = 8_000;
const fadeTime = 320;

function routeKey(url: URL) {
  return url.pathname + url.search;
}

function storefrontPath(path: string, storefrontLocales: string[]) {
  return ["en", "km", ...storefrontLocales].includes(path.split("/")[1]);
}

function destination(href: string) {
  const url = new URL(href, window.location.href);
  const here = new URL(window.location.href);
  if (!["http:", "https:"].includes(url.protocol)) return;
  if (url.origin === here.origin && routeKey(url) === routeKey(here)) return;
  return url;
}

/** Call immediately before an existing router push, replace or location assignment. */
export function startStorefrontNavigation(href: string) {
  if (destination(href)) window.dispatchEvent(new Event(storefrontNavigationEvent));
}

type StorefrontLinkProps = Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & { href: string };

export function StorefrontLink(props: StorefrontLinkProps) {
  return (
    <Link
      {...props}
      onNavigate={() => startStorefrontNavigation(typeof props.as === "string" ? props.as : props.href)}
    />
  );
}

export function NavigationProgress({ storefrontLocales = [] }: { storefrontLocales?: string[] }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const bar = useRef<HTMLDivElement>(null);
  const finish = useRef<(() => void) | undefined>(undefined);
  const browserRoute = useRef("");
  const active = storefrontPath(pathname, storefrontLocales);

  useLayoutEffect(() => {
    browserRoute.current = routeKey(new URL(window.location.href));
    finish.current?.();
  }, [pathname, search]);

  useEffect(watchLoadingMotion, []);

  useEffect(() => {
    const element = bar.current;
    if (!active || !element) return;
    let timeout: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timeout);
      delete element.dataset.phase;
    };
    const complete = () => {
      if (element.dataset.phase !== "pending") return;
      clearTimeout(timeout);
      const visible = Number(getComputedStyle(element).opacity) > 0;
      if (!visible) {
        reset();
        return;
      }
      element.dataset.phase = "complete";
      timeout = setTimeout(reset, fadeTime);
    };
    const start = () => {
      clearTimeout(timeout);
      element.dataset.phase = "pending";
      timeout = setTimeout(complete, ceiling);
    };
    const click = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const anchor = event.target.closest("a[href]");
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        (anchor.target && anchor.target.toLowerCase() !== "_self") ||
        anchor.hasAttribute("download")
      )
        return;
      if (destination(anchor.href)) start();
    };
    const pop = () => {
      if (routeKey(new URL(window.location.href)) !== browserRoute.current) start();
    };
    finish.current = complete;
    window.addEventListener(storefrontNavigationEvent, start);
    window.addEventListener("click", click);
    window.addEventListener("popstate", pop);
    window.addEventListener("pageshow", reset);
    return () => {
      finish.current = undefined;
      reset();
      window.removeEventListener(storefrontNavigationEvent, start);
      window.removeEventListener("click", click);
      window.removeEventListener("popstate", pop);
      window.removeEventListener("pageshow", reset);
    };
  }, [active]);

  return active ? (
    <div ref={bar} className="shop-navigation-progress" aria-hidden="true">
      <span />
    </div>
  ) : null;
}
