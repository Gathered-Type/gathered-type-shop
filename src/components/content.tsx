import type { ContentNode } from "@/domain/content";
import { safeLink } from "@/domain/content";
import { createElement, Fragment } from "react";
import type { Locale } from "@/domain/types";
import { Download, Headphones } from "lucide-react";
export function RichContent({
  nodes,
  fallback,
  locale = "en",
}: {
  nodes?: ContentNode[] | null;
  fallback?: string | null;
  locale?: Locale;
}) {
  if (!Array.isArray(nodes) || !nodes.length)
    return fallback ? <p className="description">{fallback}</p> : null;
  return (
    <div className="rich-content">
      {nodes.map((node, i) => (
        <Node key={i} node={node} locale={locale} />
      ))}
    </div>
  );
}
function Node({ node, locale }: { node: ContentNode; locale: Locale }) {
  if (node.tag === "text") return node.text || null;
  const children = node.children?.map((n, i) => (
    <Node key={i} node={n} locale={locale} />
  ));
  if (node.tag === "a") {
    const href = safeLink(node.href || "");
    const pdf =
        href &&
        (/\.pdf(?:[?#]|$)/i.test(href) ||
          /\bPDF\b/i.test(JSON.stringify(node.children))),
      audio =
        href &&
        (/\.(mp3|m4a|ogg|wav)(?:[?#]|$)/i.test(href) ||
          /audio|ស្តាប់/i.test(JSON.stringify(node.children)));
    if (href && (pdf || audio))
      return (
        <a
          className="download-button"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {pdf ? <Download size={20} /> : <Headphones size={20} />}
          <span>
            {pdf
              ? locale === "en"
                ? "Download free PDF"
                : "ទាញយកសៀវភៅនេះ (PDF)"
              : locale === "en"
                ? "Listen to audiobook"
                : "ស្តាប់សៀវភៅនេះ (AUDIO)"}
          </span>
        </a>
      );
    return href ? (
      <a
        href={href}
        target={href.startsWith("http") ? "_blank" : undefined}
        rel="noopener noreferrer"
      >
        {children?.length ? children : href}
      </a>
    ) : (
      <>{children}</>
    );
  }
  if (node.tag === "img") {
    return node.src?.startsWith("/legacy-media/") ||
      node.src?.startsWith("/api/media/file/") ? (
      <img
        src={node.src}
        alt={node.alt || ""}
        loading="lazy"
        width={900}
        height={700}
      />
    ) : null;
  }
  if (
    [
      "p",
      "h2",
      "h3",
      "h4",
      "ul",
      "ol",
      "li",
      "strong",
      "em",
      "br",
      "blockquote",
      "figure",
      "figcaption",
    ].includes(node.tag)
  )
    return createElement(
      node.tag,
      node.tag === "br" ? {} : {},
      node.tag === "br" ? undefined : children,
    );
  return <Fragment>{children}</Fragment>;
}
