import type { Page } from "@playwright/test";

export const terms = {
  id: "00000000-0000-4000-8000-000000000123",
  nameEn: "Fixture book shop",
  nameKm: "",
  archived: false,
  version: 1,
  discountBps: 1000,
  taxMode: "none",
  reportingDays: 30,
  contactPerson: "",
  phone: "",
  email: "",
  address: "",
  paymentNotes: "",
  notes: "",
};
export const overview = {
  currency: "USD",
  asOf: "2026-11-19",
  totals: {
    held: 40,
    retailValue: 21000,
    netValue: 20000,
    amountToCollect: 4000,
    deliveriesAwaitingSignature: 0,
    reportsDue: 0,
  },
  needsAttention: {
    unsignedDeliveries: [],
    reportsDue: [],
    unpaidBalances: [],
  },
  resellers: [
    {
      ...terms,
      held: 40,
      retailValue: 21000,
      netValue: 20000,
      balance: 4000,
      lastDelivery: null,
      lastReport: null,
      reportDue: false,
    },
  ],
};
export const account = {
  reseller: terms,
  terms,
  account: { currency: "USD", balance: 4000, entries: [] },
  holdings: [],
  timeline: [],
};
export const resellerEndpoint = "/shop-api/resellers";
export const resellerPath = "/staff/resellers#resellers/";
export const readOverview = (page: Page) =>
  page.route(
    (url) => url.pathname === resellerEndpoint,
    (route) => route.fulfill({ json: overview }),
  );

export const noteId = "00000000-0000-4000-8000-000000000567";
export const deliveryNote = {
  reseller: terms,
  terms,
  delivery: {
    id: noteId,
    resellerId: terms.id,
    kind: "delivery",
    deliveryKind: "delivery",
    state: "awaiting-signature",
    recipient: terms,
    reference: "DEL-000567",
    effectiveOn: "2026-11-19",
    retailTotal: 5000,
    taxEstimate: {
      currency: "USD",
      policy: { mode: "none", rateBps: 0 },
      netTotal: 4500,
      beforeTax: 4500,
      tax: 0,
      total: 4500,
    },
    contentsDigest: "layout-fixture",
    acknowledgement: null,
    lines: [
      {
        id: "line-1",
        productId: "book-1",
        sku: "BOOK-KM",
        title: { en: "The story of a book", km: "" },
        quantity: 5,
        remaining: 5,
        barcodes: [],
        components: [],
        retailUnit: 1000,
        discountBps: 1000,
        netUnit: 900,
      },
    ],
  },
};
export const manualSalesReview = {
  path: "manual",
  grid: null,
  profile: null,
  proposal: null,
  learningNeeded: false,
  lines: [],
  totals: {
    quantity: 0,
    printedQuantity: null,
    lineAmount: 0,
    printedAmount: null,
    expectedNet: 0,
    expectedDue: 0,
  },
  flags: [],
  recordingBlocked: false,
};
