"use client";
import { useEffect, useRef, useState } from "react";
type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}
const SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let siteKey: Promise<string | null> | undefined;
let script: Promise<Turnstile> | undefined;
// The shop says whether Cloudflare Turnstile is on; it is off until its keys are set.
function key() {
  return (siteKey ??= fetch("/shop-api/turnstile", { cache: "no-store" })
    .then((r) => r.json())
    .then((d) => (d.siteKey as string) || null)
    .catch(() => {
      siteKey = undefined;
      return null;
    }));
}
function load() {
  return (script ??= new Promise<Turnstile>((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(Error("Turnstile did not start"));
    s.onerror = () => {
      script = undefined;
      s.remove();
      reject(Error("Turnstile did not load"));
    };
    document.head.append(s);
  }));
}
// Cloudflare Turnstile for a form. Most people never see it; when Cloudflare
// wants a click, the check appears where `widget` is placed. `token()` gives a
// fresh single-use token for one submission (undefined when Turnstile is off).
export function useHumanCheck(action: string, locale: "en" | "km" = "en") {
  // Nothing loads until the widget is on the page.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const id = useRef<string | null>(null);
  const current = useRef("");
  const waiting = useRef<((token: string) => void)[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!box) return;
    let live = true;
    void key()
      .then(async (sitekey) => {
        if (!sitekey) return;
        const t = await load();
        if (!live) return;
        const availableWidth = box.parentElement?.clientWidth ?? 0;
        const compact =
          action === "checkout" && availableWidth > 0 && availableWidth < 300;
        id.current = t.render(box, {
          sitekey,
          action,
          appearance: "interaction-only",
          ...(compact ? { size: "compact" } : {}),
          callback: (token: string) => {
            current.current = token;
            setFailed(false);
            for (const resolve of waiting.current.splice(0)) resolve(token);
          },
          "expired-callback": () => (current.current = ""),
          "error-callback": () => {
            current.current = "";
            setFailed(true);
          },
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = null;
    };
  }, [box, action]);
  async function token(): Promise<string | undefined> {
    if (!(await key())) return undefined;
    const t =
      current.current ||
      (await new Promise<string>((resolve) => {
        waiting.current.push(resolve);
        // An unanswered check is sent empty; the shop then asks to try again.
        setTimeout(() => resolve(""), 60_000);
      }));
    current.current = "";
    // Each token works once; start the next one for a retry.
    if (id.current) window.turnstile?.reset(id.current);
    return t || undefined;
  }
  // Empty (and hidden) while Turnstile is off or has nothing to ask.
  const widget = (
    <>
      <div ref={setBox} className="human-check" />
      {failed ? (
        <p role="alert" className="error">
          {locale === "km"
            ? "ការត្រួតពិនិត្យសុវត្ថិភាពមិនអាចដំណើរការបានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយផ្ទុកទំព័រនេះម្ដងទៀត។"
            : "The security check could not load. Check your connection, then reload this page."}
        </p>
      ) : null}
    </>
  );
  return { widget, token };
}
