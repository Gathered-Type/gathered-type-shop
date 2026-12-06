import brand from "@/server/installation.json";
import { create, type Font } from "fontkit";
import { readFile } from "node:fs/promises";
import path from "node:path";
import PDFDocument from "pdfkit";
import { originalReceiptIdentity } from "./receipt-identity";
import { type ReceiptIdentity, } from "@/domain/receipts";
import {
  resellerCopyValue,
  type ResellerDelivery,
  type ResellerDetail,
} from "@/domain/resellers";
import type { Actor, Text } from "@/domain/types";
import { requireRole } from "./auth";
import { receiptIdentity } from "./receipts";
import { readResellerDocument } from "./reseller-documents";
import { resellerDeliveryDetail, resellerDetail } from "./reseller-queries";
import {
  resellerManagerRoles,
  resellerOperationsRoles,
} from "./reseller-store";

const left = 43,
  width = 509,
  bottom = 770,
  leading = 15;
const words = new Intl.Segmenter("km", { granularity: "word" });
const graphemes = new Intl.Segmenter("km", { granularity: "grapheme" });
let font: Promise<Font> | undefined;

function money(value: number) {
  if (!Number.isSafeInteger(value)) throw Error("Invalid reseller PDF amount");
  const n = BigInt(value),
    absolute = n < 0n ? -n : n;
  return `${n < 0n ? "-" : ""}$${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}
function discount(bps: number) {
  const fraction = String(bps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${Math.floor(bps / 100)}${fraction ? "." + fraction : ""}%`;
}

type Heading = { title: string; khmer: string; reference: string };
type Column = { label: string; width: number; numeric?: boolean };
async function shopDocument(
  store: ReceiptIdentity,
  heading: Heading,
  draw: (layout: {
    paragraph: (value: string, size?: number) => void;
    table: (columns: Column[], rows: string[][]) => void;
    totals: (rows: [label: string, value: string][]) => void;
    signatures: (
      ack: ResellerDelivery["acknowledgement"],
      image?: Buffer,
    ) => void;
  }) => void,
) {
  const parsed = await (font ??= readFile(
    path.join(process.cwd(), "public/fonts/khmer.ttf"),
  )
    .then((bytes) => create(bytes) as Font)
    .catch((error) => {
      font = undefined;
      throw error;
    }));
  const logo = !store.logo
    ? undefined
    : store.logo === originalReceiptIdentity.logo
      ? await readFile(
          path.join(process.cwd(), `public${brand.logo}`),
        )
      : Buffer.from(store.logo.split(",")[1], "base64");
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: left, bottom: 0, left, right: left },
    info: {
      Title: `${heading.title} ${heading.reference}`,
      Author: store.legalName || store.displayName,
    },
  });
  const chunks: Buffer[] = [];
  let length = 0;
  const complete = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > 4_000_000) doc.destroy(Error("Reseller PDF is too large"));
      else chunks.push(chunk);
    });
    doc.once("error", reject);
    doc.once("end", () => resolve(Buffer.concat(chunks)));
  });
  void complete.catch(() => {});
  let y = left,
    page = 1;
  function text(
    value: string,
    x: number,
    w: number,
    top: number,
    size: number,
    align: "left" | "right" = "left",
  ) {
    doc
      .fontSize(size)
      .fillColor("#17202a")
      .text(value, x, top, { width: w, lineBreak: false, align });
  }
  function wrap(value: string, w: number, size: number) {
    doc.fontSize(size);
    const lines: string[] = [];
    for (const paragraph of value
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
      .split("\n")) {
      let line = "";
      for (const { segment } of words.segment(paragraph)) {
        if (doc.widthOfString(line + segment) <= w) {
          line += segment;
          continue;
        }
        if (line.trim()) lines.push(line.trimEnd());
        line = "";
        for (const { segment: cluster } of graphemes.segment(
          segment.trimStart(),
        )) {
          if (line && doc.widthOfString(line + cluster) > w) {
            lines.push(line);
            line = "";
          }
          line += cluster;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function rule(top: number, x = left, end = left + width) {
    doc
      .moveTo(x, top)
      .lineTo(end, top)
      .lineWidth(0.5)
      .strokeColor("#ccd2d7")
      .stroke();
  }
  function footer() {
    rule(788);
    text(heading.title, left, 330, 797, 8);
    text(`Page ${page}`, left + 335, width - 335, 797, 8, "right");
  }
  function nextPage() {
    footer();
    doc.addPage();
    page++;
    y = left;
    text(heading.title, left, 300, y, 10);
    const references = wrap(heading.reference, width - 305, 9);
    references.forEach((reference, i) =>
      text(reference, left + 305, width - 305, y + i * leading, 9, "right"),
    );
    y += Math.max(1, references.length) * leading + 8;
  }
  function room(height: number) {
    if (y + height > bottom) nextPage();
  }
  function paragraph(value: string, size = 10) {
    const lineHeight = Math.max(leading, size * 1.5);
    for (const line of wrap(value, width, size)) {
      room(lineHeight);
      text(line, left, width, y, size);
      y += lineHeight;
    }
  }
  function table(columns: Column[], rows: string[][]) {
    function writeRow(
      cells: string[][],
      start: number,
      count: number,
      size: number,
    ) {
      let x = left;
      for (const [i, col] of columns.entries()) {
        cells[i]
          .slice(start, start + count)
          .forEach((line, n) =>
            text(
              line,
              x + 3,
              col.width - 6,
              y + n * leading,
              size,
              col.numeric ? "right" : "left",
            ),
          );
        x += col.width;
      }
      y += count * leading + 4;
      rule(y - 2);
    }
    const headers = columns.map((col) => [col.label]);
    room(2 * leading + 10);
    writeRow(headers, 0, 1, 8);
    for (const row of rows) {
      const cells = columns.map((col, i) => wrap(row[i], col.width - 6, 9));
      const lines = Math.max(...cells.map((v) => v.length));
      for (let start = 0; start < lines; ) {
        if (
          y + leading + 4 > bottom ||
          (start === 0 && lines <= 12 && y + lines * leading + 4 > bottom)
        ) {
          nextPage();
          writeRow(headers, 0, 1, 8);
        }
        const count = Math.min(
          lines - start,
          Math.floor((bottom - y - 4) / leading),
        );
        writeRow(cells, start, count, 9);
        start += count;
      }
    }
    y += 8;
  }
  function totals(rows: [label: string, value: string][]) {
    const rowHeight = 20;
    room(rows.length * rowHeight);
    for (const [label, value] of rows) {
      text(label, left, 335, y + 2, 10);
      text(value, left + 340, width - 340, y + 2, 10, "right");
      y += rowHeight;
    }
  }
  function signatures(
    ack: ResellerDelivery["acknowledgement"],
    image?: Buffer,
  ) {
    y += 14;
    room(125);
    const right = left + 268;
    if (image) doc.image(image, right, y, { fit: [215, 48] });
    y += 48;
    rule(y, left, left + 224);
    rule(y, right, left + width);
    text("Delivered by", left, 224, y + 5, 10);
    text("Received by", right, width - 268, y + 5, 10);
    y += 23;
    if (ack) {
      const when = new Intl.DateTimeFormat("en-GB", {
        timeZone: brand.operations.timeZone,
        dateStyle: brand.operations.receipt.dateStyle as Intl.DateTimeFormatOptions["dateStyle"],
        timeStyle: brand.operations.receipt.timeStyle as Intl.DateTimeFormatOptions["timeStyle"],
      }).format(new Date(ack.acknowledgedAt));
      const method = {
        drawn: "Drawn signature",
        photo: "Signed paper note",
        waived: "Acknowledgement waived",
      }[ack.method];
      const name = [ack.signerName, ack.signerRole].filter(Boolean).join(" / ");
      const location = brand.site.copy.businessCity;
      const lines = [name, method, location ? `${when} (${location})` : when]
        .filter(Boolean)
        .flatMap((line) => wrap(line, width - 268, 9));
      for (const line of lines) {
        room(leading);
        text(line, right, width - 268, y, 9);
        y += leading;
      }
    }
  }
  try {
    doc.font(parsed as unknown as Buffer);
    if (logo) doc.image(logo, left, y, { fit: [135, 51] });
    text(heading.title, left + 145, width - 145, y, 20, "right");
    text(heading.khmer, left + 145, width - 145, y + 28, 16, "right");
    y += 65;
    paragraph(store.legalName || store.displayName, 11);
    if (store.legalName && store.legalName !== store.displayName)
      paragraph(store.displayName);
    if (store.address) paragraph(store.address);
    const contact = [store.phone, store.email, store.website]
      .filter(Boolean)
      .join(" / ");
    if (contact) paragraph(contact);
    y += 8;
    rule(y);
    y += 12;
    draw({ paragraph, table, totals, signatures });
    footer();
    doc.end();
  } catch (error) {
    doc.destroy(
      error instanceof Error ? error : Error("Reseller PDF generation failed"),
    );
  }
  return complete;
}
const fields = (items: (string | undefined)[]) =>
  items.filter(Boolean).join(" / ");
const title = ({ en, km }: Text) =>
  [en, km !== en && km].filter(Boolean).join("\n");

export function consignmentDeliveryNotePdf(
  delivery: ResellerDelivery,
  store: ReceiptIdentity,
  signature?: Buffer,
) {
  const who = delivery.recipient;
  return shopDocument(
    store,
    {
      title: "Consignment delivery note",
      khmer: "ប័ណ្ណប្រគល់សៀវភៅផ្ញើលក់",
      reference: delivery.reference,
    },
    ({ paragraph, table, totals, signatures }) => {
      paragraph(`${delivery.reference}    ${delivery.effectiveOn}`, 12);
      if (delivery.state === "voided") paragraph("Voided");
      else if (delivery.deliveryKind === "opening")
        paragraph("Opening balance");
      paragraph(fields([who.nameEn, who.nameKm]), 11);
      const recipientContact = fields([
        who.contactPerson,
        who.phone,
        who.email,
      ]);
      if (recipientContact) paragraph(recipientContact);
      if (who.address) paragraph(who.address);
      paragraph("");
      table(
        [
          { label: "Code / ISBN", width: 91 },
          { label: "Title", width: 154 },
          { label: "Qty", width: 33, numeric: true },
          { label: "Retail unit", width: 57, numeric: true },
          { label: "Disc.", width: 45, numeric: true },
          { label: "Net unit", width: 57, numeric: true },
          { label: "Net amount", width: 72, numeric: true },
        ],
        delivery.lines.map((line) => [
          [
            line.sku,
            ...new Set(line.barcodes.filter((v) => v !== line.sku)),
          ].join("\n"),
          title(line.title),
          String(line.quantity),
          money(line.retailUnit),
          discount(line.discountBps),
          money(line.netUnit),
          money(
            resellerCopyValue([
              { quantity: line.quantity, unit: line.netUnit },
            ]),
          ),
        ]),
      );
      const summary: [string, string][] = [
        [
          "Copies",
          String(delivery.lines.reduce((sum, line) => sum + line.quantity, 0)),
        ],
        ["Retail value", money(delivery.retailTotal)],
        [
          "Consignment discount",
          money(delivery.retailTotal - delivery.taxEstimate.netTotal),
        ],
      ];
      if (delivery.taxEstimate.policy.mode !== "none") {
        summary.push(
          ["Net if all copies sell", money(delivery.taxEstimate.netTotal)],
          [
            delivery.taxEstimate.policy.mode === "included"
              ? "Included tax estimate if all copies sell"
              : "Added tax estimate if all copies sell",
            money(delivery.taxEstimate.tax),
          ],
        );
      }
      summary.push([
        "Total if all copies sell",
        money(delivery.taxEstimate.total),
      ]);
      totals(summary);
      paragraph(
        `Books remain ${brand.shortName}'s property until sold. Sold copies are paid at the listed net price. Saleable unsold copies may be returned.`,
      );
      signatures(delivery.acknowledgement, signature);
    },
  );
}
export function resellerAccountStatementPdf(
  detail: ResellerDetail,
  store: ReceiptIdentity,
) {
  return shopDocument(
    store,
    {
      title: "Statement of account",
      khmer: "របាយការណ៍គណនី",
      reference: detail.reseller.nameEn || detail.reseller.nameKm,
    },
    ({ paragraph, table, totals }) => {
      paragraph(fields([detail.reseller.nameEn, detail.reseller.nameKm]), 12);
      paragraph("Consignment holdings", 12);
      const holdings = detail.holdings.filter((v) => v.held > 0);
      table(
        [
          { label: "Code", width: 84 },
          { label: "Title", width: 235 },
          { label: "Held", width: 46, numeric: true },
          { label: "Retail value", width: 72, numeric: true },
          { label: "Net value", width: 72, numeric: true },
        ],
        holdings.map((holding) => [
          holding.sku,
          title(holding.title),
          String(holding.held),
          money(holding.retailValue),
          money(holding.netValue),
        ]),
      );
      totals([
        [
          "Copies currently held",
          String(holdings.reduce((sum, holding) => sum + holding.held, 0)),
        ],
        [
          "Net value of holdings",
          money(holdings.reduce((sum, holding) => sum + holding.netValue, 0)),
        ],
      ]);
      paragraph("Account activity", 12);
      table(
        [
          { label: "Date", width: 72 },
          { label: "Reference", width: 100 },
          { label: "Activity", width: 148 },
          { label: "Change", width: 91, numeric: true },
          { label: "Running balance", width: 98, numeric: true },
        ],
        detail.account.entries.map((entry) => [
          entry.effectiveOn,
          entry.reference,
          `${entry.kind}${entry.voidedAt ? " (voided)" : ""}`,
          money(entry.change),
          money(entry.runningBalance),
        ]),
      );
      const balance: [string, string][] = [
        ["Balance due (USD)", money(Math.max(0, detail.account.balance))],
      ];
      if (detail.account.balance < 0)
        balance.push([
          "Credit carried forward (USD)",
          money(-detail.account.balance),
        ]);
      totals(balance);
    },
  );
}

export async function downloadResellerDeliveryNote(a: Actor, id: string) {
  requireRole(a, resellerOperationsRoles);
  const { delivery } = await resellerDeliveryDetail(a, id);
  const signature =
    delivery.acknowledgement?.method === "drawn" &&
    delivery.documents?.find(
      (document) => document.kind === "signature" && !document.removedAt,
    );
  let image: Buffer | undefined;
  if (signature) {
    try {
      const { content, document } = await readResellerDocument(a, signature.id);
      if (
        document.recordId === delivery.id &&
        document.contentType === "image/png"
      )
        image = Buffer.from(content);
    } catch (error) {
      if (
        !(error instanceof Error && "status" in error && error.status === 404)
      )
        throw error;
    }
  }
  return consignmentDeliveryNotePdf(delivery, await receiptIdentity(), image);
}
export async function downloadResellerStatement(a: Actor, id: string) {
  requireRole(a, resellerManagerRoles);
  return resellerAccountStatementPdf(
    await resellerDetail(a, id),
    await receiptIdentity(),
  );
}
