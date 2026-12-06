import { crc32, inflateRawSync } from "node:zlib";
import {
  emptySheetFields,
  hasUnsupportedResellerCurrency,
  namedColumnRoles,
  moneyHeaderLabel,
  normalizedSheetLabel,
  resellerGridSchema,
  SHEET_CELL_LENGTH,
  SHEET_MAX_COLUMNS,
  SHEET_MAX_ROWS,
  type ResellerGrid,
} from "@/domain/reseller-import";

export const SPREADSHEET_MAX_BYTES = 5_000_000;
export const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV = "text/csv";

const maxExpanded = 20_000_000;
const maxEntries = 256;
const maxSharedStringBytes = 10_000_000;
const maxRows = SHEET_MAX_ROWS + 1;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const fail = (): never => {
  throw new Error("Invalid or oversized sales spreadsheet");
};
const within = (condition: boolean) => {
  if (!condition) fail();
};

export function isSpreadsheetType(
  type: string,
): type is typeof CSV | typeof XLSX {
  return type === CSV || type === XLSX;
}

export function parseResellerSpreadsheet(content: Uint8Array) {
  within(content.length > 0 && content.length <= SPREADSHEET_MAX_BYTES);
  const bytes = Buffer.from(
    content.buffer,
    content.byteOffset,
    content.byteLength,
  );
  const xlsx = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (!xlsx)
    return { contentType: CSV, grid: toGrid(parseCsv(utf8.decode(bytes))) };
  const { rows, ...metadata } = parseWorkbook(bytes);
  return { contentType: XLSX, grid: toGrid(rows, metadata) };
}

function parseCsv(text: string) {
  within(
    !/^\s*</.test(text) &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text),
  );
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    state: "start" | "plain" | "quoted" | "closed" = "start";
  const addCell = () => {
    within(row.length < SHEET_MAX_COLUMNS);
    row.push(value);
    value = "";
    state = "start";
  };
  const addRow = () => {
    addCell();
    within(rows.length < maxRows);
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === "quoted") {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else state = "closed";
    } else if (char === ",") addCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      addRow();
    } else if (char === '"' && state === "start") state = "quoted";
    else {
      within(char !== '"' && state !== "closed");
      value += char;
      state = "plain";
    }
    within(value.length <= SHEET_CELL_LENGTH);
  }
  within(state !== "quoted");
  if (state !== "start" || row.length) addRow();
  return rows;
}

type ZipEntry = {
  method: number;
  checksum: number;
  compressed: number;
  size: number;
  start: number;
};
function safePartPath(name: string) {
  return (
    !/[\\:\p{Cc}]|%(?:2e|2f|5c)/iu.test(name) &&
    name
      .replace(/\/$/, "")
      .split("/")
      .every((part) => part && part !== "." && part !== "..")
  );
}
function openZip(bytes: Buffer) {
  const endMagic = 0x06054b50;
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65_557); end--)
    if (
      bytes.readUInt32LE(end) === endMagic &&
      end + 22 + bytes.readUInt16LE(end + 20) === bytes.length
    )
      break;
  within(end >= 0 && end >= bytes.length - 65_557);
  const entries = bytes.readUInt16LE(end + 10);
  const central = bytes.readUInt32LE(end + 16);
  within(
    bytes.readUInt32LE(end + 4) === 0 &&
      bytes.readUInt16LE(end + 8) === entries &&
      entries > 0 &&
      entries <= maxEntries &&
      central + bytes.readUInt32LE(end + 12) === end,
  );
  const files = new Map<string, ZipEntry>();
  let cursor = central,
    expanded = 0;
  for (let i = 0; i < entries; i++) {
    within(cursor + 46 <= end && bytes.readUInt32LE(cursor) === 0x02014b50);
    const flags = bytes.readUInt16LE(cursor + 8),
      method = bytes.readUInt16LE(cursor + 10);
    const checksum = bytes.readUInt32LE(cursor + 16),
      compressed = bytes.readUInt32LE(cursor + 20),
      size = bytes.readUInt32LE(cursor + 24);
    const nameSize = bytes.readUInt16LE(cursor + 28),
      extra = bytes.readUInt16LE(cursor + 30),
      comment = bytes.readUInt16LE(cursor + 32);
    const offset = bytes.readUInt32LE(cursor + 42);
    within(
      (flags & ~0x80e) === 0 &&
        (method === 0 || method === 8) &&
        bytes.readUInt16LE(cursor + 34) === 0 &&
        cursor + 46 + nameSize + extra + comment <= end &&
        nameSize > 0 &&
        offset + 30 <= central &&
        bytes.readUInt32LE(offset) === 0x04034b50 &&
        bytes.readUInt16LE(offset + 6) === flags &&
        bytes.readUInt16LE(offset + 8) === method &&
        bytes.readUInt16LE(offset + 26) === nameSize,
    );
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameSize);
    const name = utf8.decode(nameBytes);
    const start = offset + 30 + nameSize + bytes.readUInt16LE(offset + 28);
    within(
      start + compressed <= central &&
        nameBytes.equals(bytes.subarray(offset + 30, offset + 30 + nameSize)) &&
        !files.has(name) &&
        safePartPath(name) &&
        !/vbaproject/i.test(name),
    );
    expanded += size;
    within(expanded <= maxExpanded);
    files.set(name, { method, checksum, compressed, size, start });
    cursor += 46 + nameSize + extra + comment;
  }
  within(cursor === end);
  return {
    has: (name: string) => files.has(name),
    read(name: string, limit = maxExpanded) {
      const entry = files.get(name) ?? fail();
      within(entry.size <= limit);
      const packed = bytes.subarray(
        entry.start,
        entry.start + entry.compressed,
      );
      const raw =
        entry.method === 0
          ? packed
          : inflateRawSync(packed, {
              maxOutputLength: Math.max(1, entry.size),
            });
      within(raw.length === entry.size && crc32(raw) === entry.checksum);
      return utf8.decode(raw);
    },
  };
}

type XmlElement = {
  tag: string;
  attributes: Map<string, string>;
  children: XmlElement[];
  text: string;
};
function unescapeXml(text: string) {
  return text.replace(
    /&(?:amp|lt|gt|quot|apos|#\d{1,8}|#x[0-9a-f]{1,8});|&/gi,
    (entity) => {
      const named: Record<string, string> = {
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": '"',
        "&apos;": "'",
      };
      if (Object.hasOwn(named, entity)) return named[entity];
      within(entity.startsWith("&#") && entity.length <= 12);
      const hex = entity[2] === "x";
      const code = parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
      within(
        code === 9 ||
          code === 10 ||
          code === 13 ||
          (code >= 32 &&
            code <= 0x10ffff &&
            !(code >= 0xd800 && code <= 0xdfff)),
      );
      return String.fromCodePoint(code);
    },
  );
}

// A bounded XML subset for OOXML parts. No DTDs, entity expansion or external resources.
function xml(source: string) {
  const document: XmlElement = {
    tag: "",
    attributes: new Map(),
    children: [],
    text: "",
  };
  const stack = [document];
  let offset = 0;
  let elements = 0;
  const xmlSpace = (char: string) =>
    char === " " || char === "\t" || char === "\r" || char === "\n";
  const nameStart = (code: number) =>
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 58 ||
    code === 95;
  const namePart = (code: number) =>
    nameStart(code) || (code >= 48 && code <= 57) || code === 45 || code === 46;
  const readName = () => {
    const start = offset;
    within(nameStart(source.charCodeAt(offset)));
    do {
      offset++;
      within(offset - start <= 128);
    } while (namePart(source.charCodeAt(offset)));
    return source.slice(start, offset);
  };
  while (offset < source.length) {
    const parent = stack.at(-1)!;
    if (source[offset] !== "<") {
      const end = source.indexOf("<", offset);
      const text = source.slice(offset, end < 0 ? source.length : end);
      if (text.trim() || tagName(parent) === "t")
        parent.text += unescapeXml(text);
      offset += text.length;
      continue;
    }
    const comment = source.startsWith("<!--", offset);
    if (comment || source.startsWith("<?", offset)) {
      const marker = comment ? "-->" : "?>";
      const end = source.indexOf(marker, offset + (comment ? 4 : 2));
      within(end >= 0);
      offset = end + marker.length;
      continue;
    }

    const tagStart = offset++;
    within(source[offset] !== "!"); // Includes DOCTYPE and ENTITY declarations.
    const closing = source[offset] === "/";
    if (closing) offset++;
    const tag = readName();
    const skipSpace = () => {
      const start = offset;
      while (xmlSpace(source[offset])) {
        offset++;
        within(offset - tagStart <= 65_536);
      }
      return offset > start;
    };
    if (closing) {
      skipSpace();
      within(
        parent !== document && parent.tag === tag && source[offset++] === ">",
      );
      stack.pop();
      continue;
    }

    within(++elements <= 150_000 && stack.length <= 48);
    const attributes = new Map<string, string>();
    let separated = skipSpace();
    while (source[offset] !== ">" && source[offset] !== "/") {
      within(separated && attributes.size < 128 && offset - tagStart <= 65_536);
      const name = readName();
      skipSpace();
      within(source[offset++] === "=" && !attributes.has(name));
      skipSpace();
      const quote = source[offset++];
      within(quote === '"' || quote === "'");
      const start = offset;
      while (source[offset] !== quote) {
        within(
          offset < source.length &&
            source[offset] !== "<" &&
            offset - start < 4096,
        );
        offset++;
      }
      attributes.set(name, unescapeXml(source.slice(start, offset++)));
      separated = skipSpace();
    }
    within(offset - tagStart <= 65_536);
    const selfClosing = source[offset] === "/";
    if (selfClosing) offset++;
    within(source[offset++] === ">");
    const node = { tag, attributes, children: [], text: "" };
    parent.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  within(
    stack.length === 1 && document.children.length === 1 && !document.text,
  );
  return document.children[0];
}

const tagName = (element: XmlElement) => element.tag.split(":").at(-1);
const children = (element: XmlElement, tag: string) =>
  element.children.filter((child) => tagName(child) === tag);
const child = (element: XmlElement, tag: string) => children(element, tag)[0];
const partName = (target: string) => {
  const resolved = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  within(safePartPath(resolved) && /^xl\/[\w./-]+\.xml$/.test(resolved));
  return resolved;
};
const textRuns = (element: XmlElement) =>
  element.children
    .map((e) =>
      tagName(e) === "t"
        ? e.text
        : tagName(e) === "r"
          ? (child(e, "t")?.text ?? "")
          : "",
    )
    .join("");
function columnIndex(letters: string) {
  return (
    [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) -
    1
  );
}

function spreadsheetStyles(
  zip: ReturnType<typeof openZip>,
  targets: XmlElement[],
) {
  const relation = targets.find((e) =>
    e.attributes.get("Type")?.endsWith("/styles"),
  );
  if (relation?.attributes.get("TargetMode") === "External") fail();
  const path = relation
    ? partName(relation.attributes.get("Target") ?? fail())
    : "xl/styles.xml";
  if (!zip.has(path)) {
    if (relation) fail();
    return [];
  }
  const styles = xml(zip.read(path));
  within(tagName(styles) === "styleSheet");
  const custom = new Map([
    ["0", "General"],
    ["1", "0"],
    ["49", "@"],
  ]);
  const formats = child(styles, "numFmts");
  if (formats) {
    for (const e of children(formats, "numFmt")) {
      const id = e.attributes.get("numFmtId") ?? fail();
      const code = e.attributes.get("formatCode") ?? fail();
      within(/^\d{1,9}$/.test(id) && !custom.has(id));
      custom.set(id, code);
    }
  }
  const xfs = child(styles, "cellXfs");
  const baseXfs = child(styles, "cellStyleXfs");
  const base = baseXfs ? children(baseXfs, "xf") : [];
  return xfs
    ? children(xfs, "xf").map((xf) => {
        const baseIndex = xf.attributes.get("xfId");
        const inherited =
          baseIndex === undefined
            ? "0"
            : base[Number(baseIndex)]?.attributes.get("numFmtId");
        const applies = xf.attributes.get("applyNumberFormat");
        const id =
          applies === "0" || applies === "false"
            ? inherited
            : (xf.attributes.get("numFmtId") ?? inherited);
        return id === undefined ? undefined : custom.get(id);
      })
    : [];
}

// Excel may store an integer in scientific notation. Expand it in decimal text
// so the identifier never passes through floating point or locale grouping.
function integerCell(raw: string) {
  const number = /^\+?(\d+)(?:\.(\d*))?(?:e([+-]?\d{1,4}))?$/i.exec(raw);
  if (!number) return null;
  const [, whole, fraction = "", exponent = "0"] = number;
  const digits = whole + fraction;
  const decimalAt = whole.length + Number(exponent);
  if (/^0+$/.test(digits)) return "0";
  if (
    decimalAt <= 0 ||
    decimalAt > SHEET_CELL_LENGTH ||
    /[1-9]/.test(digits.slice(decimalAt))
  )
    return null;
  return digits
    .slice(0, decimalAt)
    .padEnd(decimalAt, "0")
    .replace(/^0+(?=\d)/, "");
}

function numericIdentifier(raw: string, format: string | undefined) {
  const digits = integerCell(raw);
  const text = format === "@";
  const padding = format && /^0+$/.test(format) ? format.length : 0;
  const recognized = text || padding > 0 || format?.toLowerCase() === "general";
  const value = !digits
    ? raw
    : text && /^\d+$/.test(raw)
      ? raw
      : digits.padStart(Math.min(SHEET_CELL_LENGTH, padding), "0");
  return {
    value,
    certain: Boolean(
      recognized &&
      digits &&
      digits.length <= 15 &&
      padding <= SHEET_CELL_LENGTH,
    ),
  };
}

type CellCoordinate = [row: number, column: number];
function parseWorkbook(bytes: Buffer) {
  const zip = openZip(bytes);
  const types = xml(zip.read("[Content_Types].xml"));
  within(
    tagName(types) === "Types" &&
      children(types, "Override").some(
        (e) =>
          e.attributes.get("PartName") === "/xl/workbook.xml" &&
          e.attributes.get("ContentType") ===
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
      ),
  );
  const workbook = xml(zip.read("xl/workbook.xml"));
  within(tagName(workbook) === "workbook");
  const sheets = child(workbook, "sheets") ?? fail();
  const relations = xml(zip.read("xl/_rels/workbook.xml.rels"));
  within(tagName(relations) === "Relationships");
  const targets = children(relations, "Relationship");
  const styles = spreadsheetStyles(zip, targets);
  const first =
    children(sheets, "sheet").find(
      (sheet) => (sheet.attributes.get("state") ?? "visible") === "visible",
    ) ?? fail();
  const id =
    [...first.attributes].find(([key]) => key.endsWith(":id"))?.[1] ?? fail();
  const relation = targets.find((r) => r.attributes.get("Id") === id) ?? fail();
  within(
    relation.attributes.get("Type")?.endsWith("/worksheet") === true &&
      relation.attributes.get("TargetMode") !== "External",
  );
  const worksheet = xml(
    zip.read(partName(relation.attributes.get("Target") ?? fail())),
  );
  within(tagName(worksheet) === "worksheet");
  const stringsRelation = targets.find((e) =>
    e.attributes.get("Type")?.endsWith("/sharedStrings"),
  );
  if (stringsRelation?.attributes.get("TargetMode") === "External") fail();
  const stringsPath = stringsRelation
    ? partName(stringsRelation.attributes.get("Target") ?? fail())
    : "xl/sharedStrings.xml";
  const supportedStrings = zip.has(stringsPath)
    ? xml(zip.read(stringsPath, maxSharedStringBytes))
    : null;
  if (supportedStrings) within(tagName(supportedStrings) === "sst");
  const shared = supportedStrings
    ? children(supportedStrings, "si").map(textRuns)
    : [];
  within(shared.every((value) => value.length <= SHEET_CELL_LENGTH));
  const rows: string[][] = [];
  const uncertainIdentifiers: CellCoordinate[] = [];
  const nonUsdCurrencyCells: CellCoordinate[] = [];
  let totalCells = 0;
  for (const row of children(child(worksheet, "sheetData") ?? fail(), "row")) {
    const rowNum = Number(row.attributes.get("r") ?? rows.length + 1);
    within(
      Number.isInteger(rowNum) && rowNum > rows.length && rowNum <= maxRows,
    );
    while (rows.length < rowNum) rows.push([]);
    const cells = rows[rowNum - 1];
    let lastColumn = -1;
    for (const c of children(row, "c")) {
      within(++totalCells <= maxRows * SHEET_MAX_COLUMNS);
      const ref = c.attributes.get("r");
      const address = ref?.match(/^([A-Z]{1,3})([1-9]\d*)$/);
      if (ref) within(Boolean(address) && Number(address?.[2]) === rowNum);
      const index = address ? columnIndex(address[1]) : lastColumn + 1;
      within(index > lastColumn && index < SHEET_MAX_COLUMNS);
      lastColumn = index;
      const type = c.attributes.get("t");
      const raw = child(c, "v")?.text ?? "";
      const formula = child(c, "f");
      let value = raw;
      if (formula) value = "=" + formula.text;
      else if (type === "inlineStr") value = textRuns(child(c, "is") ?? fail());
      else if (type === "s") {
        within(/^\d+$/.test(raw) && Number(raw) < shared.length);
        value = shared[Number(raw)];
      } else if ((!type || type === "n") && raw) {
        const style = c.attributes.get("s");
        const format =
          style === undefined
            ? styles.length
              ? styles[0]
              : "General"
            : /^\d{1,9}$/.test(style)
              ? styles.length
                ? styles[Number(style)]
                : style === "0"
                  ? "General"
                  : undefined
              : undefined;
        const numeric = numericIdentifier(raw, format);
        value = numeric.value;
        if (!numeric.certain) uncertainIdentifiers.push([rowNum - 1, index]);
        if (format && hasUnsupportedResellerCurrency(format))
          nonUsdCurrencyCells.push([rowNum - 1, index]);
      }
      within(
        value.length <= SHEET_CELL_LENGTH &&
          !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
      );
      while (cells.length <= index) cells.push("");
      cells[index] = value;
    }
  }
  return { rows, uncertainIdentifiers, nonUsdCurrencyCells };
}

function toGrid(
  rows: string[][],
  metadata?: {
    uncertainIdentifiers: CellCoordinate[];
    nonUsdCurrencyCells: CellCoordinate[];
  },
): ResellerGrid {
  const candidates = rows.map((row, index) => ({
    index,
    score: Object.keys(namedColumnRoles(row)).length,
  }));
  const index =
    candidates.find((candidate) => candidate.score >= 2)?.index ??
    rows.findIndex((row) => row.filter((value) => value.trim()).length >= 2);
  if (index < 0) fail();
  const fields = emptySheetFields();
  const fieldLabels: Record<string, keyof typeof fields> = {
    title: "title",
    vendor: "vendor",
    statementnumber: "statementNumber",
    statementno: "statementNumber",
    date: "date",
    period: "period",
    periodstart: "periodStart",
    periodend: "periodEnd",
    totalquantity: "totalQuantity",
    totalqty: "totalQuantity",
    totalamount: "totalAmount",
  };
  let nonUsdPrintedTotal = false;
  for (const [rowIndex, row] of rows.slice(0, index).entries()) {
    const leadIndex = row.findIndex((value) => value.trim());
    if (leadIndex < 0) continue;
    const nextIndex = row.findIndex(
      (value, col) => col > leadIndex && value.trim(),
    );
    const lead = row[leadIndex].trim();
    const next = row[nextIndex]?.trim();
    const [label, inline] = lead.split(/:(.*)/s, 2);
    const key =
      moneyHeaderLabel(label) === "totalamount"
        ? "totalAmount"
        : fieldLabels[normalizedSheetLabel(label)];
    if (key && (inline?.trim() || next)) {
      fields[key] = inline?.trim() || next;
      // Prelude totals are represented as fields, not as worksheet rows.
      if (
        key === "totalAmount" &&
        (hasUnsupportedResellerCurrency(label) ||
          metadata?.nonUsdCurrencyCells.some(
            ([r, col]) => r === rowIndex && col === nextIndex,
          ))
      )
        nonUsdPrintedTotal = true;
    } else if (!fields.title && !next) fields.title = lead;
  }
  const body = rows.slice(index + 1);
  const columns = Math.max(
    rows[index].length,
    ...body.map((row) => row.length),
  );
  const headers = Array.from(
    { length: columns },
    (_, col) => rows[index][col] ?? "",
  );
  const bodyCoordinates = (cells: CellCoordinate[]) =>
    cells
      .filter(([row]) => row > index)
      .map(([row, col]) => [row - index - 1, col]);
  return resellerGridSchema.parse({
    fields,
    headers,
    rows: body,
    ...(nonUsdPrintedTotal && { nonUsdPrintedTotal: true }),
    ...(metadata && {
      xlsx: {
        uncertainIdentifiers: bodyCoordinates(metadata.uncertainIdentifiers),
        nonUsdCurrencyCells: bodyCoordinates(metadata.nonUsdCurrencyCells),
      },
    }),
  });
}
