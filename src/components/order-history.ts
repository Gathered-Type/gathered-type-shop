import brand from "@/domain/brand.json";
import type { CartItem, Locale } from "@/domain/types";
import { loadCart, saveCart } from "./selection-store";
// Orders placed in this browser, so a customer can return to an unpaid order
// without its email. Only each order's private link details are kept.
export const ORDERS_KEY = `${brand.site.namespace}-orders-v1`;
// Books from a bank-paid order stay in the selection until the payment is
// confirmed, so leaving ABA PayWay never loses them.
const UNTIL_PAID_KEY = `${brand.site.namespace}-until-paid-v1`;
export type SavedOrder = {
  id: string;
  token: string;
  reference: string;
  locale: Locale;
  displayLocale?: string;
  placedAt: string;
};
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without browser storage the order email remains the way back.
  }
}
export function loadOrders(): SavedOrder[] {
  const list = read<unknown>(ORDERS_KEY, []);
  return Array.isArray(list)
    ? list.filter(
        (o): o is SavedOrder =>
          !!o &&
          typeof o.id === "string" &&
          typeof o.token === "string" &&
          typeof o.reference === "string",
      )
    : [];
}
export function rememberOrder(order: SavedOrder) {
  const others = loadOrders().filter((o) => o.id !== order.id);
  const known = loadOrders().find((o) => o.id === order.id);
  write(ORDERS_KEY, [known ?? order, ...others].slice(0, 20));
}
export function forgetOrder(id: string) {
  write(
    ORDERS_KEY,
    loadOrders().filter((o) => o.id !== id),
  );
}
export function keepUntilPaid(orderId: string, items: CartItem[]) {
  write(UNTIL_PAID_KEY, {
    ...read<Record<string, string[]>>(UNTIL_PAID_KEY, {}),
    [orderId]: items.map((i) => i.productId),
  });
}
// Once an order is paid, its books leave the selection; books added since stay.
export function settlePaid(orderId: string) {
  const pending = read<Record<string, string[]>>(UNTIL_PAID_KEY, {});
  const ordered = pending[orderId];
  if (!ordered) return;
  saveCart(loadCart().filter((i) => !ordered.includes(i.productId)));
  delete pending[orderId];
  write(UNTIL_PAID_KEY, pending);
}
export function orderLink(o: Pick<SavedOrder, "id" | "token" | "locale" | "displayLocale">) {
  return `/${o.displayLocale || o.locale}/orders/${o.id}#${o.token}`;
}
