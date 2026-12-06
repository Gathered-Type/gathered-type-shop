import { describe, expect, it } from "vitest";
import { contentToText, textToContent } from "../../src/domain/content";

describe("page text", () => {
  it("turns blank-line paragraphs and line breaks into content", () => {
    expect(textToContent("One.\n\n  Two,\nthree.  \n\n\n")).toEqual([
      { tag: "p", children: [{ tag: "text", text: "One." }] },
      {
        tag: "p",
        children: [
          { tag: "text", text: "Two," },
          { tag: "br" },
          { tag: "text", text: "three." },
        ],
      },
    ]);
  });
  it("gives formatted content back as editable text", () => {
    const nodes = [
      { tag: "h2", children: [{ tag: "text", text: "Returns" }] },
      {
        tag: "p",
        children: [
          { tag: "text", text: "Email " },
          {
            tag: "a",
            href: "mailto:x@y.z",
            children: [{ tag: "text", text: "us" }],
          },
          { tag: "text", text: "." },
        ],
      },
      {
        tag: "ul",
        children: [
          { tag: "li", children: [{ tag: "text", text: "Unused books" }] },
          { tag: "li", children: [{ tag: "text", text: "Within 14 days" }] },
        ],
      },
    ];
    expect(contentToText(nodes)).toBe(
      "Returns\n\nEmail us.\n\n• Unused books\n\n• Within 14 days",
    );
    expect(textToContent(contentToText(nodes))).toHaveLength(4);
  });
});
