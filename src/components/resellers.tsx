"use client";
import { writeStaffHistory } from "@/lib/staff-history";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";
import { LoadingRegion } from "./ui/loading";
import {
  ResellerMetrics,
  ResellersSkeleton,
  ResellerWizardSkeleton,
  resellerColumns,
} from "./staff-loading";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Truck } from "lucide-react";
import { formatMoney } from "@/domain/money";
import type { ResellerOverview, ResellerTerms } from "@/domain/resellers";
import type { TaxPolicy } from "@/domain/tax";
import type { Actor, Product } from "@/domain/types";
import { resellerHref } from "@/lib/resellers-client";
import { ResellerDeliverySkeleton } from "./resellers-loading";
import { lazyStaffSection } from "./lazy-staff-section";
import { ResellerAccountActions } from "./resellers-account-actions";
import { ResellerPage } from "./resellers-detail";
import { ResellerTermsDialog } from "./resellers-terms";
import {
  ResellerReadStatus,
  balanceLabel,
  canManageResellers,
  canOperateResellers,
  resellerName,
  resellerDisplayDay,
  useResellerRead,
} from "./resellers-shared";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";
import "./resellers.css";

const ResellerDeliveryWizard = lazyStaffSection(
  "Delivery wizard",
  () => import("./resellers-delivery-wizard"),
  ({ kind, resellerId }) => (
    <ResellerWizardSkeleton kind={kind} hasReseller={Boolean(resellerId)} />
  ),
);
const ResellerDeliveryPage = lazyStaffSection(
  "Delivery note",
  () => import("./resellers-delivery"),
  <ResellerDeliverySkeleton />,
);

const ResellerSalesWizard = lazyStaffSection(
  "Sales wizard",
  () => import("./resellers-sales-wizard"),
  ({ resellerId }) => (
    <ResellerWizardSkeleton kind="sales" hasReseller={Boolean(resellerId)} />
  ),
);
const ResellerAccountWorkflow = lazyStaffSection(
  "Reseller form",
  () => import("./resellers-account-workflows"),
  ({ kind, resellerId }) => (
    <ResellerWizardSkeleton kind={kind} hasReseller={Boolean(resellerId)} />
  ),
);

export default function Resellers({
  actor,
  products,
  tax,
  khmerSearchEnabled,
  khmerSearchWords,
  refreshToken,
  onStockChange,
}: {
  actor: Actor;
  products: Product[];
  tax: TaxPolicy;
  khmerSearchEnabled: boolean;
  khmerSearchWords?: string[];
  refreshToken: unknown;
  onStockChange: () => Promise<void>;
}) {
  const [route, setRoute] = useState<string[] | null>(null);
  const [notice, setNotice] = useState("");
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const read = () =>
      setRoute(window.location.hash.slice(1).split("/").slice(1));
    if (
      window.location.pathname === "/staff" &&
      window.location.hash.startsWith("#resellers")
    ) {
      const path = window.location.hash
        .slice("#resellers".length)
        .replace(/^\//, "");
      writeStaffHistory(resellerHref(path), "replace");
    }
    read();
    const changed = () => {
      read();
      setNotice("");
      requestAnimationFrame(() => area.current?.focus());
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", changed);
    return () => {
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("popstate", changed);
    };
  }, []);
  function navigate(
    path: string,
    message = "",
    options: { replace?: boolean; keepFocus?: boolean } = {},
  ) {
    const href = resellerHref(path);
    writeStaffHistory(href, options.replace ? "replace" : "push");
    setRoute(path.split("/").filter(Boolean));
    setNotice(message);
    if (options.keepFocus) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    requestAnimationFrame(() => area.current?.focus());
  }

  if (!route)
    return (
      <LoadingRegion
        label="Loading Resellers…"
        indicator={<ResellersSkeleton actions={canOperateResellers(actor)} />}
      />
    );
  const [section, id, action] = route;
  const home = !section;
  const deliveryWizard =
    (section === "deliver" && canOperateResellers(actor)) ||
    (section === "opening" && canManageResellers(actor));

  const workflowProps = {
    actor,
    resellerId: id,
    products,
    tax,
    khmerSearchEnabled,
    khmerSearchWords,
    onStockChange,
  };
  const accountWorkflow =
    (section === "return" && canOperateResellers(actor)) ||
    ((section === "payment" || section === "adjust") &&
      canManageResellers(actor))
      ? section
      : null;

  return (
    <div className="resellers" ref={area} tabIndex={-1}>
      {notice ? <StatusMessage>{notice}</StatusMessage> : null}
      {home ? (
        <ResellersHome
          actor={actor}
          tax={tax}
          refreshToken={refreshToken}
          onAdded={(terms, status) => navigate(terms.id, status)}
        />
      ) : deliveryWizard ? (
        <ResellerDeliveryWizard
          key={route.join("/")}
          kind={section === "opening" ? "opening" : "delivery"}
          resellerId={id}
          actor={actor}
          products={products}
          tax={tax}
          khmerSearchEnabled={khmerSearchEnabled}
          khmerSearchWords={khmerSearchWords}
          refreshToken={refreshToken}
          onStockChange={onStockChange}
          onRecorded={(result) => {
            navigate(
              `deliveries/${result.id}`,
              `${result.reference} recorded.`,
            );
            void onStockChange();
          }}
        />
      ) : section === "sales" && canManageResellers(actor) ? (
        <ResellerSalesWizard key={route.join("/")} {...workflowProps} />
      ) : accountWorkflow ? (
        <ResellerAccountWorkflow
          key={route.join("/")}
          {...workflowProps}
          kind={accountWorkflow}
        />
      ) : section === "deliveries" && id ? (
        <ResellerDeliveryPage
          key={id}
          id={id}
          actor={actor}
          action={action}
          onStockChange={onStockChange}
          navigate={navigate}
          refreshToken={refreshToken}
        />
      ) : /^[0-9a-f-]{36}$/i.test(section) ? (
        <ResellerPage
          key={section}
          id={section}
          showAccount={id === "account"}
          onStockChange={onStockChange}
          actor={actor}
          tax={tax}
          refreshToken={refreshToken}
        />
      ) : (
        <EmptyState
          title="Reseller page unavailable"
          description="Check the link or return to the reseller list."
        >
          <Button asChild>
            <a href={resellerHref()}>Back to resellers</a>
          </Button>
        </EmptyState>
      )}
    </div>
  );
}

function ResellersHome({
  actor,
  tax,
  refreshToken,
  onAdded,
}: {
  actor: Actor;
  tax: TaxPolicy;
  refreshToken: unknown;
  onAdded: (terms: ResellerTerms, status: string) => void;
}) {
  const overview = useResellerRead<ResellerOverview>("", refreshToken);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const operator = canOperateResellers(actor);
  const manager = canManageResellers(actor);
  const query = search.trim().normalize("NFKC").toLocaleLowerCase();
  const rows = overview.data?.resellers.filter((reseller) => {
    return (
      (!reseller.archived || showArchived) &&
      `${reseller.nameEn} ${reseller.nameKm}`
        .normalize("NFKC")
        .toLocaleLowerCase()
        .includes(query)
    );
  });
  const sorting = useStaffListSort(
    "resellers",
    rows || [],
    [
      { key: "name", label: "Name", value: (r) => resellerName(r) },
      {
        key: "retail",
        label: "Retail value",
        type: "number",
        value: (r) => r.retailValue,
      },
      {
        key: "status",
        label: "Status",
        value: (r) => (r.archived ? "Archived" : "Active"),
      },
      {
        key: "held",
        label: "Copies held",
        type: "number",
        value: (r) => r.held,
      },
      {
        key: "balance",
        label: "Balance",
        type: "number",
        value: (r) => r.balance,
      },
      {
        key: "delivery",
        label: "Last delivery",
        type: "date",
        value: (r) => sortDate(r.lastDelivery),
      },
      {
        key: "report",
        label: "Last report",
        type: "date",
        value: (r) => sortDate(r.lastReport),
      },
    ],
    "name:asc",
  );
  const totals = overview.data?.totals;
  const attention = overview.data?.needsAttention;
  const hasAttention =
    attention &&
    (attention.unsignedDeliveries.length ||
      attention.reportsDue.length ||
      attention.unpaidBalances.length);
  return (
    <>
      {operator || manager ? (
        <div className="resellers-actions" aria-label="Reseller actions">
          {operator ? (
            <Button asChild variant="default">
              <a href={resellerHref("deliver")}>
                <Truck aria-hidden="true" />
                Deliver books
              </a>
            </Button>
          ) : null}
          {manager ? (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Add reseller
            </Button>
          ) : null}
          <ResellerAccountActions actor={actor} />
        </div>
      ) : null}
      <div className="resellers-list-filters">
        <FormLabel>
          Search resellers
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="English or Khmer name"
          />
        </FormLabel>
        <label className="resellers-check">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />{" "}
          Show archived
        </label>
      </div>

      <ResellerReadStatus
        {...overview}
        label="resellers"
        indicator={<ResellersSkeleton filters={false} />}
      />
      {totals ? <ResellerMetrics totals={totals} /> : null}
      {attention ? (
        <section
          className="staff-card resellers-panel"
          aria-labelledby="reseller-attention"
        >
          <h2 id="reseller-attention">Needs attention</h2>
          {hasAttention ? (
            <div className="resellers-attention-groups">
              <AttentionGroup
                heading="Awaiting signature"
                rows={attention.unsignedDeliveries.map((delivery) => {
                  const reseller = overview.data?.resellers.find(
                    (row) => row.id === delivery.resellerId,
                  );
                  return (
                    <li key={delivery.id}>
                      <div>
                        <strong>
                          {reseller
                            ? resellerName(reseller)
                            : delivery.reference}
                        </strong>
                        <small>
                          {delivery.reference} · {delivery.copies}{" "}
                          {delivery.copies === 1 ? "copy" : "copies"}
                        </small>
                      </div>
                      <Button asChild>
                        <a
                          href={resellerHref(
                            `deliveries/${delivery.id}${operator ? "/sign" : ""}`,
                          )}
                        >
                          {operator ? "Collect signature" : "View delivery"}
                        </a>
                      </Button>
                    </li>
                  );
                })}
              />
              <AttentionGroup
                heading="Sales report due"
                rows={attention.reportsDue.map((reseller) => (
                  <li key={reseller.id}>
                    <strong>{resellerName(reseller)}</strong>
                    <Button asChild>
                      <a href={resellerHref(reseller.id)}>View reseller</a>
                    </Button>
                  </li>
                ))}
              />
              <AttentionGroup
                heading="To collect"
                rows={attention.unpaidBalances.map((reseller) => (
                  <li key={reseller.id}>
                    <div>
                      <strong>{resellerName(reseller)}</strong>
                      <small>{balanceLabel(reseller.balance)}</small>
                    </div>
                    <Button asChild>
                      <a href={resellerHref(`${reseller.id}/account`)}>
                        View account
                      </a>
                    </Button>
                  </li>
                ))}
              />
            </div>
          ) : (
            <p className="muted">No outstanding work.</p>
          )}
        </section>
      ) : null}
      {rows ? (
        <section
          className="staff-card resellers-panel"
          aria-labelledby="reseller-list"
        >
          <h2 id="reseller-list">All resellers</h2>
          {rows.length ? (
            <TableRegion label="Resellers">
              <table>
                <thead>
                  <tr>
                    {resellerColumns.map(([column], index) =>
                      sorting.header(
                        [
                          "name",
                          "held",
                          "retail",
                          "balance",
                          "delivery",
                          "report",
                          "status",
                        ][index],
                        column,
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {sorting.rows.map((reseller) => (
                    <tr key={reseller.id}>
                      <th scope="row">
                        <a href={resellerHref(reseller.id)}>
                          {resellerName(reseller)}
                        </a>
                        {reseller.nameEn && reseller.nameKm ? (
                          <small lang="km">{reseller.nameKm}</small>
                        ) : null}
                      </th>
                      <td>{reseller.held}</td>
                      <td>{formatMoney(reseller.retailValue)}</td>
                      <td>{balanceLabel(reseller.balance)}</td>
                      <td>{resellerDisplayDay(reseller.lastDelivery)}</td>
                      <td>{resellerDisplayDay(reseller.lastReport)}</td>
                      <td>{reseller.archived ? "Archived" : "Active"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          ) : (
            <EmptyState
              title={
                search.trim() ? "No matching resellers" : "No resellers yet"
              }
              description={
                search.trim() ? "Try another English or Khmer name." : undefined
              }
            >
              {search.trim() ? (
                <Button onClick={() => setSearch("")}>Clear search</Button>
              ) : null}
            </EmptyState>
          )}
        </section>
      ) : null}
      {adding ? (
        <ResellerTermsDialog
          defaultTaxMode={tax.mode}
          onClose={() => setAdding(false)}
          onSaved={onAdded}
        />
      ) : null}
    </>
  );
}

function AttentionGroup({
  heading,
  rows,
}: {
  heading: string;
  rows: ReactNode[];
}) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="resellers-attention-group" aria-label={heading}>
      <div className="resellers-section-head">
        <h3>{heading}</h3>
        {rows.length > 5 ? (
          <Button
            aria-expanded={expanded}
            aria-label={`${expanded ? "Show fewer" : "Show all"} ${heading.toLowerCase()}`}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show fewer" : "Show all"}
          </Button>
        ) : null}
      </div>
      <ul className="resellers-attention">
        {expanded ? rows : rows.slice(0, 5)}
      </ul>
    </section>
  );
}
