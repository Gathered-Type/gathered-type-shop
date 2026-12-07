import brand from "@/server/installation.json";
import { commerceText } from "@/domain/storefront-localization";
import { donationText } from "@/domain/donation";
import { orderDocumentLocale } from "./storefront-localization";
import PDFDocument from "pdfkit";
import { create, type Font } from "fontkit";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Order } from "@/domain/types";
import { quoteTaxMode, taxLabel, taxSummary } from "@/domain/tax";
import { originalReceiptIdentity } from "./receipt-identity";
import { receiptIdentitySchema,
  receiptDocumentKind,
  receiptDocumentTitle,
  receiptPaymentMethod, } from "@/domain/receipts";
export { receiptDocumentKind } from "@/domain/receipts";

const margin = 43;
const width = 509;
const bottom = 778;
const lineHeight = 17;
const maxBytes = 2 * 1024 * 1024;
let font: Promise<Font> | undefined;
const words = new Intl.Segmenter("km", { granularity: "word" });
const graphemes = new Intl.Segmenter("km", { granularity: "grapheme" });

// Exact minor-unit formatting; rendering never recalculates prices, taxes or FX.
function money(value: number, currency: "USD" | "KHR" = "USD") {
  if (!Number.isSafeInteger(value)) throw Error("Invalid receipt amount");
  const n = BigInt(value),
    absolute = n < 0n ? -n : n;
  return currency === "USD"
    ? `${n < 0n ? "-" : ""}$${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`
    : `${value.toLocaleString("en-US")} KHR`;
}

/** A bounded, browser-free PDF. Only saved logo bytes and bundled fonts are read.
 * Pages flush as they finish; the worker holds just one small email attachment.
 */
export async function receiptPdf(o: Order, orderUrl: string): Promise<Buffer> {
  const store = receiptIdentitySchema.parse(o.receipt ?? originalReceiptIdentity);
  const parsedFont = await (font ??= readFile(path.join(process.cwd(), "public/fonts/khmer.ttf"))
    .then((bytes) => create(bytes) as Font)
    .catch((error) => {
      font = undefined;
      throw error;
    }));
  const km = o.locale === "km";
  const display = orderDocumentLocale(o);
  const candidate = display?.direction === "ltr" ? display : undefined;
  const supported =
    candidate &&
    Object.values(candidate.commerce.copy).every((line) =>
      [...line].every((char) => /\s/u.test(char) || parsedFont.hasGlyphForCodePoint(char.codePointAt(0)!)),
    );
  const language = supported ? candidate : undefined;
  const t = commerceText(o.locale, language);
  const kind = receiptDocumentKind(o);
  const title = receiptDocumentTitle(kind, o.locale, language, o.donation_mode, o.quote.total);
  const donation = donationText(o.locale, language);
  const paid = kind === "receipt";
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: margin, bottom: 0, left: margin, right: margin },
    bufferPages: false,
    compress: true,
    info: {
      Title: `${title} ${o.reference}`,
      Author: store.legalName || store.displayName,
      CreationDate: new Date(o.created_at),
    },
  });
  // PDFKit accepts a parsed font (its older @types omit that overload).
  // Share its tables, not per-document subsets.
  doc.font(parsedFont as unknown as Buffer);
  const chunks: Buffer[] = [];
  let bytes = 0;
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) doc.destroy(Error("Receipt PDF is too large"));
      else chunks.push(chunk);
    });
    doc.once("error", reject);
    doc.once("end", () => resolve(Buffer.concat(chunks)));
  });
  // Attach a handler immediately: synchronous layout errors also destroy the stream.
  void result.catch(() => {});
  let y = margin,
    page = 1;
  function text(
    value: string,
    x: number,
    top: number,
    w: number,
    size = 10,
    align: "left" | "right" = "left",
  ) {
    doc.fontSize(size).fillColor("#17202a").text(value, x, top, { width: w, lineBreak: false, align });
  }
  function wrap(value: string, w = width, size = 10): string[] {
    doc.fontSize(size);
    const lines: string[] = [];
    for (const paragraph of value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").split("\n")) {
      let current = "";
      for (const { segment } of words.segment(paragraph)) {
        if (doc.widthOfString(current + segment) <= w) {
          current += segment;
          continue;
        }
        if (current.trim()) lines.push(current.trimEnd());
        current = segment.trimStart();
        if (doc.widthOfString(current) > w) {
          let part = "";
          for (const { segment: cluster } of graphemes.segment(current)) {
            if (part && doc.widthOfString(part + cluster) > w) {
              lines.push(part);
              part = "";
            }
            part += cluster;
          }
          current = part;
        }
      }
      lines.push(current.trimEnd());
    }
    return lines;
  }
  function rule(top: number) {
    doc
      .moveTo(margin, top)
      .lineTo(margin + width, top)
      .lineWidth(0.5)
      .strokeColor("#ccd2d7")
      .stroke();
  }
  function footer() {
    rule(792);
    text(o.reference, margin, 800, 390, 8);
    text(`${t("Page", "ទំព័រ")} ${page}`, margin + 400, 800, 109, 8, "right");
  }
  function nextPage() {
    footer();
    doc.addPage();
    page++;
    y = margin;
    const names = wrap(store.legalName || store.displayName, 290, 9);
    const refs = wrap(o.reference, 199, 8);
    names.forEach((line, i) => text(line, margin, y + i * lineHeight, 290, 9));
    refs.forEach((line, i) => text(line, margin + 310, y + i * lineHeight, 199, 8, "right"));
    y += Math.max(names.length, refs.length) * lineHeight + 8;
    rule(y);
    y += 12;
  }
  function room(height: number) {
    if (y + height > bottom) nextPage();
  }
  function paragraph(value: string, size = 10) {
    for (const line of wrap(value, width, size)) {
      const height = Math.max(lineHeight, size * 1.6);
      room(height);
      text(line, margin, y, width, size);
      y += height;
    }
  }
  function total(label: string, value: string, emphasis = false) {
    const lines = wrap(label, 340, emphasis ? 12 : 10);
    room(lines.length * lineHeight + (emphasis ? 12 : 0));
    if (emphasis) {
      rule(y);
      y += 8;
    }
    for (let i = 0; i < lines.length; i++)
      text(lines[i], margin, y + i * lineHeight, 340, emphasis ? 12 : 10);
    text(value, margin + 350, y, 159, emphasis ? 12 : 10, "right");
    y += lines.length * lineHeight + 2;
  }
  try {
    if (store.logo) {
      const logo =
        store.logo === originalReceiptIdentity.logo
          ? await readFile(path.join(process.cwd(), `public${brand.logo}`))
          : Buffer.from(store.logo.split(",")[1], "base64");
      doc.image(logo, margin, y, { fit: [145, 52] });
    }
    text(title, margin + 195, y, 314, km ? 18 : 23, "right");
    // Long POS references wrap rather than extending beyond the page.
    const references = wrap(o.reference, 314, 9);
    references.forEach((line, i) => text(line, margin + 195, y + 36 + i * lineHeight, 314, 9, "right"));
    y += Math.max(62, 40 + references.length * lineHeight);
    const status =
      o.payment === "refunded"
        ? t("Refunded", "បានសងប្រាក់វិញ")
        : o.payment === "partially-refunded"
          ? t("Partially refunded", "បានសងប្រាក់មួយផ្នែក")
          : paid
            ? t("Paid", "បានបង់ប្រាក់")
            : t("Not paid", "មិនទាន់បង់ប្រាក់");
    const method = receiptPaymentMethod(
      o.method,
      o.cash,
      o.quote.total,
      o.locale,
      o.external_payment?.label,
      t,
    );
    const date = new Intl.DateTimeFormat(language?.code || (brand.operations.receipt.dateLocales[km ? "km" : "en"]), {
      timeZone: brand.operations.timeZone,
      dateStyle: brand.operations.receipt.dateStyle as Intl.DateTimeFormatOptions["dateStyle"],
      timeStyle: brand.operations.receipt.timeStyle as Intl.DateTimeFormatOptions["timeStyle"],
    }).format(new Date(o.created_at));
    function columns(left: string[], right: string[], size = 9) {
      const l = left.filter(Boolean).flatMap((v) => wrap(v, 245, size));
      const r = right.filter(Boolean).flatMap((v) => wrap(v, 245, size));
      for (let i = 0; i < Math.max(l.length, r.length); i++) {
        room(15);
        if (l[i]) text(l[i], margin, y, 245, size);
        if (r[i]) text(r[i], margin + 264, y, 245, size);
        y += 15;
      }
    }
    paragraph(store.legalName || store.displayName, 14);
    y += 7;
    columns(
      [
        store.legalName && store.legalName !== store.displayName ? store.displayName : "",
        store.address,
        store.phone,
        store.email,
        store.website,
        store.registration
          ? `${t("Tax / registration no.", "លេខពន្ធ / លេខចុះបញ្ជី")}: ${store.registration}`
          : "",
      ],
      [
        `${t("Order date", "កាលបរិច្ឆេទបញ្ជាទិញ")}: ${date}`,
        brand.operations.timeZone,
        `${t("Payment status", "ស្ថានភាពការទូទាត់")}: ${status}${o.state === "cancelled" ? ` / ${t("Cancelled", "បានលុបចោល")}` : ""}`,
        `${t("Payment method", "វិធីទូទាត់")}: ${method}`,
        `${t("Order via", "បញ្ជាទិញតាម")}: ${o.channel === "pos" ? "POS" : t("Online shop", "ហាងអនឡាញ")}`,
        o.quote.method === "delivery" ? t("Delivery", "ដឹកជញ្ជូន") : t("Pickup", "មកយក"),
      ],
    );
    y += 10;
    room(50);
    rule(y);
    y += 10;
    paragraph(t("Customer", "អតិថិជន"), 11);
    columns(
      [o.customer.name, o.customer.organization || "", o.customer.email || ""],
      [o.customer.phone, o.customer.address || "", o.customer.city || ""],
    );
    y += 14;
    function tableHeader() {
      room(60);
      doc.rect(margin, y, width, 29).fill("#edf0f2");
      text(t("Item / SKU", "ទំនិញ / SKU"), margin + 7, y + 5, 266, 9);
      text(t("Qty", "ចំនួន"), margin + 278, y + 5, 40, 9, "right");
      text(t("Unit (USD)", "ឯកតា (USD)"), margin + 325, y + 5, 83, 9, "right");
      text(t("Amount (USD)", "ទឹកប្រាក់ (USD)"), margin + 413, y + 5, 89, 9, "right");
      y += 37;
    }
    tableHeader();
    for (const item of o.quote.lines) {
      const lines = [
        ...wrap(item.title, 263),
        ...wrap(`SKU: ${item.sku}`, 263),
        ...(item.discount ? wrap(`${t("Discount", "បញ្ចុះតម្លៃ")}: ${money(item.discount)}`, 263) : []),
      ];
      const height = lines.length * lineHeight + 12;
      if (y + Math.min(height, 600) > bottom) {
        nextPage();
        tableHeader();
      }
      text(String(item.quantity), margin + 278, y, 40, 10, "right");
      text(money(item.unit), margin + 325, y, 83, 10, "right");
      text(money(item.gross - item.discount), margin + 413, y, 89, 10, "right");
      for (const line of lines) {
        if (y + lineHeight > bottom) {
          nextPage();
          tableHeader();
        }
        text(line, margin + 7, y, 263, 10);
        y += lineHeight;
      }
      y += 6;
      rule(y);
      y += 8;
    }
    y += 12;
    // Keep normal totals together; unusual wrapping still paginates safely.
    room(190);
    total(t("Subtotal", "សរុបរង"), money(o.quote.subtotal));
    if (o.quote.discount) total(t("Discount", "បញ្ចុះតម្លៃ"), `-${money(o.quote.discount)}`);
    const tax = taxLabel(o.quote);
    total(t("Delivery", "ថ្លៃដឹកជញ្ជូន"), money(taxSummary(o.quote).delivery));
    if (tax)
      total(
        quoteTaxMode(o.quote) === "included"
          ? t("Tax included (not added again)", "ពន្ធរួមបញ្ចូលរួច")
          : t(tax.en, tax.km),
        money(o.quote.tax),
      );
    if (tax && o.quote.shippingTax)
      total(t("Of which delivery tax", "ក្នុងនោះពន្ធដឹកជញ្ជូន"), money(o.quote.shippingTax));
    total(
      o.donation_mode && o.quote.total > 0 ? `${donation("total")} (USD)` : t("Total (USD)", "សរុប (USD)"),
      money(o.quote.total),
      true,
    );
    if (o.refunded) {
      total(t("Refunded (USD)", "បានសងប្រាក់វិញ (USD)"), money(o.refunded));
      total(t("Net paid (USD)", "ប្រាក់បានបង់សុទ្ធ (USD)"), money(o.quote.total - o.refunded));
    }
    if (kind !== "summary") total(t("Balance due (USD)", "ប្រាក់ត្រូវបង់ (USD)"), money(paid ? 0 : o.quote.total));
    if (o.quote.coupon && !o.quote.coupon.startsWith("POS:"))
      paragraph(`${t("Coupon", "គូប៉ុង")}: ${o.quote.coupon}`);
    if (o.cash) {
      y += 12;
      room(60);
      paragraph(t("Cash payment", "ការបង់ជាសាច់ប្រាក់"), 12);
      for (const tender of o.cash.tenders)
        total(`${t("Received", "បានទទួល")} (${tender.currency})`, money(tender.amount, tender.currency));
      for (const change of o.cash.change)
        total(`${t("Change", "ប្រាក់អាប់")} (${change.currency})`, money(change.amount, change.currency));
      paragraph(`1 USD = ${o.cash.rate.toLocaleString("en-US")} KHR (${o.cash.version})`, 9);
    }
    y += 14;
    if (kind === "invoice")
      paragraph(
        t(
          "Payment is not confirmed. Open your order for payment details.",
          "មិនទាន់មានការបញ្ជាក់ការទូទាត់។ សូមបើកការបញ្ជាទិញសម្រាប់ព័ត៌មានទូទាត់។",
        ),
      );
    if (kind === "summary")
      paragraph(
        t(
          "This is an order summary, not a request for payment.",
          "នេះជាសេចក្តីសង្ខេបការបញ្ជាទិញ មិនមែនជាសំណើសុំការទូទាត់ទេ។",
        ),
      );
    if (store.note) {
      y += 8;
      paragraph(store.note);
    }
    y += 10;
    room(30);
    doc.fontSize(10).fillColor("#244c80").text(t("View your order online", "មើលការបញ្ជាទិញរបស់អ្នក"), margin, y, {
      width,
      link: orderUrl,
    });
    footer();
    doc.end();
  } catch (error) {
    doc.destroy(error instanceof Error ? error : Error("PDF generation failed"));
  }
  return result;
}
