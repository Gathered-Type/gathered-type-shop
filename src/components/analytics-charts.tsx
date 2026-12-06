"use client";
import { useId } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "@/domain/money";
import type { AnalyticsReport } from "@/domain/analytics";

export type ChartMetric = "net" | "visits" | "orders" | "downloads";
const ink = "#215c38",
  comparisonInk = "#9a7e41",
  muted = "#60636a",
  grid = "#e8ece9";
const count = (value: number) => value.toLocaleString("en-US");
export const shortDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
export function TrendChart({
  report,
  metric,
}: {
  report: AnalyticsReport;
  metric: ChartMetric;
}) {
  const gradient = useId().replaceAll(":", "");
  const rows = report.series.map((r, i) => ({
    ...r,
    value: r[metric],
    previous: report.comparisonSeries[i]?.[metric] || 0,
    previousDay: report.comparisonSeries[i]?.day,
  }));
  const money = metric === "net";
  const preciseMoneyAxis =
    money && Math.max(...rows.flatMap((r) => [r.value, r.previous])) < 1000;
  const format = (v: number) => (money ? formatMoney(v) : count(v));
  return (
    <div className="analytics-trend-chart" data-testid="analytics-trend-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart
          data={rows}
          margin={{ top: 16, right: 12, bottom: 8, left: 0 }}
          accessibilityLayer
          title={`${metric === "net" ? "Net sales in USD" : metric} by business day, compared with the previous period`}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ink} stopOpacity={0.17} />
              <stop offset="100%" stopColor={ink} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={grid} />
          <XAxis
            dataKey="day"
            tickFormatter={shortDay}
            tickLine={false}
            axisLine={false}
            minTickGap={36}
            tickMargin={12}
            tick={{ fill: muted, fontSize: 13 }}
          />
          <YAxis
            width={64}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
            tick={{ fill: muted, fontSize: 13 }}
            tickFormatter={(v: number) =>
              money
                ? preciseMoneyAxis
                  ? formatMoney(v)
                  : `$${(v / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`
                : v.toLocaleString("en-US")
            }
          />
          <Tooltip
            cursor={{ stroke: "#94a69a", strokeDasharray: "4 4" }}
            content={({ active, payload }: any) => {
              const row = payload?.[0]?.payload;
              return active && row ? (
                <div className="analytics-tooltip">
                  <strong>{shortDay(row.day)}</strong>
                  <p>
                    <i className="chart-dot" />
                    {format(row.value)} <span>selected period</span>
                  </p>
                  <p>
                    <i className="chart-dot is-comparison" />
                    {format(row.previous)}{" "}
                    <span>
                      {row.previousDay
                        ? shortDay(row.previousDay)
                        : "previous period"}
                    </span>
                  </p>
                </div>
              ) : null;
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            name="Selected period"
            stroke={ink}
            strokeWidth={2.5}
            fill={`url(#${gradient})`}
            isAnimationActive={false}
            activeDot={{ r: 5, strokeWidth: 3, stroke: "#fff" }}
          />
          <Line
            type="monotone"
            dataKey="previous"
            name="Previous period"
            stroke={comparisonInk}
            strokeWidth={1.8}
            strokeDasharray="5 5"
            dot={false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
export function BuyersChart({ report }: { report: AnalyticsReport }) {
  const rows = [
    { name: "First-time buyers", value: report.current.newCustomers },
    { name: "Returning buyers", value: report.current.returningCustomers },
  ];
  if (!report.current.customers)
    return (
      <div className="analytics-chart-empty">
        <strong>No buying profiles yet</strong>
        <p>
          Paid orders linked to customer profiles will show the balance of new
          and returning buyers here.
        </p>
      </div>
    );
  return (
    <div
      className="analytics-buyers-chart"
      data-testid="analytics-buyers-chart"
    >
      <ResponsiveContainer width="100%" height={220} minWidth={0}>
        <PieChart
          accessibilityLayer
          title="First-time and returning buying profiles"
        >
          <Pie
            data={rows}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={69}
            outerRadius={91}
            paddingAngle={
              report.current.newCustomers && report.current.returningCustomers
                ? 4
                : 0
            }
            stroke="none"
            isAnimationActive={false}
          >
            <Cell fill={ink} />
            <Cell fill="#cf4c28" />
          </Pie>
          <Tooltip
            content={({ active, payload }: any) =>
              active && payload?.length ? (
                <div className="analytics-tooltip">
                  <strong>{payload[0].name}</strong>
                  <p>{count(payload[0].value)} buying profiles</p>
                </div>
              ) : null
            }
          />
        </PieChart>
      </ResponsiveContainer>
      <div className="analytics-donut-total" aria-hidden="true">
        <strong>{count(report.current.customers)}</strong>
        <span>buying profiles</span>
      </div>
    </div>
  );
}
export function SourcesChart({ rows }: { rows: AnalyticsReport["sources"] }) {
  const labels: Record<string, string> = {
    direct: "Direct",
    search: "Search",
    social: "Social",
    referral: "Other referrals",
    internal: "Shop links",
  };
  if (!rows.length)
    return (
      <div className="analytics-chart-empty">
        <strong>Your next visitors start this story</strong>
        <p>
          Direct, search, social and referral visits appear here as readers
          browse the storefronts.
        </p>
      </div>
    );
  return (
    <div
      className="analytics-sources-chart"
      data-testid="analytics-sources-chart"
    >
      <ResponsiveContainer width="100%" height={240} minWidth={0}>
        <BarChart
          data={rows.map((r) => ({ ...r, label: labels[r.name] || r.name }))}
          layout="vertical"
          margin={{ left: 0, right: 22, top: 8, bottom: 0 }}
          accessibilityLayer
          title="Anonymous visits by traffic source"
        >
          <CartesianGrid horizontal={false} stroke={grid} />
          <XAxis
            type="number"
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 13, fill: muted }}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={112}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 13, fill: muted }}
          />
          <Tooltip
            cursor={{ fill: "#f0f4f1" }}
            content={({ active, payload }: any) =>
              active && payload?.length ? (
                <div className="analytics-tooltip">
                  <strong>{payload[0].payload.label}</strong>
                  <p>{count(payload[0].value)} visits</p>
                </div>
              ) : null
            }
          />
          <Bar
            dataKey="count"
            name="Visits"
            fill={ink}
            radius={[0, 4, 4, 0]}
            maxBarSize={23}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
