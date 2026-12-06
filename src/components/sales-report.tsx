"use client";
import brand from "@/domain/brand.json";
import { useStaffListSort } from "./staff-sort";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRight } from "lucide-react";
import { formatMoney } from "@/domain/money";
import { type TaxPolicy } from "@/domain/tax";
import { Button } from "./ui/button";
import { TableRegion } from "./ui/table-region";
import { EmptyState } from "./ui/empty-state";
import { SalesReportNote, SalesReportTotals } from "./sales-report-loading";

type PaymentTotal = {
  method: string;
  label?: string;
  count: number;
  net: number;
};
const paymentNames: Record<string, string> = {
  payway: "Bank payments",
  person: "Cash payments",
  cash: "Cash payments",
  free: "Free orders",
};
const colors: Record<string, string> = {
  payway: "#215c38",
  person: "#cf4c28",
  cash: "#cf4c28",
  free: "#876c32",
};
const number = (n: number) => n.toLocaleString("en-US");

export default function SalesReport({
  count,
  net,
  tax,
  taxPolicy,
  tenders,
  payments,
  metric,
  setMetric,
}: {
  count: number;
  net: number;
  tax: number;
  taxPolicy?: Pick<TaxPolicy, "mode" | "rateBps">;
  tenders: { USD: number; KHR: number };
  payments: PaymentTotal[];
  metric: "net" | "count";
  setMetric: (metric: "net" | "count") => void;
}) {
  const rows = payments.map((p) => ({
    ...p,
    name: p.label || paymentNames[p.method] || p.method,
  }));
  const sorting = useStaffListSort(
    "payment method totals",
    rows,
    [
      { key: "name", label: "Payment method", value: (r) => r.name },
      {
        key: "count",
        label: "Paid orders",
        type: "number",
        value: (r) => r.count,
      },
      { key: "net", label: "Net sales", type: "number", value: (r) => r.net },
    ],
    "name:asc",
  );
  return (
    <div className="sales-report-summary">
      <div className="sales-report-heading">
        <div>
          <h2>Sales in view</h2>
          <p>The complete filtered set, across every order page.</p>
        </div>
        <Button asChild variant="outline">
          <a href="/staff/analytics">
            Explore shop analytics <ArrowUpRight size={16} />
          </a>
        </Button>
      </div>
      <p className="sales-report-analytics-help">
        Analytics has sales trends, visits, customers and downloads, with its
        own date and sales filters.
      </p>
      <SalesReportTotals
        values={[
          number(count),
          formatMoney(net),
          formatMoney(tax),
          formatMoney(net - tax),
        ]}
      />
      <div className="sales-report-grid">
        <section
          className="sales-report-panel"
          aria-labelledby="sales-payments-title"
        >
          <div className="sales-report-chart-heading">
            <div>
              <h3 id="sales-payments-title">How orders were paid</h3>
              <p>Confirmed sales, including partial and full refunds.</p>
            </div>
            <div
              className="sales-report-chart-switch"
              role="group"
              aria-label="Payment chart measure"
            >
              <Button
                variant="ghost"
                aria-pressed={metric === "net"}
                onClick={() => setMetric("net")}
              >
                Net sales
              </Button>
              <Button
                variant="ghost"
                aria-pressed={metric === "count"}
                onClick={() => setMetric("count")}
              >
                Paid orders
              </Button>
            </div>
          </div>
          {rows.length ? (
            <>
              {metric === "net" && rows.every((r) => r.net === 0) ? (
                <p className="sales-report-zero">
                  Paid orders have no remaining net sales. Choose Paid orders to
                  compare counts.
                </p>
              ) : (
                <div
                  className="sales-report-payment-chart"
                  data-testid="sales-payment-chart"
                >
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart
                      data={rows}
                      layout="vertical"
                      margin={{ top: 12, right: 24, bottom: 8, left: 0 }}
                      accessibilityLayer
                      title={
                        metric === "net"
                          ? "Net sales in USD by payment method"
                          : "Paid orders by payment method"
                      }
                    >
                      <CartesianGrid horizontal={false} stroke="#e3e8e4" />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: "#60636a", fontSize: 12 }}
                        minTickGap={24}
                        tickFormatter={(value: number) =>
                          metric === "net" ? formatMoney(value) : number(value)
                        }
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={104}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: "#202124", fontSize: 12 }}
                      />
                      <Tooltip
                        cursor={{ fill: "#edf4ef" }}
                        content={({ active, payload }) => {
                          const row = payload?.[0]?.payload as
                            (PaymentTotal & { name: string }) | undefined;
                          return active && row ? (
                            <div className="sales-report-tooltip">
                              <strong>{row.name}</strong>
                              <p>{formatMoney(row.net)} after refunds</p>
                              <p>{number(row.count)} paid orders</p>
                            </div>
                          ) : null;
                        }}
                      />
                      <Bar
                        dataKey={metric}
                        maxBarSize={32}
                        radius={[0, 4, 4, 0]}
                        isAnimationActive={false}
                      >
                        {rows.map((r) => (
                          <Cell
                            key={r.method}
                            fill={colors[r.method] || "#215c38"}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              <TableRegion label="Exact payment method totals">
                <table>
                  <thead>
                    <tr>
                      {sorting.header("name", "Payment method")}
                      {sorting.header("count", "Paid orders")}
                      {sorting.header("net", "Net sales · USD")}
                    </tr>
                  </thead>
                  <tbody>
                    {sorting.rows.map((r) => (
                      <tr key={r.method}>
                        <th scope="row">
                          <i
                            style={{
                              background: colors[r.method] || "#215c38",
                            }}
                            aria-hidden="true"
                          />
                          {r.name}
                        </th>
                        <td>{number(r.count)}</td>
                        <td>{formatMoney(r.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            </>
          ) : (
            <EmptyState
              title="No paid sales in this view"
              description="Try All dates or change the filters to include confirmed or refunded orders."
            />
          )}
        </section>
        <section
          className="sales-report-panel sales-report-cash"
          aria-labelledby="sales-cash-title"
        >
          <h3 id="sales-cash-title">Cash retained</h3>
          <p>Net physical cash for these orders, in each currency.</p>
          <dl>
            <div>
              <dt>US dollars</dt>
              <dd>{formatMoney(tenders.USD)}</dd>
            </div>
            <div>
              <dt>{brand.operations.alternateCashLabel}</dt>
              <dd>{formatMoney(tenders.KHR, "KHR")}</dd>
            </div>
          </dl>
          <p>
            Includes actual tender, change and cash refund payouts. Excludes
            drawer opening balances and paid-in/out.
          </p>
          <p>
            Net sales use the original USD valuation. KHR tender is kept
            separate.
          </p>
        </section>
      </div>
      <SalesReportNote taxPolicy={taxPolicy} />
    </div>
  );
}
