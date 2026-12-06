import type { Order } from "../../src/domain/types";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { quoteCart } from "../../src/domain/quote";
import { cashSettlement } from "../../src/domain/money";
import { product } from "./fixtures";

export function receiptOrder(count = 1, locale: "en" | "km" = "en"): Order {
  const products = Array.from({ length: count }, (_, i) =>
    product({
      id: `receipt-${i}`,
      sku: `BOOK-${i + 1}`,
      price: 350,
      posTaxBps: 1000,
      title: {
        en: `A helpful book ${i + 1}`,
        km: `សៀវភៅសម្រាប់ការអាន ${i + 1}`,
      },
    }),
  );
  const quote = quoteCart(
    products,
    products.map((p) => ({ productId: p.id, quantity: 2 })),
    locale,
    "delivery",
    "web",
    { code: "WELCOME", type: "percent", amount: 1000, minimum: 0 },
  );
  return {
    id: "10000000-0000-4000-8000-000000000001",
    reference: "TEST-RECEIPT-01",
    receipt: {
      ...originalReceiptIdentity,
      displayName: "Sample Bookshop",
      legalName: "Sample Legal Business Ltd.",
      address: "123 Sample Street\nExample Borough",
      phone: "+1 202 555 0100",
      email: "shop@example.test",
      website: "example.test",
      registration: "SAMPLE-TAX-123",
    },
    channel: "pos",
    locale,
    customer: {
      name: "Sample Customer / អតិថិជន",
      email: "buyer@example.test",
      organization: "Sample organization",
      phone: "+1 202 555 0107",
      address: "456 Test Road",
      city: "Example Borough",
      notes: "PRIVATE INTERNAL CUSTOMER NOTES MUST NOT APPEAR",
    },
    quote,
    payment: "confirmed",
    fulfillment: "collected",
    method: "cash",
    state: "placed",
    cash: cashSettlement(
      quote.total,
      [{ currency: "USD", amount: quote.total + 100 }],
      4200,
      "KHR",
    ),
    created_at: "2037-04-05T04:15:00.000Z",
    exception: null,
    refunded: 0,
    returned: {},
  };
}
