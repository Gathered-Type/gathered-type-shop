import brand from "../../src/server/installation.json";
import { afterEach, expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
import { receiptDocumentKind, receiptPdf } from "../../src/server/receipt-pdf";
import { receiptOrder } from "./receipt-fixture";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { orderEmail } from "../../src/server/order-email";

afterEach(() => vi.restoreAllMocks());
function drawing() {
  const spy = vi.spyOn(PDFDocument.prototype, "text");
  return {
    spy,
    contents: () => spy.mock.calls.map((args) => args[0]).join("\n"),
  };
}
const url = "http://localhost:3210/en/orders/test#private-order-token";

it("uses the saved donation wording on paid documents while retaining the settlement details", async () => {
  const o = { ...receiptOrder(), donation_mode: true };
  const d = drawing();
  await receiptPdf(o, url);
  expect(d.contents()).toContain("Donation receipt");
  expect(d.contents()).toContain("Donation total (USD)\n$11.80");
  expect(d.contents()).toContain("Balance due (USD)\n$0.00");
  const email = orderEmail(o, "paid", url);
  expect(email.subject).toContain("Donation received");
  expect(email.text).toContain("Thank you for your donation");
});

it("prints the saved external payment name without disclosing staff evidence or inventing cash", async () => {
  const o = receiptOrder(),
    d = drawing();
  delete o.cash;
  o.method = "external";
  o.external_payment = {
    methodId: "external-transfer",
    label: "External transfer",
    reference: "Private donation confirmation",
    recordedBy: "manager-private-id",
    amount: o.quote.total,
    currency: "USD",
    recordedAt: new Date().toISOString(),
  };
  await receiptPdf(o, url);
  const text = d.contents();
  expect(text).toContain("Payment method: External transfer");
  expect(text).toContain("Payment status: Paid");
  expect(text).not.toContain("Private donation confirmation");
  expect(text).not.toContain("manager-private-id");
  expect(text).not.toContain("Received (USD)");
  expect(text).not.toContain("Cash payment");
});

it("embeds saved identity, customer and exact discounted totals with mixed-currency cash evidence", async () => {
  const o = receiptOrder(),
    before = structuredClone(o),
    d = drawing();
  const pdf = await receiptPdf(o, url);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.subarray(-6).toString()).toBe("%%EOF\n");
  expect(pdf.length).toBeLessThan(150_000);
  expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(1);
  const text = d.contents();
  for (const value of [
    "Sample Legal Business Ltd.",
    "Sample Bookshop",
    "SAMPLE-TAX-123",
    "buyer@example.test",
    "Sample organization",
    "456 Test Road",
    "BOOK-1",
    "$3.50",
    "$0.70",
    "$6.30",
    "$11.80",
    "Tax included (not added again)",
    "Balance due (USD)",
    "$0.00",
    "Received (USD)",
    "Change (KHR)",
    "4,200 KHR",
    "fx-4200-v1",
    brand.operations.timeZone,
    "Paid",
    "Payment method: Cash",
  ])
    expect(text).toContain(value);
  expect(text).not.toContain(o.customer.notes);
  expect(o).toEqual(before);
  expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  expect(pdf.toString("latin1")).toContain("/FontFile2");
});

it.each(["en", "km"] as const)(
  "paginates 100 %s items with repeated headers and embedded fonts",
  async (locale) => {
    const o = receiptOrder(100, locale),
      d = drawing();
    const pdf = await receiptPdf(o, url);
    const text = d.contents();
    expect(text).toContain("BOOK-100");
    expect(text).toContain("$744.40");
    expect(
      text.split(locale === "en" ? "Item / SKU" : "ទំនិញ / SKU").length,
    ).toBeGreaterThan(2);
    expect(pdf.length).toBeLessThan(500_000);
    expect(
      pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length,
    ).toBeLessThan(20);
    for (const [, x, y] of d.spy.mock.calls) {
      if (typeof x === "number") expect(x).toBeGreaterThanOrEqual(43);
      if (typeof y === "number") {
        expect(y).toBeGreaterThanOrEqual(43);
        expect(y).toBeLessThanOrEqual(810);
      }
    }
  },
);

it("shows unpaid invoices, cancellations, refunds and unaccepted sponsorship truthfully", async () => {
  const d = drawing(),
    o = receiptOrder();
  delete o.cash;
  o.payment = "unpaid";
  o.method = "payway";
  o.channel = "web";
  expect(receiptDocumentKind(o)).toBe("invoice");
  await receiptPdf(o, url);
  expect(d.contents()).toContain("Invoice");
  expect(d.contents()).toContain("Payment status: Not paid");
  expect(d.contents()).toContain("Payment is not confirmed");
  d.spy.mockClear();
  o.state = "cancelled";
  expect(receiptDocumentKind(o)).toBe("summary");
  await receiptPdf(o, url);
  expect(d.contents()).toContain("Cancelled");
  expect(d.contents()).not.toContain("Balance due");
  d.spy.mockClear();
  o.state = "placed";
  o.payment = "partially-refunded";
  o.refunded = 100;
  await receiptPdf(o, url);
  expect(d.contents()).toContain("Partially refunded");
  expect(d.contents()).toContain("Net paid (USD)\n$10.80");
  expect(
    receiptDocumentKind({ ...o, payment: "refunded", refunded: o.quote.total }),
  ).toBe("receipt");
  expect(
    receiptDocumentKind({
      ...o,
      payment: "unpaid",
      sponsorship: { status: "offered" } as any,
    }),
  ).toBe("summary");
});

it.each(["person", "payway"])(
  "shows the %s method and the full debt until confirmed, then a zero-balance receipt",
  async (method) => {
    const o = receiptOrder();
    delete o.cash;
    o.channel = "web";
    o.method = method;
    o.payment = "unpaid";
    const d = drawing();
    await receiptPdf(o, url);
    expect(d.contents()).toContain("Invoice");
    expect(d.contents()).toContain(
      `Payment method: ${method === "person" ? "Cash at the office" : "ABA PayWay"}`,
    );
    expect(d.contents()).toContain("Balance due (USD)\n$11.80");
    expect(d.contents()).not.toContain("Payment status: Paid");
    d.spy.mockClear();
    o.payment = "confirmed";
    if (method === "person") o.cash = receiptOrder().cash;
    await receiptPdf(o, url);
    expect(d.contents()).toContain("Sales receipt");
    expect(d.contents()).toContain(
      `Payment method: ${method === "person" ? "Cash" : "ABA PayWay"}`,
    );
    expect(d.contents()).toContain("Balance due (USD)\n$0.00");
  },
);

it("uses original branding for history, omits removed logos and rejects remote/corrupt logo sources", async () => {
  const o = receiptOrder(),
    d = drawing();
  o.receipt = null;
  await receiptPdf(o, url);
  expect(d.contents()).toContain(originalReceiptIdentity.displayName);
  expect(d.contents()).not.toContain("Sample Legal Business");
  o.receipt = { ...originalReceiptIdentity, logo: "" };
  expect((await receiptPdf(o, url)).toString("latin1")).not.toContain(
    "/Subtype /Image",
  );
  for (const logo of [
    "https://external.test/logo.png",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
  ]) {
    o.receipt = { ...originalReceiptIdentity, logo };
    await expect(receiptPdf(o, url)).rejects.toThrow();
  }
});

it("wraps long customer, legal and SKU fields without dropping the final item or totals", async () => {
  const o = receiptOrder(),
    d = drawing();
  o.receipt!.legalName = "Sample Legal Entity ".repeat(15).trim();
  o.customer.address = "A very long delivery address ".repeat(100);
  o.quote.lines[0].title = "សៀវភៅសម្រាប់ការអាន ".repeat(200);
  o.quote.lines[0].sku = "SKU".repeat(100);
  await receiptPdf(o, url);
  expect(d.contents()).toContain("Total (USD)");
  expect(d.contents()).toContain("View your order online");
  expect(d.contents().match(/Item \/ SKU/g)!.length).toBeGreaterThan(1);
});

it("renders Khmer marks when the bundled font has no base anchor", async () => {
  const order = receiptOrder(1, "km");
  const text = drawing();
  // U+1780 U+17C6 reaches a null GPOS anchor in the bundled Khmer font.
  order.customer.name = "កំ";
  order.quote.lines[0].title = "ខ្មែរ គ្រូ កំ ១២ Book 24";
  const pdf = await receiptPdf(order, url);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(text.contents()).toContain(order.quote.lines[0].title);
  expect(text.contents()).toContain(order.customer.name);
});
