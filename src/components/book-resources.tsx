"use client";
import { StatusMessage } from "./ui/status-message";
import { Fragment, useEffect, useRef, useState } from "react";
import { Download, FileText, Headphones } from "lucide-react";
import type { BookResource } from "@/domain/book-resources";
import {
  resourceKey,
  resourcePurpose,
  resourceTitle,
  resourceUrl,
  unavailableLegacyFile,
} from "@/domain/book-resources";
import {
  DOWNLOAD_ACCESS_KEY,
  downloadAccessValid,
  signupGated,
  signupWords,
} from "@/domain/download-signups";
import type { Locale } from "@/domain/types";
import { DownloadSignupForm } from "./download-signup-form";

export function BookResources({
  resources,
  locale,
  productId,
  signup = false,
}: {
  resources: BookResource[];
  locale: Locale;
  productId?: string;
  /** Ask for a name plus phone or email before gated files open. */
  signup?: boolean;
}) {
  const [unlocked, setUnlocked] = useState(false),
    [open, setOpen] = useState<string | null>(null),
    [ready, setReady] = useState<{ id: string; newsletter: boolean } | null>(
      null,
    );
  const links = useRef(new Map<string, HTMLAnchorElement>()),
    buttons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (!signup) return;
    try {
      if (downloadAccessValid(localStorage.getItem(DOWNLOAD_ACCESS_KEY)))
        setUnlocked(true);
    } catch {
      /* Storage unavailable: ask once for this visit. */
    }
  }, [signup]);
  useEffect(() => {
    // After signup, move to the file's real link so one tap opens it.
    if (ready) links.current.get(ready.id)?.focus();
  }, [ready]);
  const seen = new Set<string>();
  const visible = resources.filter((r) => {
    if (
      !r.shops.includes(locale) ||
      !(resourceUrl(r.url) || unavailableLegacyFile(r.url))
    )
      return false;
    const key = resourceKey(r.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!visible.length) return null;
  const s = signupWords[locale];
  const locked = (r: BookResource) =>
    signup &&
    !unlocked &&
    !!productId &&
    signupGated(r) &&
    !unavailableLegacyFile(r.url);
  return (
    <section className="book-resources" aria-labelledby="book-resources-title">
      <h3 id="book-resources-title">
        {locale === "en" ? "Read & listen" : "អាន និងស្តាប់"}
      </h3>
      {visible.some(locked) ? (
        <p className="book-resources-note">{s.note}</p>
      ) : null}
      <ul>
        {visible.map((r, i) => {
          const baseTitle = resourceTitle(r, locale);
          const duplicates = visible.filter(
            (other) => resourceTitle(other, locale) === baseTitle,
          );
          const title =
            duplicates.length > 1
              ? `${baseTitle} · ${locale === "en" ? "File" : "ឯកសារ"} ${duplicates.indexOf(r) + 1}`
              : baseTitle;
          const action =
            r.format === "audio"
              ? locale === "en"
                ? "Listen"
                : "ស្តាប់"
              : r.kind === "sample"
                ? locale === "en"
                  ? "Read sample PDF"
                  : "អានសាកល្បង (PDF)"
                : locale === "en"
                  ? "Download PDF"
                  : "ទាញយក (PDF)";
          const icon =
            r.format === "pdf" ? (
              <Download size={18} aria-hidden />
            ) : (
              <Headphones size={18} aria-hidden />
            );
          const formId = `download-signup-${i}`,
            readyId = `download-ready-${i}`;
          return (
            <Fragment key={r.id}>
              <li data-file-language={r.language}>
                <div className="book-resource-copy">
                  {r.format === "pdf" ? (
                    <FileText size={23} aria-hidden />
                  ) : (
                    <Headphones size={23} aria-hidden />
                  )}
                  <div>
                    <strong id={`book-resource-${i}`}>{title}</strong>
                    <span>{resourcePurpose(r, locale)}</span>
                  </div>
                </div>
                {unavailableLegacyFile(r.url) ? (
                  <span className="book-resource-unavailable">
                    {locale === "en"
                      ? "File link needs updating"
                      : "តំណឯកសារត្រូវការការកែប្រែ"}
                  </span>
                ) : locked(r) ? (
                  <button
                    type="button"
                    className="download-button"
                    aria-expanded={open === r.id}
                    aria-controls={open === r.id ? formId : undefined}
                    aria-label={`${action} — ${title}`}
                    ref={(el) => {
                      if (el) buttons.current.set(r.id, el);
                      else buttons.current.delete(r.id);
                    }}
                    onClick={() => setOpen(open === r.id ? null : r.id)}
                  >
                    {icon}
                    <span>{action}</span>
                  </button>
                ) : (
                  <a
                    className="download-button"
                    href={r.url}
                    data-analytics-product={productId}
                    data-analytics-resource={productId ? r.id : undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${action} — ${title}`}
                    aria-describedby={ready?.id === r.id ? readyId : undefined}
                    ref={(el) => {
                      if (el) links.current.set(r.id, el);
                      else links.current.delete(r.id);
                    }}
                  >
                    {icon}
                    <span>{action}</span>
                  </a>
                )}
              </li>
              {open === r.id && locked(r) ? (
                <li className="download-signup-row" id={formId}>
                  <DownloadSignupForm
                    locale={locale}
                    productId={productId!}
                    resourceId={r.id}
                    onCancel={() => {
                      setOpen(null);
                      buttons.current.get(r.id)?.focus();
                    }}
                    onDone={(newsletter) => {
                      setOpen(null);
                      setUnlocked(true);
                      setReady({ id: r.id, newsletter });
                    }}
                  />
                </li>
              ) : null}
              {ready?.id === r.id ? (
                <li className="download-signup-ready" id={readyId}>
                  <StatusMessage>{s.ready}</StatusMessage>
                  {ready.newsletter ? <p>{s.readyEmail}</p> : null}
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ul>
    </section>
  );
}
