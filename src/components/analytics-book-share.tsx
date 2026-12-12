import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type DotProps,
} from "recharts";
import type {
  AnalyticsBookActivity,
  AnalyticsCopyMonth,
  AnalyticsFilters,
} from "@/domain/analytics";
import { formatMoney } from "@/domain/money";
import { monthLabel } from "./analytics-monthly";

const count = (n: number) => n.toLocaleString("en-US");

function IncompleteCountMarker({ cx, cy }: DotProps) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return (
    <circle cx={cx} cy={cy} r={4} className="analytics-book-share-incomplete" />
  );
}

export function BookShareAnalytics({
  activity,
  months,
  filters,
}: {
  activity: AnalyticsBookActivity;
  months: AnalyticsCopyMonth[];
  filters: AnalyticsFilters;
}) {
  const {
    copies,
    records,
    recordsWithUnknownCopies,
    recordsWithUnknownValue,
    values,
  } = activity;
  const includingHistory = filters.history === "include";
  const includesShop =
    filters.locale === "all" &&
    filters.channel === "all" &&
    filters.handover === "all";
  const inScope = includesShop || includingHistory;
  const rows = months.map((month) => ({
    ...month,
    incompleteCount: month.unknownBookShareCopies
      ? month.bookShareCopies
      : null,
  }));

  return (
    <section
      className="analytics-panel analytics-book-share"
      aria-labelledby="analytics-book-share-title"
    >
      <div className="analytics-book-share-summary">
        <h3 id="analytics-book-share-title">Book Share</h3>
        {inScope && (
          <>
            <p className="analytics-book-share-total">
              <strong>
                {recordsWithUnknownCopies && !copies
                  ? "Unknown"
                  : count(copies)}
              </strong>{" "}
              {recordsWithUnknownCopies && !copies
                ? "copies distributed"
                : "recorded copies distributed"}
            </p>
            <p>
              {count(records)}{" "}
              {records === 1 ? "distribution" : "distributions"}
            </p>
          </>
        )}
        {records > 0 && (
          <p>
            Recorded distribution value{" "}
            {values.length
              ? values
                  .map(({ amount, currency }) => formatMoney(amount, currency))
                  .join(" · ")
              : "unknown"}
            {values.length > 0 && recordsWithUnknownValue > 0
              ? " (incomplete)"
              : ""}
          </p>
        )}
        {recordsWithUnknownCopies > 0 && (
          <p>
            Missing quantities in {count(recordsWithUnknownCopies)}{" "}
            {recordsWithUnknownCopies === 1 ? "distribution" : "distributions"}.
          </p>
        )}
      </div>
      <div className="analytics-book-share-trend">
        <div className="analytics-panel-head">
          <div>
            <h4>Copies distributed by month</h4>
            <p>
              {includesShop
                ? includingHistory
                  ? "Shop Book Share and eligible imported history."
                  : "Shop Book Share in the selected dates."
                : includingHistory
                  ? "Eligible imported history for the selected filters."
                  : "Shop Book Share is outside the selected filters."}
            </p>
          </div>
        </div>
        {!includesShop && (
          <p className="analytics-footnote">
            Select all languages, sales channels and handovers to include shop
            Book Share.
          </p>
        )}
        {!records && inScope && (
          <p className="analytics-footnote">
            No Book Share distributions in this scope.
          </p>
        )}
        {inScope && (
          <div
            className="analytics-book-share-chart"
            data-testid="book-share-monthly-chart"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart
                data={rows}
                margin={{ top: 12, right: 12, bottom: 8, left: 0 }}
                accessibilityLayer
                title="Monthly Book Share copies distributed"
              >
                <CartesianGrid vertical={false} stroke="#e8ece9" />
                <XAxis
                  dataKey="month"
                  tickFormatter={monthLabel}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                  tickMargin={10}
                  tick={{ fontSize: 12, fill: "var(--analytics-muted)" }}
                />
                <YAxis
                  width={54}
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: "var(--analytics-muted)" }}
                  tickFormatter={count}
                />
                <Tooltip
                  cursor={{ fill: "#edf4ef" }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as
                      AnalyticsCopyMonth | undefined;
                    return active && row ? (
                      <div className="analytics-tooltip">
                        <strong>{monthLabel(row.month)}</strong>
                        {row.unknownBookShareCopies && !row.bookShareCopies ? (
                          <p>Copy count unknown</p>
                        ) : (
                          <p>{count(row.bookShareCopies)} recorded copies</p>
                        )}
                        {row.unknownBookShareCopies &&
                          row.bookShareCopies > 0 && (
                            <p>Some quantities are missing</p>
                          )}
                        <p>
                          {row.from} – {row.to}
                        </p>
                      </div>
                    ) : null;
                  }}
                />
                <Bar
                  dataKey="bookShareCopies"
                  fill="var(--analytics-ink)"
                  maxBarSize={40}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="incompleteCount"
                  stroke="none"
                  dot={<IncompleteCountMarker />}
                  activeDot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="analytics-book-share-chart-footer">
          {recordsWithUnknownCopies > 0 && (
            <span>
              <i aria-hidden="true" /> Missing or incomplete count
            </span>
          )}
          <a href="#analytics-monthly-copy-data">View monthly copy data</a>
        </div>
      </div>
    </section>
  );
}
