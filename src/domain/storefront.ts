import type { Locale } from "./types";
export type SelectionMode = "favorites" | "cart";
export type StorefrontSettings = {
  selectionMode: SelectionMode;
  donationMode: boolean;
  hideOutOfStock: boolean;
  lowStockThreshold: number;
  /** Ask for a name plus phone or email before free eBook/audio downloads. */
  downloadSignup: boolean;
  /** Optional Khmer-aware catalog matching across shop, staff and prepared POS. */
  khmerSearchEnabled: boolean;
};
export const defaultStorefrontSettings: StorefrontSettings = {
  selectionMode: "favorites",
  donationMode: false,
  hideOutOfStock: true,
  lowStockThreshold: 100,
  downloadSignup: true,
  khmerSearchEnabled: true,
};
export function normalizeStorefrontSettings(
  data: Partial<StorefrontSettings> = {},
): StorefrontSettings {
  const threshold = data.lowStockThreshold;
  return {
    donationMode: data.donationMode === true,
    selectionMode:
      data.selectionMode === "cart"
        ? "cart"
        : defaultStorefrontSettings.selectionMode,
    hideOutOfStock:
      typeof data.hideOutOfStock === "boolean"
        ? data.hideOutOfStock
        : defaultStorefrontSettings.hideOutOfStock,
    lowStockThreshold:
      typeof threshold === "number" &&
      Number.isSafeInteger(threshold) &&
      threshold >= 0 &&
      threshold <= 1_000_000
        ? threshold
        : defaultStorefrontSettings.lowStockThreshold,
    khmerSearchEnabled:
      typeof data.khmerSearchEnabled === "boolean"
        ? data.khmerSearchEnabled
        : defaultStorefrontSettings.khmerSearchEnabled,
    downloadSignup:
      typeof data.downloadSignup === "boolean"
        ? data.downloadSignup
        : defaultStorefrontSettings.downloadSignup,
  };
}
export function selectionPath(locale: string, mode: SelectionMode) {
  return `/${locale}/${mode === "favorites" ? "favorites" : "cart"}`;
}
export function selectionWords(locale: Locale, mode: SelectionMode) {
  if (mode === "favorites")
    return locale === "en"
      ? {
          name: "Favorites",
          add: "Add to favorites",
          saved: "Saved to favorites",
          remove: "Remove from favorites",
          empty: "Your favorites list is empty",
          help: "Save the books you like, then order when you are ready.",
        }
      : {
          name: "បញ្ជីចំណូលចិត្ត",
          add: "បន្ថែមទៅបញ្ជីចំណូលចិត្ត",
          saved: "បានរក្សាទុកក្នុងបញ្ជីចំណូលចិត្ត",
          remove: "លុបពីបញ្ជីចំណូលចិត្ត",
          empty: "បញ្ជីចំណូលចិត្តរបស់អ្នកទទេ",
          help: "រក្សាទុកសៀវភៅដែលអ្នកចូលចិត្ត រួចបញ្ជាទិញនៅពេលរួចរាល់។",
        };
  return locale === "en"
    ? {
        name: "Cart",
        add: "Add to cart",
        saved: "Added to cart",
        remove: "Remove",
        empty: "Your cart is empty",
        help: "Review your books and quantities before checkout.",
      }
    : {
        name: "កន្ត្រក",
        add: "ដាក់ក្នុងកន្ត្រក",
        saved: "បានដាក់ក្នុងកន្ត្រក",
        remove: "លុបចេញ",
        empty: "កន្ត្រករបស់អ្នកទទេ",
        help: "ពិនិត្យសៀវភៅ និងចំនួន មុនពេលបញ្ជាទិញ។",
      };
}
