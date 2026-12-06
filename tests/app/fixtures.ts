import brand from "../../src/domain/brand.json" with { type: "json" };
import { cashSettlement } from "../../src/domain/money";
import type { Tender } from "../../src/domain/types";

export const sampleCashRate = 4200;
export const sampleCashSettlement = (
  total: number,
  tenders: Tender[],
  rate = sampleCashRate,
  changeCurrency: Tender["currency"] = "USD",
) => cashSettlement(total, tenders, rate, changeCurrency);

import type { Product } from "../../src/domain/types";
export function product(overrides: Partial<Product> = {}): Product {
  return {
    id: "book",
    sku: "BOOK-1",
    title: { en: "A book", km: "សៀវភៅ" },
    slug: { en: "a-book", km: "a-book" },
    description: { en: "A real test book" },
    author: "",
    categories: [],
    images: [],
    visible: ["en", "km"],
    active: true,
    price: 350,
    posPrice: null,
    choices: [],
    posChoices: [],
    taxBps: 1000,
    posTaxBps: 0,
    weightGrams: 500,
    managed: true,
    backorder: false,
    components: [],
    barcodes: ["BOOK-1"],
    version: 1,
    ...overrides,
  };
}


// Interpret fixture dates as shop wall time so the same boundaries are tested
// by both profiles regardless of the test machine's time zone.
export function fixtureTime(day: string, time = "00:00:00") {
  const wallTime = new Date(`${day}T${time}Z`);
  const zoneName = new Intl.DateTimeFormat("en", {
    timeZone: brand.operations.timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(wallTime).find((part) => part.type === "timeZoneName")?.value;
  const zone = zoneName?.match(/^GMT([+-])(\d{2}):(\d{2})$/);
  const offset = zone ? (Number(zone[2]) * 60 + Number(zone[3])) * (zone[1] === "-" ? -1 : 1) : 0;
  return new Date(wallTime.getTime() - offset * 60_000).toISOString();
}
