import brand from "@/domain/brand.json";
import { ArrowUpRight } from "lucide-react";
import { describeTaxPolicy, type TaxPolicy } from "@/domain/tax";
import { StaffSortHeaderSkeleton } from "./staff-sort";
import { Button } from "./ui/button";
import { SkeletonDataTable, SkeletonText } from "./ui/loading";
import "./sales-report.css";

export const salesTotals = [
  "Orders in view",
  "Paid net sales · USD",
  "Net tax · USD",
  "Sales before tax · USD",
];

export function SalesReportTotals({ values }: { values?: string[] }) {
  return (
    <dl className="sales-report-totals">
      {salesTotals.map((label, i) => (
        <div key={label}>
          <dt>{values ? label : <SkeletonText>{label}</SkeletonText>}</dt>
          <dd>
            {values ? (
              values[i]
            ) : (
              <SkeletonText>{i === 0 ? "100" : "$100.00"}</SkeletonText>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const paymentColumns = [
  ["Payment method", "Bank payments"],
  ["Paid orders", "100"],
  ["Net sales · USD", "$100.00"],
] as const;

const salesNote =
  "Net sales include tax and delivery, less recorded refunds; sales before tax leave out net tax. Refunds and refund tax follow the original order allocation and order date. Each order keeps the tax it was sold with.";

export function SalesReportNote({
  taxPolicy,
  loading = false,
}: {
  taxPolicy?: Pick<TaxPolicy, "mode" | "rateBps">;
  loading?: boolean;
}) {
  const note =
    salesNote +
    (taxPolicy
      ? ` New orders: ${describeTaxPolicy(taxPolicy)} (Settings → Tax).`
      : "");
  return (
    <p className="sales-report-note">
      {loading ? <SkeletonText>{note}</SkeletonText> : note}
    </p>
  );
}

export function SalesReportSkeleton({
  taxPolicy,
}: {
  taxPolicy?: Pick<TaxPolicy, "mode" | "rateBps">;
}) {
  return (
    <div className="sales-report-summary">
      <div className="sales-report-heading">
        <div>
          <h2>
            <SkeletonText>Sales in view</SkeletonText>
          </h2>
          <p>
            <SkeletonText>
              The complete filtered set, across every order page.
            </SkeletonText>
          </p>
        </div>
        <Button variant="outline">
          <SkeletonText>Explore shop analytics</SkeletonText>
          <ArrowUpRight size={16} style={{ visibility: "hidden" }} />
        </Button>
      </div>
      <p className="sales-report-analytics-help">
        <SkeletonText>
          Analytics has sales trends, visits, customers and downloads, with its
          own date and sales filters.
        </SkeletonText>
      </p>
      <SalesReportTotals />
      <div className="sales-report-grid">
        <section className="sales-report-panel">
          <div className="sales-report-chart-heading">
            <div>
              <h3>
                <SkeletonText>How orders were paid</SkeletonText>
              </h3>
              <p>
                <SkeletonText>
                  Confirmed sales, including partial and full refunds.
                </SkeletonText>
              </p>
            </div>
            <div className="sales-report-chart-switch">
              <Button variant="ghost">
                <SkeletonText>Net sales</SkeletonText>
              </Button>
              <Button variant="ghost">
                <SkeletonText>Paid orders</SkeletonText>
              </Button>
            </div>
          </div>
          <div className="sales-report-payment-chart ui-skeleton" />
          <SkeletonDataTable
            rowHeading
            label="Exact payment method totals"
            columns={paymentColumns}
            renderHeader={(heading) => (
              <StaffSortHeaderSkeleton key={heading} label={heading} />
            )}
          />
        </section>
        <section className="sales-report-panel sales-report-cash">
          <h3>
            <SkeletonText>Cash retained</SkeletonText>
          </h3>
          <p>
            <SkeletonText>
              Net physical cash for these orders, in each currency.
            </SkeletonText>
          </p>
          <dl>
            <div>
              <dt>
                <SkeletonText>US dollars</SkeletonText>
              </dt>
              <dd>
                <SkeletonText>$100.00</SkeletonText>
              </dd>
            </div>
            <div>
              <dt>
                <SkeletonText>
                  {brand.operations.alternateCashLabel}
                </SkeletonText>
              </dt>
              <dd>
                <SkeletonText>100,000 ៛</SkeletonText>
              </dd>
            </div>
          </dl>
          <p>
            <SkeletonText>
              Includes actual tender, change and cash refund payouts. Excludes
              drawer opening balances and paid-in/out.
            </SkeletonText>
          </p>
          <p>
            <SkeletonText>
              Net sales use the original USD valuation. KHR tender is kept
              separate.
            </SkeletonText>
          </p>
        </section>
      </div>
      <SalesReportNote loading taxPolicy={taxPolicy} />
    </div>
  );
}
