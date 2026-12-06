import brand from "../../src/server/installation.json";
import { expect, it } from "vitest";
import { receiptOrder } from "./receipt-fixture";
import { orderEmail } from "../../src/server/order-email";
import { staffOrderEmail } from "../../src/server/staff-order-email";
import { emailMessage } from "../../src/server/email-template";
import { resetEmailHTML } from "../../src/server/staff-links";

const url = "https://shop.example.test/en/orders/test#private-token";
function sponsorship(locale: "en" | "km" = "en") {
  const o = receiptOrder(1, locale);
  o.channel = "web";
  o.payment = "unpaid";
  o.state = "awaiting-review";
  o.method = "person";
  delete o.cash;
  o.sponsorship = {
    status: "pending",
    version: 1,
    requestedAt: o.created_at,
    lines: [],
    regularQuote: o.quote,
    requestedQuote: o.quote,
  };
  return o;
}

it("identifies every sponsorship email in both languages without exposing internal event names", () => {
  for (const locale of ["en", "km"] as const) {
    const o = sponsorship(locale);
    for (const event of [
      "sponsorship-requested",
      "sponsorship-offer-2",
      "sponsorship-confirmed",
      "sponsorship-cancelled",
    ]) {
      const mail = orderEmail(o, event, url);
      expect(mail.subject.toLowerCase()).toContain("sponsorship");
      expect(mail.subject).toContain(o.reference);
      expect(mail.subject).not.toContain(event);
      expect(mail.html).toContain(`lang="${locale}"`);
      expect(mail.html).toContain(`href="${url}"`);
      expect(mail.text).toContain(url);
    }
    const request = orderEmail(o, "sponsorship-requested", url);
    expect(request.text).not.toContain("Balance due:");
    expect(request.text).not.toContain("invoice is attached");
  }
  const declined = sponsorship();
  declined.sponsorship!.decision = "declined";
  expect(orderEmail(declined, "sponsorship-offer-2", url).subject).toContain(
    "Sponsorship declined",
  );
});

it("uses current payment state for queued order emails and preserves saved branding, totals and privacy", () => {
  const o = receiptOrder();
  o.payment = "unpaid";
  const invoice = orderEmail(o, "placed", url);
  expect(invoice.subject).toContain("payment due");
  expect(invoice.text).toContain("Not paid. Balance due:");
  expect(invoice.text).toContain("Discount: −$0.70");
  o.payment = "confirmed";
  const paid = orderEmail(o, "paid", url);
  expect(paid.subject).toContain("Payment received");
  expect(paid.text).toContain("Balance due: $0.00");
  expect(paid.html).toContain("Sample Legal Business Ltd.");
  expect(paid.html).not.toContain(o.customer.notes!);
  expect(paid.attachments[0].cid).toBe(`${brand.site.namespace}-shop-logo`);
  o.state = "cancelled";
  expect(orderEmail(o, "paid", url).subject).toContain("Cancelled order");
  o.state = "placed";
  o.payment = "refunded";
  o.refunded = o.quote.total;
  expect(orderEmail(o, "paid", url).subject).toContain("refund update");
});

it("gives staff a sign-in protected review action with no customer access token", () => {
  const o = sponsorship("km");
  const staff = staffOrderEmail(o, "sponsorship-requested");
  expect(staff.subject).toContain("Sponsorship request — review needed");
  expect(staff.html).toContain("Review sponsorship request</a>");
  expect(staff.html).toContain(`/staff#sponsorship/${o.reference}`);
  expect(staff.text).not.toContain("#private-token");
  o.payment = "confirmed";
  expect(staffOrderEmail(o, "paid").html).toContain(
    `/staff#orders/${o.reference}`,
  );
});

it("escapes customer content and accepts only web action links and embedded PNG logos", () => {
  const o = sponsorship();
  o.customer.name = '<img src=x onerror="alert(1)">';
  o.quote.lines[0].title = "<script>bad</script>";
  o.sponsorship!.note = '<a href="https://bad.test">click</a>';
  const mail = orderEmail(o, "sponsorship-offer-2", url + "&a=1");
  expect(mail.html).not.toContain("<script>");
  expect(mail.html).toContain("&lt;script&gt;");
  expect(mail.html).not.toContain("<img src=x");
  expect(mail.html).toContain("&amp;a=1");
  expect(() =>
    emailMessage({
      category: "test",
      title: "test",
      paragraphs: [],
      action: { label: "bad", url: "javascript:alert(1)" },
    }),
  ).toThrow("Invalid email action");
  o.receipt!.logo = "https://bad.test/logo.png";
  expect(orderEmail(o, "placed", url).attachments).toHaveLength(0);
  expect(orderEmail(o, "placed", url).html).not.toContain("bad.test/logo");
  const reset = resetEmailHTML("<script>name</script>", "test-token");
  expect(reset).toContain("Reset staff password</a>");
  expect(reset).toContain("/staff/set-password#test-token");
  expect(reset).not.toContain("<script>");
});
