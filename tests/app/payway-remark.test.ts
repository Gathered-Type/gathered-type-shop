import { expect, it } from "vitest";
import { paywayRemark, REMARK_LIMIT } from "../../src/server/payway-remark";
import type { Quote, QuoteLine } from "../../src/domain/types";

const graphemes = new Intl.Segmenter("km", { granularity: "grapheme" });
const length = (text: string) => Array.from(graphemes.segment(text)).length;

function line(title: string, quantity: number, unit = 350): QuoteLine {
  return {
    productId: title,
    sku: title,
    title,
    quantity,
    unit,
    discount: 0,
    tax: 0,
    gross: unit * quantity,
    weightGrams: 200,
    components: [],
    managed: true,
    backorder: false,
  };
}
function quote(lines: QuoteLine[], extra: Partial<Quote> = {}): Quote {
  const subtotal = lines.reduce((sum, l) => sum + l.gross, 0);
  const shipping = extra.shipping ?? 0;
  return {
    lines,
    subtotal,
    discount: 0,
    shipping,
    shippingTax: 0,
    tax: 0,
    total: subtotal + shipping,
    weightGrams: 200,
    method: "pickup",
    currency: "USD",
    version: "fixture",
    coupon: "",
    channel: "web",
    ...extra,
  };
}

it("summarizes the reported delivery order with its quantity, delivery fee and order number", () => {
  expect(
    paywayRemark(
      quote([line("Sample Book", 4)], {
        method: "delivery",
        shipping: 550,
      }),
      "GT-260101-1234ABCD",
      "en",
    ),
  ).toBe(
    "4 x Sample Book; Delivery $5.50; GT-260101-1234ABCD",
  );
});

it("lists every book of a pickup order and keeps Khmer titles and labels", () => {
  expect(
    paywayRemark(
      quote([line("A book", 2), line("A second book", 1)]),
      "TEST-1",
      "en",
    ),
  ).toBe("2 x A book, 1 x A second book; Pick up at our office; TEST-1");
  expect(
    paywayRemark(
      quote([line("សៀវភៅគំរូសម្រាប់អ្នកអាន និង ក្រុមសិក្សា", 1)], {
        method: "delivery",
        shipping: 500,
      }),
      "TEST-2",
      "km",
    ),
  ).toBe("1 x សៀវភៅគំរូសម្រាប់អ្នកអាន និង ក្រុមសិក្សា; ការដឹកជញ្ជូន $5.00; TEST-2");
});

it("names tax added on top, free delivery and digital-only orders without inventing a handover", () => {
  expect(
    paywayRemark(
      quote([line("A book", 1, 1000)], {
        method: "delivery",
        shipping: 550,
        shippingTax: 50,
        tax: 150,
        total: 1650,
        taxMode: "added",
        taxRateBps: 1000,
      }),
      "TEST-3",
      "en",
    ),
  ).toBe("1 x A book; Delivery $5.00; Tax (10%) $1.50; TEST-3");
  expect(
    paywayRemark(
      quote([line("A book", 1)], { method: "delivery" }),
      "TEST-4",
      "en",
    ),
  ).toBe("1 x A book; Delivery; TEST-4");
  expect(
    paywayRemark(
      quote([line("An ebook", 1)], { requiresShipping: false }),
      "TEST-5",
      "km",
    ),
  ).toBe("1 x An ebook; TEST-5");
});

it("keeps a large order readable: counts the books that do not fit and always keeps the order number", () => {
  const books = Array.from({ length: 30 }, (_, i) =>
    line(`សៀវភៅសម្រាប់ក្រុមជំនុំ និងគ្រួសារ លេខ ${i + 1}`, i + 1),
  );
  const remark = paywayRemark(
    quote(books, { method: "delivery", shipping: 500 }),
    "GT-260101-1234ABCD",
    "km",
  );
  expect(length(remark)).toBeLessThanOrEqual(REMARK_LIMIT);
  expect(remark).toMatch(/^1 x សៀវភៅសម្រាប់ក្រុមជំនុំ និងគ្រួសារ លេខ 1, /);
  const shown = remark.split("; ")[0].split(", ").length;
  expect(remark).toContain(` (+${30 - shown}); ការដឹកជញ្ជូន $5.00; `);
  expect(remark.endsWith("; GT-260101-1234ABCD")).toBe(true);
});

it("shortens one very long title on a grapheme boundary and removes line breaks", () => {
  const title = "សៀវភៅគំរូ ".repeat(80);
  const remark = paywayRemark(
    quote([line(title, 1), line("Second", 1)]),
    "TEST-6",
    "km",
  );
  expect(length(remark)).toBeLessThanOrEqual(REMARK_LIMIT);
  expect(remark).toMatch(/^1 x សៀវភៅគំរូ .*\.\.\. \(\+1\); មកយកនៅការិយាល័យ; TEST-6$/);
  // Every kept character is a whole grapheme of the original title.
  const kept = remark.slice(4, remark.indexOf("..."));
  expect(title.startsWith(kept)).toBe(true);
  expect(
    paywayRemark(quote([line("Line one\nLine two\tthree", 1)]), "TEST-7", "en"),
  ).toBe("1 x Line one Line two three; Pick up at our office; TEST-7");
});
