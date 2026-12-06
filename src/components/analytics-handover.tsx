"use client";
import { useStaffListSort } from "./staff-sort";
import { useState } from "react";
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
import {
  handoverKinds,
  handoverNames,
  type AnalyticsHandover,
  type HandoverKind,
  type HandoverMonth,
} from "@/domain/analytics";
import { formatMoney } from "@/domain/money";
import { Button } from "./ui/button";
import { TableRegion } from "./ui/table-region";
import { monthLabel } from "./analytics-monthly";

const colors: Record<HandoverKind, string> = {
  delivery: "#215c38",
  pickup: "#cf4c28",
  pos: "#876c32",
  unrecorded: "#60636a",
};
const count = (n: number) => n.toLocaleString("en-US");

export function HandoverAnalytics({
  rows,
  months,
}: {
  rows: AnalyticsHandover[];
  months: HandoverMonth[];
}) {
  const [metric, setMetric] = useState<"orders" | "bookSales">("orders");
  const showUnknown = rows.some((r) => r.kind === "unrecorded" && r.orders > 0);
  const kinds = handoverKinds.filter((k) => k !== "unrecorded" || showUnknown);
  const chartRows = rows
    .filter((r) => kinds.includes(r.kind))
    .map((r) => ({ ...r, name: handoverNames[r.kind] }));
  const sorting = useStaffListSort(
    "delivery and pickup comparison",
    chartRows,
    [
      { key: "name", label: "Handover", value: (r) => r.name },
      {
        key: "orders",
        label: "Paid orders",
        type: "number",
        value: (r) => r.orders,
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
        key: "shipping",
        label: "Delivery charged · USD",
        type: "number",
        value: (r) => r.shipping,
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
    ],
    "name:asc",
  );
  return (
    <section
      className="analytics-handover"
      aria-labelledby="analytics-handover-title"
    >
      <div className="analytics-panel-head">
        <div>
          <h3 id="analytics-handover-title">Delivery vs pickup</h3>
          <p>
            Paid orders by requested handover, including those still awaiting
            fulfillment.
          </p>
        </div>
      </div>
      <div className="analytics-detail-grid">
        <section className="analytics-panel">
          <div className="analytics-panel-head">
            <div>
              <h3>How customers receive books</h3>
              <p>Compare order volume or book-only sales before refunds.</p>
            </div>
          </div>
          <div
            className="analytics-chart-tabs"
            role="group"
            aria-label="Handover chart measure"
          >
            <Button
              variant="ghost"
              aria-pressed={metric === "orders"}
              onClick={() => setMetric("orders")}
            >
              Paid orders
            </Button>
            <Button
              variant="ghost"
              aria-pressed={metric === "bookSales"}
              onClick={() => setMetric("bookSales")}
            >
              Book sales · USD
            </Button>
          </div>
          {!rows.some((r) => r.orders) ? (
            <p className="analytics-footnote">
              No paid orders in this scope. Change the dates or handover filter
              to compare delivery and pickup.
            </p>
          ) : null}
          <div
            className="analytics-handover-chart"
            data-testid="handover-comparison-chart"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={chartRows}
                layout="vertical"
                margin={{ top: 12, right: 16, bottom: 8, left: 0 }}
                accessibilityLayer
                title={
                  metric === "orders"
                    ? "Paid orders by delivery, pickup and POS"
                    : "Book-only sales in USD by delivery, pickup and POS"
                }
              >
                <CartesianGrid horizontal={false} stroke="#e8ece9" />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                  tick={{ fontSize: 12, fill: "#60636a" }}
                  tickFormatter={(n: number) =>
                    metric === "orders" ? count(n) : formatMoney(n)
                  }
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={108}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: "#60636a" }}
                />
                <Tooltip
                  cursor={{ fill: "#edf4ef" }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as
                      (AnalyticsHandover & { name: string }) | undefined;
                    return active && row ? (
                      <div className="analytics-tooltip">
                        <strong>{row.name}</strong>
                        <p>
                          {count(row.orders)} paid orders · {count(row.units)}{" "}
                          books sold
                        </p>
                        <p>{formatMoney(row.bookSales)} book sales</p>
                        <p>{formatMoney(row.shipping)} delivery charged</p>
                      </div>
                    ) : null;
                  }}
                />
                <Bar
                  dataKey={metric}
                  maxBarSize={32}
                  isAnimationActive={false}
                  radius={[0, 4, 4, 0]}
                >
                  {chartRows.map((r) => (
                    <Cell key={r.kind} fill={colors[r.kind]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="analytics-panel">
          <div className="analytics-panel-head">
            <div>
              <h3>Handover mix by month</h3>
              <p>Paid order counts, using the same selected dates.</p>
            </div>
          </div>
          <div
            className="analytics-handover-chart"
            data-testid="handover-monthly-chart"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={months}
                margin={{ top: 12, right: 12, bottom: 8, left: 0 }}
                accessibilityLayer
                title="Monthly paid orders split by delivery, shop pickup and POS"
              >
                <CartesianGrid vertical={false} stroke="#e8ece9" />
                <XAxis
                  dataKey="month"
                  tickFormatter={monthLabel}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                  tick={{ fontSize: 12, fill: "#60636a" }}
                />
                <YAxis
                  allowDecimals={false}
                  width={48}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: "#60636a" }}
                />
                <Tooltip
                  cursor={{ fill: "#edf4ef" }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as
                      HandoverMonth | undefined;
                    return active && row ? (
                      <div className="analytics-tooltip">
                        <strong>{monthLabel(row.month)}</strong>
                        {kinds.map((k) => (
                          <p key={k}>
                            {handoverNames[k]}: {count(row[k])}
                          </p>
                        ))}
                        <p>
                          {row.from} – {row.to}
                        </p>
                      </div>
                    ) : null;
                  }}
                />
                {kinds.map((k) => (
                  <Bar
                    key={k}
                    dataKey={k}
                    name={handoverNames[k]}
                    stackId="orders"
                    fill={colors[k]}
                    maxBarSize={40}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="analytics-handover-legend">
            {kinds.map((k) => (
              <span key={k}>
                <i style={{ background: colors[k] }} />
                {handoverNames[k]}
              </span>
            ))}
          </div>
        </section>
      </div>

      <TableRegion label="Delivery and pickup comparison">
        <table>
          <thead>
            <tr>
              {sorting.header("name", "Handover")}
              {sorting.header("orders", "Paid orders")}
              {sorting.header("units", "Books sold")}
              {sorting.header("sales", "Book sales · USD")}
              {sorting.header("shipping", "Delivery charged · USD")}
              {sorting.header("refunded", "Order refunds · USD")}
              {sorting.header("net", "Net orders · USD")}
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((r) => (
              <tr key={r.kind}>
                <th scope="row">{r.name}</th>
                <td>{count(r.orders)}</td>
                <td>{count(r.units)}</td>
                <td>{formatMoney(r.bookSales)}</td>
                <td>{formatMoney(r.shipping)}</td>
                <td>{formatMoney(r.refunded)}</td>
                <td>{formatMoney(r.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
      <p className="analytics-footnote">
        Uses the loaded date, language, channel, history and handover filters.
        Delivery and pickup are the saved order method, not proof of completed
        handover. In-store POS means POS orders recorded as pickup. Missing
        methods appear as Not recorded, even when a fee exists. Book sales
        exclude delivery and precede order-level refunds; monthly order counts
        and refunds follow the original sale date. Choose Order handover above
        to drill into that group across the sales charts, tables and exports.
      </p>
    </section>
  );
}
