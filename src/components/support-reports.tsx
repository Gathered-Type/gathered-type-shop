"use client";
import brand from "@/domain/brand.json";
import { brandFilename } from "@/domain/brand-filename";
import { StaffSort, useStaffListSort, useStaffSortHeaders } from "./staff-sort";
import { supportSortFields, sortDate } from "@/domain/list-sorting";
import { SkeletonDataTable, SkeletonText } from "./ui/loading";
import { StatusMessage } from "./ui/status-message";
import { useEffect, useRef, useState } from "react";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { api, requestBlob } from "@/lib/shop-api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { TableRegion } from "./ui/table-region";
import {
  currentSupportMonth,
  supportCategoryNames,
  type SupportEntry,
  type SupportOverview,
  type SupportReport,
  type SupportSnapshot,
  type SupportTotals,
} from "@/domain/support-finance";
import { formatMoney } from "@/domain/money";
import "./support-reports.css";

const supportMetrics = [
  ["sponsorship", "Reviewed sponsorship"],
  ["bookShare", "Book Share"],
  ["otherDiscounts", "Other discounts"],
  ["amount", "Total known support · USD"],
] as const;

function Totals({ totals, label }: { totals?: SupportTotals; label: string }) {
  return (
    <div>
      <h3>{totals ? label : <SkeletonText>{label}</SkeletonText>}</h3>
      <dl className="support-totals">
        {supportMetrics.map(([key, name]) => (
          <div key={key}>
            <dt>{totals ? name : <SkeletonText>{name}</SkeletonText>}</dt>
            <dd>
              {totals ? (
                formatMoney(totals[key])
              ) : (
                <SkeletonText>$100.00</SkeletonText>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {totals && totals.unvaluedLines > 0 ? (
        <p role="note">
          {totals.unvaluedLines} historical line(s) have no saved value and are
          excluded from monetary totals. Their quantities remain in the report.
        </p>
      ) : null}
    </div>
  );
}
const privateLineColumns = [
  ["Date / reference", "2026-01-01", "BETA-123"],
  ["Support", "Book Share"],
  ["Recipient / contact", "Local reading group"],
  ["Book", "A guide for readers"],
  ["Quantity", "100"],
  ["Value · USD", "$120.00"],
  ["Reason / adjustment", "Free giveaway"],
] as const;
const publicLineColumns = privateLineColumns.filter(
  (_, index) => index !== 2 && index !== 6,
);

function Lines({
  entries,
  privateDetails,
  sortable = false,
  header,
}: {
  entries: SupportEntry[];
  privateDetails: boolean;
  sortable?: boolean;
  header?: ReturnType<typeof useStaffSortHeaders>;
}) {
  const sorting = useStaffListSort(
    "saved support line items",
    entries,
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (e) => sortDate(e.effectiveOn),
      },
      { key: "title", label: "Book title", value: (e) => e.details.title },
      { key: "amount", label: "Value", type: "number", value: (e) => e.amount },
      {
        key: "quantity",
        label: "Quantity",
        type: "number",
        value: (e) => e.quantity,
      },
    ],
    "date:desc",
  );
  return entries.length ? (
    <>
      <TableRegion label="Support line items">
        <table className="support-line-items">
          <thead>
            <tr>
              {(privateDetails ? privateLineColumns : publicLineColumns).map(
                ([column]) => {
                  const key = (
                    {
                      "Date / reference": "date",
                      Book: "title",
                      Quantity: "quantity",
                      "Value · USD": "amount",
                    } as Record<string, string>
                  )[column];
                  const renderHeader = sortable ? sorting.header : header;
                  return key && renderHeader ? (
                    renderHeader(key, column)
                  ) : (
                    <th key={column}>{column}</th>
                  );
                },
              )}
            </tr>
          </thead>
          <tbody>
            {(sortable ? sorting.rows : entries).map((e) => (
              <tr key={e.id}>
                <td>
                  {e.effectiveOn}
                  <br />
                  {e.details.reference}
                </td>
                <td>{supportCategoryNames[e.category]}</td>
                {privateDetails ? (
                  <td>
                    {e.details.name}
                    <br />
                    {e.details.organization}
                    <br />
                    {e.details.phone}
                    <br />
                    {e.details.email}
                  </td>
                ) : null}
                <td>
                  {e.details.title}
                  <br />
                  <small>{e.details.sku}</small>
                </td>
                <td>{e.quantity}</td>
                <td>
                  {e.amount === null
                    ? "Value unavailable"
                    : formatMoney(e.amount)}
                </td>
                {privateDetails ? (
                  <td>
                    {e.details.reason}
                    {e.details.adjustment ? (
                      <p>Return: {e.details.adjustment}</p>
                    ) : null}
                    {e.details.valuation ? <p>{e.details.valuation}</p> : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
    </>
  ) : (
    <p>No support recorded in this month.</p>
  );
}
export default function SupportReports({
  manager,
  actorId,
}: {
  manager: boolean;
  actorId: string;
}) {
  const [month, setMonth] = useState(currentSupportMonth),
    [offset, setOffset] = useState(0),
    [saved, setSaved] = useState<
      (SupportReport & { snapshot: SupportSnapshot }) | null
    >(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [sort, setSort] = useState("date:desc");
  const snapshotHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (saved) {
      snapshotHeading.current?.focus({ preventScroll: true });
      snapshotHeading.current?.scrollIntoView({
        block: "start",
        behavior: "instant",
      });
      const headerBottom =
        document.querySelector(".workspace-head")?.getBoundingClientRect()
          .bottom ?? 0;
      window.scrollBy({ top: -(headerBottom + 16), behavior: "instant" });
    }
  }, [saved]);
  const lock = useRef(false),
    pending = useRef<{ key: string; month: string; send: boolean } | null>(
      null,
    );
  const storageKey = `${brand.site.namespace}-finance-report:${actorId}`;
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const d = JSON.parse(raw);
        if (
          typeof d.key !== "string" ||
          !/^[0-9]{4}-[0-9]{2}$/.test(d.month) ||
          typeof d.send !== "boolean"
        )
          throw Error(
            "Saved report request is invalid. Keep this browser data for recovery.",
          );
        pending.current = d;
        setMonth(d.month);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [storageKey]);
  const read = useStaffRead<SupportOverview>(
    `month=${month}&offset=${offset}&sort=${encodeURIComponent(sort)}`,
    (key, signal) => api(`support-finance?${key}`, undefined, { signal }),
  );
  const lineHeaders = useStaffSortHeaders(sort, (value) => {
    setSort(value);
    setOffset(0);
  });
  const data = read.data;
  const monthsSorting = useStaffListSort(
    "monthly support totals",
    data?.monthly || [],
    [
      {
        key: "month",
        label: "Month",
        type: "date",
        value: (m) => sortDate(m.month + "-01"),
      },
      { key: "amount", label: "Value", type: "number", value: (m) => m.amount },
    ],
    "month:asc",
  );
  const reportsSorting = useStaffListSort(
    "saved support reports",
    data?.reports || [],
    [
      {
        key: "date",
        label: "Created",
        type: "date",
        value: (r) => sortDate(r.createdAt),
      },
      {
        key: "month",
        label: "Month",
        type: "date",
        value: (r) => sortDate(r.month + "-01"),
      },
      {
        key: "revision",
        label: "Revision",
        type: "number",
        value: (r) => r.revision,
      },
    ],
    "date:desc",
  );
  async function work(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function generate(send: boolean) {
    await work(async () => {
      if (!pending.current)
        pending.current = { key: crypto.randomUUID(), month, send };
      sessionStorage.setItem(storageKey, JSON.stringify(pending.current));
      let result;
      try {
        result = await api("support-finance/generate", pending.current);
      } catch (e) {
        if (
          (e as { status?: number }).status &&
          (e as { status: number }).status < 500
        ) {
          pending.current = null;
          sessionStorage.removeItem(storageKey);
        }
        throw e;
      }
      pending.current = null;
      sessionStorage.removeItem(storageKey);
      const report = await api(`support-finance/report?id=${result.id}`);
      returnFocus.current = document.activeElement as HTMLElement;
      setSaved(report);
      setMessage(
        report.recipient
          ? `Report saved. Email queued for ${report.recipient}.`
          : "Report saved in history.",
      );
      await read.revalidate();
    });
  }
  async function download(id: string) {
    await work(async () => {
      const url = URL.createObjectURL(
        await requestBlob(`/shop-api/support-finance/export?id=${id}`),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = brandFilename("support-report.csv");
      a.click();
      URL.revokeObjectURL(url);
    });
  }
  return (
    <section
      className="support-reports"
      aria-label="Sponsorship and discount reports"
    >
      <h2>Sponsorship & discounts</h2>
      <p>
        Monthly finance records for reviewed sponsorship, coupons, POS discounts
        and Book Share. Month boundaries use {brand.site.copy.businessTime}.
      </p>
      <div className="support-actions">
        <label>
          Report month
          <Input
            type="month"
            value={month}
            min="2000-01"
            max={currentSupportMonth()}
            disabled={busy || Boolean(pending.current)}
            onChange={(e) => {
              if (e.target.value) {
                setSaved(null);
                setMonth(e.target.value);
                setOffset(0);
              }
            }}
          />
        </label>
        <Button variant="outline" disabled={busy} onClick={read.reload}>
          Refresh report
        </Button>
        {manager ? (
          <>
            <Button
              disabled={busy || !data || Boolean(pending.current)}
              onClick={() => void generate(false)}
            >
              Save monthly report
            </Button>
            <Button
              variant="default"
              disabled={busy || !data || Boolean(pending.current)}
              onClick={() => void generate(true)}
            >
              Save & email finance
            </Button>
          </>
        ) : null}
      </div>
      <StaffSort
        label="support line items"
        fields={supportSortFields}
        value={sort}
        onChange={(value) => {
          setSort(value);
          setOffset(0);
        }}
      />
      {pending.current && !busy ? (
        <p role="status">
          The report save was not confirmed.{" "}
          <Button onClick={() => void generate(pending.current!.send)}>
            Retry report save
          </Button>
        </p>
      ) : null}
      <StatusMessage tone={busy ? "progress" : "success"}>
        {busy ? "Working…" : message}
      </StatusMessage>
      {error ? <p role="alert">{error}</p> : null}
      <StaffReadStatus
        {...read}
        label="Loading support records…"
        indicator={
          <div className="support-results">
            <Totals label={`${month} · current records`} />
            <Totals label="All-time support · current records" />
            <h3>
              <SkeletonText>Line items · 10</SkeletonText>
            </h3>
            <SkeletonDataTable
              label="Support line items"
              className="support-line-items"
              columns={manager ? privateLineColumns : publicLineColumns}
            />
          </div>
        }
      />
      {data ? (
        <div className="support-results">
          <Totals totals={data.totals} label={`${month} · current records`} />
          <Totals
            totals={data.lifetime}
            label="All-time support · current records"
          />
          <p>
            Support is recorded on payment confirmation or Book Share handover.
            Values exclude shipping and tax added on top. Returned books create
            dated adjustments; refunds alone do not reverse support. Older order
            entries use their original order date.
          </p>
          <h3>Line items · {data.count}</h3>
          <Lines
            header={lineHeaders}
            entries={data.entries}
            privateDetails={data.privateDetails}
          />
          {data.count > 50 ? (
            <div className="support-actions">
              <Button
                disabled={busy || offset === 0}
                onClick={() => setOffset((n) => Math.max(0, n - 50))}
              >
                Previous items
              </Button>
              <span>
                {offset + 1}–{Math.min(offset + 50, data.count)} of {data.count}
              </span>
              <Button
                disabled={busy || offset + 50 >= data.count}
                onClick={() => setOffset((n) => n + 50)}
              >
                Next items
              </Button>
            </div>
          ) : null}
          <h3>Monthly totals · current records</h3>

          {data.monthly.length ? (
            <TableRegion label="Monthly support totals">
              <table>
                <thead>
                  <tr>
                    {monthsSorting.header("month", "Month")}
                    {monthsSorting.header("amount", "Known support · USD")}
                  </tr>
                </thead>
                <tbody>
                  {monthsSorting.rows.map((m) => (
                    <tr key={m.month}>
                      <td>
                        <Button
                          variant="link"
                          size="inline"
                          disabled={busy || Boolean(pending.current)}
                          onClick={() => {
                            setMonth(m.month);
                            setOffset(0);
                          }}
                        >
                          {m.month}
                        </Button>
                      </td>
                      <td>{formatMoney(m.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          ) : (
            <p>No support history yet.</p>
          )}
          <h3>Saved monthly reports</h3>
          {reportsSorting.control}
          <p>
            Saved reports keep their original figures. Save a new revision to
            include late offline sales or corrections. Automatic reports are
            generated after month-end by the shop worker.
          </p>
          {data.reports.length ? (
            <TableRegion label="Saved support reports">
              <table>
                <thead>
                  <tr>
                    {reportsSorting.header("month", "Month / revision")}
                    {reportsSorting.header("date", "Created")}
                    <th>Email delivery</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {reportsSorting.rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.month} · r{r.revision}
                      </td>
                      <td>
                        {new Date(r.createdAt).toLocaleString("en-GB", {
                          timeZone: brand.operations.timeZone,
                        })}
                      </td>
                      <td>
                        {r.recipient}
                        <br />
                        {r.sentAt
                          ? "Sent"
                          : r.delivery === "done"
                            ? "Sent"
                            : r.delivery === "pending"
                              ? "Queued"
                              : r.delivery === "failed"
                                ? "Failed"
                                : "Saved only"}
                        {r.error ? <p>{r.error}</p> : null}
                      </td>
                      <td>
                        <Button
                          disabled={busy}
                          onClick={(e) => {
                            const trigger = e.currentTarget;
                            void work(async () => {
                              const report = await api(
                                `support-finance/report?id=${r.id}`,
                              );
                              returnFocus.current = trigger;
                              setSaved(report);
                            });
                          }}
                        >
                          View snapshot
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() => void download(r.id)}
                        >
                          Download CSV
                        </Button>
                        {manager && r.delivery === "failed" ? (
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void work(async () => {
                                await api("support-finance/retry", {
                                  id: r.id,
                                });
                                await read.revalidate();
                              })
                            }
                          >
                            Retry email
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          ) : (
            <p>
              No saved reports yet.{" "}
              {manager ? "Save this month to create the first report." : ""}
            </p>
          )}
        </div>
      ) : null}
      {saved ? (
        <section
          className="support-snapshot"
          aria-label="Saved report snapshot"
        >
          <h3 tabIndex={-1} ref={snapshotHeading}>
            Saved snapshot · {saved.month} · revision {saved.revision}
          </h3>
          <p>
            Created{" "}
            {new Date(saved.createdAt).toLocaleString("en-GB", {
              timeZone: brand.operations.timeZone,
            })}
            .{" "}
            {saved.month === currentSupportMonth()
              ? "This month is still in progress."
              : ""}
          </p>
          <Totals totals={saved.snapshot.totals} label="Saved totals" />
          <Button disabled={busy} onClick={() => void download(saved.id)}>
            Download snapshot CSV
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setSaved(null);
              returnFocus.current?.focus();
            }}
          >
            Close snapshot
          </Button>
          <Lines
            sortable
            entries={saved.snapshot.entries}
            privateDetails={data?.privateDetails ?? manager}
          />
        </section>
      ) : null}
    </section>
  );
}
