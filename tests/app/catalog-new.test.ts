import { expect, it } from "vitest";
import { isNewBook, publicationDates } from "../../src/domain/catalog";
import { product } from "./fixtures";

it("expires New at exactly two calendar months, clamping month ends and leap years", () => {
  for (const [now, cutoff] of [
    ["2026-10-26T10:00:00Z", "2026-08-26T10:00:00Z"],
    ["2026-04-30T10:00:00Z", "2026-02-28T10:00:00Z"],
    ["2024-04-30T10:00:00Z", "2024-02-29T10:00:00Z"],
    ["2026-01-31T10:00:00Z", "2025-11-30T10:00:00Z"],
  ]) {
    const date = new Date(now);
    const book = (timestamp: string) =>
      product({ publishedAt: { en: timestamp } });
    expect(isNewBook(book(cutoff), "en", date)).toBe(false);
    expect(
      isNewBook(
        book(new Date(Date.parse(cutoff) + 1).toISOString()),
        "en",
        date,
      ),
    ).toBe(true);
    expect(isNewBook(book(now), "en", date)).toBe(true);
    expect(
      isNewBook(book(new Date(date.getTime() + 1).toISOString()), "en", date),
    ).toBe(false);
  }
});

it("requires a known first-publication date in the visible active shop language", () => {
  const now = new Date("2026-10-26T10:00:00Z");
  const p = product({
    publishedAt: { en: "2026-10-01T00:00:00Z", km: "2020-01-01T00:00:00Z" },
  });
  expect(isNewBook(p, "en", now)).toBe(true);
  expect(isNewBook(p, "km", now)).toBe(false);
  for (const publishedAt of [undefined, {}, { en: "invalid" }])
    expect(isNewBook({ ...p, publishedAt }, "en", now)).toBe(false);
  expect(isNewBook({ ...p, active: false }, "en", now)).toBe(false);
  expect(isNewBook({ ...p, visible: ["km"] }, "en", now)).toBe(false);
});

it("stamps first shop publication on the server, preserving originals through edits and republishing", () => {
  const now = new Date("2026-10-26T10:00:00Z");
  const p = product({ publishedAt: { en: "2099-01-01T00:00:00Z" } });
  expect(publicationDates(p, undefined, now)).toEqual({
    en: now.toISOString(),
    km: now.toISOString(),
  });
  expect(publicationDates({ ...p, active: false }, undefined, now)).toEqual({});
  const old = product({
    visible: ["en"],
    publishedAt: { en: "2020-01-01T00:00:00Z" },
  });
  expect(publicationDates(p, old, now)).toEqual({
    en: old.publishedAt!.en,
    km: now.toISOString(),
  });
  expect(publicationDates(p, { ...old, active: false }, now).en).toBe(
    old.publishedAt!.en,
  );
  // An old record with an unknown date must not become New just by saving it.
  expect(publicationDates(p, product(), now)).toEqual({});
});
