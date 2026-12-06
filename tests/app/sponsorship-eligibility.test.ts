import { expect, it } from "vitest";
import { product } from "./fixtures";
import { sponsorshipEligible } from "../../src/domain/sponsorship";
import { quoteCart } from "../../src/domain/quote";

const request = {
  reason: "Our church needs help obtaining these books.",
  soughtElsewhere: false,
};

it("allows Khmer books without suggestions in either shop, independently of visibility settings", () => {
  const book = product({ bookLanguage: "km", homeHidden: ["km"], choices: [] });
  expect(sponsorshipEligible(book)).toBe(true);
  for (const locale of ["en", "km"] as const) {
    const quote = quoteCart(
      [book],
      [
        {
          productId: book.id,
          quantity: 2,
          chosenPrice: 0,
          sponsorship: request,
        },
      ],
      locale,
    );
    expect(quote.requiresSponsorship).toBe(true);
    expect(quote.total).toBe(0);
  }
  expect(sponsorshipEligible({ ...book, bookLanguage: "bilingual" })).toBe(
    true,
  );
});

it("rejects English books even if listed in Khmer with lower suggestions, and excludes eBooks", () => {
  for (const book of [
    product({ bookLanguage: "en", choices: [0] }),
    product({ bookLanguage: "km", ebookOnly: true, price: 0 }),
  ]) {
    expect(sponsorshipEligible(book)).toBe(false);
    expect(() =>
      quoteCart(
        [book],
        [
          {
            productId: book.id,
            quantity: 1,
            chosenPrice: 0,
            sponsorship: request,
          },
        ],
        "en",
      ),
    ).toThrow();
  }
});

it("keeps validation, mixed regular-price lines and POS authority independent of web eligibility", () => {
  const book = product({ bookLanguage: "km", choices: [] });
  const english = product({
    id: "english",
    sku: "EN",
    bookLanguage: "en",
    price: 1000,
  });
  for (const item of [
    { productId: book.id, quantity: 1, chosenPrice: 100 },
    {
      productId: book.id,
      quantity: 1,
      chosenPrice: book.price,
      sponsorship: request,
    },
    { productId: book.id, quantity: 1, chosenPrice: -1, sponsorship: request },
  ])
    expect(() => quoteCart([book], [item], "en")).toThrow();
  const items = [
    { productId: book.id, quantity: 2, chosenPrice: 100, sponsorship: request },
    { productId: english.id, quantity: 1 },
  ];
  const q = quoteCart([book, english], items, "en");
  expect(q.requiresSponsorship).toBe(true);
  expect(q.total).toBe(1200);
  expect(q.lines[1].unit).toBe(1000);
  expect(() => quoteCart([book], [items[0]], "en", "pickup", "pos")).toThrow(
    "Price choice is not allowed",
  );
});

it("keeps ordinary free orders immediate and explicitly requested free books subject to review", () => {
  const book = product({ bookLanguage: "km", price: 0 });
  expect(
    quoteCart([book], [{ productId: book.id, quantity: 1 }], "km")
      .requiresSponsorship,
  ).toBeFalsy();
  expect(
    quoteCart(
      [book],
      [
        {
          productId: book.id,
          quantity: 1,
          chosenPrice: 0,
          sponsorship: request,
        },
      ],
      "km",
    ).requiresSponsorship,
  ).toBe(true);
});
