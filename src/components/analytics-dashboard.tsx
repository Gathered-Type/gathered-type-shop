"use client";

import brand from "@/domain/brand.json";
import { brandFilename } from "@/domain/brand-filename";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { AnalyticsMetrics, AnalyticsSkeleton } from "./analytics-loading";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useState } from "react";
import { Download, RefreshCw, ShieldCheck, ArrowRight } from "lucide-react";
import { api, requestBlob } from "@/lib/shop-api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { DateField } from "./ui/date-field";
import { TableRegion } from "./ui/table-region";
import { EmptyState } from "./ui/empty-state";
import { formatMoney } from "@/domain/money";
import {
  analyticsFiltersSchema,
  businessDay,
  defaultAnalyticsFilters,
  shiftDay,
  lastTwelveMonths,
  handoverKinds,
  handoverNames,
  type AnalyticsFilters,
  type AnalyticsReport,
} from "@/domain/analytics";
import {
  BuyersChart,
  SourcesChart,
  TrendChart,
  shortDay,
  type ChartMetric,
} from "./analytics-charts";
import { MonthlySales } from "./analytics-monthly";
import { HandoverAnalytics } from "./analytics-handover";
import "./analytics.css";
const number = (n: number) => n.toLocaleString("en-US");
function downloadFile(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
export default function AnalyticsDashboard({
  manager,
  refreshToken,
}: {
  manager: boolean;
  refreshToken: unknown;
}) {
  const [filters, setFilters] = useState<AnalyticsFilters>(() =>
      defaultAnalyticsFilters(),
    ),
    [draft, setDraft] = useState(filters);
  const [error, setError] = useState(""),
    [metric, setMetric] = useState<ChartMetric>("net"),
    [saving, setSaving] = useState(false),
    [status, setStatus] = useState<{
      text: string;
      tone: "error" | "success";
    } | null>(null);
  const query = new URLSearchParams(filters).toString();
  const read = useStaffRead<AnalyticsReport>(
    query,
    (key, signal) => api(`analytics?${key}`, undefined, { signal }),
    { background: refreshToken },
  );
  const report = read.data;
  const productSort = useStaffListSort(
    "analytics books",
    report?.products || [],
    [
      { key: "title", label: "Title", value: (p) => p.title },
      {
        key: "units",
        label: "Units sold",
        type: "number",
        value: (p) => p.units,
      },
      { key: "sales", label: "Sales", type: "number", value: (p) => p.sales },
      { key: "views", label: "Views", type: "number", value: (p) => p.views },
      {
        key: "downloads",
        label: "Download clicks",
        type: "number",
        value: (r) => r.downloads,
      },
      {
        key: "returned",
        label: "Returned",
        type: "number",
        value: (r) => r.returned,
      },
    ],
    "units:desc",
  );
  const resourceSort = useStaffListSort(
    "analytics downloads",
    report?.resources || [],
    [
      { key: "title", label: "Title", value: (r) => r.title },
      { key: "clicks", label: "Clicks", type: "number", value: (r) => r.count },
    ],
    "clicks:desc",
  );
  const daySort = useStaffListSort(
    "analytics daily data",
    report?.series || [],
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (d) => sortDate(d.day),
      },
      { key: "sales", label: "Net sales", type: "number", value: (d) => d.net },
      {
        key: "orders",
        label: "Paid orders",
        type: "number",
        value: (d) => d.orders,
      },
      {
        key: "visits",
        label: "Visits",
        type: "number",
        value: (d) => d.visits,
      },
      {
        key: "pageViews",
        label: "Page views",
        type: "number",
        value: (r) => r.pageViews,
      },
      {
        key: "downloads",
        label: "Download clicks",
        type: "number",
        value: (r) => r.downloads,
      },
      {
        key: "customers",
        label: "New buying profiles",
        type: "number",
        value: (r) => r.newCustomers,
      },
    ],
    "date:asc",
  );
  function apply(next: AnalyticsFilters) {
    const result = analyticsFiltersSchema.safeParse(next);
    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }
    setError("");
    setDraft(result.data);
    setFilters(result.data);
  }
  const labels: Record<ChartMetric, string> = {
    net: "Net sales",
    visits: "Visits",
    orders: "Paid orders",
    downloads: "Download clicks",
  };
  return (
    <div className="analytics-dashboard">
      <div className="analytics-intro">
        <div>
          <h2>Shop performance</h2>
          <p>Readers, books and the business behind them.</p>
        </div>
        <div className="analytics-actions">
          <Button variant="outline" onClick={read.reload}>
            <RefreshCw size={16} />
            Refresh analytics
          </Button>
          <Button
            variant="outline"
            disabled={!report}
            onClick={async () => {
              try {
                downloadFile(
                  await requestBlob(`/shop-api/analytics/export?${query}`),
                  brandFilename(`analytics-${filters.from}-${filters.to}.csv`),
                );
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            <Download size={16} />
            Export analytics
          </Button>
        </div>
      </div>
      <Form
        className="analytics-filters"
        onSubmit={(e) => {
          e.preventDefault();
          apply(draft);
        }}
      >
        <FormLabel>
          Period
          <SelectField
            aria-label="Analytics period"
            value={String(
              [7, 30, 90, 365].find(
                (n) =>
                  filters.to === businessDay() &&
                  filters.from === shiftDay(filters.to, 1 - n),
              ) || "custom",
            )}
            onValueChange={(v) => {
              if (v !== "custom") {
                const to = businessDay();
                apply({ ...draft, to, from: shiftDay(to, 1 - Number(v)) });
              }
            }}
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last 365 days</option>
            <option value="custom">Custom dates</option>
          </SelectField>
        </FormLabel>
        <FormLabel>
          From
          <DateField
            label="Analytics from"
            className="ui-date-trigger h-11 py-2"
            value={draft.from}
            onChange={(v) => setDraft({ ...draft, from: v })}
          />
        </FormLabel>
        <FormLabel>
          To
          <DateField
            label="Analytics to"
            className="ui-date-trigger h-11 py-2"
            value={draft.to}
            onChange={(v) => setDraft({ ...draft, to: v })}
          />
        </FormLabel>
        <FormLabel>
          Shop language
          <SelectField
            aria-label="Analytics language"
            value={draft.locale}
            onValueChange={(v) =>
              apply({ ...draft, locale: v as AnalyticsFilters["locale"] })
            }
          >
            <option value="all">Both languages</option>
            <option value="en">English</option>
            <option value="km">Khmer</option>
          </SelectField>
        </FormLabel>
        <FormLabel>
          Sales channel
          <SelectField
            aria-label="Analytics sales channel"
            value={draft.channel}
            onValueChange={(v) =>
              apply({ ...draft, channel: v as AnalyticsFilters["channel"] })
            }
          >
            <option value="all">Web & POS</option>
            <option value="web">Online shop</option>
            <option value="pos">In-store POS</option>
          </SelectField>
        </FormLabel>
        <FormLabel>
          Order handover
          <SelectField
            aria-label="Analytics order handover"
            value={draft.handover}
            onValueChange={(v) =>
              apply({ ...draft, handover: v as AnalyticsFilters["handover"] })
            }
          >
            <option value="all">All handovers</option>
            {handoverKinds.map((k) => (
              <option key={k} value={k}>
                {handoverNames[k]}
              </option>
            ))}
          </SelectField>
        </FormLabel>
        <FormLabel>
          Sales history
          <SelectField
            aria-label="Analytics history"
            value={draft.history}
            onValueChange={(v) =>
              apply({ ...draft, history: v as AnalyticsFilters["history"] })
            }
          >
            <option value="current">Current shop</option>
            <option value="include">Include imported history</option>
          </SelectField>
        </FormLabel>
        <Button variant="secondary" type="submit" className="py-2">
          Apply dates
        </Button>
      </Form>
      {error ? (
        <p className="analytics-error" role="alert">
          {error}
        </p>
      ) : null}
      <StaffReadStatus
        {...read}
        retryLabel="Retry analytics"
        label="Preparing your shop analytics…"
        indicator={<AnalyticsSkeleton />}
      />
      {report ? (
        <>
          <div className="analytics-context">
            <p>
              {shortDay(report.filters.from)} – {shortDay(report.filters.to)}{" "}
              {report.filters.to.slice(0, 4)}{" "}
              <span className="analytics-loaded-scope">
                {report.filters.locale === "all"
                  ? "Both languages"
                  : report.filters.locale === "en"
                    ? "English"
                    : "Khmer"}
                {" · "}
                {report.filters.channel === "all"
                  ? "Web & POS"
                  : report.filters.channel === "web"
                    ? "Online shop"
                    : "In-store POS"}
                {" · "}
                {report.filters.history === "include"
                  ? "Including imported history"
                  : "Current shop"}
                {report.filters.handover !== "all"
                  ? ` · ${handoverNames[report.filters.handover]}`
                  : ""}
              </span>
              <span>
                · Compared with {shortDay(report.comparison.from)} –{" "}
                {shortDay(report.comparison.to)} · {brand.site.copy.businessTime}
              </span>
            </p>
            <span
              className={`analytics-collection ${report.settings.enabled ? "" : "is-paused"}`}
            >
              <i />
              {report.settings.enabled
                ? "Collecting visits"
                : "Collection paused"}{" "}
              · {number(report.coverage.live)} active in 5 min
            </span>
          </div>
          <div className="analytics-results">
            <AnalyticsMetrics report={report} />
            <div className="analytics-secondary">
              <span>
                <strong>{number(report.current.paidOrders)}</strong> paid orders
              </span>
              <span>
                <strong>{formatMoney(report.current.averageOrder)}</strong>{" "}
                average net order
              </span>
              <span>
                <strong>{number(report.current.units)}</strong> books sold
              </span>
              <span>
                <strong>{number(report.current.pageViews)}</strong> page views
              </span>
              <span>
                <strong>{formatMoney(report.current.refunded)}</strong> refunds
              </span>
              <span>
                <strong>{formatMoney(report.current.tax)}</strong> net tax
              </span>
              <span>
                <strong>
                  {formatMoney(report.current.net - report.current.tax)}
                </strong>{" "}
                net sales before tax
              </span>
            </div>
            <MonthlySales
              rows={report.monthly}
              exportDisabled={false}
              onTwelveMonths={() =>
                apply({ ...filters, ...lastTwelveMonths() })
              }
              onExport={async () => {
                try {
                  downloadFile(
                    await requestBlob(
                      `/shop-api/analytics/monthly-export?${query}`,
                    ),
                    brandFilename(
                      `monthly-sales-${filters.from}-${filters.to}.csv`,
                    ),
                  );
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            />
            <HandoverAnalytics
              rows={report.handover}
              months={report.handoverMonthly}
            />
            <div className="analytics-primary-grid">
              <section className="analytics-panel analytics-trend">
                <div className="analytics-panel-head">
                  <div>
                    <h3>{labels[metric]} over time</h3>
                    <p>
                      Daily activity, with the previous period aligned for
                      comparison.
                    </p>
                  </div>
                </div>
                <div className="analytics-chart-tabs" aria-label="Trend metric">
                  {(Object.keys(labels) as ChartMetric[]).map((key) => (
                    <Button
                      key={key}
                      variant="ghost"
                      aria-pressed={metric === key}
                      onClick={() => setMetric(key)}
                    >
                      {labels[key]}
                    </Button>
                  ))}
                </div>
                <TrendChart report={report} metric={metric} />
                <div className="analytics-chart-legend">
                  <span>
                    <i />
                    Selected period
                  </span>
                  <span>
                    <i className="is-comparison" />
                    Previous period
                  </span>
                </div>
              </section>
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>A growing community</h3>
                    <p>First-time and returning buyers.</p>
                  </div>
                </div>
                <BuyersChart report={report} />
                <div className="analytics-buyers-legend">
                  <span>
                    <i />
                    <span>First-time buyers</span>
                    <strong>{number(report.current.newCustomers)}</strong>
                  </span>
                  <span>
                    <i />
                    <span>Returning buyers</span>
                    <strong>{number(report.current.returningCustomers)}</strong>
                  </span>
                </div>
                <p className="analytics-footnote">
                  {number(report.current.guestOrders)} paid orders have no
                  linked profile. Profiles are not a count of unique people.
                </p>
              </section>
            </div>
            <div className="analytics-detail-grid">
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>Where readers come from</h3>
                    <p>Source of each new anonymous visit.</p>
                  </div>
                </div>
                <SourcesChart rows={report.sources} />
                <div className="analytics-device-row">
                  {["mobile", "tablet", "desktop"].map((device) => (
                    <span key={device}>
                      {device}
                      <strong>
                        {number(
                          report.devices.find((r) => r.name === device)
                            ?.count || 0,
                        )}
                      </strong>
                    </span>
                  ))}
                </div>
              </section>
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>Web and shop counter</h3>
                    <p>Net sales from the same shared inventory.</p>
                  </div>
                </div>
                <div
                  className="analytics-channel-chart"
                  role="img"
                  aria-label={`Online net sales ${formatMoney(report.channels.find((r) => r.name === "web")?.net || 0)}, POS net sales ${formatMoney(report.channels.find((r) => r.name === "pos")?.net || 0)}`}
                >
                  {report.current.net > 0 ? (
                    report.channels.map((c) => (
                      <span
                        key={c.name}
                        className={c.name === "pos" ? "is-pos" : ""}
                        style={{ flex: Math.max(0, c.net) }}
                      />
                    ))
                  ) : (
                    <span className="is-empty" />
                  )}
                </div>
                <div className="analytics-channel-values">
                  {["web", "pos"].map((channel) => {
                    const c = report.channels.find((r) => r.name === channel);
                    return (
                      <div key={channel}>
                        <span>
                          <i className={channel === "pos" ? "is-pos" : ""} />
                          {channel === "pos" ? "In-store POS" : "Online shop"}
                        </span>
                        <strong>{formatMoney(c?.net || 0)}</strong>
                        <small>{number(c?.count || 0)} paid orders</small>
                      </div>
                    );
                  })}
                </div>
                <div className="analytics-language-values">
                  {["en", "km"].map((locale) => {
                    const l = report.languages.find((r) => r.name === locale);
                    return (
                      <p key={locale}>
                        <span>
                          {locale === "km"
                            ? "Khmer storefront / sale language"
                            : "English storefront / sale language"}
                        </span>
                        <strong>{formatMoney(l?.net || 0)}</strong>
                      </p>
                    );
                  })}
                </div>
                <p className="analytics-footnote">
                  Sales-channel and handover filters apply to orders and buyers.
                  Traffic and downloads always describe the public storefronts.
                </p>
              </section>
            </div>
            <details className="analytics-data-details">
              <summary>Page types readers visit</summary>
              <ul>
                {report.pages.map((p) => (
                  <li key={p.page}>
                    {p.page === "selection"
                      ? "Favorites / cart"
                      : p.page.charAt(0).toUpperCase() + p.page.slice(1)}{" "}
                    · {number(p.count)} page views · {number(p.visits)} visits
                  </li>
                ))}
              </ul>
            </details>
            <section className="analytics-panel analytics-books">
              <div className="analytics-panel-head">
                <div>
                  <h3>Books that move the shop forward</h3>
                  <p>
                    Top ten by paid units. Book sales include line discounts and
                    tax (in the price or added on top), before order-level
                    refunds.
                  </p>
                </div>
              </div>

              <TableRegion
                label="Analytics best-selling books"
                empty={!report.products.length}
              >
                <table>
                  <thead>
                    <tr>
                      {productSort.header("title", "Book")}
                      {productSort.header("units", "Units sold")}
                      {productSort.header("sales", "Book sales")}
                      {productSort.header("views", "Product views")}
                      {productSort.header("downloads", "Download clicks")}
                      {productSort.header("returned", "Returned")}
                    </tr>
                  </thead>
                  <tbody>
                    {report.products.length ? (
                      productSort.rows.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <strong>{p.title}</strong>
                            <small>{p.sku}</small>
                          </td>
                          <td>{number(p.units)}</td>
                          <td>{formatMoney(p.sales)}</td>
                          <td>{number(p.views)}</td>
                          <td>{number(p.downloads)}</td>
                          <td>{number(p.returned)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6}>
                          <EmptyState
                            title="Your first paid books will appear here"
                            description="Unpaid orders and held POS carts do not count as sales."
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableRegion>
            </section>
            <div className="analytics-detail-grid">
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>Books readers take with them</h3>
                    <p>Most-clicked PDF and audio resources.</p>
                  </div>
                  <Download size={21} />
                </div>
                {resourceSort.control}
                {report.resources.length ? (
                  <ol className="analytics-resource-list">
                    {resourceSort.rows.map((r) => {
                      const max = report.resources[0].count;
                      return (
                        <li
                          key={`${r.productId}:${r.resourceId}:${r.language}:${r.kind}`}
                        >
                          <div>
                            <strong>{r.title}</strong>
                            <span>
                              {r.format.toUpperCase()} ·{" "}
                              {r.language === "km"
                                ? "Khmer"
                                : r.language === "en"
                                  ? "English"
                                  : r.language}{" "}
                              · {r.kind} · {number(r.visits)} visits
                            </span>
                          </div>
                          <strong>{number(r.count)}</strong>
                          <div
                            className="analytics-resource-bar"
                            aria-hidden="true"
                          >
                            <span
                              style={{
                                width: `${max ? (r.count / max) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <EmptyState
                    title="Every useful download starts with a click"
                    description="Known PDF and audio links on book pages will appear here as readers use them."
                  />
                )}
                <p className="analytics-footnote">
                  Clicks measure intent to open a file. A click cannot prove
                  that the download finished.
                </p>
              </section>
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>From browsing to buying</h3>
                    <p>Browser sessions engaging at each stage.</p>
                  </div>
                  <ArrowRight size={21} />
                </div>
                <ol className="analytics-funnel">
                  {report.funnel.map((stage) => (
                    <li key={stage.name}>
                      <div>
                        <span>{stage.name}</span>
                        <strong>{number(stage.count)}</strong>
                      </div>
                      <div aria-hidden="true">
                        <span
                          style={{
                            width: `${Math.min(100, (stage.count / Math.max(1, ...report.funnel.map((s) => s.count))) * 100)}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="analytics-footnote">
                  Buy now can skip product pages or saved books. Paid online
                  means a verified order linked to a measured visit; POS and
                  untracked orders are excluded.{" "}
                  {number(report.coverage.attributedOrders)} of{" "}
                  {number(report.coverage.webPaidOrders)} paid web orders are
                  attributed.
                </p>
              </section>
            </div>
            <details className="analytics-data-details">
              <summary>Explore the daily data</summary>

              <TableRegion label="Analytics daily data">
                <table>
                  <thead>
                    <tr>
                      {daySort.header("date", "Business day")}
                      {daySort.header("sales", "Net sales")}
                      {daySort.header("orders", "Paid orders")}
                      {daySort.header("visits", "Visits")}
                      {daySort.header("pageViews", "Page views")}
                      {daySort.header("downloads", "Download clicks")}
                      {daySort.header("customers", "New buying profiles")}
                    </tr>
                  </thead>
                  <tbody>
                    {daySort.rows.map((d) => (
                      <tr key={d.day}>
                        <td>{d.day}</td>
                        <td>{formatMoney(d.net)}</td>
                        <td>{number(d.orders)}</td>
                        <td>{number(d.visits)}</td>
                        <td>{number(d.pageViews)}</td>
                        <td>{number(d.downloads)}</td>
                        <td>{number(d.newCustomers)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            </details>
          </div>
          <section className="analytics-methodology">
            <ShieldCheck size={22} />
            <div>
              <h3>Numbers you can explain</h3>
              <p>
                Collection started{" "}
                {new Date(report.settings.startedAt).toLocaleDateString(
                  "en-GB",
                  {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    timeZone: brand.operations.timeZone,
                  },
                )}
                . New visits use a 30-minute inactivity window. Visit records
                are retained indefinitely with no automatic expiry. Signed-in
                staff, known bots, privacy signals and opt-outs are excluded;
                blockers and outages can leave gaps. Earlier visits and
                downloads cannot be reconstructed.
              </p>
              <details>
                <summary>Metric definitions and data limits</summary>
                <p>
                  Net sales, tax, paid orders and buying profiles come from
                  confirmed orders, including partial and full refund
                  corrections against the original sale date. Totals can change
                  when a later refund is recorded. Free confirmed orders count
                  as paid orders. Financial records remain available when visit
                  collection is paused. First-time buyers are profiles whose
                  first recorded paid order falls in the selected period;
                  returning buyers have an earlier paid order. Imported history
                  is excluded unless selected and remains provisional until
                  reconciliation. Charts support keyboard arrow navigation;
                  exact values are available in the daily table and CSV.
                </p>
                <p>
                  Gross paid sales {formatMoney(report.current.gross)} · Refunds{" "}
                  {formatMoney(report.current.refunded)} · Net tax{" "}
                  {formatMoney(report.current.tax)}. Sales include tax whether
                  it was in the price or added on top; orders sold with no tax
                  report none. This dashboard does not collect search terms,
                  full URLs, IP addresses, names or emails in visit events.
                </p>
              </details>
              {manager ? (
                <details>
                  <summary>Manage visit collection</summary>
                  <Form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      setSaving(true);
                      setStatus(null);
                      try {
                        await api("analytics/settings", {
                          enabled: f.get("enabled") === "on",
                          version: report.settings.version,
                          reason: f.get("reason"),
                        });
                        setStatus({
                          text: "Visit collection settings saved.",
                          tone: "success",
                        });
                        void read.revalidate();
                      } catch (e) {
                        setStatus({
                          text: (e as Error).message,
                          tone: "error",
                        });
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    <fieldset disabled={saving}>
                      <FormLabel className="check">
                        <Input
                          key={String(report.settings.enabled)}
                          name="enabled"
                          type="checkbox"
                          defaultChecked={report.settings.enabled}
                        />
                        Collect storefront activity
                      </FormLabel>
                      <FormLabel>
                        Reason for this change
                        <Input name="reason" required maxLength={1000} />
                      </FormLabel>
                      <Button type="submit" variant="outline">
                        {saving ? "Saving…" : "Save collection settings"}
                      </Button>
                    </fieldset>
                    <StatusMessage tone={status?.tone}>
                      {status?.text}
                    </StatusMessage>
                  </Form>
                </details>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
