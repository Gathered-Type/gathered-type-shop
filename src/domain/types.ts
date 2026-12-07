import type { ContentNode } from "./content";
import type { BookResource } from "./book-resources";
import type { ReceiptIdentity } from "./receipts";
import type { Sponsorship, SponsorshipRequest } from "./sponsorship";
export type Locale = "en" | "km";
export type Role = "admin" | "manager" | "cashier" | "fulfillment" | "reader";
export type Actor = { id: string; role: Role; name?: string };
export type Text = Partial<Record<Locale, string>>;
export type Product = {
  id: string;
  sku: string;
  bookLanguage?: string;
  originalTitle?: string;
  ebookOnly?: boolean;
  preview?: Text;
  resources?: BookResource[];
  title: Text;
  slug: Text;
  description: Text;
  storefrontCopy?: Record<string, { title?: string; description?: string }>;
  content?: Partial<Record<Locale, ContentNode[]>>;
  publishedAt?: Text;
  stockStatus?: "instock" | "outofstock" | "onbackorder";
  virtual?: boolean;
  posProfiles?: Record<
    string,
    {
      priceEnabled: boolean;
      taxEnabled: boolean;
      posPrice: number | null;
      posTaxBps: number;
      raw?: Record<string, unknown>;
    }
  >;
  author: string;
  /** Printed page count, shown on the book page when known. */
  pages?: number;
  attributes?: Record<string, string>;
  categories: string[];
  localeCategories?: Partial<Record<Locale, string[]>>;
  images: string[];
  visible: Locale[];
  active: boolean;
  homeHidden?: Locale[];
  price: number;
  posPrice: number | null;
  choices: number[];
  posChoices: number[];
  taxBps: number;
  posTaxBps: number;
  /**
   * How prices handle tax, stamped from Settings → Tax when the catalog is
   * built. Absent means prices include tax.
   */
  taxMode?: "added" | "none";
  weightGrams: number;
  managed: boolean;
  backorder: boolean;
  components: { productId: string; quantity: number }[];
  barcodes: string[];
  version: number;
  available?: number;
  legacy?: { site: string; id: number; slug: string }[];
  localePolicies?: Partial<
    Record<
      Locale,
      {
        virtual?: boolean;
        stockStatus?: "instock" | "outofstock" | "onbackorder";
        price: number;
        posPrice: number | null;
        choices: number[];
        posChoices: number[];
        taxBps: number;
        posTaxBps: number;
      }
    >
  >;
};
export type CartItem = {
  productId: string;
  quantity: number;
  chosenPrice?: number;
  sponsorship?: SponsorshipRequest;
};
export type QuoteLine = {
  productId: string;
  sku: string;
  title: string;
  quantity: number;
  unit: number;
  discount: number;
  tax: number;
  gross: number;
  weightGrams: number;
  components: { productId: string; quantity: number }[];
  managed: boolean;
  backorder: boolean;
};
export type Quote = {
  lines: QuoteLine[];
  subtotal: number;
  discount: number;
  shipping: number;
  shippingTax: number;
  tax: number;
  total: number;
  weightGrams: number;
  requiresShipping?: boolean;
  requiresSponsorship?: boolean;
  method: "pickup" | "delivery";
  currency: "USD";
  version: string;
  coupon: string;
  channel: "web" | "pos";
  /**
   * Absent: book prices include tax. "added": tax is added on top of book
   * prices (line amounts are before tax). "none": no tax is charged.
   */
  taxMode?: "added" | "none";
  /** The rate added on top, for receipts ("added" quotes only). */
  taxRateBps?: number;
};
export type Tender = { currency: "USD" | "KHR"; amount: number };
export type Cash = {
  tenders: Tender[];
  change: Tender[];
  rate: number;
  version: string;
};
export type Customer = {
  name: string;
  phone: string;
  email?: string;
  organization?: string;
  address?: string;
  city?: string;
  notes?: string;
};
export type OfflineSale = {
  customerId?: string;
  discount?: { type: "percent" | "fixed"; amount: number; reason: string };
  schema: 1;
  eventId: string;
  deviceId: string;
  occurredAt: string;
  catalogId: string;
  sessionId?: string;
  quote: Quote;
  cash: Cash;
  customer: Customer;
  staffId: string;
};
export type Order = {
  external_payment?: import("./payment-options").ExternalPayment | null;
  fulfillmentUndo?: import("./fulfillment-undo").FulfillmentUndo | null;
  receipt?: ReceiptIdentity | null;
  customer_id?: string | null;
  id: string;
  reference: string;
  channel: string;
  locale: Locale;
  display_locale?: string | null;
  donation_mode?: boolean;
  customer: Customer;
  quote: Quote;
  payment: string;
  fulfillment: string;
  state: string;
  method: string;
  cash?: Cash;
  created_at: string;
  exception: string | null;
  refunded: number;
  refunded_tax?: number;
  reporting_excluded?: boolean;
  returned: Record<string, number>;
  legacy?: unknown;
  historical?: boolean;
  sponsorship?: Sponsorship | null;
};
export const titleOf = (p: Product, l: Locale) =>
  p.title[l] || p.title.en || p.title.km || p.originalTitle || p.sku;
