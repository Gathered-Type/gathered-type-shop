import { zipFixture } from "../fixtures/xlsx";
import { expect, it } from "vitest";
import {
  emptySheetFields,
  importHeaderFingerprint,
  manualResellerReview,
  matchResellerSheetRow,
  profileFits,
  proposeResellerImportProfile,
  resellerGridSchema,
  reviewResellerPayment,
  reviewResellerSheet,
  validResellerIsbn,
  type ResellerGrid,
  type ResellerImportProfile,
  type ResellerReviewBook,
  type ResellerReviewInventory,
} from "../../src/domain/reseller-import";
import {
  CSV,
  parseResellerSpreadsheet,
  SPREADSHEET_MAX_BYTES,
  XLSX,
} from "../../src/server/reseller-spreadsheet";

const headers = [
  "#",
  "Items Code",
  "Descriptions",
  "Type",
  "Q'ty",
  "Unit Price",
  "Disc.",
  "Total",
];
const grid: ResellerGrid = {
  headers,
  fields: emptySheetFields(),
  rows: [
    ["02 Feb - 18 Aug 2037"],
    [
      "1",
      "9780000008015A",
      "Synthetic Khmer Reader",
      "Book",
      "2",
      "$ 1.37",
      "30%",
      "$ 2.74",
    ],
    [
      "2",
      "SET1-7",
      "Synthetic Seven Book Set",
      "Set",
      "3",
      "$ 0.93",
      "30%",
      "$ 2.79",
    ],
    ["3", "ZERO", "Zero quantity row", "Book", "0", "$ 0.93", "30%", "$ 0.00"],
    ["Total:", "", "", "", "5", "", "", "$ 5.53"],
  ],
};
const book = (
  productId: string,
  sku: string,
  name: string,
  barcodes: string[],
  held = 6,
): ResellerReviewBook => ({
  productId,
  sku,
  title: { en: name },
  barcodes,
  held,
  previouslyHeld: true,
});
const a = book("a", "SY-1", "Synthetic Khmer Reader", [
  "9780000008015",
  "0000008028",
]);
const b = book("b", "SET1-7", "Synthetic Seven Book Set", []);
const catalogOnly = {
  ...book("c", "OTHER", "Only In Catalog", [], 0),
  previouslyHeld: false,
};
const inventory: ResellerReviewInventory = {
  books: [a, b, catalogOnly],
  lots: [
    {
      id: "a1",
      deliveryId: "old",
      productId: "a",
      deliveredOn: "2037-02-02",
      recordedAt: "2037-02-02T00:00:00Z",
      remaining: 6,
      netUnit: 137,
    },
    {
      id: "b1",
      deliveryId: "recent",
      productId: "b",
      deliveredOn: "2037-03-05",
      recordedAt: "2037-03-05T00:00:00Z",
      remaining: 6,
      netUnit: 93,
    },
  ],
  aliases: [],
  tax: { mode: "none", rateBps: 0, version: "synthetic" },
};
const propose = (g: ResellerGrid = grid) =>
  proposeResellerImportProfile({ ...g, sourceKind: "spreadsheet" });
const profile: ResellerImportProfile = {
  ...propose(),
  id: "00000000-0000-4000-8000-000000000001",
  resellerId: "00000000-0000-4000-8000-000000000002",
  version: 1,
  actor: "staff-fixture",
  createdAt: "2037-02-02T00:00:00Z",
  updatedAt: "2037-02-02T00:00:00Z",
  active: true,
  headerFingerprint: importHeaderFingerprint(headers),
  rowOrder: ["b", "a"],
};
const review = (source: ResellerGrid = grid, data = inventory) =>
  reviewResellerSheet(source, "spreadsheet", data, profile);

it("fingerprints normalized labels in their original column order", () => {
  expect(
    profileFits(profile, [
      "＃",
      " ITEMS-Code  ",
      "Descriptions",
      "Type",
      "QTY",
      "Unit price",
      "Disc",
      "Total",
    ]),
  ).toBe(true);
  expect(profileFits(profile, headers.toReversed())).toBe(false);
  expect(profileFits(profile, [...headers, "Remark"])).toBe(false);
  expect(profileFits(profile, headers.with(4, "Refund Qty"))).toBe(false);
});

it.each(["៛", "KHR", "riel", "ប្រាក់រៀល", "EUR", "€", "NPR"])(
  "preserves %s in a changed money header and blocks its amounts from a USD read",
  (currency) => {
    const usdHeaders = headers.with(5, "Unit Price ($)");
    // Profiles saved before currency punctuation was included still open USD sheets.
    const legacy = { ...profile, headers: usdHeaders };
    const base = { ...grid, headers: usdHeaders, rows: [grid.rows[1]] };
    const usd = reviewResellerSheet(base, "spreadsheet", inventory, legacy);
    expect(usd).toMatchObject({
      recordingBlocked: false,
      learningNeeded: false,
    });
    const foreign = usdHeaders.with(5, `Unit Price (${currency})`);
    expect(importHeaderFingerprint(foreign)).not.toBe(
      importHeaderFingerprint(usdHeaders),
    );
    const result = reviewResellerSheet(
      {
        ...base,
        headers: foreign,
        rows: [base.rows[0].with(5, "4200")],
      },
      "spreadsheet",
      inventory,
      legacy,
    );
    expect(result).toMatchObject({
      learningNeeded: true,
      recordingBlocked: true,
      unsupportedCurrency: true,
      lines: [{ printed: { unit: null, unitPrice: "4200", amount: null } }],
      totals: { lineAmount: 0 },
      flags: ["invalid-printed-amount"],
    });
  },
);

it("blocks foreign-currency cells, duplicate money columns and explicitly marked prelude totals", () => {
  const row = grid.rows[1];
  for (const source of [
    { ...grid, rows: [row.with(7, "4,200 KHR")] },
    { ...grid, rows: [row], headers: [...headers, "Total (៛)"] },
    parseResellerSpreadsheet(
      Buffer.from(
        "Total Amount (KHR),4200\nItem Code,Qty,Unit Price\nSY-1,1,1.37",
      ),
    ).grid,
  ]) {
    const result = review(source);
    expect(result).toMatchObject({
      unsupportedCurrency: true,
      recordingBlocked: true,
    });
    expect(result.totals.printedAmount).toBeNull();
  }
});

it("proposes roles from printed labels and from unknown header names with typed cell patterns", () => {
  expect(propose().columns).toEqual({
    code: 1,
    description: 2,
    quantity: 4,
    unitPrice: 5,
    discount: 6,
    total: 7,
  });
  const unknown = {
    headers: ["A", "B", "C", "D", "E", "F"],
    rows: [
      ["9780000008022", "A Book", "2", "USD 1,37", "30%", "2,74"],
      ["9780000008015A", "Another Book", "3", "USD 1,15", "30%", "3,45"],
    ],
    fields: emptySheetFields(),
  };
  expect(propose(unknown)).toMatchObject({
    columns: {
      code: 0,
      description: 1,
      quantity: 2,
      unitPrice: 3,
      discount: 4,
      total: 5,
    },
    numberFormat: "decimal-comma",
  });
});

it("applies a learned profile and preserves zero rows while checking printed quantities and amounts", () => {
  const result = review();
  expect(result).toMatchObject({
    path: "spreadsheet",
    learningNeeded: false,
    recordingBlocked: false,
    flags: [],
    totals: {
      quantity: 5,
      printedQuantity: 5,
      lineAmount: 553,
      printedAmount: 553,
      expectedNet: 553,
      expectedDue: 553,
    },
  });
  expect(result.grid?.fields.period).toBe("02 Feb - 18 Aug 2037");
  expect(result.lines).toHaveLength(3);
  expect(result.lines[0]).toMatchObject({
    row: 2,
    match: { kind: "exact", book: { productId: "a" } },
    quantity: 2,
    expectedUnit: 137,
    expectedAmount: 274,
    held: 6,
    printed: {
      code: "9780000008015A",
      unitPrice: "$ 1.37",
      unit: 137,
      lineTotal: "$ 2.74",
      amount: 274,
    },
  });
  expect(result.lines[2]).toMatchObject({ quantity: 0, flags: [] });
});

it("offers learning on layout change, returns suggested aliases and preserves manual row order", () => {
  const result = review({ ...grid, headers: headers.with(3, "Category") });
  expect(result).toMatchObject({
    profile: null,
    learningNeeded: true,
    proposal: { rowOrder: ["a", "b"] },
  });
  expect(result.proposal?.aliases).toContainEqual({
    kind: "code",
    value: "SET1-7",
    productId: "b",
  });
  expect(
    manualResellerReview(inventory, profile).lines.map(
      (row) => row.match.book?.productId,
    ),
  ).toEqual(["b", "a"]);
  expect(manualResellerReview(inventory, profile).path).toBe("manual");
});

it("retains a known book with a missing quantity when skipping headings", () => {
  const result = review({
    ...grid,
    rows: [
      ["A genuine heading"],
      ["", "", "Synthetic Khmer Reader"],
      grid.rows[2],
    ],
  });
  expect(result.lines).toHaveLength(2);
  expect(result.lines[0]).toMatchObject({
    row: 2,
    quantity: null,
    match: { kind: "suggestion", book: { productId: "a" } },
    flags: expect.arrayContaining(["invalid-quantity"]),
  });
  expect(result.recordingBlocked).toBe(true);
});

it("uses skip prefixes, empty rows, repeated headers and decimal-comma values", () => {
  const changed = {
    ...profile,
    numberFormat: "decimal-comma" as const,
    skip: { headings: false, prefixes: ["Section:"] },
  };
  const body = [
    ["Section: data across columns", "Skip"],
    headers,
    [],
    ["1", "SET1-7", "Set", "", "2", "$ 0,93", "30%", "1,86"],
  ];
  const result = reviewResellerSheet(
    { ...grid, rows: body },
    "spreadsheet",
    inventory,
    changed,
  );
  expect(result.lines).toHaveLength(1);
  expect(result.lines[0]).toMatchObject({
    quantity: 2,
    printed: { unit: 93, amount: 186 },
    flags: [],
  });
});

it("matches profile code and description first, then exact identifiers and valid ISBN equivalents", () => {
  const find = (code: string, description = "") =>
    matchResellerSheetRow(code, description, inventory.books, [
      { kind: "code", value: "SET1–7", productId: "a" },
      { kind: "description", value: "Synthetic   Override", productId: "b" },
    ]);
  expect(find("SET1 7")).toMatchObject({
    kind: "alias",
    book: { productId: "a" },
  });
  expect(find("SY-1", "synthetic override")).toMatchObject({
    kind: "alias",
    book: { productId: "b" },
  });
  for (const code of [
    "SY 1",
    "978-0-000-00802-2",
    "9780000008015A",
    "0-000-00802-8",
  ]) {
    expect(find(code)).toMatchObject({
      kind: "exact",
      book: { productId: "a" },
    });
  }
  expect(
    matchResellerSheetRow(
      "0000008028",
      "",
      [book("x", "9780000008022", "", [])],
      [],
    ),
  ).toMatchObject({ kind: "exact", book: { productId: "x" } });
});

it("leaves disagreeing code and description aliases unconfirmed in either order", () => {
  const aliases = [
    { kind: "code" as const, value: "BOOK-CODE", productId: "a" },
    { kind: "description" as const, value: "Set title", productId: "b" },
  ];
  for (const order of [aliases, aliases.toReversed()]) {
    const source = {
      ...grid,
      rows: [grid.rows[1].with(1, "BOOK-CODE").with(2, "Set title")],
    };
    const result = review(source, { ...inventory, aliases: order });
    expect(result).toMatchObject({
      recordingBlocked: true,
      lines: [
        {
          match: {
            kind: "unmatched",
            book: null,
            conflictingAliases: ["a", "b"],
          },
          flags: ["unmatched-book"],
        },
      ],
    });
  }
});

it("requires confirmation when both item identifiers have different suffixes", () => {
  const suffixed = book("suffix", "SET23A", "Set", []);
  const base = book("base", "SET23", "Original set", []);
  expect(matchResellerSheetRow("SET23B", "", [suffixed], [])).toEqual({
    kind: "suggestion",
    book: suffixed,
  });
  expect(matchResellerSheetRow("SET23B", "", [suffixed, base], [])).toEqual({
    kind: "exact",
    book: base,
  });
  expect(matchResellerSheetRow("SET23A", "", [suffixed, base], [])).toEqual({
    kind: "exact",
    book: suffixed,
  });
  const read = review(
    { ...grid, rows: [grid.rows[2].with(1, "SET23B")] },
    {
      ...inventory,
      books: [suffixed],
    },
  );
  expect(read).toMatchObject({
    recordingBlocked: true,
    flags: ["suggested-book"],
  });
});

it("suggests similar held titles, leaves ambiguous exact codes and catalog-only titles unconfirmed", () => {
  const row = (
    itemCode: string,
    description: string,
    books = inventory.books,
  ) => matchResellerSheetRow(itemCode, description, books, []);
  expect(row("", "Synthetic Seven Books Set")).toMatchObject({
    kind: "suggestion",
    book: { productId: "b" },
  });
  expect(row("", "Only In Catalog").kind).toBe("unmatched");
  expect(row("SY-1", "", [a, { ...b, barcodes: ["SY1"] }]).kind).toBe(
    "unmatched",
  );
  expect(row("UNKNOWN", "Unexpected").kind).toBe("unmatched");
});

it("validates ISBN-10 and ISBN-13 check digits without treating set codes as ISBNs", () => {
  for (const code of [
    "0000008087",
    "0000008028",
    "9780000008015",
    "9780000008022",
  ])
    expect(validResellerIsbn(code)).toBe(true);
  for (const code of ["0000008029", "9780000008016", "SET17"])
    expect(validResellerIsbn(code)).toBe(false);
  const result = review({
    ...grid,
    rows: [
      grid.rows[1].with(1, "9780000008016A"),
      grid.rows[1].with(1, "0000008029"),
      grid.rows[2],
    ],
  });
  expect(
    result.lines.map((line) => line.flags.includes("invalid-isbn")),
  ).toEqual([true, true, false]);
});

it("flags arithmetic, printed totals, malformed figures, matches and unheld books independently", () => {
  const result = review({
    ...grid,
    fields: { ...grid.fields, totalQuantity: "29", totalAmount: "$ 99.99" },
    rows: [
      grid.rows[1].with(7, "$ 2.20"),
      ["2", "SET1-7", "Set", "", "many", "$ 0.8x", "103%", "oops"],
      ["3", "OTHER", "Catalog", "", "1", "1.00", "", "1.00"],
      ["4", "", "Synthetic Seven Books Set", "", "1", "0.93", "", "0.93"],
      ["5", "?", "Strange", "", "1", "0.93", "", "0.93"],
    ],
  });
  expect(result.lines[0].flags).toContain("line-arithmetic");
  expect(result.lines[1].flags).toEqual(
    expect.arrayContaining([
      "invalid-quantity",
      "invalid-unit-price",
      "invalid-discount",
      "invalid-line-amount",
    ]),
  );
  expect(result.lines[2].flags).toEqual(
    expect.arrayContaining(["not-held-before", "over-held"]),
  );
  expect(result.lines[3].flags).toContain("suggested-book");
  expect(result.lines[4].flags).toContain("unmatched-book");
  expect(result.flags).toEqual(
    expect.arrayContaining([
      "printed-quantity-mismatch",
      "printed-amount-mismatch",
    ]),
  );
  expect(result.recordingBlocked).toBe(true);
});

it("compares all FIFO unit snapshots and flags repeated lines that jointly exceed holdings", () => {
  const lots = [
    { ...inventory.lots[0], remaining: 1, netUnit: 100 },
    {
      ...inventory.lots[0],
      id: "a2",
      deliveryId: "new",
      deliveredOn: "2037-04-07",
      remaining: 2,
      netUnit: 137,
    },
  ];
  const data = { ...inventory, lots };
  const result = review({ ...grid, rows: [grid.rows[1], grid.rows[1]] }, data);
  expect(result.lines[0]).toMatchObject({
    expectedUnits: [100, 137],
    expectedUnit: null,
    expectedAmount: 237,
    flags: ["net-unit-mismatch"],
  });
  expect(result.lines[1]).toMatchObject({
    expectedUnits: [137],
    expectedAmount: null,
    flags: ["over-held"],
  });
  expect(result.recordingBlocked).toBe(true);
  expect(review({ ...grid, rows: [grid.rows[1]] }, data).recordingBlocked).toBe(
    false,
  );
});

it("flags unusable formats, empty sheets, invalid document totals and report size limits", () => {
  const missing = review({
    ...grid,
    headers: ["Title", "Price"],
    rows: [["Only a title", "$2.15"]],
  });
  expect(missing.flags).toEqual(
    expect.arrayContaining(["missing-columns", "empty-sheet"]),
  );
  const empty = review({
    ...grid,
    fields: { ...grid.fields, totalAmount: "oops", totalQuantity: "-1" },
    rows: [],
  });
  expect(empty.flags).toEqual([
    "invalid-printed-quantity",
    "invalid-printed-amount",
    "empty-sheet",
  ]);
  const long = review({
    ...grid,
    rows: Array.from({ length: 201 }, () => grid.rows[1]),
  });
  expect(long.flags).toContain("too-many-report-lines");
  const largeLot = {
    ...inventory.lots[0],
    remaining: 2_000_000,
    netUnit: 100_000_000,
  };
  const largeRows = Array.from({ length: 201 }, () =>
    grid.rows[1].with(4, "5000"),
  );
  expect(
    review({ ...grid, rows: largeRows }, { ...inventory, lots: [largeLot] })
      .flags,
  ).toContain("amount-out-of-range");
});

it("compares a slip to USD due with exact locale-aware parsing and flags invalid or unsupported money", () => {
  const slip = {
    amount: "$ 1.234,56",
    currency: "USD",
    date: "",
    bankReference: "",
    accountName: "",
    accountNumber: "",
    depositor: "",
  };
  expect(reviewResellerPayment(slip, 123456)).toMatchObject({
    amount: 123456,
    currency: "USD",
    flags: [],
  });
  expect(reviewResellerPayment(slip, 123455).flags).toEqual([
    "payment-amount-mismatch",
  ]);
  expect(
    reviewResellerPayment({ ...slip, currency: "KHR", amount: "៤,១០០ ៛" }, 100)
      .flags,
  ).toEqual(["unsupported-currency"]);
  expect(
    reviewResellerPayment({ ...slip, currency: "USD", amount: "1 ៛" }, 100)
      .flags,
  ).toEqual(["invalid-amount"]);
  expect(
    reviewResellerPayment({ ...slip, currency: "", amount: "" }, 100).flags,
  ).toEqual(["unsupported-currency", "invalid-amount"]);
});

it("reads UTF-8 CSV with BOM, quoted commas, embedded quotes, CRLF, and formula-looking cells as text", () => {
  const { grid: result, contentType } = parseResellerSpreadsheet(
    Buffer.from(
      '\uFEFFStatement No: S-123\r\nCode,Description,Qty,Unit Price\r\nA,"A ""quoted"",\r\nline",2,$ 1.37\r\nB,"=SUM(1,2)",0,$ 0.93\r\n',
    ),
  );
  expect(contentType).toBe(CSV);
  expect(result.fields.statementNumber).toBe("S-123");
  expect(result.rows).toEqual([
    ["A", 'A "quoted",\r\nline', "2", "$ 1.37"],
    ["B", "=SUM(1,2)", "0", "$ 0.93"],
  ]);
});

it.each([
  Buffer.alloc(SPREADSHEET_MAX_BYTES + 1),
  Buffer.from("Code,Qty\n" + "A,1\n".repeat(301)),
  Buffer.from("Code,Qty\n" + "A,".repeat(33)),
  Buffer.from("Code,Qty\n" + "A".repeat(1001) + ",1"),
  Buffer.from('Code,Qty\nA,"unclosed'),
  Buffer.from("Code,Qty\nA,1\u0000"),
  Buffer.from([0x50, 0x4b, 3, 4, 255]),
  Buffer.from("<!DOCTYPE x>Code,Qty\nA,1"),
])("rejects a malformed or over-limit spreadsheet", (content) => {
  expect(() => parseResellerSpreadsheet(content)).toThrow();
});

const worksheet = (
  body = "",
) => `<?xml version="1.0"?><worksheet><sheetData><row r="1">
<c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Qty</t></is></c>
<c r="C1" t="inlineStr"><is><t>Unit Price</t></is></c></row>${body}</sheetData></worksheet>`;
const xlsxFiles = (xml = worksheet()): [string, string][] => [
  [
    "[Content_Types].xml",
    '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  ],
  [
    "xl/workbook.xml",
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet r:id="rId1"/></sheets></workbook>',
  ],
  [
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/data.xml"/></Relationships>',
  ],
  [
    "xl/sharedStrings.xml",
    "<sst><si><r><t>Items </t></r><r><t>Code</t></r></si><si><t>SET&amp;7</t></si></sst>",
  ],
  ["xl/worksheets/data.xml", xml],
];
const xlsx = (xml = worksheet(), declaredSize?: number) =>
  zipFixture(xlsxFiles(xml), declaredSize);

it("reads genuine XLSX sparse rows, shared/rich strings, literal decimal values and formulas without evaluating or trusting cached values", () => {
  const payload = xlsx(
    worksheet(
      '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><f>2+2</f><v>4</v></c><c r="C2"><v>1.370</v></c></row><row r="4"><c r="C4"><v>0.93</v></c></row>',
    ),
  );
  expect(parseResellerSpreadsheet(payload)).toMatchObject({
    contentType: XLSX,
    grid: {
      headers: ["Items Code", "Qty", "Unit Price"],
      rows: [["SET&7", "=2+2", "1.370"], [], ["", "", "0.93"]],
    },
  });
});

it("preserves padded, text and General XLSX identifiers and downgrades uncertain numeric codes", () => {
  const numericRows: [number, string][] = [
    [1, "123"],
    [2, "000123"],
    [0, "9.780000008015E+12"],
    [3, "123"],
    [4, "123"],
    [9, "123"],
  ];
  const sheet = worksheet(
    numericRows
      .map(([style, raw], i) => {
        const row = i + 2;
        return `<row r="${row}"><c r="A${row}" s="${style}"><v>${raw}</v></c><c r="B${row}"><v>1</v></c><c r="C${row}"><v>1.37</v></c></row>`;
      })
      .join(""),
  );
  const file = zipFixture([
    ...xlsxFiles(sheet),
    [
      "xl/styles.xml",
      `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="00000"/>
      <numFmt numFmtId="165" formatCode="00000-0"/></numFmts>
      <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="49"/>
      <xf numFmtId="165"/><xf numFmtId="3"/></cellXfs></styleSheet>`,
    ],
  ]);
  const { grid } = parseResellerSpreadsheet(file);
  expect(grid.rows.map(([code]) => code)).toEqual([
    "00123",
    "000123",
    "9780000008015",
    "123",
    "123",
    "123",
  ]);
  const wrong = book("wrong", "123", "Wrong book", []);
  const padded = book("padded", "00123", "Padded book", []);
  const text = book("text", "000123", "Text book", []);
  const result = reviewResellerSheet(
    grid,
    "spreadsheet",
    {
      ...inventory,
      books: [...inventory.books, wrong, padded, text],
      lots: [
        ...inventory.lots,
        ...[padded, text].map((book) => ({
          ...inventory.lots[0],
          id: book.productId,
          productId: book.productId,
        })),
      ],
      aliases: [{ kind: "code", value: "123", productId: "wrong" }],
    },
    null,
  );
  expect(
    result.lines.map(({ match }) => [match.kind, match.book?.productId]),
  ).toEqual([
    ["exact", "padded"],
    ["exact", "text"],
    ["exact", "a"],
    ["suggestion", "wrong"],
    ["suggestion", "wrong"],
    ["suggestion", "wrong"],
  ]);
  expect(result.flags).toEqual(["suggested-book"]);
  expect(result.recordingBlocked).toBe(true);
});

it("blocks foreign money explicitly encoded only in an XLSX numeric style", () => {
  const sheet = worksheet(
    '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>1</v></c><c r="C2" s="1"><v>4200</v></c></row>',
  );
  const file = zipFixture([
    ...xlsxFiles(sheet),
    [
      "xl/styles.xml",
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$៛-453]#,##0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    ],
  ]);
  const { grid } = parseResellerSpreadsheet(file);
  expect(grid.rows[0][2]).toBe("4200");
  expect(
    reviewResellerSheet(grid, "spreadsheet", inventory, null),
  ).toMatchObject({
    unsupportedCurrency: true,
    recordingBlocked: true,
    lines: [{ printed: { unitPrice: "4200", unit: null } }],
  });
});

it.each([
  xlsx(worksheet(), 20_000_001),
  xlsx(worksheet(), 1),
  xlsx(worksheet('<row r="302"><c r="A302"><v>1</v></c></row>')),
  xlsx(worksheet('<row r="2"><c r="AG2"><v>1</v></c></row>')),
  xlsx(
    '<!DOCTYPE worksheet [<!ENTITY x SYSTEM "http://127.0.0.1/">]><worksheet>&x;</worksheet>',
  ),
  zipFixture([["not-an-xlsx.txt", "Code,Qty"]]),
])(
  "rejects zip bombs, XML entities, invalid parts and out-of-bounds worksheet cells",
  (content) => {
    expect(() => parseResellerSpreadsheet(content)).toThrow();
  },
);

it("rejects a long unterminated XLSX tag within 150 ms", () => {
  const file = xlsx(
    worksheet().replace("</worksheet>", "<" + "a".repeat(65_000)),
  );
  const start = performance.now();
  expect(() => parseResellerSpreadsheet(file)).toThrow(
    "Invalid or oversized sales spreadsheet",
  );
  expect(performance.now() - start).toBeLessThan(150);
});

it("bounds XLSX attribute names, values and counts, and rejects standalone entity declarations", () => {
  const elements = [
    `<bounds ${"a".repeat(129)}="x"/>`,
    `<bounds note="${"a".repeat(4097)}"/>`,
    `<bounds ${Array.from({ length: 129 }, (_, i) => `a${i}="x"`).join(" ")}/>`,
    "<!ENTITY x 'ignored'>",
  ];
  for (const element of elements)
    expect(() =>
      parseResellerSpreadsheet(
        xlsx(worksheet().replace("</worksheet>", element + "</worksheet>")),
      ),
    ).toThrow();
});

it("bounds workbook entries, actual expansion and the shared strings part", () => {
  const base = xlsxFiles();
  const excessEntries = Array.from(
    { length: 252 },
    (_, i): [string, string] => [`xl/extra-${i}.xml`, ""],
  );
  const sharedPath = "xl/sharedStrings.xml";
  const tooManyStrings = base.map(([name, value]): [string, string] => [
    name,
    name === sharedPath ? "<sst>" + " ".repeat(10_000_000) + "</sst>" : value,
  ]);
  const unusedLongString = base.map(([name, value]): [string, string] => [
    name,
    name === sharedPath
      ? value.replace(
          "</sst>",
          "<si><t>" + "A".repeat(1001) + "</t></si></sst>",
        )
      : value,
  ]);
  for (const file of [
    zipFixture([...base, ...excessEntries]),
    zipFixture([...base, ["xl/unused.xml", " ".repeat(20_000_001)]]),
    zipFixture(tooManyStrings),
    zipFixture(unusedLongString),
  ])
    expect(() => parseResellerSpreadsheet(file)).toThrow();
});

it("rejects ZIP and relationship path tricks while ignoring unrelated external links", () => {
  for (const name of [
    "/xl/root.xml",
    "xl/../escape.xml",
    "xl/./inner.xml",
    "xl//inner.xml",
    "xl\\absolute.xml",
    "C:/xl/drive.xml",
    "xl/%2e%2e/escape.xml",
  ])
    expect(() =>
      parseResellerSpreadsheet(zipFixture([...xlsxFiles(), [name, ""]])),
    ).toThrow();

  const changeRelationship = (replace: (value: string) => string) =>
    zipFixture(
      xlsxFiles().map(([name, value]): [string, string] => [
        name,
        name.endsWith(".rels") ? replace(value) : value,
      ]),
    );
  for (const target of [
    "worksheets/../worksheets/data.xml",
    "/xl/./worksheets/data.xml",
  ])
    expect(() =>
      parseResellerSpreadsheet(
        changeRelationship((value) =>
          value.replace("worksheets/data.xml", target),
        ),
      ),
    ).toThrow();
  expect(() =>
    parseResellerSpreadsheet(
      changeRelationship((value) =>
        value.replace(
          'Target="worksheets/data.xml"',
          'Target="https://external.invalid/a.xml" TargetMode="External"',
        ),
      ),
    ),
  ).toThrow();

  const external = changeRelationship((value) =>
    value.replace(
      "</Relationships>",
      '<Relationship Id="rOther" Type="urn:example/externalLink" Target="https://external.invalid/a.xml" TargetMode="External"/></Relationships>',
    ),
  );
  expect(parseResellerSpreadsheet(external).grid.headers).toEqual([
    "Items Code",
    "Qty",
    "Unit Price",
  ]);
});

it("bounds actual sparse cells and leaves spreadsheet dimensions and external formulas unevaluated", () => {
  const sparse = worksheet(
    '<row r="301"><c r="AF301"><f>[1]External!A1</f><v>42</v></c></row>',
  ).replace("<sheetData>", '<dimension ref="A1:XFD1048576"/><sheetData>');
  const { grid } = parseResellerSpreadsheet(xlsx(sparse));
  expect(grid.rows).toHaveLength(300);
  expect(grid.headers).toHaveLength(32);
  expect(grid.rows.at(-1)?.at(-1)).toBe("=[1]External!A1");
  expect(() =>
    parseResellerSpreadsheet(xlsx(sparse.replaceAll("301", "302"))),
  ).toThrow();
});

it("bounds grid columns, text lengths and row counts independently of its source", () => {
  for (const rows of [
    Array.from({ length: 301 }, () => []),
    [Array(33).fill("")],
    [["A".repeat(1001)]],
  ])
    expect(resellerGridSchema.safeParse({ ...grid, rows }).success).toBe(false);
});
