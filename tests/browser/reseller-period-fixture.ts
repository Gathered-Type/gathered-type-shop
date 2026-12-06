import { zipFixture } from "../fixtures/xlsx";

export function fixtureIsbn(body: string) {
  const sum = Array.from(body).reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return body + ((10 - (sum % 10)) % 10);
}

export function periodSheet(
  books: { code: string; description: string }[],
  period: 1 | 2,
  extension: "csv" | "xlsx",
) {
  // Retail prices of 125, 170, 125 and 1,110 cents at 30%, rounded per copy.
  // In period 2 the reseller uses the newer price on the first title.
  const quantities = period === 1 ? [3, 1, 1, 1] : [1, 1, 1, 0];
  const units = [period === 1 ? 88 : 100, 119, 88, 777];
  const dollars = (cents: number) =>
    `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
  const rows = [
    [
      "#",
      "Items Code",
      "Descriptions",
      "Type",
      "Q'ty",
      "Unit Price",
      "Disc.",
      "Total",
    ],
    [period === 1 ? "02 Feb - 18 Aug 2037" : "19 Aug - 20 Nov 2037"],
    ...books.map(({ code, description }, index) => {
      const quantity = quantities[index] ?? 0;
      const unit = units[index] ?? 88;
      return [
        String(index + 1),
        code,
        description,
        index === 3 ? "Set" : "Book",
        String(quantity),
        `$ ${dollars(unit)}`,
        index === 0 && period === 2 ? "20%" : "30%",
        dollars(quantity * unit),
      ];
    }),
    [
      "Total:",
      "",
      "",
      "",
      period === 1 ? "6" : "3",
      "",
      "",
      period === 1 ? "$ 12.48" : "$ 3.07",
    ],
  ];

  if (extension === "csv") {
    return {
      name: "period-1.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        rows
          .map((row) =>
            row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
          )
          .join("\r\n"),
      ),
    };
  }

  const escape = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const body = rows
    .map((row, index) => {
      const n = index + 1;
      return `<row r="${n}">${row
        .map(
          (cell, column) =>
            `<c r="${String.fromCharCode(65 + column)}${n}" t="inlineStr"><is><t>${escape(cell)}</t></is></c>`,
        )
        .join("")}</row>`;
    })
    .join("");
  const relationships =
    "http://schemas.openxmlformats.org/package/2006/relationships";
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const office =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return {
    name: "period-2.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: zipFixture([
      [
        "[Content_Types].xml",
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ],
      [
        "_rels/.rels",
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ],
      [
        "xl/workbook.xml",
        `<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ],
      [
        "xl/_rels/workbook.xml.rels",
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ],
      [
        "xl/worksheets/sheet1.xml",
        `<worksheet xmlns="${main}"><sheetData>${body}</sheetData></worksheet>`,
      ],
    ]),
  };
}
