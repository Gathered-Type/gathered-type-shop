"use client";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";

import { ResellerDetailSkeleton } from "./resellers-loading";
import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/domain/money";
import type {
  ResellerActivity,
  ResellerDetail,
  ResellerHolding,
  ResellerLedgerKind,
  ResellerPaidStatus,
} from "@/domain/resellers";
import type { TaxPolicy } from "@/domain/tax";
import type { Actor } from "@/domain/types";
import {
  resellerApiUrl,
  resellerHref,
  resellerPercent,
} from "@/lib/resellers-client";
import {
  ResellerAccountActions,
  ResellerSheetFormats,
  ResellerVoidDialog,
} from "./resellers-account-actions";
import { ResellerDocumentLink } from "./resellers-documents";
import {
  ResellerBack,
  ResellerReadStatus,
  balanceLabel,
  canManageResellers,
  canOperateResellers,
  resellerName,
  resellerDisplayDay,
  taxLabels,
  useResellerRead,
} from "./resellers-shared";
import { ResellerTermsDialog } from "./resellers-terms";
import { Button } from "./ui/button";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";

const entryLabels: Record<ResellerLedgerKind, string> = {
  report: "Sales report",
  payment: "Payment",
  charge: "Charge",
  "write-off": "Write-off",
  credit: "Credit adjustment",
  debit: "Debit adjustment",
};

const paidLabels: Record<ResellerPaidStatus, string> = {
  paid: "Paid",
  "partially-paid": "Partially paid",
  unpaid: "Unpaid",
  voided: "Voided",
};

export const deliveryStateLabels = {
  "awaiting-signature": "Awaiting signature",
  acknowledged: "Acknowledged",
  voided: "Voided",
};

function activityLabel(record: ResellerActivity) {
  switch (record.kind) {
    case "delivery":
      return record.deliveryKind === "opening" ? "Opening balance" : "Delivery";
    case "return":
      return "Return";
    case "adjustment":
      return entryLabels[record.adjustmentKind];
    default:
      return entryLabels[record.kind];
  }
}

const holdingColumns = [
  ["delivered", "Delivered"],
  ["sold", "Sold"],
  ["returned", "Returned"],
  ["writtenOff", "Written off"],
  ["charged", "Charged"],
  ["held", "Held"],
  ["netValue", "Net value"],
] as const satisfies ReadonlyArray<readonly [keyof ResellerHolding, string]>;
function holdingValue(
  column: (typeof holdingColumns)[number][0],
  value: number,
) {
  return column === "netValue" ? formatMoney(value) : value;
}

export function ResellerPage({
  id,
  showAccount,
  actor,
  tax,
  refreshToken,
  onStockChange,
}: {
  id: string;
  showAccount: boolean;
  actor: Actor;
  tax: TaxPolicy;
  refreshToken: unknown;
  onStockChange: () => Promise<void>;
}) {
  const detail = useResellerRead<ResellerDetail>(id, refreshToken);
  const [editing, setEditing] = useState(false);
  const [voiding, setVoiding] =
    useState<Exclude<ResellerActivity, { kind: "delivery" }>>();
  const [status, setStatus] = useState("");
  const manager = canManageResellers(actor);
  const operator = canOperateResellers(actor);
  const { reseller, terms, holdings, account, timeline } = detail.data ?? {};
  const holdingSort = useStaffListSort(
    "books held",
    holdings || [],
    [
      { key: "title", label: "Title", value: (b) => b.title.en || b.title.km },
      { key: "sku", label: "SKU", value: (b) => b.sku },
      ...holdingColumns.map(([key, label]) => ({
        key,
        label,
        type: "number" as const,
        value: (b: ResellerHolding) => b[key],
      })),
    ],
    "sku:asc",
  );
  const accountSort = useStaffListSort(
    "reseller account",
    account?.entries || [],
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (e) => sortDate(e.effectiveOn),
      },
      {
        key: "amount",
        label: "Amount",
        type: "number",
        value: (e) => (e.voidedAt ? e.amount : e.change),
      },
      { key: "reference", label: "Reference", value: (e) => e.reference },
      { key: "kind", label: "Entry", value: (e) => entryLabels[e.kind] },
      {
        key: "balance",
        label: "Running balance",
        type: "number",
        value: (e) => e.runningBalance,
      },
      {
        key: "status",
        label: "Status",
        value: (e) =>
          e.reportPayment
            ? paidLabels[e.reportPayment.status]
            : e.voidedAt
              ? "Voided"
              : "Recorded",
      },
    ],
    "date:asc",
  );
  const activitySort = useStaffListSort(
    "reseller activity",
    timeline || [],
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (e) => sortDate(e.effectiveOn),
      },
      { key: "reference", label: "Reference", value: (e) => e.reference },
      { key: "kind", label: "Type", value: (e) => activityLabel(e) },
    ],
    "date:desc",
  );
  const accountHeading = useRef<HTMLHeadingElement>(null);
  const activityHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterVoid = useRef<string>(null);
  const { revalidate } = detail;
  useEffect(() => {
    const refreshAccount = () => {
      if (document.visibilityState === "visible") void revalidate();
    };
    window.addEventListener("focus", refreshAccount);
    return () => window.removeEventListener("focus", refreshAccount);
  }, [revalidate]);
  useEffect(() => {
    const saved = timeline?.find(
      (entry) => entry.id === focusAfterVoid.current && entry.voidedAt,
    );
    if (!saved) return;
    const target =
      saved.kind === "return"
        ? activityHeading.current
        : accountHeading.current;
    const frame = requestAnimationFrame(() => {
      focusAfterVoid.current = null;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [timeline]);
  const hasAccount = Boolean(account);
  const focusedAccount = useRef<string | null>(null);
  useEffect(() => {
    if (!showAccount) {
      focusedAccount.current = null;
      return;
    }
    if (!hasAccount || focusedAccount.current === id) return;
    const heading = accountHeading.current;
    const frame = requestAnimationFrame(() => {
      focusedAccount.current = id;
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [showAccount, hasAccount, id]);

  return (
    <>
      <ResellerBack>Back to resellers</ResellerBack>
      <ResellerReadStatus
        {...detail}
        label="reseller"
        indicator={
          <ResellerDetailSkeleton manager={manager} operator={operator} />
        }
      />
      {status ? <StatusMessage>{status}</StatusMessage> : null}
      {reseller ? (
        <header className="resellers-heading">
          <div>
            <h2>{resellerName(reseller)}</h2>
            {reseller.nameEn && reseller.nameKm ? (
              <p lang="km">{reseller.nameKm}</p>
            ) : null}
            {reseller.archived ? <p className="muted">Archived</p> : null}
          </div>
          <div
            className="resellers-actions"
            aria-label="Reseller account actions"
          >
            {operator && !reseller.archived ? (
              <Button variant="default" asChild>
                <a href={resellerHref(`deliver/${id}`)}>Deliver books</a>
              </Button>
            ) : null}
            {manager && !reseller.archived ? (
              <Button asChild>
                <a href={resellerHref(`opening/${id}`)}>
                  Record opening balance
                </a>
              </Button>
            ) : null}
            {manager && terms ? (
              <Button onClick={() => setEditing(true)}>Edit terms</Button>
            ) : null}
            <ResellerAccountActions actor={actor} resellerId={id} />
          </div>
        </header>
      ) : null}
      {terms ? (
        <section className="staff-card resellers-panel">
          <h3>Terms and contact</h3>
          <dl className="resellers-facts">
            <div>
              <dt>Discount</dt>
              <dd>{resellerPercent(terms.discountBps)}%</dd>
            </div>
            <div>
              <dt>Tax treatment</dt>
              <dd>{taxLabels[terms.taxMode]}</dd>
            </div>
            <div>
              <dt>Reporting interval</dt>
              <dd>{terms.reportingDays} days</dd>
            </div>
            {terms.contactPerson ? (
              <div>
                <dt>Contact person</dt>
                <dd>{terms.contactPerson}</dd>
              </div>
            ) : null}
            {terms.phone ? (
              <div>
                <dt>Phone</dt>
                <dd>{terms.phone}</dd>
              </div>
            ) : null}
            {terms.email ? (
              <div>
                <dt>Email</dt>
                <dd>{terms.email}</dd>
              </div>
            ) : null}
            {terms.address ? (
              <div>
                <dt>Address</dt>
                <dd>{terms.address}</dd>
              </div>
            ) : null}
            {terms.paymentNotes ? (
              <div>
                <dt>Payment notes</dt>
                <dd>{terms.paymentNotes}</dd>
              </div>
            ) : null}
            {terms.notes ? (
              <div>
                <dt>Internal notes</dt>
                <dd>{terms.notes}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}
      {holdings ? (
        <section className="staff-card resellers-panel">
          <div className="resellers-section-head">
            <h3>Books held</h3>
            {manager ? (
              <Button asChild>
                <a href={resellerApiUrl(`${id}/holdings.csv`)}>
                  Export holdings CSV
                </a>
              </Button>
            ) : null}
          </div>
          {holdingSort.control}
          {holdings.length ? (
            <TableRegion label="Books held">
              <table>
                <thead>
                  <tr>
                    {holdingSort.header("title", "Book")}
                    {holdingColumns.map(([key, label]) =>
                      holdingSort.header(key, label),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {holdingSort.rows.map((book) => (
                    <tr key={book.productId}>
                      <th scope="row">
                        {book.title.en || book.title.km || book.sku}
                        <small>{book.sku}</small>
                      </th>
                      {holdingColumns.map(([key]) => (
                        <td key={key}>{holdingValue(key, book[key])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    {holdingColumns.map(([key]) => (
                      <td key={key}>
                        {holdingValue(
                          key,
                          holdings.reduce(
                            (total, book) => total + book[key],
                            0,
                          ),
                        )}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </TableRegion>
          ) : (
            <p className="muted">No books recorded yet.</p>
          )}
        </section>
      ) : null}
      {account ? (
        <section className="staff-card resellers-panel">
          <div className="resellers-section-head">
            <div>
              <h3
                ref={accountHeading}
                tabIndex={-1}
                className="resellers-account-heading"
              >
                Account
              </h3>
              <p className="resellers-balance">
                {account.balance
                  ? balanceLabel(account.balance)
                  : "No balance due"}
              </p>
            </div>
            {manager ? (
              <div className="resellers-actions">
                <Button asChild>
                  <a href={resellerApiUrl(`${id}/account.csv`)}>
                    Export account CSV
                  </a>
                </Button>
                <Button asChild>
                  <a href={resellerApiUrl(`${id}/statement.pdf`)}>
                    Statement of account (PDF)
                  </a>
                </Button>
              </div>
            ) : null}
          </div>

          {account.entries.length ? (
            <TableRegion label="Account">
              <table>
                <thead>
                  <tr>
                    {accountSort.header("date", "Date")}
                    {accountSort.header("reference", "Reference")}
                    {accountSort.header("kind", "Entry")}
                    {accountSort.header("amount", "Amount")}
                    {accountSort.header("balance", "Running balance")}
                    {accountSort.header("status", "Status")}
                    {manager ? <th scope="col">Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {accountSort.rows.map((entry) => (
                    <tr key={entry.id}>
                      <td>{resellerDisplayDay(entry.effectiveOn)}</td>
                      <th scope="row">{entry.reference}</th>
                      <td>{entryLabels[entry.kind]}</td>
                      <td>
                        {entry.voidedAt
                          ? formatMoney(entry.amount)
                          : entry.change < 0
                            ? `−${formatMoney(-entry.change)}`
                            : formatMoney(entry.change)}
                      </td>
                      <td>{balanceLabel(entry.runningBalance)}</td>
                      <td>
                        {entry.reportPayment
                          ? paidLabels[entry.reportPayment.status]
                          : entry.voidedAt
                            ? "Voided"
                            : "Recorded"}
                      </td>
                      {manager ? (
                        <td>
                          {!entry.voidedAt ? (
                            <Button
                              aria-label={`Void ${entry.reference}`}
                              onClick={() => {
                                const record = timeline?.find(
                                  (record) => record.id === entry.id,
                                );
                                if (record && record.kind !== "delivery")
                                  setVoiding(record);
                              }}
                            >
                              Void
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          ) : (
            <p className="muted">No account entries yet.</p>
          )}
        </section>
      ) : null}
      {manager && reseller ? (
        <ResellerSheetFormats actor={actor} id={id} />
      ) : null}
      {timeline ? (
        <section className="staff-card resellers-panel">
          <h3
            ref={activityHeading}
            tabIndex={-1}
            className="resellers-account-heading"
          >
            Activity
          </h3>
          {timeline.length ? (
            <ol className="resellers-timeline">
              {activitySort.control}
              {activitySort.rows.map((record) => (
                <li key={record.id}>
                  <div className="resellers-section-head">
                    <div>
                      <strong>
                        {activityLabel(record)} ·{" "}
                        {record.kind === "delivery" ? (
                          <a href={resellerHref(`deliveries/${record.id}`)}>
                            {record.reference}
                          </a>
                        ) : (
                          record.reference
                        )}
                      </strong>
                      <small>
                        {resellerDisplayDay(record.effectiveOn)}
                        {record.kind === "delivery"
                          ? ` · ${deliveryStateLabels[record.state]}`
                          : record.voidedAt
                            ? " · Voided"
                            : ""}
                      </small>
                    </div>
                    {manager &&
                    record.kind !== "delivery" &&
                    !record.voidedAt ? (
                      <Button
                        aria-label={`Void ${record.reference}`}
                        onClick={() => setVoiding(record)}
                      >
                        Void
                      </Button>
                    ) : null}
                  </div>
                  {record.kind === "report" ? (
                    <p>
                      {resellerDisplayDay(record.periodStart)} –{" "}
                      {resellerDisplayDay(record.periodEnd)}
                      {record.statementNumber
                        ? ` · Statement ${record.statementNumber}`
                        : ""}
                    </p>
                  ) : null}
                  {record.notes ? <p>{record.notes}</p> : null}
                  {record.voidReason ? (
                    <p>Void reason: {record.voidReason}</p>
                  ) : null}
                  {record.documents?.length ? (
                    <ul className="resellers-documents">
                      {record.documents.map((document) => (
                        <li key={document.id}>
                          <ResellerDocumentLink document={document} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">No activity yet.</p>
          )}
        </section>
      ) : null}
      {voiding ? (
        <ResellerVoidDialog
          key={voiding.id}
          actor={actor}
          record={voiding}
          onClose={() => setVoiding(undefined)}
          onVoided={(message) => {
            if (voiding.kind === "return") void onStockChange();
            focusAfterVoid.current = voiding.id;
            setVoiding(undefined);
            setStatus(message);
            void detail.revalidate();
          }}
        />
      ) : null}
      {editing && terms ? (
        <ResellerTermsDialog
          terms={terms}
          defaultTaxMode={tax.mode}
          onClose={() => setEditing(false)}
          onSaved={(_, message) => {
            setEditing(false);
            setStatus(message);
            void detail.revalidate();
          }}
        />
      ) : null}
    </>
  );
}
