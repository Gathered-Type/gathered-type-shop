"use client";

import {
  Fragment,
  memo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { formatMoney, MAX_MONEY_MINOR } from "@/domain/money";
import type {
  ResellerReviewFlag,
  ResellerReviewLine,
  ResellerSalesReview,
} from "@/domain/reseller-import";
import {
  planResellerFifo,
  resellerCopyValue,
  type ResellerDetail,
} from "@/domain/resellers";
import { ResellerBookPicker } from "./resellers-book-picker";
import {
  heldDeliveryLots,
  heldOn,
  ResellerFacts,
  resellerHeldCatalog,
  type ResellerWorkflowProps,
} from "./resellers-workflow";
import { Button } from "./ui/button";
import { QuantityStepper } from "./ui/quantity-stepper";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";

export const resellerReviewMessages: Record<ResellerReviewFlag, string> = {
  "missing-columns":
    "The sheet needs a quantity column and an item code or description column.",
  "empty-sheet": "The sheet has no quantities to record.",
  "invalid-quantity": "Enter the correct number of copies sold (up to 5,000).",
  "invalid-unit-price":
    "The printed unit price could not be read as an amount.",
  "invalid-line-amount":
    "The printed line total could not be read as an amount.",
  "invalid-discount": "The printed discount could not be read as a percentage.",
  "invalid-isbn":
    "The ISBN check digit is invalid. Check the book on this row.",
  "line-arithmetic":
    "The printed quantity and unit price do not add up to the printed line total.",
  "unmatched-book": "Choose the book for this row or leave it out.",
  "suggested-book": "Confirm the suggested book or choose a different one.",
  "not-held-before":
    "This reseller has never held the matched book. Choose another book or leave the row out.",
  "net-unit-mismatch":
    "The printed price differs from the price agreed at delivery.",
  "over-held":
    "This is more than the reseller holds. Reduce the quantity or change the book.",
  "invalid-printed-quantity": "The sheet’s total copy count could not be read.",
  "invalid-printed-amount": "The sheet’s printed total could not be read.",
  "printed-quantity-mismatch":
    "The sheet’s total copy count differs from the sum of its rows.",
  "printed-amount-mismatch":
    "The sheet’s printed total differs from the sum of its rows.",
  "too-many-report-lines":
    "A report can contain up to 200 lines with copies sold.",
  "amount-out-of-range":
    "The billed amount is too large to record in one report.",
};

type RowEdit = {
  productId?: string;
  quantity?: number;
  removed?: boolean;
  checked?: string;
};
export type SalesRowEdits = Record<string, RowEdit>;
export type ExtraSalesRow = { id: string; productId: string };
const editedFlags = new Set<ResellerReviewFlag>([
  "invalid-quantity",
  "unmatched-book",
  "suggested-book",
  "not-held-before",
  "net-unit-mismatch",
  "over-held",
]);
const blockingFlags = new Set<ResellerReviewFlag>([
  "invalid-quantity",
  "unmatched-book",
  "suggested-book",
  "not-held-before",
  "over-held",
]);
type HeldBook = ReturnType<typeof resellerHeldCatalog>[number];

export function salesReviewInventory(
  detail: ResellerDetail | null,
  catalog: HeldBook[],
  cutoff: string,
) {
  return {
    byId: new Map(catalog.map((book) => [book.id, book])),
    holding: heldOn(detail, cutoff),
    lots: heldDeliveryLots(detail, cutoff).filter((lot) => lot.remaining > 0),
  };
}

export function salesReviewRows(
  review: ResellerSalesReview | null,
  edits: SalesRowEdits,
  extra: ExtraSalesRow[],
  { byId, holding, lots }: ReturnType<typeof salesReviewInventory>,
) {
  const rows = [
    ...(review?.lines.map((line) => ({
      id: String(line.row),
      line,
      extraId: "",
    })) ?? []),
    ...extra.map(({ id, productId }) => ({
      id,
      line: null,
      extraId: productId,
    })),
  ].flatMap(({ id, line, extraId }) => {
    const edit = edits[id];
    if (edit?.removed) return [];
    const productId = edit?.productId ?? line?.match.book?.productId ?? extraId;
    const book = byId.get(productId);
    const quantity = edit?.quantity ?? (line ? line.quantity : 1);
    const flags = line?.flags.filter((flag) => !editedFlags.has(flag)) ?? [];
    const held = holding.get(productId) ?? 0;
    if (quantity !== 0) {
      if (quantity === null || quantity > 5000) flags.push("invalid-quantity");
      if (!productId) flags.push("unmatched-book");
      else if (!book) flags.push("not-held-before");
      else if (line?.match.kind === "suggestion" && !edit?.productId)
        flags.push("suggested-book");
      if (book && quantity !== null && quantity > held) flags.push("over-held");
    }
    return [
      {
        id,
        line,
        productId,
        book,
        quantity,
        held,
        flags,
        confirmed: Boolean(book && !flags.includes("suggested-book")),
      },
    ];
  });
  const billable = rows.filter(
    (row) =>
      row.confirmed &&
      row.quantity !== null &&
      row.quantity > 0 &&
      row.quantity <= 5000,
  );
  const billableProducts = new Set(billable.map((row) => row.productId));
  const plan = planResellerFifo(
    lots.filter((lot) => billableProducts.has(lot.productId)),
    billable.map((row) => ({
      productId: row.productId,
      quantity: row.quantity!,
    })),
  );
  const allocations = new Map(
    billable.map((row, index) => [row.id, plan.lines[index]]),
  );
  const priced = rows.map((row) => {
    const parts = allocations.get(row.id) ?? [];
    const used = parts.reduce((sum, item) => sum + item.quantity, 0);
    const units = [...new Set(parts.map((item) => item.netUnit))];
    const flags = [...row.flags];
    if (
      row.line?.printed.unit != null &&
      units.some((unit) => unit !== row.line!.printed.unit)
    )
      flags.push("net-unit-mismatch");
    if (
      allocations.has(row.id) &&
      used < row.quantity! &&
      !flags.includes("over-held")
    )
      flags.push("over-held");
    return {
      ...row,
      flags,
      units: units.length
        ? units
        : row.quantity === 0 && row.line?.expectedUnit != null
          ? [row.line.expectedUnit]
          : [],
      billed:
        used === row.quantity
          ? resellerCopyValue(
              parts.map((item) => ({
                quantity: item.quantity,
                unit: item.netUnit,
              })),
            )
          : null,
      blocked: flags.some((flag) => blockingFlags.has(flag)),
      warningKey: flags.join(","),
      checked: edits[row.id]?.checked,
    };
  });
  const count = priced.filter((row) =>
    Boolean(row.quantity && row.quantity > 0),
  ).length;
  const net = resellerCopyValue(
    priced.flatMap((row) =>
      row.billed === null ? [] : [{ quantity: 1, unit: row.billed }],
    ),
  );
  const copies = priced.reduce((sum, row) => sum + (row.quantity ?? 0), 0);
  const rowFlags = new Set(review?.lines.flatMap((line) => line.flags));
  const sheetFlags =
    review?.flags.filter(
      (flag) =>
        !rowFlags.has(flag) &&
        flag !== "too-many-report-lines" &&
        flag !== "amount-out-of-range",
    ) ?? [];
  const problem = sheetFlags.includes("missing-columns")
    ? resellerReviewMessages["missing-columns"]
    : priced.some(needsDecision)
      ? "Resolve the marked rows before continuing."
      : count > 200
        ? resellerReviewMessages["too-many-report-lines"]
        : net > MAX_MONEY_MINOR
          ? resellerReviewMessages["amount-out-of-range"]
          : count === 0
            ? "Enter at least one book with copies sold."
            : "";
  return { rows: priced, net, copies, problem, sheetFlags, holding };
}

type SalesRow = ReturnType<typeof salesReviewRows>["rows"][number];
type PickerProps = Pick<
  ResellerWorkflowProps,
  "khmerSearchEnabled" | "khmerSearchWords"
>;
const compactCards = "(width < 768px)";
function subscribeViewport(change: () => void) {
  const query = window.matchMedia(compactCards);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
function needsDecision(row: {
  blocked: boolean;
  warningKey: string;
  checked?: string;
}) {
  return (
    row.blocked || Boolean(row.warningKey && row.warningKey !== row.checked)
  );
}

export function ResellerSalesRows({
  review,
  calculated,
  catalog,
  onEdit,
  onAdd,
  onLearn,
  khmerSearchEnabled,
  khmerSearchWords,
}: PickerProps & {
  review: ResellerSalesReview;
  calculated: ReturnType<typeof salesReviewRows>;
  catalog: HeldBook[];
  onEdit: (id: string, change: RowEdit) => void;
  onAdd: (id: string) => string;
  onLearn?: () => void;
}) {
  const sheet = review.path !== "manual";
  const phone = useSyncExternalStore(
    subscribeViewport,
    () => window.matchMedia(compactCards).matches,
    () => false,
  );
  const [filter, setFilter] = useState<"all" | "decisions">();
  const [adding, setAdding] = useState(false);
  const [editingQuantity, setEditingQuantity] = useState<string>();
  const [focusAfterEdit, setFocusAfterEdit] = useState<string>();
  const allButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const decisions = calculated.rows.filter(needsDecision);
  const onlyDecisions = sheet && filter !== "all" && decisions.length > 0;
  const visibleRows = onlyDecisions
    ? calculated.rows.filter(
        (row) => needsDecision(row) || row.id === editingQuantity,
      )
    : calculated.rows;

  useLayoutEffect(() => {
    if (!focusAfterEdit) return;
    const row = document.getElementById(`reseller-sale-row-${focusAfterEdit}`);
    if (
      document.activeElement === document.body ||
      row?.contains(document.activeElement)
    ) {
      const next = onlyDecisions
        ? list.current?.querySelector<HTMLElement>("[data-flagged='true']")
        : null;
      (next ?? row ?? allButton.current)?.focus();
    }
    setFocusAfterEdit(undefined);
  }, [focusAfterEdit, onlyDecisions]);

  const activeIds = new Set(calculated.rows.map((row) => row.id));
  const excluded = review.lines.filter(
    (line) => !activeIds.has(String(line.row)),
  );
  const selectedBooks = new Set(
    calculated.rows.filter((row) => row.confirmed).map((row) => row.productId),
  );
  const addable = catalog.filter(
    (book) =>
      !selectedBooks.has(book.id) && (calculated.holding.get(book.id) ?? 0) > 0,
  );
  const picker = { khmerSearchEnabled, khmerSearchWords };
  const rows = visibleRows.map((row) => (
    <ReviewRow
      key={row.id}
      row={row}
      sheet={sheet}
      table={sheet && !phone}
      catalog={catalog}
      onEdit={onEdit}
      onAction={setFocusAfterEdit}
      onQuantityFocus={setEditingQuantity}
      {...picker}
    />
  ));
  return (
    <div className="resellers-form">
      <div className="resellers-section-head resellers-review-filters">
        {sheet ? (
          <div
            className="resellers-actions"
            role="group"
            aria-label="Filter sheet rows"
          >
            <Button
              variant={onlyDecisions ? "secondary" : "outline"}
              aria-pressed={onlyDecisions}
              disabled={!decisions.length}
              onClick={() => setFilter("decisions")}
            >
              Needs a decision ({decisions.length})
            </Button>
            <Button
              ref={allButton}
              variant={onlyDecisions ? "outline" : "secondary"}
              aria-pressed={!onlyDecisions}
              onClick={() => setFilter("all")}
            >
              All rows ({calculated.rows.length})
            </Button>
          </div>
        ) : null}
        <div className="resellers-actions">
          {decisions[0] ? (
            <a
              className="resellers-inline-link"
              href={`#reseller-sale-row-${decisions[0].id}`}
              onClick={(event) => {
                event.preventDefault();
                const row = document.getElementById(
                  `reseller-sale-row-${decisions[0].id}`,
                );
                row?.focus({ preventScroll: true });
                row?.scrollIntoView({ block: "start", behavior: "instant" });
              }}
            >
              Go to first decision
            </a>
          ) : null}
          {onLearn ? <Button onClick={onLearn}>Learn again</Button> : null}
        </div>
      </div>
      <p
        role="status"
        className={sheet && decisions.length ? "sr-only" : undefined}
      >
        {sheet
          ? decisions.length
            ? `${decisions.length} ${decisions.length === 1 ? "row needs" : "rows need"} a decision`
            : "Every row is matched"
          : "Enter copies sold for each book on the report."}
      </p>
      {calculated.sheetFlags.map((flag) => (
        <StatusMessage key={flag} tone="info">
          {resellerReviewMessages[flag]}
        </StatusMessage>
      ))}
      {excluded.length > 0 ? (
        <details>
          <summary>
            {excluded.length} {excluded.length === 1 ? "row" : "rows"} left out
          </summary>
          <ul className="resellers-book-lines">
            {excluded.map((line) => (
              <li key={line.row}>
                <div className="resellers-section-head">
                  <span>
                    {line.printed.description ||
                      line.printed.code ||
                      line.match.book?.title.en ||
                      line.match.book?.title.km ||
                      `Row ${line.row}`}
                  </span>
                  <Button
                    onClick={() => {
                      onEdit(String(line.row), { removed: false });
                      setFocusAfterEdit(String(line.row));
                    }}
                  >
                    Put back
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="resellers-review-list" ref={list}>
        {sheet && !phone ? (
          <TableRegion label="Books sold" empty={!rows.length}>
            <table className="resellers-review-table">
              <colgroup>
                <col />
              </colgroup>
              <colgroup>
                <col className="resellers-review-code" />
                <col />
                <col />
                <col />
                <col />
              </colgroup>
              <colgroup>
                <col />
                <col />
                <col className="resellers-review-quantity" />
                <col />
                <col />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" rowSpan={2}>
                    Row
                  </th>
                  <th scope="colgroup" colSpan={5}>
                    Sheet figures
                  </th>
                  <th scope="colgroup" colSpan={6}>
                    Shop record
                  </th>
                </tr>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Description</th>
                  <th scope="col">Qty</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Total</th>
                  <th scope="col">Book</th>
                  <th scope="col">Held</th>
                  <th scope="col">Sold</th>
                  <th scope="col">Agreed unit</th>
                  <th scope="col">Billed</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>{rows}</tbody>
            </table>
          </TableRegion>
        ) : (
          <ol className="resellers-review-cards">{rows}</ol>
        )}
      </div>
      {adding ? (
        <ResellerBookPicker
          {...picker}
          focusOnMount
          products={addable}
          onAdd={(book) => {
            setFocusAfterEdit(onAdd(book.id));
            setFilter("all");
            setAdding(false);
          }}
        />
      ) : null}
      <div className="resellers-actions">
        <Button
          disabled={!adding && !addable.length}
          onClick={() => setAdding(!adding)}
        >
          {adding ? "Cancel adding book" : "Add a book the sheet missed"}
        </Button>
      </div>
    </div>
  );
}

type ReviewRowProps = PickerProps & {
  row: SalesRow;
  sheet: boolean;
  table: boolean;
  catalog: HeldBook[];
  onEdit: (id: string, change: RowEdit) => void;
  onAction: (id: string) => void;
  onQuantityFocus: (id: string | undefined) => void;
};
const ReviewRow = memo(
  function ReviewRow({
    row,
    sheet,
    table,
    catalog,
    onEdit,
    onAction,
    onQuantityFocus,
    ...picker
  }: ReviewRowProps) {
    const {
      id,
      line,
      book,
      quantity,
      held,
      units,
      billed,
      flags,
      blocked,
      confirmed,
    } = row;
    const [expanded, setExpanded] = useState(false);
    const [changing, setChanging] = useState(false);
    const decision = needsDecision(row);
    const open = !sheet || decision || expanded;
    const title = bookTitle(book);
    const printed = line?.printed;
    const labelled = line && sheet ? `Sheet row ${line.row}` : title;
    const detailsId = `reseller-sale-details-${id}`;
    const rowProps = {
      id: `reseller-sale-row-${id}`,
      tabIndex: -1,
      "aria-label": labelled,
      "data-flagged": decision,
      "data-expanded": open,
      className: "resellers-sale-row",
    };
    function act(change: RowEdit) {
      onEdit(id, change);
      onAction(id);
    }
    const stepper = book ? (
      <div
        className="resellers-review-stepper"
        onFocus={() => {
          onQuantityFocus(id);
          if (!table) setExpanded(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            onQuantityFocus(undefined);
        }}
      >
        <QuantityStepper
          label={`Copies sold, ${title}`}
          value={quantity ?? 0}
          min={0}
          max={5000}
          onChange={(quantity) => onEdit(id, { quantity })}
        />
      </div>
    ) : null;
    const agreedUnit = units.length
      ? units.map((unit) => formatMoney(unit)).join(" / ")
      : "—";
    const billedAmount = billed === null ? "—" : formatMoney(billed);
    const editLabel = open ? (table ? "Hide details" : "Done editing") : "Edit";
    const toggle = sheet ? (
      <Button
        variant="ghost"
        size={table ? "icon" : "sm"}
        className="resellers-review-toggle"
        aria-label={`${editLabel} for ${labelled.toLowerCase()}`}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={() => {
          setExpanded(!expanded);
          setChanging(false);
        }}
      >
        {table ? (
          open ? (
            <ChevronUp />
          ) : (
            <ChevronDown />
          )
        ) : open ? (
          "Done"
        ) : (
          "Edit"
        )}
      </Button>
    ) : null;
    const controls = open ? (
      <div id={detailsId} className="resellers-review-details">
        {flags.length ? (
          <ul className="resellers-row-flags">
            {flags.map((flag) => (
              <li key={flag}>{resellerReviewMessages[flag]}</li>
            ))}
            {line?.match.kind === "unmatched" &&
            line.match.conflictingAliases?.length &&
            !book ? (
              <li>The saved matches disagree. Choose the book for this row.</li>
            ) : null}
          </ul>
        ) : null}
        {table && printed && (printed.code || printed.description) ? (
          <p className="resellers-review-evidence">
            {[printed.code, printed.description].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        {!table && sheet && printed ? (
          <ResellerFacts
            items={[
              ["Sheet description", printed.description || "—"],
              ["Sheet copies", printed.quantity || "—"],
              ["Sheet unit", printed.unitPrice || "—"],
              ["Sheet total", printed.lineTotal || "—"],
            ]}
          />
        ) : null}
        {!table ? (
          <div className="resellers-review-edit">
            {stepper}
            {book ? (
              <ResellerFacts
                items={[
                  ["Held", held],
                  ["Agreed unit", agreedUnit],
                  ["Billed amount", billedAmount],
                ]}
              />
            ) : null}
          </div>
        ) : null}
        {!book || changing ? (
          <ResellerBookPicker
            {...picker}
            products={catalog}
            onAdd={(chosen) => {
              act({ productId: chosen.id });
              setChanging(false);
            }}
          />
        ) : null}
        <div className="resellers-actions">
          {book && !confirmed ? (
            <Button
              variant="default"
              onClick={() => act({ productId: book.id })}
            >
              Confirm match
            </Button>
          ) : null}
          {decision && !blocked ? (
            <Button onClick={() => act({ checked: row.warningKey })}>
              Mark checked
            </Button>
          ) : null}
          {sheet && book ? (
            <Button onClick={() => setChanging(!changing)}>
              {changing ? "Cancel change" : "Change book"}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => act({ removed: true })}>
            {sheet && line ? "Leave out" : "Remove book"}
          </Button>
        </div>
      </div>
    ) : null;

    if (!table)
      return (
        <li {...rowProps}>
          <div className="resellers-review-card-head">
            <div>
              <strong>
                {book ? title : printed?.description || "Choose a book"}
              </strong>
              {sheet ? (
                <small>
                  {[line ? `Row ${line.row}` : null, printed?.code]
                    .filter(Boolean)
                    .join(" · ") || "Added book"}
                </small>
              ) : null}
              {sheet ? (
                <span>
                  Sold {quantity ?? "—"} · {billedAmount}
                </span>
              ) : null}
            </div>
            {sheet && !decision ? toggle : null}
          </div>
          {controls}
        </li>
      );
    return (
      <Fragment>
        <tr {...rowProps}>
          <td>{line?.row ?? "—"}</td>
          <td>
            <Clipped value={printed?.code} />
          </td>
          <td>
            <Clipped value={printed?.description} />
          </td>
          <td className="resellers-review-number">
            {printed?.quantity || "—"}
          </td>
          <td className="resellers-review-number">
            <Clipped value={printed?.unitPrice} />
          </td>
          <td className="resellers-review-number">
            <Clipped value={printed?.lineTotal} />
          </td>
          <td>
            <Clipped
              value={
                book ? title : quantity === 0 ? "No match" : "Choose a book"
              }
            />
          </td>
          <td className="resellers-review-number">{book ? held : "—"}</td>
          <td>{stepper ?? "—"}</td>
          <td className="resellers-review-number">
            <Clipped value={agreedUnit} />
          </td>
          <td className="resellers-review-number">
            <Clipped value={billedAmount} />
          </td>
          <td>{decision ? null : toggle}</td>
        </tr>
        {controls ? (
          <tr className="resellers-review-detail-row" data-flagged={decision}>
            <td colSpan={12}>{controls}</td>
          </tr>
        ) : null}
      </Fragment>
    );
  },
  (before, after) => {
    const { row: a, ...previous } = before;
    const { row: b, ...next } = after;
    return (
      (Object.keys(previous) as (keyof typeof previous)[]).every(
        (key) => previous[key] === next[key],
      ) &&
      a.line === b.line &&
      a.book === b.book &&
      a.quantity === b.quantity &&
      a.held === b.held &&
      a.billed === b.billed &&
      a.blocked === b.blocked &&
      a.confirmed === b.confirmed &&
      a.warningKey === b.warningKey &&
      a.checked === b.checked &&
      a.units.length === b.units.length &&
      a.units.every((unit, i) => unit === b.units[i])
    );
  },
);

function Clipped({ value }: { value?: string | null }) {
  return (
    <span className="resellers-review-clipped" title={value || undefined}>
      {value || "—"}
    </span>
  );
}

function bookTitle(book?: HeldBook) {
  return book?.title.en || book?.title.km || book?.sku || "Book";
}
