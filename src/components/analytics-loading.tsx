import brand from "@/domain/brand.json";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { changeBps, type AnalyticsReport } from "@/domain/analytics";
import { formatMoney } from "@/domain/money";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SkeletonText } from "./ui/loading";
import "./analytics.css";

function Change({ current, previous }: { current: number; previous: number }) {
  const bps = changeBps(current, previous),
    up = bps !== null && bps > 0;
  return (
    <span
      className={`analytics-change ${bps === null || bps === 0 ? "" : up ? "is-up" : "is-down"}`}
    >
      {bps === null ? (
        "No earlier activity"
      ) : bps === 0 ? (
        "No change"
      ) : (
        <>
          {up ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />}{" "}
          {(Math.abs(bps) / 100).toFixed(1)}%
        </>
      )}
      <span> vs previous period</span>
    </span>
  );
}
const metrics = [
  ["net", "Net sales", "Paid revenue less refunds, including tax"],
  ["visits", "Website visits", "Browser sessions"],
  ["customers", "Buying profiles", "Known customers with paid orders"],
  ["downloads", "Download clicks", "PDF and audio link engagement"],
] as const;

export function AnalyticsMetrics({ report }: { report?: AnalyticsReport }) {
  return (
    <div className="analytics-metrics">
      {metrics.map(([key, label, note]) => (
        <section key={key} className="analytics-metric">
          <h3>{report ? label : <SkeletonText>{label}</SkeletonText>}</h3>
          <strong>
            {report ? (
              key === "net" ? (
                formatMoney(report.current.net)
              ) : (
                report.current[key].toLocaleString("en-US")
              )
            ) : (
              <SkeletonText>{key === "net" ? "$1,000.00" : "100"}</SkeletonText>
            )}
          </strong>
          {report ? (
            <Change
              current={report.current[key]}
              previous={report.previous[key]}
            />
          ) : (
            <span className="analytics-change">
              <SkeletonText>No change vs previous period</SkeletonText>
            </span>
          )}
          <p>{report ? note : <SkeletonText>{note}</SkeletonText>}</p>
        </section>
      ))}
    </div>
  );
}

export function AnalyticsSkeleton() {
  return (
    <>
      <div className="analytics-context">
        <p>
          <SkeletonText>1 Oct – 31 Oct 2026</SkeletonText>
          <span className="analytics-loaded-scope">
            <SkeletonText>
              Both languages · Web & POS · Current shop
            </SkeletonText>
          </span>
          <span>
            <SkeletonText>{`· Compared with 1 Sep – 30 Sep · ${brand.site.copy.businessTime}`}</SkeletonText>
          </span>
        </p>
        <span className="analytics-collection">
          <SkeletonText>Collecting visits · 0 active in 5 min</SkeletonText>
        </span>
      </div>
      <div className="analytics-results">
        <AnalyticsMetrics />
        <div className="analytics-secondary">
          {[
            "100 paid orders",
            "$20 average net order",
            "100 books sold",
            "100 page views",
            "$10 refunds",
            "$20 net tax",
            "$100 net sales before tax",
          ].map((metric) => (
            <SkeletonText key={metric}>{metric}</SkeletonText>
          ))}
        </div>
        <section className="analytics-panel analytics-book-share">
          <div className="analytics-book-share-summary">
            <h3>
              <SkeletonText>Book Share</SkeletonText>
            </h3>
            <p className="analytics-book-share-total">
              <strong>
                <SkeletonText>100</SkeletonText>
              </strong>{" "}
              <SkeletonText>recorded copies distributed</SkeletonText>
            </p>
            <p>
              <SkeletonText>10 distributions</SkeletonText>
            </p>
          </div>
          <div className="analytics-book-share-trend">
            <div className="analytics-panel-head">
              <div>
                <h4>
                  <SkeletonText>Copies distributed by month</SkeletonText>
                </h4>
                <p>
                  <SkeletonText>
                    Shop Book Share in the selected dates.
                  </SkeletonText>
                </p>
              </div>
            </div>
            <div className="analytics-book-share-chart ui-skeleton" />
            <div className="analytics-book-share-chart-footer">
              <SkeletonText>View monthly copy data</SkeletonText>
            </div>
          </div>
        </section>
        <section className="analytics-panel">
          <div className="analytics-panel-head">
            <h3>
              <SkeletonText>Monthly sales</SkeletonText>
            </h3>
          </div>
          <div className="analytics-monthly-chart ui-skeleton" />
        </section>
      </div>
    </>
  );
}

export function AnalyticsSectionSkeleton() {
  return (
    <div className="analytics-dashboard">
      <div className="analytics-intro">
        <div>
          <h2>
            <SkeletonText>Shop analytics</SkeletonText>
          </h2>
          <p>
            <SkeletonText>
              Understand sales, customers and traffic across both shops.
            </SkeletonText>
          </p>
        </div>
        <div className="analytics-actions">
          <Button variant="outline">
            <SkeletonText>Refresh analytics</SkeletonText>
          </Button>
          <Button variant="outline">
            <SkeletonText>Export analytics</SkeletonText>
          </Button>
        </div>
      </div>
      <div className="analytics-filters">
        {[
          "Period",
          "From",
          "To",
          "Shop language",
          "Sales channel",
          "Order handover",
          "Sales history",
        ].map((label) => (
          <label key={label}>
            <SkeletonText>{label}</SkeletonText>
            <Input readOnly />
          </label>
        ))}
        <Button variant="secondary" className="py-2">
          <SkeletonText>Apply dates</SkeletonText>
        </Button>
      </div>
      <AnalyticsSkeleton />
    </div>
  );
}
