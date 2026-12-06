import { describe, expect, it } from "vitest";
import { product } from "./fixtures";
import {
  categoryKey,
  collectionsFor,
  discoverProducts,
  catalogPath,
  categoryFromPath,
} from "../../src/domain/discovery";

describe("catalog discovery", () => {
  const books = [
    product({
      id: "z",
      title: { en: "Zebra", km: "សៀវភៅ" },
      categories: ["Childrens", "Childrens Books"],
      homeHidden: ["en"],
    }),
    product({
      id: "a",
      title: { en: "Apple", km: "កុមារ" },
      categories: ["Childrens"],
      author: "Someone",
    }),
    product({
      id: "b",
      title: { en: "Book 10", km: "ផ្សេង" },
      categories: ["Reference"],
      barcodes: ["978123"],
    }),
    product({
      id: "c",
      title: { en: "Book 2", km: "ទៀត" },
      categories: ["Reference"],
    }),
  ];
  it("deduplicates imported aliases without counting one book twice", () => {
    expect(
      collectionsFor(books, "en").find((c) => c.key === "children")?.count,
    ).toBe(2);
    expect(categoryKey("កុ\u200bមារ")).toBe("children");
  });
  it("keeps featured books in home discovery while honoring explicit home visibility", () => {
    expect(
      discoverProducts(books, "en", { home: true }).map((p) => p.id),
    ).toEqual(["a", "c", "b"]);
    for (const locale of ["en", "km"] as const) {
      const ids = discoverProducts(books, locale, { home: true }).map(
        (p) => p.id,
      );
      expect(ids.filter((id) => id === "a")).toHaveLength(1);
      expect(ids.includes("z")).toBe(locale === "km");
    }
    expect(
      discoverProducts(books, "en", {
        home: true,
        category: "children",
      }).map((p) => p.id),
    ).toEqual(["a", "z"]);
    expect(
      discoverProducts(books, "en", {
        home: true,
        query: "Apple",
      }).map((p) => p.id),
    ).toEqual(["a"]);
  });
  it("restores the complete set and applies numeric title ordering", () => {
    expect(discoverProducts(books, "en", {}).map((p) => p.id)).toEqual([
      "a",
      "c",
      "b",
      "z",
    ]);
    expect(
      discoverProducts(books, "en", { category: "reference" }).map((p) => p.id),
    ).toEqual(["c", "b"]);
  });
  it("searches translated titles, authors and barcodes", () => {
    for (const [query, id] of [
      ["កុមារ", "a"],
      ["someone", "a"],
      ["978123", "b"],
    ]) {
      expect(discoverProducts(books, "en", { query }).map((p) => p.id)).toEqual(
        [id],
      );
    }
  });
  it("uses the serialized locale order even when client collation differs", () => {
    expect(
      discoverProducts(books, "km", { titleOrder: ["b", "a", "z", "c"] }).map(
        (p) => p.id,
      ),
    ).toEqual(["b", "a", "z", "c"]);
  });
  it("builds recoverable URL state with canonical category keys", () => {
    const path = catalogPath("en", {
      category: "Childrens Books",
      query: "  faith  ",
      sort: "price",
      limit: 48,
    });
    expect(path).toBe(
      "/en/category/children?q=faith&sort=price&limit=48#books",
    );
    expect(categoryFromPath("/en/category/children")).toBe("children");
    expect(catalogPath("km", { all: true })).toBe("/km?view=all#books");
  });
  it("uses server demand order through filtering with localized alphabetical fallbacks", () => {
    for (const sort of ["popular", "hot"]) {
      expect(
        discoverProducts(books, "en", {
          sort,
          popularOrder: ["b", "z", "a", "c"],
          hotOrder: ["b", "z", "a", "c"],
          category: "children",
        }).map((p) => p.id),
      ).toEqual(["z", "a"]);
      expect(
        discoverProducts(books, "km", {
          sort,
          titleOrder: ["z", "b", "c", "a"],
        }).map((p) => p.id),
      ).toEqual(["z", "b", "c", "a"]);
      expect(catalogPath("en", { sort, all: true })).toBe(
        `/en?sort=${sort}&view=all#books`,
      );
    }
  });
});
