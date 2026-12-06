import { expect, it } from "vitest";
import { product } from "./fixtures";
import {
  withEbookPricing,
  validateEbook,
} from "../../src/domain/book-authoring";
import { isOrderable } from "../../src/domain/catalog";
import { quoteCart } from "../../src/domain/quote";
import { sponsorshipEligible } from "../../src/domain/sponsorship";
import { bookShareEligible } from "../../src/domain/book-share";
import { productSchema } from "../../src/domain/validation";
import type { BookResource } from "../../src/domain/book-resources";
const pdf: BookResource = {
  id: "pdf",
  url: "/media/book.pdf",
  format: "pdf",
  language: "km",
  kind: "full",
  shops: ["en", "km"],
};
const ebook = () =>
  withEbookPricing(product({ ebookOnly: true, resources: [pdf] }));
it("requires the explicit eBook format; free printed books still order normally", () => {
  const physical = product({ price: 0, available: 10 });
  expect(isOrderable(physical)).toBe(true);
  expect(
    quoteCart([physical], [{ productId: physical.id, quantity: 1 }], "en")
      .total,
  ).toBe(0);
  expect(isOrderable(ebook())).toBe(false);
  expect(sponsorshipEligible(ebook())).toBe(false);
  expect(bookShareEligible(ebook())).toBe(false);
  expect(productSchema.parse(ebook()).ebookOnly).toBe(true);
});
it("requires a valid full PDF in every published shop; audio and samples alone do not qualify", () => {
  expect(() => validateEbook(ebook())).not.toThrow();
  for (const resources of [
    [],
    [{ ...pdf, kind: "sample" as const }],
    [{ ...pdf, format: "audio" as const }],
    [{ ...pdf, shops: ["en" as const] }],
    [{ ...pdf, url: "javascript:alert(1)" }],
  ])
    expect(() => validateEbook({ ...ebook(), resources })).toThrow(
      "full-book PDF",
    );
  expect(() =>
    validateEbook({ ...ebook(), active: false, resources: [] }),
  ).not.toThrow();
  expect(() =>
    validateEbook({
      ...ebook(),
      resources: [
        pdf,
        {
          ...pdf,
          id: "audio",
          format: "audio",
          url: "https://example.test/listen",
        },
      ],
    }),
  ).not.toThrow();
});
it("checks every price policy and disallows physical components without rewriting inventory", () => {
  const p = ebook();
  expect(p.managed).toBe(true);
  expect(p.weightGrams).toBe(500);
  expect(() => validateEbook({ ...p, price: 1 })).toThrow("must be free");
  expect(() => validateEbook({ ...p, posPrice: 1 })).toThrow("must be free");
  expect(() => validateEbook({ ...p, posChoices: [1] })).toThrow(
    "must be free",
  );
  expect(() =>
    validateEbook({
      ...p,
      localePolicies: {
        km: {
          price: 1,
          posPrice: null,
          choices: [],
          posChoices: [],
          taxBps: 0,
          posTaxBps: 0,
        },
      },
    }),
  ).toThrow("must be free");
  expect(() =>
    validateEbook({
      ...p,
      components: [{ productId: "physical", quantity: 1 }],
    }),
  ).toThrow("bundle components");
});
it("blocks web/POS/approved-price/bundle bypasses at quotation", () => {
  const p = ebook();
  for (const channel of ["web", "pos"] as const) {
    expect(() =>
      quoteCart(
        [p],
        [{ productId: p.id, quantity: 1, chosenPrice: 0 }],
        "en",
        "delivery",
        channel,
        undefined,
        { [p.id]: 0 },
      ),
    ).toThrow("eBook only");
    const bundle = product({
      id: "set",
      components: [{ productId: p.id, quantity: 1 }],
    });
    expect(() =>
      quoteCart(
        [p, bundle],
        [{ productId: bundle.id, quantity: 1 }],
        "en",
        "pickup",
        channel,
      ),
    ).toThrow("component unavailable");
  }
});
