import { afterEach, describe, expect, it, vi } from "vitest";
import { product } from "./fixtures";
import { searchProducts, catalogSearchWords } from "../../src/domain/search";
import { discoverProducts } from "../../src/domain/discovery";
import { normalizeStorefrontSettings } from "../../src/domain/storefront";
import { normalizeKhmer, segmentKhmer } from "../../src/modules/khmer-search";

const book = product({
  title: { en: "A sample guide to wooden houses", km: "ផ្ទះ\u200bដែលមាន\u200bឈើ" },
  author: "Sample Author",
  sku: "GUIDE-01",
  barcodes: ["9780000000002"],
  categories: ["Art"],
});
const ids = (books: (typeof book)[]) => books.map((p) => p.id);
afterEach(() => vi.restoreAllMocks());

describe("optional Khmer catalog search", () => {
  it("ignores invisible separators on either side without changing stored titles or Khmer marks", () => {
    for (const separator of ["\u200b", "\u200c", "\u200d", "\ufeff"]) {
      const p = product({ title: { km: `ព្រះ${separator}គម្ពីរ` } });
      expect(searchProducts([p], "ព្រះគម្ពីរ", true)).toEqual([p]);
      expect(
        searchProducts(
          [product({ title: { km: "ព្រះគម្ពីរ" } })],
          `ព្រះ${separator}គម្ពីរ`,
          true,
        ),
      ).toHaveLength(1);
      expect(p.title.km).toBe(`ព្រះ${separator}គម្ពីរ`);
    }
    expect(normalizeKhmer("ព្រះ\u200bគម្ពីរ")).toBe("ព្រះគម្ពីរ");
    expect(searchProducts([book], "ផ្ទះដែលមានឈើ", true)).toEqual([book]);
  });

  it("tries a phrase before fallback and requires every typed word across catalog fields", () => {
    const phrase = product({ id: "phrase", title: { km: "ផ្ទះឈើ" } });
    expect(ids(searchProducts([book, phrase], "ផ្ទះឈើ", true))).toEqual([
      "phrase",
    ]);
    for (const query of [
      "ផ្ទះ ឈើ",
      "ឈើ ផ្ទះ",
      "ផ្ទះ\u200bឈើ",
      "Author ឈើ",
      "ឈើ GUIDE-01",
    ]) {
      expect(searchProducts([book], query, true)).toEqual([book]);
    }
    expect(searchProducts([book], "ផ្ទះ ព្រះគម្ពីរ", true)).toEqual([]);
    expect(searchProducts([book], "ផ្ទះ missing", true)).toEqual([]);
  });

  it("segments continuous Khmer only when needed and keeps SKU punctuation intact", () => {
    expect(segmentKhmer("ផ្ទះឈើ GUIDE-01")).toEqual([
      "ផ្ទះ",
      "ឈើ",
      "guide-01",
    ]);
    expect(searchProducts([book], "ផ្ទះឈើ", true)).toEqual([book]);
    expect(searchProducts([book], "ផ្ទះឈើ GUIDE-01", true)).toEqual([book]);
  });

  it("works without Segmenter or Khmer ICU support, and never invokes ICU when disabled", () => {
    const ctor = vi.spyOn(Intl, "Segmenter").mockImplementation(function () {
      throw Error("unavailable");
    });
    expect(searchProducts([book], "ផ្ទះ ឈើ", true)).toEqual([book]);
    expect(searchProducts([book], "ផ្ទះឈើ", true)).toEqual([]);
    ctor.mockClear();
    expect(searchProducts([book], "ផ្ទះឈើ", false)).toEqual([]);
    expect(ctor).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.spyOn(Intl.Segmenter, "supportedLocalesOf").mockReturnValue([]);
    expect(segmentKhmer("ផ្ទះឈើ")).toEqual(["ផ្ទះឈើ"]);
    vi.restoreAllMocks();
    vi.spyOn(Intl, "Segmenter", "get").mockReturnValue(undefined as never);
    expect(searchProducts([book], "ផ្ទះ ឈើ", true)).toEqual([book]);
    expect(searchProducts([book], "ផ្ទះឈើ", true)).toEqual([]);
  });

  it("retains ordinary title/author/SKU/barcode search and literal punctuation in either mode", () => {
    for (const enabled of [false, true]) {
      for (const query of [
        "WOODEN HOUSES",
        "sample author",
        "guide-01",
        "9780000000002",
      ]) {
        expect(searchProducts([book], query, enabled)).toEqual([book]);
      }
      for (const query of ["%", "_", "' OR 1=1", "missing"]) {
        expect(searchProducts([book], query, enabled)).toEqual([]);
      }
      expect(searchProducts([book], "  ", enabled)).toEqual([book]);
    }
    expect(searchProducts([book], "\u200b\u200d", true)).toEqual([]);
    expect(searchProducts([book], "ផ្ទះដែលមានឈើ", false)).toEqual([]);
    expect(normalizeStorefrontSettings().khmerSearchEnabled).toBe(true);
    expect(
      normalizeStorefrontSettings({ khmerSearchEnabled: false })
        .khmerSearchEnabled,
    ).toBe(false);
    expect(
      normalizeStorefrontSettings({ khmerSearchEnabled: "no" as never })
        .khmerSearchEnabled,
    ).toBe(true);
  });

  it("chooses fallback inside the selected category and preserves requested sorting before paging", () => {
    const outside = product({
      id: "outside",
      title: { km: "ផ្ទះឈើ" },
      categories: ["History"],
    });
    const cheaper = { ...book, id: "cheap", price: 100 };
    for (const locale of ["en", "km"] as const) {
      expect(
        ids(
          discoverProducts([outside, book, cheaper], locale, {
            query: "ផ្ទះឈើ",
            category: "Art",
            sort: "price",
            khmerSearchEnabled: true,
          }),
        ),
      ).toEqual(["cheap", "book"]);
      expect(
        discoverProducts([book], locale, {
          query: "ផ្ទះឈើ",
          khmerSearchEnabled: false,
        }),
      ).toEqual([]);
    }
  });
});

it("uses the serialized catalog vocabulary when browser ICU cannot segment Khmer", () => {
  const vocabulary = catalogSearchWords([book], true);
  expect(vocabulary).toEqual(expect.arrayContaining(["ផ្ទះ", "ឈើ"]));
  expect(catalogSearchWords([book], false)).toBeUndefined();
  const ctor = vi.spyOn(Intl, "Segmenter").mockImplementation(function () {
    throw Error("no dictionary");
  });
  expect(searchProducts([book], "ផ្ទះឈើ", true, vocabulary)).toEqual([book]);
  expect(
    searchProducts([book], "ផ្ទះឈើ GUIDE-01", true, vocabulary),
  ).toEqual([book]);
  expect(
    searchProducts([book], "ផ្ទះមិនស្គាល់ឈើ", true, vocabulary),
  ).toEqual([]);
  expect(ctor).not.toHaveBeenCalled();
  expect(searchProducts([book], "ផ្ទះឈើ", true, [])).toEqual([]);
});
