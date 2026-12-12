"use client";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download } from "lucide-react";
import { formatMoney } from "@/domain/money";
import { monthlyTotals, type AnalyticsMonth } from "@/domain/analytics";
import { Button } from "./ui/button";
import { TableRegion } from "./ui/table-region";

const count = (n: number) => n.toLocaleString("en-US");
export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(month + "T12:00:00Z"));

function MonthChart({
  rows,
  metric,
}: {
  rows: AnalyticsMonth[];
  metric: "units" | "bookSales";
}) {
  const money = metric === "bookSales";
  return (
    <div
      className="analytics-monthly-chart"
      data-testid={`monthly-${metric}-chart`}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart
          data={rows}
          margin={{ top: 12, right: 12, bottom: 8, left: 0 }}
          accessibilityLayer
          title={
            money
              ? "Monthly book sales in USD, excluding delivery, before refunds"
              : "Monthly books sold on paid orders"
          }
        >
          <CartesianGrid vertical={false} stroke="#e8ece9" />
          <XAxis
            dataKey="month"
            tickFormatter={(v: string) => monthLabel(v)}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
            tickMargin={10}
            tick={{ fontSize: 12, fill: "#60636a" }}
          />
          <YAxis
            width={money ? 78 : 48}
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "#60636a" }}
            tickFormatter={(v: number) => (money ? formatMoney(v) : count(v))}
          />
          <Tooltip
            cursor={{ fill: "#edf4ef" }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as AnalyticsMonth | undefined;
              return active && row ? (
                <div className="analytics-tooltip">
                  <strong>{monthLabel(row.month)}</strong>
                  <p>
                    {money
                      ? formatMoney(row.bookSales)
                      : `${count(row.units)} books sold`}
                  </p>
                  <p>
                    {row.from} – {row.to}
                  </p>
                </div>
              ) : null;
            }}
          />
          <Bar
            dataKey={metric}
            fill={money ? "#cf4c28" : "#215c38"}
            maxBarSize={40}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MonthlySales({
  rows,
  onTwelveMonths,
  onExport,
  exportDisabled,
}: {
  rows: AnalyticsMonth[];
  onTwelveMonths: () => void;
  onExport: () => void;
  exportDisabled: boolean;
}) {
  const totals = monthlyTotals(rows);
  const sorting = useStaffListSort(
    "monthly sales",
    rows,
    [
      {
        key: "month",
        label: "Month",
        type: "date",
        value: (r) => sortDate(r.month + "-01"),
      },
      {
        key: "units",
        label: "Books sold",
        type: "number",
        value: (r) => r.units,
      },
      {
        key: "sales",
        label: "Book sales",
        type: "number",
        value: (r) => r.bookSales,
      },
      {
        key: "orders",
        label: "Paid orders",
        type: "number",
        value: (r) => r.orders,
      },
      {
        key: "returned",
        label: "Returned units",
        type: "number",
        value: (r) => r.returned,
      },
      {
        key: "shipping",
        label: "Delivery · USD",
        type: "number",
        value: (r) => r.shipping,
      },
      {
        key: "gross",
        label: "Gross orders · USD",
        type: "number",
        value: (r) => r.gross,
      },
      {
        key: "refunded",
        label: "Order refunds · USD",
        type: "number",
        value: (r) => r.refunded,
      },
      {
        key: "net",
        label: "Net orders · USD",
        type: "number",
        value: (r) => r.net,
      },
      {
        key: "tax",
        label: "Net tax · USD",
        type: "number",
        value: (r) => r.tax,
      },
    ],
    "month:asc",
  );
  return (
    <section
      className="analytics-monthly"
      aria-labelledby="analytics-monthly-title"
    >
      <div className="analytics-panel-head analytics-monthly-heading">
        <div>
          <h3 id="analytics-monthly-title">Sales by month</h3>
          <p>
            Copy counts and sales from shop orders, including free confirmed
            orders. Delivery is excluded from book sales.
          </p>
        </div>
        <div className="analytics-actions">
          <Button variant="outline" onClick={onTwelveMonths}>
            View last 12 months
          </Button>
          <Button
            variant="outline"
            onClick={onExport}
            disabled={exportDisabled}
          >
            <Download size={16} />
            Export monthly sales
          </Button>
        </div>
      </div>
      <div className="analytics-detail-grid">
        <section className="analytics-panel">
          <div className="analytics-panel-head">
            <div>
              <h3>Books sold per month</h3>
              <p>Paid line quantities · returns are listed separately.</p>
            </div>
          </div>
          <MonthChart rows={rows} metric="units" />
        </section>
        <section className="analytics-panel">
          <div className="analytics-panel-head">
            <div>
              <h3>Book sales per month · USD</h3>
              <p>
                After discounts, including book tax (whether it was in the price
                or added on top), before refunds.
              </p>
            </div>
          </div>
          <MonthChart rows={rows} metric="bookSales" />
        </section>
      </div>
      {!totals.orders ? (
        <p className="analytics-footnote">
          No paid orders in this range. Empty months stay visible at zero; try a
          longer period or include imported history.
        </p>
      ) : null}
      <details className="analytics-monthly-data">
        <summary>Explore the monthly data</summary>

        <TableRegion label="Monthly sales">
          <table>
            <thead>
              <tr>
                {sorting.header("month", "Month / selected days")}
                {sorting.header("units", "Books sold")}
                {sorting.header("returned", "Returned units")}
                {sorting.header("sales", "Book sales · USD")}
                {sorting.header("shipping", "Delivery · USD")}
                {sorting.header("gross", "Gross orders · USD")}
                {sorting.header("refunded", "Order refunds · USD")}
                {sorting.header("net", "Net orders · USD")}
                {sorting.header("tax", "Net tax · USD")}
                {sorting.header("orders", "Paid orders")}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((r) => (
                <tr key={r.month}>
                  <th scope="row">
                    {monthLabel(r.month)}
                    <small>
                      {r.from} – {r.to}
                    </small>
                  </th>
                  <td>{count(r.units)}</td>
                  <td>{count(r.returned)}</td>
                  <td>{formatMoney(r.bookSales)}</td>
                  <td>{formatMoney(r.shipping)}</td>
                  <td>{formatMoney(r.gross)}</td>
                  <td>{formatMoney(r.refunded)}</td>
                  <td>{formatMoney(r.net)}</td>
                  <td>{formatMoney(r.tax)}</td>
                  <td>{count(r.orders)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Selected period total</th>
                <td>{count(totals.units)}</td>
                <td>{count(totals.returned)}</td>
                <td>{formatMoney(totals.bookSales)}</td>
                <td>{formatMoney(totals.shipping)}</td>
                <td>{formatMoney(totals.gross)}</td>
                <td>{formatMoney(totals.refunded)}</td>
                <td>{formatMoney(totals.net)}</td>
                <td>{formatMoney(totals.tax)}</td>
                <td>{count(totals.orders)}</td>
              </tr>
            </tfoot>
          </table>
        </TableRegion>
      </details>
      <p className="analytics-footnote">
        Uses the selected dates, language, sales channel and history scope
        above. Edge months contain only the selected days. Book sales include
        tax after discounts and before refunds; free paid books count as units.
        Order refunds can include delivery, so they are shown against gross/net
        order receipts instead of being allocated to books. Refunds and recorded
        returns follow the original order month; returned units do not
        automatically reduce units sold.
      </p>
    </section>
  );
}
