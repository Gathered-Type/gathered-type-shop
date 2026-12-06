import brand from "@/domain/brand.json" with { type: "json" };
import type { Locale } from "./types";
import type { ReceiptIdentity } from "./receipts";

export const defaultOfficeHours = { officeHoursEn: brand.site.pickup.hours.en, officeHoursKm: brand.site.pickup.hours.km };
export function pickupDirections(address: string) {
  if (brand.site.pickup.map) return brand.site.pickup.map;
  const query = address.trim();
  return query
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
    : undefined;
}
export type OfficeHours = typeof defaultOfficeHours;
export type StoreDetails = ReceiptIdentity & OfficeHours;
export type PickupContact = {
  address: string;
  phone: string;
  hours: Record<Locale, string>;
};
export function withOfficeHours(
  details: ReceiptIdentity & Partial<OfficeHours>,
): StoreDetails {
  return { ...defaultOfficeHours, ...details };
}
export function pickupContact(details: StoreDetails): PickupContact {
  return {
    address: details.address,
    phone: details.phone,
    hours: { en: details.officeHoursEn, km: details.officeHoursKm },
  };
}
export function pickupAddress(contact: PickupContact, locale: Locale) {
  return contact.address || brand.site.pickup.address[locale];
}
export function pickupPhoneHref(phone: string) {
  const digits = phone.replace(/[^0-9]/g, "");
  return digits.length >= 5 && digits.length <= 20
    ? `tel:${phone.trim().startsWith("+") ? "+" : ""}${digits}`
    : null;
}
