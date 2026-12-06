import { expect, it } from "vitest";
import { product } from "./fixtures";
import { quoteCart } from "../../src/domain/quote";
import {
  sponsorshipCosts,
  sponsorshipDiscount,
  sponsorshipDiscountPrice,
  sponsorshipPreview,
} from "../../src/domain/sponsorship";
const reason = {
  reason: "We need sponsorship for these books.",
  soughtElsewhere: false,
};
it("shows full and partial book discounts, marking rounded ratios", () => {
  expect(sponsorshipDiscount(25, 0).label).toBe("100%");
  expect(sponsorshipDiscount(500, 200).label).toBe("60%");
  expect(sponsorshipDiscount(300, 200).label).toBe("≈33.33%");
  expect(sponsorshipDiscount(500, 500).label).toBe("0%");
  expect(sponsorshipDiscount(0, 0).label).toBe("0%");
  expect(sponsorshipDiscount(100000000, 1).label).toBe("≈100%");
  expect(() => sponsorshipDiscount(500, 501)).toThrow();
});
it("turns percentages into one exact price per copy, rounding half up", () => {
  expect(sponsorshipDiscountPrice(500, "0")).toBe(500);
  expect(sponsorshipDiscountPrice(500, "100")).toBe(0);
  expect(sponsorshipDiscountPrice(500, "60")).toBe(200);
  expect(sponsorshipDiscountPrice(300, "33.33")).toBe(200);
  expect(sponsorshipDiscountPrice(25, "50")).toBe(13);
  expect(sponsorshipDiscount(25, 13).label).toBe("48%");
  expect(sponsorshipDiscountPrice(100000000, "99.99")).toBe(10000);
  for (let bps = 0; bps <= 10000; bps += 25) {
    const unit = sponsorshipDiscountPrice(333, String(bps / 100));
    expect(Number.isSafeInteger(unit)).toBe(true);
    expect(unit).toBeGreaterThanOrEqual(0);
    expect(unit).toBeLessThanOrEqual(333);
  }
});
it.each(["", " ", "-1", "101", "100.01", "50.555", "5e1", "NaN", "50%"])(
  "rejects invalid percentage %j instead of reusing an older valid offer",
  (value) =>
    expect(() => sponsorshipDiscountPrice(500, value)).toThrow(
      "Enter a discount",
    ),
);
it("distinguishes a 25-cent book from a free-book request owing 5.50 for delivery", () => {
  const p = product({ price: 25, weightGrams: 100 });
  const regular = quoteCart(
    [p],
    [{ productId: p.id, quantity: 1 }],
    "km",
    "delivery",
  );
  const requested = quoteCart(
    [p],
    [{ productId: p.id, quantity: 1, chosenPrice: 0, sponsorship: reason }],
    "km",
    "delivery",
  );
  expect(sponsorshipCosts(requested)).toEqual({
    books: 0,
    bookTax: 0,
    delivery: 550,
    total: 550,
  });
  expect(regular.total - requested.total).toBe(25);
  expect(
    sponsorshipCosts(
      quoteCart(
        [p],
        [{ productId: p.id, quantity: 1, chosenPrice: 0, sponsorship: reason }],
        "km",
        "pickup",
      ),
    ),
  ).toEqual({ books: 0, bookTax: 0, delivery: 0, total: 0 });
});
it.each(["included", "added", "none"] as const)(
  "keeps %s tax, mixed regular books and proposed prices consistent with the saved quote",
  (mode) => {
    const p = product({
      price: 250,
      taxMode: mode === "included" ? undefined : mode,
      weightGrams: 100,
    });
    const other = product({
      id: "english",
      sku: "EN",
      bookLanguage: "en",
      price: 500,
      taxMode: mode === "included" ? undefined : mode,
      weightGrams: 100,
    });
    const items = [
      { productId: p.id, quantity: 3, chosenPrice: 100, sponsorship: reason },
      { productId: other.id, quantity: 1 },
    ];
    const regular = quoteCart(
      [p, other],
      items.map(({ productId, quantity }) => ({ productId, quantity })),
      "en",
      "delivery",
    );
    const requested = quoteCart([p, other], items, "en", "delivery");
    const costs = sponsorshipCosts(requested);
    expect(costs.books).toBe(800);
    expect(costs.books + costs.bookTax + costs.delivery).toBe(costs.total);
    const s = {
      status: "pending" as const,
      version: 1,
      requestedAt: new Date().toISOString(),
      lines: [
        { productId: p.id, regularUnit: 250, requestedUnit: 100, ...reason },
      ],
      regularQuote: regular,
      requestedQuote: requested,
    };
    const preview = sponsorshipPreview(s, { [p.id]: 200 });
    const offered = quoteCart(
      [p, other],
      items,
      "en",
      "delivery",
      "web",
      undefined,
      { [p.id]: 200 },
    );
    expect(preview.total).toBe(offered.total);
    expect(preview.support).toBe(regular.total - offered.total);
    const offeredCosts = sponsorshipCosts(offered);
    expect(
      offeredCosts.books + offeredCosts.bookTax + offeredCosts.delivery,
    ).toBe(offeredCosts.total);
  },
);
