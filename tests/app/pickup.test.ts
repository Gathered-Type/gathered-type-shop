import brand from "../../src/server/installation.json";
import { expect, it } from "vitest";
import { receiptOrder } from "./receipt-fixture";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { receiptIdentitySchema, } from "../../src/domain/receipts";
import { storeDetailsSchema } from "../../src/domain/store-details";
import {
  pickupContact,
  pickupPhoneHref,
  withOfficeHours,
  pickupDirections,
} from "../../src/domain/pickup";
import { orderEmail } from "../../src/server/order-email";

it("adds editable hours to old store settings without changing receipt snapshots", () => {
  const settings = storeDetailsSchema.parse(originalReceiptIdentity);
  expect(settings.officeHoursEn).toBe(brand.site.pickup.hours.en);
  expect(settings.officeHoursKm).toBe(brand.site.pickup.hours.km);
  expect(receiptIdentitySchema.parse(settings)).toEqual(
    originalReceiptIdentity,
  );
  expect(
    storeDetailsSchema.parse({ ...settings, officeHoursEn: "" }).officeHoursEn,
  ).toBe("");
  for (const value of [null, 123, "x".repeat(1001)])
    expect(
      storeDetailsSchema.safeParse({ ...settings, officeHoursEn: value })
        .success,
    ).toBe(false);
});

it("projects only pickup contact fields and builds safe telephone links", () => {
  const contact = pickupContact(
    withOfficeHours({
      ...originalReceiptIdentity,
      address: "Office",
      phone: "+1 (202) 555-0100",
      registration: "PRIVATE-REGISTRATION",
      note: "Internal receipt note",
    }),
  );
  expect(Object.keys(contact).sort()).toEqual(["address", "hours", "phone"]);
  expect(pickupPhoneHref(contact.phone)).toBe("tel:+12025550100");
  expect(pickupPhoneHref("")).toBeNull();
  expect(pickupPhoneHref("javascript:alert(1)")).toBeNull();
});

it("makes current pickup details prominent in both email languages while retaining the issued receipt identity", () => {
  for (const locale of ["en", "km"] as const) {
    const order = receiptOrder(1, locale);
    order.channel = "web";
    order.method = "person";
    order.quote.method = "pickup";
    order.payment = "unpaid";
    order.fulfillment = "unfulfilled";
    delete order.cash;
    const issued = structuredClone(order.receipt);
    const contact = {
      address: "Current office <script>unsafe</script>",
      phone: "+1 202 555 0102",
      hours: {
        en: "Tuesday–Saturday\n9 am–3 pm",
        km: "ថ្ងៃអង្គារ–ថ្ងៃសៅរ៍ ម៉ោង ៩–៣",
      },
    };
    const mail = orderEmail(
      order,
      "placed",
      "https://example.test/orders/test#token",
      undefined,
      contact,
    );
    expect(mail.text).toContain(contact.phone);
    expect(mail.text).toContain(contact.hours[locale]);
    expect(mail.html).toContain('href="tel:+12025550102"');
    expect(mail.html).toContain(pickupDirections(contact.address)!.replace("&", "&amp;"));
    expect(mail.html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
    expect(mail.html).not.toContain("<iframe");
    expect(mail.html).not.toContain("<script>");
    expect(order.receipt).toEqual(issued);
    order.payment = "confirmed";
    order.fulfillment = "ready";
    expect(
      orderEmail(
        order,
        "paid",
        "https://example.test/order",
        undefined,
        contact,
      ).text,
    ).toContain(contact.hours[locale]);
    order.quote.method = "delivery";
    expect(
      orderEmail(
        order,
        "paid",
        "https://example.test/order",
        undefined,
        contact,
      ).text,
    ).not.toContain(contact.hours[locale]);
    order.quote.method = "pickup";
    order.state = "cancelled";
    expect(
      orderEmail(
        order,
        "placed",
        "https://example.test/order",
        undefined,
        contact,
      ).text,
    ).not.toContain(contact.hours[locale]);
  }
});
