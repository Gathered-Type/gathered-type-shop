import type { CartItem, OfflineSale, Product } from "../domain/types";
import { quoteCart } from "../domain/quote";
export function quoteDraft(
  products: Product[],
  items: CartItem[],
  canDiscount: boolean,
  discount?: OfflineSale["discount"],
) {
  if (
    discount &&
    (!canDiscount ||
      !discount.reason.trim() ||
      !Number.isSafeInteger(discount.amount) ||
      discount.amount < 0 ||
      (discount.type === "percent" && discount.amount > 10000))
  )
    throw Error(
      "Refresh POS discount access or ask a manager before completing the sale.",
    );
  return quoteCart(
    products,
    items,
    "en",
    "pickup",
    "pos",
    discount
      ? {
          code: `POS: ${discount.reason}`,
          type: discount.type,
          amount: discount.amount,
          minimum: 0,
        }
      : undefined,
  );
}
