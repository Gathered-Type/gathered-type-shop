import brand from "@/domain/brand.json";
import { ArrowLeft } from "lucide-react";
import { formatMoney } from "@/domain/money";
import type { ResellerOverview } from "@/domain/resellers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { RequiredKey } from "./ui/form";
import { Textarea } from "./ui/textarea";
import { WizardSteps } from "./wizard-steps";
import "./resellers.css";
import "./book-share.css";
import "./support-reports.css";
import { Skeleton, SkeletonText, SkeletonDataTable } from "./ui/loading";

const resellerMetricLabels = [
  ["held", "Copies at resellers", "100"],
  ["amountToCollect", "Amount to collect", "$100.00"],
  ["deliveriesAwaitingSignature", "Awaiting signature", "10"],
  ["reportsDue", "Sales reports due", "10"],
] as const;

export const resellerColumns = [
  ["Reseller", "Book shop"],
  ["Held", "100"],
  ["Retail value", "$100.00"],
  ["Balance", "$100.00 due"],
  ["Last delivery", "1 Nov 2026"],
  ["Last report", "1 Nov 2026"],
  ["Status", "Active"],
] as const;

export function ResellerMetrics({
  totals,
}: {
  totals?: ResellerOverview["totals"];
}) {
  return (
    <dl className="resellers-metrics" aria-label="Consignment totals">
      {resellerMetricLabels.map(([key, label, example]) => (
        <div className="staff-card" key={key}>
          <dt>{totals ? label : <SkeletonText>{label}</SkeletonText>}</dt>
          <dd>
            {totals ? (
              key === "amountToCollect" ? (
                formatMoney(totals[key])
              ) : (
                totals[key]
              )
            ) : (
              <SkeletonText>{example}</SkeletonText>
            )}
          </dd>
          {key === "held" ? (
            <small>
              {totals ? (
                `${formatMoney(totals.retailValue)} retail value`
              ) : (
                <SkeletonText>$100.00 retail value</SkeletonText>
              )}
            </small>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

export function ResellersSkeleton({
  actions = false,
  filters = true,
}: {
  actions?: boolean;
  filters?: boolean;
}) {
  return (
    <div className="resellers ui-skeleton-form">
      {actions ? (
        <div className="resellers-actions">
          <Skeleton kind="button" width={126} />
          <Skeleton kind="button" width={120} />
          <Skeleton kind="button" width={100} />
        </div>
      ) : null}
      {filters ? (
        <div className="resellers-list-filters">
          <label>
            <SkeletonText>Search resellers</SkeletonText>
            <Input type="search" readOnly />
          </label>
          <label className="resellers-check">
            <span className="ui-skeleton" data-kind="checkbox" />
            <SkeletonText>Show archived</SkeletonText>
          </label>
        </div>
      ) : null}
      <ResellerMetrics />
      <section className="staff-card resellers-panel">
        <h2>
          <SkeletonText>Needs attention</SkeletonText>
        </h2>
        <p>
          <SkeletonText>No outstanding work.</SkeletonText>
        </p>
      </section>
      <section className="staff-card resellers-panel">
        <h2>
          <SkeletonText>All resellers</SkeletonText>
        </h2>
        <SkeletonDataTable
          label="Resellers"
          columns={resellerColumns}
          rows={1}
        />
      </section>
    </div>
  );
}

export const bookShareDescription =
  "For conferences, ministries and other recipients. Always free. Record only books being handed over; stock is reduced when you save.";

export function BookShareEntrySkeleton() {
  return (
    <div className="book-share">
      <div className="book-share-tabs">
        <Button>
          <SkeletonText>New giveaway</SkeletonText>
        </Button>
        <Button variant="outline">
          <SkeletonText>Book Share report</SkeletonText>
        </Button>
      </div>
      <div className="book-share-entry">
        <div className="ui-skeleton-required">
          <RequiredKey />
        </div>
        <header>
          <h2>
            <SkeletonText>Give books through Book Share</SkeletonText>
          </h2>
          <p>
            <SkeletonText>{bookShareDescription}</SkeletonText>
          </p>
          <strong>
            <SkeletonText>Fund: Book Share · Payment due: $0.00</SkeletonText>
          </strong>
        </header>
        <fieldset>
          <div className="book-share-fields">
            {[
              "Recipient ministry / organization",
              `Date given${brand.site.copy.businessCity ? ` · ${brand.site.copy.businessCity}` : ""}`,
              "Conference / reference",
            ].map((label) => (
              <label key={label}>
                <SkeletonText>{label}</SkeletonText>
                <Input readOnly />
              </label>
            ))}
          </div>
          <label>
            <SkeletonText>Find or scan a book</SkeletonText>
            <Input readOnly />
          </label>
          <p className="muted">
            <SkeletonText>
              Only active physical books with tracked stock are available. Add
              bundle books individually. Select a result or scan a barcode and
              press Enter.
            </SkeletonText>
          </p>
          <h3>
            <SkeletonText>Books to give</SkeletonText>
          </h3>
          <p>
            <SkeletonText>
              No books added yet. Search or scan above.
            </SkeletonText>
          </p>
          <label>
            <SkeletonText>Staff notes</SkeletonText>
            <Textarea rows={2} readOnly />
          </label>
        </fieldset>
        <div className="book-share-save">
          <strong>
            <SkeletonText>0 books · Free</SkeletonText>
          </strong>
          <Button>
            <SkeletonText>Record free giveaway</SkeletonText>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SupportReportSkeleton() {
  return (
    <section className="support-reports">
      <h2>
        <SkeletonText>Sponsorship &amp; discounts</SkeletonText>
      </h2>
      <p>
        <SkeletonText>{`Monthly finance records for reviewed sponsorship, coupons, POS discounts and Book Share. Month boundaries use ${brand.site.copy.businessTime}.`}</SkeletonText>
      </p>
      <div className="support-actions">
        <label>
          <SkeletonText>Report month</SkeletonText>
          <Input readOnly />
        </label>
        <Button variant="outline">
          <SkeletonText>Refresh report</SkeletonText>
        </Button>
        <Button>
          <SkeletonText>Save monthly report</SkeletonText>
        </Button>
        <Button variant="default">
          <SkeletonText>Save and email report</SkeletonText>
        </Button>
      </div>
    </section>
  );
}

const deliveryDateLabel = brand.site.copy.businessCity
  ? `Delivery date · ${brand.site.copy.businessCity}`
  : "Delivery date";

const wizardLayouts = {
  delivery: {
    title: "Deliver books",
    steps: ["Reseller", "Books", "Review"],
    heading: "Choose a reseller",
    fields: [deliveryDateLabel, "Delivery notes"],
    action: "Continue to books",
  },
  opening: {
    title: "Record opening balance",
    steps: ["Reseller", "Books", "Review"],
    heading: "Choose a reseller",
    fields: [deliveryDateLabel, "Delivery notes"],
    action: "Continue to books",
  },
  sales: {
    title: "Record sales and payment",
    steps: [
      "Reseller and period",
      "Documents",
      "Books sold",
      "Payment",
      "Review and record",
    ],
    heading: "Reseller and period",
    fields: ["Period from", "Period to", "Statement number"],
    action: "Continue",
  },
  payment: {
    title: "Record payment",
    steps: [],
    heading: "",
    fields: [
      "Amount received (USD)",
      "Date received",
      "Payment method",
      "Bank reference",
      "Payer",
      "Notes",
    ],
    action: "Record payment",
  },
  return: {
    title: "Record a return",
    steps: ["Reseller", "Books and condition", "Review return"],
    heading: "Reseller",
    fields: ["Return date"],
    action: "Continue",
  },
  adjust: {
    title: "Adjust",
    steps: [],
    heading: "",
    fields: ["Adjustment date", "Adjustment", "Reason"],
    action: "Record adjustment",
  },
};

export function ResellerWizardSkeleton({
  kind,
  hasReseller,
}: {
  kind: keyof typeof wizardLayouts;
  hasReseller: boolean;
}) {
  const { title, steps, heading, fields, action } = wizardLayouts[kind];
  const delivery = kind === "delivery" || kind === "opening";
  return (
    <div className="resellers">
      <Button variant="ghost" className="resellers-back">
        <ArrowLeft aria-hidden="true" />
        <SkeletonText>
          {hasReseller ? "Back to reseller" : "Back to resellers"}
        </SkeletonText>
      </Button>
      <section className="staff-card resellers-panel resellers-wizard">
        <header className="resellers-section-head">
          <div>
            <h2>
              <SkeletonText>{title}</SkeletonText>
            </h2>
            {kind === "opening" ? (
              <p className="muted">
                <SkeletonText>
                  Record books this reseller already holds. Shop stock will stay
                  the same.
                </SkeletonText>
              </p>
            ) : null}
          </div>
        </header>
        {steps.length ? <WizardSteps steps={steps} current={0} /> : null}
        {heading ? (
          <h3>
            <SkeletonText>{heading}</SkeletonText>
          </h3>
        ) : null}
        <div className="resellers-form">
          <label>
            <SkeletonText>Reseller</SkeletonText>
            <Input readOnly />
          </label>
          {kind === "payment" && hasReseller ? (
            <div className="resellers-upload">
              <Button>
                <SkeletonText>Choose file</SkeletonText>
              </Button>
            </div>
          ) : null}
          <div
            className={
              kind === "sales" || kind === "payment"
                ? "resellers-fields"
                : "resellers-form"
            }
          >
            {fields.map((field) => (
              <label key={field}>
                <SkeletonText>{field}</SkeletonText>
                {field.endsWith("notes") ||
                field === "Notes" ||
                field === "Reason" ? (
                  <Textarea rows={2} readOnly />
                ) : (
                  <Input readOnly />
                )}
              </label>
            ))}
          </div>
        </div>
        <div className="resellers-actions">
          <Button variant="default">
            <SkeletonText>{action}</SkeletonText>
          </Button>
          {!delivery ? (
            <Button variant="ghost">
              <SkeletonText>Discard draft</SkeletonText>
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
