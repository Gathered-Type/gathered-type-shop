import type { Order } from "../../src/domain/types";

export function stabilityOrder(): Order {
  return {
    id: "synthetic-stability-order",
    reference: "BETA-STABILITY-ORDER",
    channel: "web",
    locale: "en",
    customer: { name: "Stability test customer", phone: "+12025550100" },
    state: "placed",
    method: "payway",
    payment: "confirmed",
    fulfillment: "unfulfilled",
    refunded: 0,
    returned: {},
    exception: null,
    created_at: new Date().toISOString(),
    quote: {
      lines: Array.from({ length: 4 }, (_, i) => ({
        productId: "stability-book-" + i,
        sku: "BETA-STABILITY-" + i,
        title:
          i === 0
            ? "A long bilingual book title សៀវភៅ for checking the expanded preview"
            : "Stability book " + i,
        quantity: 1,
        unit: 350,
        gross: 350,
        tax: 0,
        discount: 0,
        weightGrams: 500,
        managed: false,
        backorder: false,
        components: [],
      })),
      subtotal: 1400,
      total: 1400,
      discount: 0,
      shipping: 0,
      shippingTax: 0,
      tax: 0,
      weightGrams: 2000,
      method: "pickup",
      currency: "USD",
      channel: "web",
      coupon: "",
      version: "synthetic-v1",
    },
  };
}
