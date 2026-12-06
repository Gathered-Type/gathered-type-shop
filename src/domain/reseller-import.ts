import { createHash } from "node:crypto";
import { z } from "zod";
import { MAX_MONEY_MINOR, parseMoney } from "./money";
import {
  normalizeResellerCode,
  planResellerFifo,
  resellerDaySchema,
  resellerIdSchema,
  resellerTaxTotals,
  type ResellerBookSnapshot,
  type ResellerFifoLot,
  type ResellerPrintedLine,
} from "./resellers";
import type { TaxPolicy } from "./tax";

export const SHEET_MAX_ROWS = 300;
export const SHEET_MAX_COLUMNS = 32;
export const SHEET_CELL_LENGTH = 1000;
const readableText = (value: string) =>
  value.isWellFormed() &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const cell = z.string().max(SHEET_CELL_LENGTH).refine(readableText);
const profileText = (max: number) =>
  z.string().trim().min(1).max(max).refine(readableText);
const labels = z.array(cell).min(2).max(SHEET_MAX_COLUMNS);
export const sheetFieldsSchema = z.strictObject({
  title: cell,
  vendor: cell,
  statementNumber: cell,
  date: cell,
  period: cell,
  periodStart: cell,
  periodEnd: cell,
  totalQuantity: cell,
  totalAmount: cell,
});
export const resellerTranscribedGridSchema = z.strictObject({
  headers: labels,
  rows: z.array(z.array(cell).max(SHEET_MAX_COLUMNS)).max(SHEET_MAX_ROWS),
  fields: sheetFieldsSchema,
});
const spreadsheetCellCoordinate = z.tuple([
  z.number().int().min(0).lt(SHEET_MAX_ROWS),
  z.number().int().min(0).lt(SHEET_MAX_COLUMNS),
]);
export const resellerGridSchema = resellerTranscribedGridSchema.extend({
  nonUsdPrintedTotal: z.literal(true).optional(),
  xlsx: z
    .strictObject({
      uncertainIdentifiers: z
        .array(spreadsheetCellCoordinate)
        .max(SHEET_MAX_ROWS * SHEET_MAX_COLUMNS),
      nonUsdCurrencyCells: z
        .array(spreadsheetCellCoordinate)
        .max(SHEET_MAX_ROWS * SHEET_MAX_COLUMNS)
        .optional(),
    })
    .optional(),
});
export const paymentSlipSchema = z.strictObject({
  amount: cell,
  currency: cell,
  date: cell,
  bankReference: cell,
  accountName: cell,
  accountNumber: cell,
  depositor: cell,
});
export type ResellerGrid = z.infer<typeof resellerGridSchema>;
export type ResellerPaymentSlip = z.infer<typeof paymentSlipSchema>;

const column = z.number().int().min(0).lt(SHEET_MAX_COLUMNS);
const columnsSchema = z.strictObject({
  code: column.optional(),
  description: column.optional(),
  quantity: column.optional(),
  unitPrice: column.optional(),
  discount: column.optional(),
  total: column.optional(),
});
const skipSchema = z.strictObject({
  headings: z.boolean(),
  prefixes: z.array(profileText(120)).max(20),
});
const sourceSchema = z.enum(["spreadsheet", "image"]);
const numberSchema = z.enum(["decimal-dot", "decimal-comma"]);
const profileVersion = z.number().int().min(1).max(2_147_483_647);
const productId = profileText(100);
const profileAliasSchema = z.strictObject({
  kind: z.enum(["code", "description"]),
  value: profileText(SHEET_CELL_LENGTH),
  productId,
});
const profileFormatSchema = z.strictObject({
  headers: labels,
  columns: columnsSchema,
  skip: skipSchema,
  numberFormat: numberSchema,
  sourceKind: sourceSchema,
});
const profileDraftSchema = profileFormatSchema.extend({
  name: profileText(120),
  aliases: z.array(profileAliasSchema).max(SHEET_MAX_ROWS).default([]),
  rowOrder: z.array(productId).max(SHEET_MAX_ROWS).default([]),
});
const usableColumns = (d: z.infer<typeof profileFormatSchema>) => {
  const indices = Object.values(d.columns).filter((n) => n !== undefined);
  return (
    d.columns.quantity !== undefined &&
    (d.columns.code !== undefined || d.columns.description !== undefined) &&
    indices.every((i) => i < d.headers.length) &&
    new Set(indices).size === indices.length
  );
};
export const proposeResellerImportProfileSchema = resellerGridSchema
  .pick({
    headers: true,
    rows: true,
  })
  .extend({ sourceKind: sourceSchema });
export const saveResellerImportProfileSchema = z
  .strictObject({
    key: resellerIdSchema,
    resellerId: resellerIdSchema,
    profileId: resellerIdSchema.optional(),
    version: profileVersion.optional(),
    profile: profileDraftSchema.refine(
      usableColumns,
      "Choose distinct columns for quantity and a code or description",
    ),
  })
  .refine(
    (d) => Boolean(d.profileId) === Boolean(d.version),
    "Send the profile ID and version together",
  );
export const deactivateResellerImportProfileSchema = z.strictObject({
  key: resellerIdSchema,
  resellerId: resellerIdSchema,
  profileId: resellerIdSchema,
  version: profileVersion,
});
export const readResellerSalesSheetSchema = z.strictObject({
  resellerId: resellerIdSchema,
  reread: z.boolean().default(false),
  periodEnd: resellerDaySchema.optional(),
  format: profileFormatSchema.refine(usableColumns).optional(),
});
export const readResellerPaymentSlipSchema = z.strictObject({
  resellerId: resellerIdSchema,
  reread: z.boolean().default(false),
  expectedAmount: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
});

export type ProposeResellerImportProfileInput = z.input<
  typeof proposeResellerImportProfileSchema
>;
export type SaveResellerImportProfileInput = z.input<
  typeof saveResellerImportProfileSchema
>;
export type DeactivateResellerImportProfileInput = z.input<
  typeof deactivateResellerImportProfileSchema
>;
export type ReadResellerSalesSheetInput = z.input<
  typeof readResellerSalesSheetSchema
>;
export type ReadResellerPaymentSlipInput = z.input<
  typeof readResellerPaymentSlipSchema
>;
export type ResellerImportFormat = z.infer<typeof profileFormatSchema>;
export type ResellerImportProfileDraft = z.infer<typeof profileDraftSchema>;
export type ResellerImportAlias = z.infer<typeof profileAliasSchema>;
export type ResellerImportProfile = ResellerImportProfileDraft & {
  id: string;
  resellerId: string;
  version: number;
  headerFingerprint: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  actor: string;
};
export type ResellerImportProfiles = { profiles: ResellerImportProfile[] };
export type ResellerReadingPath =
  | "spreadsheet"
  | "fast-model"
  | "strong-model"
  | "manual";
export type ResellerReviewBook = ResellerBookSnapshot & {
  barcodes: string[];
  held: number;
  previouslyHeld: boolean;
};
export type ResellerRowMatch =
  | {
      kind: "alias" | "exact" | "suggestion" | "manual";
      book: ResellerReviewBook;
    }
  | { kind: "unmatched"; book: null; conflictingAliases?: string[] };
export type ResellerReviewFlag =
  | "missing-columns"
  | "empty-sheet"
  | "invalid-quantity"
  | "invalid-unit-price"
  | "invalid-line-amount"
  | "invalid-discount"
  | "invalid-isbn"
  | "line-arithmetic"
  | "unmatched-book"
  | "suggested-book"
  | "not-held-before"
  | "net-unit-mismatch"
  | "over-held"
  | "invalid-printed-quantity"
  | "invalid-printed-amount"
  | "printed-quantity-mismatch"
  | "printed-amount-mismatch"
  | "too-many-report-lines"
  | "amount-out-of-range";
export type ResellerReviewLine = {
  row: number;
  cells: string[];
  printed: ResellerPrintedLine & {
    quantity: string;
    unitPrice: string;
    discount: string;
    lineTotal: string;
  };
  match: ResellerRowMatch;
  quantity: number | null;
  expectedUnit: number | null;
  expectedUnits: number[];
  expectedAmount: number | null;
  held: number | null;
  flags: ResellerReviewFlag[];
};
export type ResellerSalesReview = {
  path: ResellerReadingPath;
  grid: ResellerGrid | null;
  profile: ResellerImportProfile | null;
  proposal: ResellerImportProfileDraft | null;
  learningNeeded: boolean;
  lines: ResellerReviewLine[];
  totals: {
    quantity: number;
    printedQuantity: number | null;
    lineAmount: number;
    printedAmount: number | null;
    expectedNet: number;
    expectedDue: number;
  };
  flags: ResellerReviewFlag[];
  recordingBlocked: boolean;
  unsupportedCurrency?: true;
};
export type ResellerCouldNotRead =
  | "disabled"
  | "rate-limited"
  | "bad-spreadsheet"
  | "timeout"
  | "provider-error"
  | "empty"
  | "refused"
  | "truncated"
  | "invalid-json"
  | "invalid-response";
export type ResellerReadingAttempt = {
  model: string | null;
  path: Exclude<ResellerReadingPath, "manual">;
  readAt: string;
  failure: ResellerCouldNotRead | null;
  flags: string[];
};
export type ResellerSalesSheetReading = {
  attempts: ResellerReadingAttempt[];
  review: ResellerSalesReview;
} & (
  | { status: "read"; failure: null }
  | { status: "could-not-read"; failure: ResellerCouldNotRead }
);
export type ResellerPaymentReview = {
  printed: ResellerPaymentSlip;
  amount: number | null;
  currency: "USD" | "KHR" | null;
  expectedAmount: number;
  flags: (
    | "invalid-amount"
    | "unsupported-currency"
    | "payment-amount-mismatch"
  )[];
};
export type ResellerPaymentSlipReading = {
  attempts: ResellerReadingAttempt[];
} & (
  | { status: "read"; failure: null; review: ResellerPaymentReview }
  | { status: "could-not-read"; failure: ResellerCouldNotRead; review: null }
);

export const normalizedSheetLabel = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
export const normalizeResellerDescription = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
// Explicit currency labels used in sales sheets and Excel number formats.
const usdLabel =
  /(?<![a-z])(?:USD|US\s*dollars?|US\$)(?![a-z])|(?:ប្រាក់)?ដុល្លារ(?:សហរដ្ឋ)?(?:អាមេរិក)?|\$/giu;
const foreignLabel =
  /(?<![a-z])(?:KHR|riels?|EUR|euros?|GBP|THB|baht|VND|CNY|RMB|JPY|SGD|AUD|CAD|NZD|HKD|MYR|IDR|KRW|PHP|INR|TWD|CHF|SEK|NOK|DKK|RUB|BRL|MXN|ZAR|AED|SAR)(?![a-z])|(?:ប្រាក់)?រៀល(?:ខ្មែរ)?/giu;
const foreignDollar = /(?<![a-z])(?:A|AU|C|CA|HK|NZ|NT|S|SG|MX|R)\$/gi;
const isoCurrencyToken = /(?<![a-zA-Z])[A-Z]{3}(?![a-zA-Z])/g;
const foreignIsoCurrencies = new Set(Intl.supportedValuesOf("currency"));
foreignIsoCurrencies.delete("USD");
const currencyText = (value: string) =>
  value.normalize("NFKC").replace(/\p{Cf}/gu, "");

export function hasUnsupportedResellerCurrency(value: string) {
  const text = currencyText(value);
  return Boolean(
    text.match(foreignLabel) ||
    text.match(foreignDollar) ||
    text
      .match(isoCurrencyToken)
      ?.some((code) => foreignIsoCurrencies.has(code)) ||
    /\p{Sc}/u.test(text.replaceAll("$", "")),
  );
}

export function moneyHeaderLabel(value: string) {
  return normalizedSheetLabel(
    currencyText(value)
      .replace(foreignDollar, "")
      .replace(usdLabel, "")
      .replace(foreignLabel, "")
      .replace(isoCurrencyToken, (code) =>
        foreignIsoCurrencies.has(code) ? "" : code,
      )
      .replace(/\p{Sc}/gu, ""),
  );
}

export const importHeaderFingerprint = (headers: string[]) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        headers.map((label) =>
          currencyText(label)
            .toLowerCase()
            .replace(/[^\p{L}\p{M}\p{N}\p{Sc}]/gu, ""),
        ),
      ),
    )
    .digest("hex");

export function profileFits(
  profile: Pick<ResellerImportProfile, "headerFingerprint"> &
    Partial<Pick<ResellerImportProfile, "headers">>,
  headers: string[],
) {
  // Stored labels also cover older profiles whose saved digest omitted symbols.
  const fingerprint = profile.headers
    ? importHeaderFingerprint(profile.headers)
    : profile.headerFingerprint;
  return fingerprint === importHeaderFingerprint(headers);
}

const headerNames: Record<keyof ResellerImportFormat["columns"], RegExp> = {
  code: /^(item(s)?code|productcode|bookcode|code|sku|isbn(10|13)?|barcode|លេខកូដ)$/,
  description:
    /^(item(s)?|itemdescription|descriptions?|books?|booktitle|title|productname|itemname|name|ចំណងជើង)$/,
  quantity: /^(qty|qnty|quantit(y|ies)|soldqty|quantitysold|copies|ចំនួន)$/,
  unitPrice: /^(unit(price|cost)|prices?|netunit(price)?|rate|តម្លៃ(?:រាយ)?)$/,
  discount: /^(disc(ount)?|discountrate|បញ្ចុះតម្លៃ)$/,
  total:
    /^(line(total|amount)|totals?|total(amount|price)|amount|netamount|subtotal|សរុប)$/,
};

export function namedColumnRoles(headers: string[]) {
  const columns: ResellerImportFormat["columns"] = {};
  for (const role of Object.keys(headerNames) as (keyof typeof headerNames)[]) {
    const i = headers.findIndex((h) =>
      headerNames[role].test(
        role === "unitPrice" || role === "total"
          ? moneyHeaderLabel(h)
          : normalizedSheetLabel(h),
      ),
    );
    if (i >= 0) columns[role] = i;
  }
  return columns;
}

function digits(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[០-៩]/g, (digit) => String(digit.charCodeAt(0) - 0x17e0));
}

function decimal(
  value: string,
  format: ResellerImportFormat["numberFormat"],
  isMoney: boolean,
) {
  let text = digits(value).trim();
  if (isMoney)
    text = currencyText(text)
      .replace(
        /^(?:USD|US\$|\$|KHR|៛|riels?|រៀល|(?:ប្រាក់)?ដុល្លារ(?:សហរដ្ឋ)?(?:អាមេរិក)?|US\s*dollars?)\s*|\s*(?:USD|US\$|\$|KHR|៛|riels?|រៀល|(?:ប្រាក់)?ដុល្លារ(?:សហរដ្ឋ)?(?:អាមេរិក)?|US\s*dollars?)$/gi,
        "",
      )
      .trim();
  const pattern =
    format === "decimal-dot"
      ? /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/
      : /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
  if (!pattern.test(text)) return "";
  return format === "decimal-dot"
    ? text.replaceAll(",", "")
    : text.replaceAll(".", "").replace(",", ".");
}

function quantityFrom(
  value: string,
  format: ResellerImportFormat["numberFormat"],
) {
  const normalized = decimal(value, format, false);
  if (!/^\d+(?:\.0+)?$/.test(normalized)) return null;
  const result = Number(normalized);
  return Number.isSafeInteger(result) && result <= 100_000_000 ? result : null;
}

function amountFrom(
  value: string,
  format: ResellerImportFormat["numberFormat"],
  currency: "USD" | "KHR" = "USD",
  max = MAX_MONEY_MINOR,
) {
  if (
    currency === "USD"
      ? hasUnsupportedResellerCurrency(value)
      : Boolean(currencyText(value).match(usdLabel))
  )
    return null;
  try {
    const normalized = decimal(value, format, true);
    return parseMoney(normalized.replace(/(\.\d{2})0+$/, "$1"), currency, max);
  } catch {
    return null;
  }
}

export function sheetHasUnsupportedCurrency(
  grid: ResellerGrid,
  mapped?: ResellerImportFormat["columns"],
) {
  const moneyColumns = new Set<number>();
  for (const [index, header] of grid.headers.entries()) {
    const label = moneyHeaderLabel(header);
    if (headerNames.unitPrice.test(label) || headerNames.total.test(label))
      moneyColumns.add(index);
  }
  if (mapped?.unitPrice !== undefined) moneyColumns.add(mapped.unitPrice);
  if (mapped?.total !== undefined) moneyColumns.add(mapped.total);
  return (
    grid.nonUsdPrintedTotal === true ||
    hasUnsupportedResellerCurrency(grid.fields.totalAmount) ||
    [...moneyColumns].some(
      (index) =>
        hasUnsupportedResellerCurrency(grid.headers[index] ?? "") ||
        grid.rows.some((row) =>
          hasUnsupportedResellerCurrency(row[index] ?? ""),
        ),
    ) ||
    Boolean(
      grid.xlsx?.nonUsdCurrencyCells?.some(([, col]) => moneyColumns.has(col)),
    )
  );
}

export function proposeResellerImportProfile({
  headers,
  rows,
  sourceKind,
}: ProposeResellerImportProfileInput): ResellerImportProfileDraft {
  const columns = namedColumnRoles(headers);
  const numberCells = rows
    .flatMap((row) => [row[columns.unitPrice ?? -1], row[columns.total ?? -1]])
    .filter(Boolean);
  const samples = numberCells.length ? numberCells : rows.flat();
  const votes = (separator: string) =>
    samples.filter((value) =>
      new RegExp(`\\d[${separator}]\\d{1,2}\\s*(?:USD|\\$)?$`, "i").test(
        digits(value),
      ),
    ).length;
  const numberFormat =
    votes(",") > votes(".") ? "decimal-comma" : "decimal-dot";
  const profiles = headers.map((header, i) => ({
    i,
    header,
    values: rows.map((row) => row[i]?.trim()).filter(Boolean),
  }));
  function suggest(
    role: keyof typeof columns,
    matches: (v: string) => boolean,
  ) {
    if (columns[role] !== undefined) return;
    const ranked = profiles
      .filter(
        ({ header, i }) =>
          !Object.values(columns).includes(i) &&
          !/^(#|no\.?|type)$/i.test(header.trim()),
      )
      .map(({ i, values }) => ({
        i,
        score:
          (values.filter(matches).length * 100) / Math.max(1, values.length),
      }))
      .sort((a, b) => b.score - a.score || a.i - b.i);
    if (ranked[0]?.score >= 60) columns[role] = ranked[0].i;
  }
  suggest(
    "code",
    (v) =>
      isbnForm(v) !== null ||
      (/^[\p{L}\d-]*\d[\p{L}\d-]*$/u.test(v) && /[A-Z-]/i.test(v)),
  );
  suggest("discount", (v) => /\d\s*%$/.test(v));
  suggest("quantity", (v) => quantityFrom(v, numberFormat) !== null);
  const moneyLike = (v: string) =>
    /[$.,]/.test(v) && amountFrom(v, numberFormat) !== null;
  suggest("unitPrice", moneyLike);
  suggest("total", moneyLike);
  suggest("description", (v) => /\p{L}/u.test(v) && !moneyLike(v));
  return {
    name: "Sales sheet",
    headers,
    columns,
    skip: { headings: true, prefixes: [] },
    numberFormat,
    sourceKind,
    aliases: [],
    rowOrder: [],
  };
}

function isbnForm(value: string) {
  const code = normalizeResellerCode(value);
  const isbn = code.match(/^(97[89]\d{10}|\d{9}[\dX])(?:[A-Z]+)?$/)?.[1];
  return isbn ?? null;
}

function isbnDigit(body: string) {
  let sum = 0;
  for (const [i, digit] of [...body].entries())
    sum += Number(digit) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

export function validResellerIsbn(isbn: string) {
  if (/^97[89]\d{10}$/.test(isbn))
    return isbnDigit(isbn.slice(0, 12)) === isbn[12];
  if (!/^\d{9}[\dX]$/.test(isbn)) return false;
  return (
    [...isbn].reduce(
      (sum, digit, i) => sum + (digit === "X" ? 10 : Number(digit)) * (10 - i),
      0,
    ) %
      11 ===
    0
  );
}

function suffixBase(code: string) {
  if (/^\d{9}X$/.test(code)) return null;
  return code.match(/^(.*\d)[A-Z]$/)?.[1] ?? null;
}

function equivalentIsbn(code: string) {
  if (!validResellerIsbn(code)) return null;
  if (code.length === 10) {
    const body = "978" + code.slice(0, 9);
    return body + isbnDigit(body);
  }
  if (!code.startsWith("978")) return null;
  const body = code.slice(3, 12);
  const check =
    (11 -
      ([...body].reduce((sum, n, i) => sum + Number(n) * (10 - i), 0) % 11)) %
    11;
  return body + (check === 10 ? "X" : String(check));
}

function titleScore(left: string, right: string) {
  const pairs = (title: string) => {
    const chars = [...normalizedSheetLabel(title)];
    return chars.slice(1).map((char, i) => chars[i] + char);
  };
  const l = normalizedSheetLabel(left),
    r = normalizedSheetLabel(right);
  if (!l || !r) return 0;
  if (l === r) return 1;
  const a = pairs(l),
    b = pairs(r);
  const overlap = a.filter((pair) => {
    const i = b.indexOf(pair);
    if (i < 0) return false;
    b[i] = "";
    return true;
  }).length;
  return (2 * overlap) / (a.length + b.length || 1);
}

export function normalizeImportAlias(
  kind: ResellerImportAlias["kind"],
  value: string,
) {
  return kind === "code"
    ? normalizeResellerCode(value)
    : normalizeResellerDescription(value);
}

export function resellerRowAliasKey(code: string, description: string) {
  const pair = [
    normalizeResellerCode(code),
    normalizeResellerDescription(description),
  ];
  return pair.every(Boolean)
    ? createHash("sha256").update(JSON.stringify(pair)).digest("hex")
    : null;
}

export function matchResellerSheetRow(
  code: string,
  description: string,
  books: ResellerReviewBook[],
  aliases: ResellerImportAlias[],
  confirmedProductId?: string,
): ResellerRowMatch {
  const normalized = {
    code: normalizeImportAlias("code", code),
    description: normalizeImportAlias("description", description),
  };
  const mapped = new Map<string, ResellerReviewBook>();
  for (const alias of aliases) {
    if (
      !normalized[alias.kind] ||
      normalized[alias.kind] !== normalizeImportAlias(alias.kind, alias.value)
    )
      continue;
    const book = books.find(
      (candidate) => candidate.productId === alias.productId,
    );
    if (book) mapped.set(book.productId, book);
  }
  if (mapped.size === 1)
    return { kind: "alias", book: [...mapped.values()][0] };
  if (mapped.size > 1) {
    const confirmed = confirmedProductId && mapped.get(confirmedProductId);
    return confirmed
      ? { kind: "alias", book: confirmed }
      : {
          kind: "unmatched",
          book: null,
          conflictingAliases: [...mapped.keys()].sort(),
        };
  }
  const direct = normalizeResellerCode(code);
  if (direct) {
    const matching = (test: (value: string) => boolean) =>
      books.filter((book) => [book.sku, ...book.barcodes].some(test));
    const exact = matching((value) => normalizeResellerCode(value) === direct);
    if (exact.length === 1) return { kind: "exact", book: exact[0] };
    if (!exact.length) {
      const base = suffixBase(direct);
      const equivalent = equivalentIsbn(direct);
      const converted = matching((value) => {
        const stored = normalizeResellerCode(value);
        return stored === base || stored === equivalent;
      });
      if (converted.length === 1) return { kind: "exact", book: converted[0] };
      if (base && !converted.length) {
        const suggestions = matching(
          (value) => suffixBase(normalizeResellerCode(value)) === base,
        );
        if (suggestions.length === 1)
          return { kind: "suggestion", book: suggestions[0] };
      }
    }
  }
  const similar = books
    .filter((book) => book.previouslyHeld)
    .map((book) => ({
      book,
      score: Math.max(
        ...Object.values(book.title).map((text) =>
          titleScore(description, text),
        ),
      ),
    }))
    .sort(
      (a, b) =>
        b.score - a.score || a.book.productId.localeCompare(b.book.productId),
    );
  if (similar[0]?.score >= 0.66 && similar[0].score > (similar[1]?.score ?? 0))
    return { kind: "suggestion", book: similar[0].book };
  return { kind: "unmatched", book: null };
}

export const emptySheetFields = (): ResellerGrid["fields"] => ({
  title: "",
  vendor: "",
  statementNumber: "",
  date: "",
  period: "",
  periodStart: "",
  periodEnd: "",
  totalQuantity: "",
  totalAmount: "",
});

export type ResellerReviewInventory = {
  books: ResellerReviewBook[];
  lots: ResellerFifoLot[];
  aliases: ResellerImportAlias[];
  rowConfirmations?: Map<string, string>;
  tax: TaxPolicy;
};
function inventoryOn(inventory: ResellerReviewInventory, periodEnd?: string) {
  if (!periodEnd) return inventory;
  const lots = inventory.lots.filter((lot) => lot.deliveredOn <= periodEnd);
  const held = new Map<string, number>();
  for (const { productId, remaining } of lots)
    held.set(productId, (held.get(productId) ?? 0) + remaining);
  return {
    ...inventory,
    lots,
    books: inventory.books.map((book) => ({
      ...book,
      held: held.get(book.productId) ?? 0,
    })),
  };
}
const emptyTotals = (): ResellerSalesReview["totals"] => ({
  quantity: 0,
  printedQuantity: null,
  lineAmount: 0,
  printedAmount: null,
  expectedNet: 0,
  expectedDue: 0,
});

const blankPrinted = (): ResellerReviewLine["printed"] => ({
  code: null,
  description: null,
  unit: null,
  amount: null,
  quantity: "",
  unitPrice: "",
  discount: "",
  lineTotal: "",
});
const totalLabel = /^(grandtotal|total|សរុប)$/;
const subtotalLabel = /^(subtotal|sectiontotal)$/;

export function reviewResellerSheet(
  grid: ResellerGrid,
  path: Exclude<ResellerReadingPath, "manual">,
  availableInventory: ResellerReviewInventory,
  profile: ResellerImportProfile | null,
  confirmedFormat?: ResellerImportFormat,
  periodEnd?: string,
  forceUnsupportedCurrency = false,
): ResellerSalesReview {
  const inventory = inventoryOn(
    availableInventory,
    periodEnd ?? resellerDaySchema.safeParse(grid.fields.periodEnd.trim()).data,
  );
  const fits = profile && profileFits(profile, grid.headers) ? profile : null;
  const sourceKind = path === "spreadsheet" ? "spreadsheet" : "image";
  const proposal = fits
    ? null
    : proposeResellerImportProfile({ ...grid, sourceKind });
  const format =
    confirmedFormat &&
    importHeaderFingerprint(confirmedFormat.headers) ===
      importHeaderFingerprint(grid.headers)
      ? confirmedFormat
      : (fits ?? proposal!);
  const uncertainCodes = new Set(
    grid.xlsx?.uncertainIdentifiers
      .filter(([, col]) => col === format.columns.code)
      .map(([row]) => row),
  );
  const unsupportedCurrency =
    forceUnsupportedCurrency ||
    sheetHasUnsupportedCurrency(grid, format.columns);
  const flags: ResellerReviewFlag[] = [];
  if (!usableColumns(format)) flags.push("missing-columns");
  if (unsupportedCurrency) flags.push("invalid-printed-amount");
  const totals = emptyTotals();
  let { totalQuantity, totalAmount, period } = grid.fields;
  const rows: ResellerReviewLine[] = [];
  for (const [index, cells] of grid.rows.entries()) {
    const read = (role: keyof typeof format.columns) =>
      cells[format.columns[role] ?? -1]?.trim() ?? "";
    const nonempty = cells.filter((value) => value.trim());
    const lead = nonempty[0] ?? "";
    const label = normalizedSheetLabel(lead);
    const quantity = read("quantity");
    const code = read("code"),
      description = read("description");
    const unitPrice = read("unitPrice"),
      lineTotal = read("total"),
      discount = read("discount");
    if (
      !nonempty.length ||
      importHeaderFingerprint(cells) === importHeaderFingerprint(grid.headers)
    )
      continue;
    if (totalLabel.test(moneyHeaderLabel(lead))) {
      totalQuantity ||= quantity;
      totalAmount ||= lineTotal;
      continue;
    }
    if (
      subtotalLabel.test(label) ||
      format.skip.prefixes.some((prefix) =>
        normalizeResellerDescription(lead).startsWith(
          normalizeResellerDescription(prefix),
        ),
      )
    )
      continue;
    if (
      nonempty.length === 1 &&
      /^\d{1,2}\s+\p{L}{3,9}(?:\s+\d{4})?\s*[-–—]\s*\d{1,2}\s+\p{L}{3,9}\s+\d{4}$/iu.test(
        digits(lead),
      )
    )
      period ||= lead.trim();
    const rowKey = resellerRowAliasKey(code, description);
    let match = matchResellerSheetRow(
      code,
      description,
      inventory.books,
      [...(fits?.aliases ?? []), ...inventory.aliases],
      rowKey ? inventory.rowConfirmations?.get(rowKey) : undefined,
    );
    if (uncertainCodes.has(index) && match.book)
      match = { kind: "suggestion", book: match.book };
    if (
      format.skip.headings &&
      match.kind === "unmatched" &&
      !match.conflictingAliases &&
      nonempty.length === 1 &&
      !quantity &&
      !unitPrice &&
      !lineTotal &&
      (!code || /\s/.test(code))
    )
      continue;
    const unit = unsupportedCurrency
      ? null
      : amountFrom(unitPrice, format.numberFormat);
    const amount = unsupportedCurrency
      ? null
      : amountFrom(lineTotal, format.numberFormat);
    const count = quantityFrom(quantity, format.numberFormat);
    const lineFlags: ResellerReviewFlag[] = [];
    if (count === null || count > 5000) lineFlags.push("invalid-quantity");
    if (
      !unsupportedCurrency &&
      count !== 0 &&
      format.columns.unitPrice !== undefined &&
      unit === null
    )
      lineFlags.push("invalid-unit-price");
    if (
      !unsupportedCurrency &&
      count !== 0 &&
      format.columns.total !== undefined &&
      amount === null
    )
      lineFlags.push("invalid-line-amount");
    const percentText = decimal(
      discount.replace(/%\s*$/, ""),
      format.numberFormat,
      false,
    );
    if (discount && (percentText === "" || Number(percentText) > 100))
      lineFlags.push("invalid-discount");
    const isbn = isbnForm(code);
    if (isbn && !validResellerIsbn(isbn)) lineFlags.push("invalid-isbn");
    if (
      count !== null &&
      unit !== null &&
      amount !== null &&
      count * unit !== amount
    )
      lineFlags.push("line-arithmetic");
    if (count !== 0) {
      if (match.kind === "unmatched") lineFlags.push("unmatched-book");
      else if (match.kind === "suggestion") lineFlags.push("suggested-book");
      else if (!match.book.previouslyHeld) lineFlags.push("not-held-before");
    }
    totals.quantity += count ?? 0;
    totals.lineAmount += amount ?? 0;
    rows.push({
      row: index + 1,
      cells,
      printed: {
        code: code || null,
        description: description || null,
        unit,
        amount,
        quantity,
        unitPrice,
        discount,
        lineTotal,
      },
      match,
      quantity: count,
      expectedUnit: null,
      expectedUnits: [],
      expectedAmount: null,
      held: match.book?.held ?? null,
      flags: lineFlags,
    });
  }
  const billable = rows.filter(
    (row) =>
      row.match.book &&
      row.match.kind !== "suggestion" &&
      (row.quantity ?? 0) > 0 &&
      row.quantity! <= 5000,
  );
  const fifo = planResellerFifo(
    inventory.lots,
    billable.map((row) => ({
      productId: row.match.book!.productId,
      quantity: row.quantity!,
    })),
  );
  for (const [index, row] of billable.entries()) {
    const allocations = fifo.lines[index];
    const used = allocations.reduce((sum, lot) => sum + lot.quantity, 0);
    row.expectedUnits = [...new Set(allocations.map((lot) => lot.netUnit))];
    if (row.expectedUnits.length === 1) row.expectedUnit = row.expectedUnits[0];
    if (
      row.printed.unit !== null &&
      row.expectedUnits.some((unit) => unit !== row.printed.unit)
    )
      row.flags.push("net-unit-mismatch");
    if (used < row.quantity!) row.flags.push("over-held");
    else {
      row.expectedAmount = allocations.reduce(
        (sum, lot) => sum + lot.quantity * lot.netUnit,
        0,
      );
      totals.expectedNet += row.expectedAmount;
    }
  }
  if (totalQuantity) {
    totals.printedQuantity = quantityFrom(totalQuantity, format.numberFormat);
    if (totals.printedQuantity === null) flags.push("invalid-printed-quantity");
    else if (totals.printedQuantity !== totals.quantity)
      flags.push("printed-quantity-mismatch");
  }
  if (totalAmount && !unsupportedCurrency) {
    totals.printedAmount = amountFrom(totalAmount, format.numberFormat);
    if (totals.printedAmount === null) flags.push("invalid-printed-amount");
    else if (totals.printedAmount !== totals.lineAmount)
      flags.push("printed-amount-mismatch");
  }
  const positive = rows.filter((row) => (row.quantity ?? 0) > 0);
  if (!positive.length) flags.push("empty-sheet");
  if (positive.length > 200) flags.push("too-many-report-lines");
  try {
    const expected = resellerTaxTotals(totals.expectedNet, inventory.tax).total;
    if (expected > MAX_MONEY_MINOR)
      throw new RangeError("Report amount too large");
    totals.expectedDue = expected;
  } catch {
    // Keep review available but do not offer a report the money contract would reject.
    flags.push("amount-out-of-range");
  }
  const allFlags = [
    ...new Set([...flags, ...rows.flatMap((row) => row.flags)]),
  ];
  const blockers: ResellerReviewFlag[] = [
    "missing-columns",
    "empty-sheet",
    "invalid-quantity",
    "unmatched-book",
    "suggested-book",
    "not-held-before",
    "over-held",
    "too-many-report-lines",
    "amount-out-of-range",
  ];
  if (proposal) {
    proposal.rowOrder = [
      ...new Set(
        rows.flatMap((row) =>
          row.match.book && row.match.kind !== "suggestion"
            ? [row.match.book.productId]
            : [],
        ),
      ),
    ];
    const proposed = new Map<string, ResellerImportAlias>();
    for (const row of rows) {
      if (row.match.kind !== "alias" && row.match.kind !== "exact") continue;
      const kind = row.printed.code ? "code" : "description";
      const value = row.printed.code || row.printed.description;
      if (
        value &&
        (kind === "description" || normalizeResellerCode(value).length <= 120)
      )
        proposed.set(`${kind}:${normalizeImportAlias(kind, value)}`, {
          kind,
          value,
          productId: row.match.book.productId,
        });
    }
    proposal.aliases = [...proposed.values()];
  }
  return {
    path,
    grid: {
      ...grid,
      fields: { ...grid.fields, totalQuantity, totalAmount, period },
    },
    profile: fits,
    proposal,
    learningNeeded: !fits,
    lines: rows,
    totals,
    flags: allFlags,
    recordingBlocked:
      unsupportedCurrency || allFlags.some((flag) => blockers.includes(flag)),
    ...(unsupportedCurrency && { unsupportedCurrency: true }),
  };
}

export function manualResellerReview(
  availableInventory: ResellerReviewInventory,
  profile: ResellerImportProfile | null,
  periodEnd?: string,
): ResellerSalesReview {
  const inventory = inventoryOn(availableInventory, periodEnd);
  const rank = new Map(profile?.rowOrder.map((id, i) => [id, i]));
  const books = inventory.books
    .filter((book) => book.held > 0)
    .sort(
      (a, b) =>
        (rank.get(a.productId) ?? Infinity) -
          (rank.get(b.productId) ?? Infinity) ||
        a.sku.localeCompare(b.sku) ||
        a.productId.localeCompare(b.productId),
    );
  const fifo = planResellerFifo(
    inventory.lots,
    books.map((book) => ({ productId: book.productId, quantity: 1 })),
  );
  return {
    path: "manual",
    grid: null,
    profile,
    proposal: null,
    learningNeeded: false,
    totals: emptyTotals(),
    flags: [],
    recordingBlocked: true,
    lines: books.map((book, index) => {
      const unit = fifo.lines[index][0]?.netUnit ?? null;
      return {
        row: index + 1,
        cells: [],
        printed: blankPrinted(),
        match: { kind: "manual", book },
        quantity: 0,
        expectedUnit: unit,
        expectedUnits: unit === null ? [] : [unit],
        expectedAmount: 0,
        held: book.held,
        flags: [],
      };
    }),
  };
}

export function reviewResellerPayment(
  printed: ResellerPaymentSlip,
  expectedAmount: number,
): ResellerPaymentReview {
  const currencyLabel = printed.currency.trim() || printed.amount;
  const hasUsd = /\bUSD\b|\$/.test(currencyLabel.toUpperCase());
  const hasKhr = /\bKHR\b|៛/.test(currencyLabel.toUpperCase());
  const currency = hasUsd === hasKhr ? null : hasUsd ? "USD" : "KHR";
  const numberFormat = /\d,\d{1,2}\s*(?:USD|US\$|\$)?$/i.test(
    digits(printed.amount),
  )
    ? "decimal-comma"
    : "decimal-dot";
  const amount = currency
    ? amountFrom(printed.amount, numberFormat, currency)
    : null;
  const flags: ResellerPaymentReview["flags"] = [];
  if (currency !== "USD") flags.push("unsupported-currency");
  if (amount === null || amount === 0) flags.push("invalid-amount");
  if (currency === "USD" && amount !== null && amount !== expectedAmount)
    flags.push("payment-amount-mismatch");
  return { printed, amount, currency, expectedAmount, flags };
}
