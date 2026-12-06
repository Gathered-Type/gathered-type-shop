import brand from "@/domain/brand.json" with { type: "json" };
import type { CartItem } from "@/domain/types";
import { trackAnalytics } from "@/lib/analytics-client";
// Keep the existing key: switching the visible vocabulary must never lose a selection.
export const CART_KEY = `${brand.site.namespace}-cart-v1`;
export function loadCart(): CartItem[] {
  try {
    const data = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    return Array.isArray(data)
      ? data.filter(
          (x) =>
            x &&
            typeof x.productId === "string" &&
            Number.isSafeInteger(x.quantity) &&
            x.quantity > 0,
        )
      : [];
  } catch {
    return [];
  }
}
export function saveCart(items: CartItem[]) {
  const before = loadCart();
  localStorage.setItem(CART_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event("cart-changed"));
  for (const item of items)
    if (
      item.quantity >
      (before.find((p) => p.productId === item.productId)?.quantity || 0)
    )
      trackAnalytics("selection_add", { productId: item.productId });
}
