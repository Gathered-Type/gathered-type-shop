import { it, expect } from "vitest";
import { product } from "./fixtures";
import {
  bookResources,
  resourceFormat,
  resourceKey,
  resourcePurpose,
  resourceTitle,
  resourceUrl,
  withoutResourceLinks,
  unavailableLegacyFile,
  type BookResource,
} from "../../src/domain/book-resources";
import { productSchema } from "../../src/domain/validation";
import type { ContentNode } from "../../src/domain/content";
const link = (url: string, text = "Download"): ContentNode => ({
  tag: "a",
  href: url,
  children: [{ tag: "text", text }],
});
const pdf = "/legacy-media/book.pdf";
const file = (patch: Partial<BookResource> = {}): BookResource => ({
  id: "one",
  url: pdf,
  format: "pdf",
  language: "km",
  kind: "full",
  shops: ["en", "km"],
  ...patch,
});
it("collapses the WordPress filename/download pair and both storefront copies without guessing language", () => {
  const p = product({
    content: {
      en: [link(pdf, "English_filename.pdf"), link(pdf)],
      km: [link(pdf, "ឈ្មោះឯកសារ"), link(pdf)],
    },
  });
  const original = JSON.stringify(p);
  expect(bookResources(p)).toEqual([
    file({ id: "legacy-file-1", language: "unknown", kind: "download" }),
  ]);
  expect(JSON.stringify(p)).toBe(original);
});
it("retains genuinely different PDFs and audio destinations, including meaningful query parameters", () => {
  const ebook = "https://books.example.test/resource/7?type=ebook",
    audio = "https://books.example.test/resource/7?type=audio";
  const p = product({
    content: {
      en: [
        link(ebook, "Download PDF"),
        link(audio, "Listen AUDIO"),
        link("https://example.test/english.pdf"),
        link("https://example.test/khmer.pdf"),
      ],
    },
  });
  expect(bookResources(p)).toHaveLength(4);
  expect(bookResources(p).map((r) => r.format)).toEqual([
    "pdf",
    "audio",
    "pdf",
    "pdf",
  ]);
  expect(resourceKey(ebook)).not.toBe(resourceKey(audio));
});
it("preserves preview and content fallback scope while leaving file language unconfirmed", () => {
  const p = product({
    preview: { km: pdf },
    content: { en: [link("https://example.test/english.pdf")] },
  });
  const resources = bookResources(p);
  expect(resources[0]).toMatchObject({
    kind: "sample",
    language: "unknown",
    shops: ["en", "km"],
  });
  expect(resources[1].shops).toEqual(["en", "km"]);
});
it("an explicit empty list removes legacy downloads without resurrecting hidden preview links", () => {
  expect(
    bookResources(
      product({
        preview: { en: pdf },
        content: { en: [link(pdf)] },
        resources: [],
      }),
    ),
  ).toEqual([]);
});
it("removes redundant download presentation but preserves surrounding copy and ordinary links", () => {
  const content: ContentNode[] = [
    {
      tag: "p",
      children: [
        { tag: "strong", children: [{ tag: "text", text: "About the book" }] },
      ],
    },
    { tag: "p", children: [{ tag: "text", text: "Free download" }] },
    link(pdf),
    link(pdf),
    link("https://example.test/about", "About the author"),
  ];
  const clean = withoutResourceLinks(content)!;
  expect(clean).toHaveLength(2);
  expect(clean[0]).toEqual(content[0]);
  expect(clean[1]).toEqual(content[4]);
  expect(content).toHaveLength(5);
});
it("rejects unsafe destinations and retains safe uploaded and external links", () => {
  for (const url of [
    "javascript:alert(1)",
    "mailto:test@example.test",
    "//example.test/file.pdf",
    "/legacy-media/../private.pdf",
    "https://user:secret@example.test/file.pdf",
    "https://example.test/\nfile.pdf",
  ])
    expect(resourceUrl(url)).toBeUndefined();
  for (const url of [
    pdf,
    "/api/media/file/sample.pdf",
    "https://example.test/listen?id=2",
  ])
    expect(resourceUrl(url)).toBe(url);
  expect(
    resourceFormat(link("mailto:pdf@example.test", "PDF")),
  ).toBeUndefined();
});
it("rejects duplicate file destinations/identifiers without conflating different files", () => {
  const base = product();
  expect(
    productSchema.safeParse({
      ...base,
      resources: [file(), file({ id: "two", url: pdf + "#page=2" })],
    }).success,
  ).toBe(false);
  expect(
    productSchema.safeParse({
      ...base,
      resources: [file(), file({ url: "/legacy-media/other.pdf" })],
    }).success,
  ).toBe(false);
  expect(
    productSchema.safeParse({
      ...base,
      resources: [
        file(),
        file({
          id: "two",
          url: "/legacy-media/other.pdf",
          language: "en",
          kind: "sample",
        }),
      ],
    }).success,
  ).toBe(true);
});
it("retains language with custom edition labels and localizes language/purpose separately", () => {
  const r = file({
    language: "en",
    kind: "sample",
    label: { en: "Large print", km: "អក្សរធំ" },
  });
  expect(resourceTitle(r, "en")).toBe("Large print");
  expect(resourcePurpose(r, "en")).toBe("Sample · English");
  expect(resourcePurpose(r, "km")).toContain("ភាសាអង់គ្លេស");
  for (const label of [undefined, r.label]) {
    const unknown = file({ language: "unknown", label });
    expect(resourcePurpose(unknown, "en")).toBe("Full book · Free download");
    expect(resourcePurpose(unknown, "km")).toBe(
      "សៀវភៅពេញលេញ · ទាញយកដោយឥតគិតថ្លៃ",
    );
    expect(unknown.language).toBe("unknown");
  }
});
it("file language and availability never change physical language or listing policy", () => {
  const p = product({
    bookLanguage: "en",
    visible: ["en"],
    resources: [file()],
  });
  const parsed = productSchema.parse(p);
  expect(parsed.bookLanguage).toBe("en");
  expect(parsed.visible).toEqual(["en"]);
  expect(bookResources(parsed as typeof p)[0].language).toBe("km");
});
it("retains unavailable legacy computer-file references for repair without a misleading second audio file", () => {
  const url = "/en/pages/Users/example/Downloads/old-book.pdf";
  const p = product({
    content: { en: [link(url, "Free PDF"), link(url, "Free Audio")] },
  });
  expect(unavailableLegacyFile(url)).toBe(true);
  expect(resourceUrl(url)).toBeUndefined();
  expect(bookResources(p)).toHaveLength(1);
  expect(bookResources(p)[0]).toMatchObject({
    format: "pdf",
    language: "unknown",
    url,
  });
  expect(withoutResourceLinks(p.content!.en)).toEqual([]);
  expect(
    productSchema.safeParse({ ...p, resources: bookResources(p) }).success,
  ).toBe(false);
});
it("removes orphan separators from inline download groups while preserving other copy and images", () => {
  const group: ContentNode = {
    tag: "p",
    children: [
      link(pdf),
      { tag: "strong", children: [{ tag: "text", text: " | " }] },
      link("https://example.test/listen.mp3"),
    ],
  };
  expect(withoutResourceLinks([group])).toEqual([]);
  const image: ContentNode = { tag: "img", src: "/legacy-media/cover.webp" };
  expect(
    withoutResourceLinks([
      { ...group, children: [image, ...group.children!] },
    ])![0].children,
  ).toContainEqual(image);
  expect(
    withoutResourceLinks([
      {
        ...group,
        children: [
          { tag: "text", text: "Read this study." },
          ...group.children!,
        ],
      },
    ])![0].children![0].text,
  ).toBe("Read this study.");
});
