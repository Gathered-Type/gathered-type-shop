import { prepareSite } from "./prepare-site.mjs";
// Synthetic HTML fixtures for optional engine research; never load shop/customer data.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const brand = prepareSite();
const [{ SalesReceipt }, { receiptOrder }] = await Promise.all([
  import("../src/components/sales-receipt"),
  import("../tests/app/receipt-fixture"),
]);

const dir = ".local/receipt-pdf/rust-eval";
await mkdir(dir, { recursive: true });
const css = await readFile("src/components/receipt.css", "utf8");
const logo =
  "data:image/png;base64," +
  (await readFile(`public${brand.logo}`)).toString("base64");
async function fixture(count: number, locale: "en" | "km", stress = false) {
  const o = receiptOrder(count, locale);
  o.receipt!.logo = logo;
  if (stress) {
    o.customer.address =
      "A long delivery address in Example Borough. ".repeat(30);
    o.quote.lines[0].title = "សៀវភៅសម្រាប់ការអាន ".repeat(20);
    o.quote.lines[0].sku = "SKU".repeat(60);
  }
  const name = stress ? `stress-${locale}` : `${count}-${locale}`;
  const body = renderToStaticMarkup(
    createElement(SalesReceipt, {
      identity: o.receipt,
      reference: o.reference,
      date: o.created_at,
      customer: o.customer,
      quote: o.quote,
      cash: o.cash,
      paid: true,
      locale,
    }),
  );
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><style>${css}
@page {size:A4;margin:15mm}.sales-receipt {padding:0;font-size:10pt}
.sales-receipt,.sales-receipt *{font-family:"Receipt","Noto Sans Khmer",sans-serif!important}
</style></head><body>${body}</body></html>`;
  await writeFile(`${dir}/${name}.html`, html);
  // Fulgur needs explicit logo dimensions and an asset map for this template.
  const adapted = html.replaceAll(logo, "logo.png").replace(
    "</style>",
    `
.sales-receipt-logo{width:160px!important;height:72px!important;max-width:none!important;max-height:none!important}
thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}</style>`,
  );
  await writeFile(`${dir}/${name}-adapted.html`, adapted);
  // Raikiri currently repeats headers for tables that are direct body children.
  // Move the receipt's wrapper class to body, preserving the existing inner HTML.
  const direct = adapted
    .replace(/<article\b[^>]*>/, "")
    .replace("</article>", "")
    .replace("<body>", '<body class="sales-receipt">')
    .replace(
      "</style>",
      `
@page{@top-left{content:"TEST-RECEIPT-01";font-size:8pt}
@bottom-right{content:"Page " counter(page) " / " counter(pages);font-size:8pt}}</style>`,
    );
  await writeFile(`${dir}/${name}-direct.html`, direct);
}
for (const count of [1, 50, 100])
  for (const locale of ["en", "km"] as const) await fixture(count, locale);
await fixture(50, "km", true);
