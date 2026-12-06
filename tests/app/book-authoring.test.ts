import { it, expect } from "vitest";
import {
  newBook,
  setBookLanguage,
  validateBookIdentity,
  validateUnifiedPrice,
  withBookSlugs,
  bookPriceLocale,
} from "../../src/domain/book-authoring";
it("keeps a translated English book out of the Khmer shop", () => {
  const p = setBookLanguage(
    { ...newBook("test"), sku: "ISBN-1", title: { en: "A book", km: "សៀវភៅ" } },
    "en",
  );
  expect(p.visible).toEqual(["en"]);
  expect(() => validateBookIdentity({ ...p, visible: ["en", "km"] })).toThrow(
    "English shop",
  );
  expect(() => validateBookIdentity(p)).not.toThrow();
});
it("needs no Khmer title for an English book and saves it without one", () => {
  const p = setBookLanguage(
    { ...newBook("test"), sku: "ISBN-2", title: { en: "A book", km: "" } },
    "en",
  );
  expect(() => validateBookIdentity(withBookSlugs(p))).not.toThrow();
  // A Khmer translation is its own book, so an English book keeps no Khmer title.
  const saved = withBookSlugs({ ...p, title: { en: "A book", km: "សៀវភៅ" } });
  expect(JSON.stringify(saved.title)).toBe('{"en":"A book"}');
  // Khmer and bilingual books keep both titles.
  for (const language of ["km", "bilingual"] as const)
    expect(
      withBookSlugs(
        setBookLanguage(
          { ...p, title: { en: "A book", km: "សៀវភៅ" } },
          language,
        ),
      ).title.km,
    ).toBe("សៀវភៅ");
});
it("uses an enabled shop for pricing when a Khmer book is only listed in English", () => {
  const p = {
    ...setBookLanguage(
      { ...newBook("test"), sku: "KH-EN", title: { km: "សៀវភៅ", en: "Book" } },
      "km",
    ),
    visible: ["en" as const],
  };
  expect(bookPriceLocale(p)).toBe("en");
  expect(() => validateBookIdentity({ ...p, visible: [] })).not.toThrow();
});
it("defaults Khmer books to both shops and requires both titles, including drafts", () => {
  const p = withBookSlugs(
    setBookLanguage(
      {
        ...newBook("test"),
        sku: "KH-1",
        title: { km: "សៀវភៅ សាកល្បង", en: "Test book" },
      },
      "km",
    ),
  );
  expect(p.visible).toEqual(["en", "km"]);
  expect(p.slug.en).toBe("test-book");
  expect(p.slug.km).toContain("សៀវភៅ");
  expect(() => validateBookIdentity(p)).not.toThrow();
  for (const active of [true, false]) {
    expect(() =>
      validateBookIdentity({
        ...p,
        active,
        title: { km: p.title.km, en: "  " },
      }),
    ).toThrow("English translation");
    expect(() =>
      validateBookIdentity({
        ...p,
        active,
        title: { en: p.title.en, km: "  " },
      }),
    ).toThrow("Khmer title");
  }
  expect(() =>
    validateBookIdentity(
      { ...p, bookLanguage: undefined, title: { km: p.title.km } },
      false,
    ),
  ).not.toThrow();
});
it("requires the printed title, preserves explicit URLs and permits unpublished drafts", () => {
  const p = setBookLanguage(
    {
      ...newBook("test"),
      sku: "TEST",
      title: { en: "English" },
      slug: { en: "chosen-url" },
    },
    "km",
  );
  expect(() => validateBookIdentity(p)).toThrow("Khmer title");
  const english = {
    ...p,
    bookLanguage: "en" as const,
    visible: [],
    active: false,
  };
  expect(() => validateBookIdentity(english)).not.toThrow();
  expect(withBookSlugs({ ...english, visible: ["en"] }).slug.en).toBe(
    "chosen-url",
  );
});
it("gives a book one price in every shop", () => {
  const policy = {
    price: 500,
    taxBps: 0,
    choices: [],
    posPrice: null,
    posChoices: [],
    posTaxBps: 0,
  };
  const p = { ...newBook("test"), price: 500 };
  expect(() =>
    validateUnifiedPrice({
      ...p,
      localePolicies: { en: { ...policy, taxBps: 1000 }, km: policy },
    }),
  ).not.toThrow();
  // Tax and sponsorship suggestions may differ by shop; the price may not.
  expect(() =>
    validateUnifiedPrice({
      ...p,
      localePolicies: { en: { ...policy, price: 595 }, km: policy },
    }),
  ).toThrow("one price in every shop");
  expect(() => validateUnifiedPrice(p)).not.toThrow();
});
