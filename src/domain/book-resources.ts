import type { ContentNode } from "./content";
import type { Locale, Product, Text } from "./types";
export type VerifiedReadingFiles = Record<
  string, Pick<BookResource, "kind" | "language">
>;

export type ResourceLanguage = "km" | "en" | "bilingual" | "other" | "unknown";
export type BookResource = {
  id: string;
  url: string;
  format: "pdf" | "audio";
  language: ResourceLanguage;
  kind: "download" | "full" | "sample" | "supplement";
  label?: Text;
  shops: Locale[];
};
export function unavailableLegacyFile(url: string): boolean {
  try {
    const path = decodeURIComponent(url);
    return /^\/(?:en|km)\/pages\/(?:Users|home)\/[^/]+\/Downloads\//i.test(
      path,
    );
  } catch {
    return false;
  }
}
export function resourceUrl(value: string): string | undefined {
  if (!value || value !== value.trim() || /[\u0000-\u001f\\]/.test(value))
    return;
  try {
    const u = new URL(value, "https://shop.example.test");
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
      return;
    if (
      !/^https?:\/\//i.test(value) &&
      !["/legacy-media/", "/api/media/file/", "/media/"].some(
        (prefix) => value.startsWith(prefix) && u.pathname.startsWith(prefix),
      )
    )
      return;
    return value;
  } catch {
    return;
  }
}
export function resourceKey(url: string): string {
  const u = new URL(url, "https://shop.example.test");
  u.hash = "";
  // Keep query parameters: type=ebook and type=audio can be different resources.
  return u.href;
}
export function contentText(node: ContentNode): string {
  return node.tag === "text"
    ? node.text || ""
    : (node.children || []).map(contentText).join("");
}
export function resourceFormat(
  node: ContentNode,
): BookResource["format"] | undefined {
  if (
    node.tag !== "a" ||
    !(resourceUrl(node.href || "") || unavailableLegacyFile(node.href || ""))
  )
    return;
  const text = contentText(node);
  if (/\.pdf(?:[?#]|$)/i.test(node.href!)) return "pdf";
  if (
    /\.(mp3|m4a|ogg|wav)(?:[?#]|$)/i.test(node.href!) ||
    /audio|ស្តាប់/i.test(text)
  )
    return "audio";
  if (/\.pdf(?:[?#]|$)/i.test(node.href!) || /\bPDF\b/i.test(text))
    return "pdf";
}
/** No language is inferred from the storefront, URL, filename or translated title. */
export function bookResources(
  p: Pick<Product, "resources" | "preview" | "content" | "bookLanguage">,
  verifiedReadingFiles: VerifiedReadingFiles = {},
): BookResource[] {
  if (p.resources !== undefined) return p.resources;
  const found = new Map<string, BookResource>();
  function add(
    url: string,
    format: BookResource["format"],
    kind: BookResource["kind"],
    shop: Locale,
  ) {
    if (!resourceUrl(url) && !unavailableLegacyFile(url)) return;
    const key = resourceKey(url),
      old = found.get(key);
    if (old) {
      if (!old.shops.includes(shop)) old.shops.push(shop);
      return;
    }
    const verified =
      verifiedReadingFiles[url as keyof typeof verifiedReadingFiles];
    found.set(key, {
      id: `legacy-file-${found.size + 1}`,
      url,
      format,
      kind: kind === "sample" ? kind : verified?.kind || kind,
      language: verified?.language || "unknown",
      shops: [shop],
    });
  }
  for (const locale of ["en", "km"] as const) {
    const preview =
      p.preview?.[locale] || p.preview?.[p.bookLanguage === "en" ? "en" : "km"];
    if (preview) add(preview, "pdf", "sample", locale);
    const visit = (nodes?: ContentNode[]) => {
      for (const node of nodes || []) {
        const format = resourceFormat(node);
        if (format) add(node.href!, format, "download", locale);
        else visit(node.children);
      }
    };
    visit(p.content?.[locale] || p.content?.[locale === "en" ? "km" : "en"]);
  }
  return [...found.values()];
}
/** Detach presentation only; keep the captured/advanced content unchanged. */
export function withoutResourceLinks(
  nodes?: ContentNode[],
): ContentNode[] | undefined {
  if (!nodes) return;
  let hasResources = false;
  const scan = (items: ContentNode[]) => {
    for (const n of items) {
      if (resourceFormat(n)) hasResources = true;
      if (n.children) scan(n.children);
    }
  };
  scan(nodes);
  const clean = (items: ContentNode[]): ContentNode[] =>
    items.flatMap((node) => {
      if (resourceFormat(node)) return [];
      if (
        hasResources &&
        ["p", "h2", "h3", "h4"].includes(node.tag) &&
        /^(free downloads?|ទាញយកដោយឥតគិតថ្លៃ)[:៖]?$/i.test(
          contentText(node).trim(),
        )
      )
        return [];
      if (node.children) {
        const children = clean(node.children);
        const containsFile = (items: ContentNode[]): boolean =>
          items.some(
            (n) =>
              !!resourceFormat(n) || (!!n.children && containsFile(n.children)),
          );
        const containsOtherMedia = (items: ContentNode[]): boolean =>
          items.some(
            (n) =>
              n.tag === "img" ||
              n.tag === "a" ||
              (!!n.children && containsOtherMedia(n.children)),
          );
        if (
          containsFile(node.children) &&
          !containsOtherMedia(children) &&
          /^[\s|·•/—–-]*$/.test(children.map(contentText).join(""))
        )
          return [];
        return children.length ? [{ ...node, children }] : [];
      }
      return node.tag === "text" && !node.text?.trim() ? [] : [node];
    });
  return clean(nodes);
}
export function resourceTitle(resource: BookResource, locale: Locale): string {
  const custom =
    resource.label?.[locale]?.trim() ||
    resource.label?.[locale === "en" ? "km" : "en"]?.trim();
  if (custom) return custom;
  const names =
    locale === "en"
      ? {
          km: "Khmer",
          en: "English",
          bilingual: "Khmer & English",
          other: "Other language",
          unknown: "",
        }
      : {
          km: "ភាសាខ្មែរ",
          en: "ភាសាអង់គ្លេស",
          bilingual: "ភាសាខ្មែរ និងអង់គ្លេស",
          other: "ភាសាផ្សេង",
          unknown: "",
        };
  const format =
    resource.format === "pdf" ? "PDF" : locale === "en" ? "Audio" : "សំឡេង";
  return [names[resource.language], format].filter(Boolean).join(" · ");
}
export function resourcePurpose(
  resource: BookResource,
  locale: Locale,
): string {
  const labels =
    locale === "en"
      ? {
          download: "Free download",
          full:
            resource.format === "pdf"
              ? "Full book · Free download"
              : "Full book",
          sample: "Sample",
          supplement: "Companion resource",
        }
      : {
          download: "ទាញយកដោយឥតគិតថ្លៃ",
          full:
            resource.format === "pdf"
              ? "សៀវភៅពេញលេញ · ទាញយកដោយឥតគិតថ្លៃ"
              : "សៀវភៅពេញលេញ",
          sample: "អានសាកល្បង",
          supplement: "ឯកសារបន្ថែម",
        };
  const custom = resource.label?.en?.trim() || resource.label?.km?.trim();
  const names =
    locale === "en"
      ? {
          km: "Khmer",
          en: "English",
          bilingual: "Khmer & English",
          other: "Other language",
          unknown: "",
        }
      : {
          km: "ភាសាខ្មែរ",
          en: "ភាសាអង់គ្លេស",
          bilingual: "ភាសាខ្មែរ និងអង់គ្លេស",
          other: "ភាសាផ្សេង",
          unknown: "",
        };
  const language = custom ? names[resource.language] : "";
  return [labels[resource.kind], language].filter(Boolean).join(" · ");
}
