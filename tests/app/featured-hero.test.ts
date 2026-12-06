import { describe, expect, it } from "vitest";
import { product } from "./fixtures";
import { homeFiltered } from "../../src/domain/discovery";
import {
  FEATURED_BOOKS,
  accentColor,
  featuredBooks,
  subjectFit,
} from "../../src/server/book-images";

const params = (query: string) => new URLSearchParams(query);

describe("homepage hero", () => {
  it("shows only on the unfiltered homepage", () => {
    expect(homeFiltered(params(""), "/en")).toBe(false);
    expect(homeFiltered(params("sort=price"), "/km")).toBe(false);
    expect(homeFiltered(params("q=grace"), "/en")).toBe(true);
    expect(homeFiltered(params("category=Childrens"), "/en")).toBe(true);
    expect(homeFiltered(params("view=all"), "/km")).toBe(true);
    expect(homeFiltered(params(""), "/en/category/children")).toBe(true);
  });

  it("features the five newest books with images, skipping hidden ones", async () => {
    const books = Array.from({ length: 8 }, (_, i) =>
      product({
        id: `b${i}`,
        images: i === 3 ? [] : [`/covers/${i}.webp`],
        publishedAt: { en: `2026-0${i + 1}-01T00:00:00Z` },
        homeHidden: i === 6 ? ["en"] : undefined,
      }),
    );
    const featured = await featuredBooks(books, "en");
    expect(FEATURED_BOOKS).toBe(5);
    expect(featured.map((book) => book.id)).toEqual([
      "b7",
      "b5",
      "b4",
      "b2",
      "b1",
    ]);
    // Images outside the shop's media folders fall back to the default ground and brand accent.
    expect(featured[0]).toMatchObject({
      imageBackground: "#ebebeb",
      imageAccent: "#cf4c28",
      imageFit: 1,
    });
  });

  it("samples the cover's strongest colour, not its photo ground", () => {
    const ground = [235, 235, 235];
    const pixels: number[] = [];
    for (let i = 0; i < 64; i++) pixels.push(...ground);
    for (let i = 0; i < 12; i++) pixels.push(200, 30, 40);
    for (let i = 0; i < 4; i++) pixels.push(30, 60, 200);
    for (let i = 0; i < 20; i++) pixels.push(40, 40, 40);
    expect(accentColor(Uint8Array.from(pixels), 3, ground)).toBe("#c81e28");
  });

  it("has no accent for a plain or greyscale photo", () => {
    const ground = [240, 240, 240];
    const plain = Uint8Array.from([
      ...ground,
      ...ground,
      20,
      20,
      20,
      128,
      128,
      128,
    ]);
    expect(accentColor(plain, 3, ground)).toBeNull();
  });

  it("enlarges a cover only as far as the whole book stays in its frame", () => {
    const ground = [235, 235, 235];
    const photo = (from: number, to: number) => {
      const data = new Uint8Array(32 * 32 * 3);
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 32; x++) {
          const inside = x >= from && x <= to && y >= from && y <= to;
          data.set(inside ? [60, 90, 150] : ground, (y * 32 + x) * 3);
        }
      return data;
    };
    // A small book in a wide ground grows, up to the 1.3 limit.
    expect(subjectFit(photo(8, 23), 3, 32, ground)).toBe(1.3);
    // A book that nearly fills the photo grows only a little.
    expect(subjectFit(photo(2, 29), 3, 32, ground)).toBe(1.03);
    // A photo filled edge to edge, or plain ground, is left as it is.
    expect(subjectFit(photo(0, 31), 3, 32, ground)).toBe(1);
    expect(subjectFit(photo(40, 40), 3, 32, ground)).toBe(1);
  });
});
