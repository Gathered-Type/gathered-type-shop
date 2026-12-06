import type { Product, CartItem, Quote, Order } from "./types";
import { integer, percent, rounded } from "./money";
export type SponsorshipRequest = { reason: string; soughtElsewhere: boolean };
export type SponsorshipStaffNote = {
  id: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  text: string;
};
export type StaffSponsorshipOrder = Order & {
  staffNotes?: SponsorshipStaffNote[];
};
export type Sponsorship = {
  status: "pending" | "offered" | "accepted" | "cancelled" | "expired";
  version: number;
  requestedAt: string;
  lines: {
    productId: string;
    regularUnit: number;
    requestedUnit: number;
    reason: string;
    soughtElsewhere: boolean;
  }[];
  regularQuote: Quote;
  requestedQuote: Quote;
  offeredQuote?: Quote;
  decision?: "approved" | "declined";
  note?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  expiresAt?: string;
  acceptedAt?: string;
};
export function isEnglishOnly(p: Product) {
  return (
    p.bookLanguage === "en" ||
    (!p.bookLanguage &&
      (!p.visible.includes("km") || p.homeHidden?.includes("km")))
  );
}
export function sponsorshipEligible(p: Product) {
  return !p.ebookOnly && !isEnglishOnly(p);
}
export function validSponsorship(request: SponsorshipRequest | undefined) {
  return (
    !!request &&
    typeof request.reason === "string" &&
    request.reason.trim().length >= 10 &&
    request.reason.length <= 3000 &&
    typeof request.soughtElsewhere === "boolean"
  );
}
export function requestsSponsorship(items: CartItem[]) {
  return items.some((i) => i.sponsorship !== undefined);
}

// Keep delivery (including its tax) separate from book prices in staff review.
// These are saved quote amounts; no catalog repricing or floating-point math.
export function sponsorshipCosts(q: Quote) {
  return {
    books: q.subtotal - q.discount,
    bookTax: q.taxMode === "added" ? q.tax - q.shippingTax : 0,
    delivery: q.shipping,
    total: q.total,
  };
}

// Percentages describe book prices only, using saved amounts in minor units.
// Mark rounded ratios so a nonzero contribution never looks exactly free.
export function sponsorshipDiscount(regular: number, contribution: number) {
  integer(regular);
  integer(contribution);
  if (contribution > regular) throw Error("Price exceeds the regular price.");
  const numerator = BigInt(regular - contribution) * 10000n;
  const bps = regular ? rounded(numerator, BigInt(regular)) : 0;
  const value = String(bps / 100);
  return {
    value,
    label: `${regular && numerator % BigInt(regular) ? "≈" : ""}${value}%`,
  };
}

// Staff enter up to two decimal places. Round the resulting price once per
// copy, half up to the nearest cent; submit that price to normal server review.
export function sponsorshipDiscountPrice(regular: number, value: string) {
  const text = value.trim();
  const error =
    "Enter a discount from 0 to 100%, with up to two decimal places.";
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) throw Error(error);
  const [whole, fraction = ""] = text.split(".");
  const bps = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
  if (bps > 10000) throw Error(error);
  return percent(regular, 10000 - bps);
}

// Sponsored orders have no coupon and fixed quantities/delivery, so the amount
// due is an exact sum: book prices, each line's tax when tax is added on top
// (rounded per line, as quotes do), and delivery. Server review still
// creates the final tax breakdown.
export function sponsorshipPreview(
  s: Sponsorship,
  prices: Record<string, number>,
) {
  const added = s.regularQuote.taxMode === "added";
  let subtotal = 0,
    tax = 0;
  for (const line of s.regularQuote.lines) {
    const request = s.lines.find((r) => r.productId === line.productId);
    const unit = request ? prices[line.productId] : line.unit;
    if (
      !Number.isSafeInteger(unit) ||
      unit < 0 ||
      (request && unit > request.regularUnit)
    )
      throw Error(
        "Enter an offered price between zero and the regular price for each requested book.",
      );
    subtotal += unit * line.quantity;
    if (added)
      tax += percent(unit * line.quantity, s.regularQuote.taxRateBps ?? 0);
  }
  const shipping = s.regularQuote.shipping,
    total = subtotal + tax + shipping;
  if (!Number.isSafeInteger(total))
    throw Error("The proposed total is too large.");
  return {
    subtotal,
    shipping,
    ...(added ? { tax } : {}),
    total,
    support: s.regularQuote.total - total,
  };
}
