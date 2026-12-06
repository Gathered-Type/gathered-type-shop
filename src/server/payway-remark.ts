import { words } from "@/components/i18n";
import { formatMoney } from "@/domain/money";
import { taxLabel, taxSummary } from "@/domain/tax";
import type { Locale, Quote } from "@/domain/types";

/**
 * Longest remark, in user-perceived characters. ABA publishes no limit for the
 * notification, so keep it short enough to read at a glance.
 */
export const REMARK_LIMIT = 250;

const graphemes = new Intl.Segmenter("km", { granularity: "grapheme" });
const length = (text: string) => Array.from(graphemes.segment(text)).length;
// Cut on grapheme boundaries so a Khmer subscript is never split from its base.
function cut(text: string, max: number) {
  const parts = Array.from(graphemes.segment(text), (s) => s.segment);
  if (parts.length <= max) return text;
  return `${parts
    .slice(0, Math.max(0, max - 3))
    .join("")
    .trimEnd()}...`;
}
const clean = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The order summary ABA shows as the remark in its merchant notifications:
 * each book with its quantity, the handover, any tax added on top and the
 * order number, for example
 * "4 x Sample Book; Delivery $5.50; GT-260101-1234ABCD".
 *
 * Plain ASCII separators and "x" keep the text in the form ABA has displayed;
 * titles stay in the order's language. Books that do not fit are counted as
 * "(+N)"; the order number always remains, so staff can open the full order.
 */
export function paywayRemark(
  quote: Quote,
  reference: string,
  locale: Locale,
): string {
  const label = words[locale];
  const tail: string[] = [];
  if (quote.requiresShipping !== false) {
    const delivery = taxSummary(quote).delivery;
    tail.push(
      quote.method === "delivery"
        ? delivery > 0
          ? `${label.shipping} ${formatMoney(delivery)}`
          : label.shipping
        : label.pickup,
    );
  }
  if (quote.taxMode === "added" && quote.tax > 0)
    tail.push(`${taxLabel(quote)![locale]} ${formatMoney(quote.tax)}`);
  tail.push(clean(reference));
  const suffix = tail.join("; ");
  const books = quote.lines.map((l) => `${l.quantity} x ${clean(l.title)}`);
  // Room for the books and their "; " separator; each step leaves room for
  // the "(+N)" count of the books after it.
  const room = REMARK_LIMIT - length(suffix) - 2;
  const shown: string[] = [];
  for (const [i, book] of books.entries()) {
    const rest = books.length - i - 1;
    const more = rest ? ` (+${rest})` : "";
    const next = [...shown, book].join(", ");
    if (length(next) + length(more) <= room) {
      shown.push(book);
      continue;
    }
    // Always name at least one book, shortened to fit.
    if (!shown.length) shown.push(cut(book, Math.max(8, room - length(more))));
    break;
  }
  const hidden = books.length - shown.length;
  const list = `${shown.join(", ")}${hidden ? ` (+${hidden})` : ""}`;
  return list ? `${list}; ${suffix}` : suffix;
}
