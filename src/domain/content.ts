export type ContentNode = {
  tag: string;
  text?: string;
  href?: string;
  src?: string;
  alt?: string;
  children?: ContentNode[];
};
export function safeLink(value: string): string | undefined {
  try {
    const u = new URL(value, "https://shop.example.test");
    if (
      !["http:", "https:", "mailto:", "tel:"].includes(u.protocol) ||
      /[\u0000-\u001f]/.test(value)
    )
      return;
    return value;
  } catch {
    return;
  }
}
// Plain text a staff member edits: paragraphs are separated by blank lines and
// single line breaks are kept.
export function textToContent(text: string): ContentNode[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({
      tag: "p",
      children: p
        .split("\n")
        .flatMap((line, i): ContentNode[] =>
          i
            ? [{ tag: "br" }, { tag: "text", text: line }]
            : [{ tag: "text", text: line }],
        ),
    }));
}
// The editable text of formatted content: one block per paragraph, heading or
// list item.
export function contentToText(nodes?: ContentNode[] | null): string {
  const text = (n: ContentNode): string =>
    n.tag === "text"
      ? n.text || ""
      : n.tag === "br"
        ? "\n"
        : (n.children || []).map(text).join("");
  const blocks: string[] = [];
  const walk = (list: ContentNode[]) => {
    for (const n of list) {
      if (n.tag === "ul" || n.tag === "ol") {
        for (const item of n.children || []) {
          const t = text(item).trim();
          if (t) blocks.push(`• ${t}`);
        }
      } else if (
        ["div", "section", "figure", "blockquote"].includes(n.tag) &&
        n.children?.some((c) => c.tag !== "text")
      )
        walk(n.children);
      else {
        const t = text(n).trim();
        if (t) blocks.push(t);
      }
    }
  };
  walk(nodes || []);
  return blocks.join("\n\n");
}
