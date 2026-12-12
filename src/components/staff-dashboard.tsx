"use client";
import type { StaffSection } from "@/domain/staff-navigation";

import brand from "@/domain/brand.json";
import { useStaffLanguage } from "@/staff-languages/provider";
import {
  ArrowRight,
  BookPlus,
  Check,
  ClipboardList,
  HeartHandshake,
  Monitor,
  PackageCheck,
  Truck,
  Wallet,
  TriangleAlert,
} from "lucide-react";
import { BookOpenCheck } from "./ui/preserved-icons";
import { formatMoney } from "@/domain/money";
import type { ResellerOverview } from "@/domain/resellers";
import type { Role } from "@/domain/types";
import { useResellerRead } from "./resellers-shared";
import { resellerHref } from "@/lib/resellers-client";
import type { StaffTaskCounts, StaffTaskQueue } from "@/domain/staff-dashboard";
import { Button } from "./ui/button";
import { SkeletonText } from "./ui/loading";
import { StaffReadStatus } from "./staff-read";
import type { ReactNode } from "react";
import "./staff-dashboard.css";

export function StaffDashboard({
  counts,
  role,
  refreshToken,
  sponsorships,
  lowStock,
  syncIssues,
  manager,
  canWork,
  pending,
  ready,
  readError,
  onRetry,
  onTask,
  onSection,
  onNewBook,
}: {
  counts: StaffTaskCounts;
  role: Role;
  refreshToken: unknown;
  sponsorships: number;
  lowStock: number;
  syncIssues: number;
  manager: boolean;
  canWork: boolean;
  pending: boolean;
  ready: boolean;
  readError: string;
  onRetry: () => void;
  onTask: (queue: StaffTaskQueue) => void;
  onSection: (section: StaffSection) => void;
  onNewBook: () => void;
}) {
  const { locale, t } = useStaffLanguage();
  const canOpenResellers = [
    "admin",
    "manager",
    "cashier",
    "fulfillment",
    "reader",
  ].includes(role);
  const resellerOverview = useResellerRead<ResellerOverview>(
    canOpenResellers ? "" : null,
    refreshToken,
  );
  const displayCount = (count: number, waiting = false) => {
    if (pending)
      return (
        <span className="ui-loading-reveal" aria-hidden="true">
          <SkeletonText>{waiting ? t("{count} waiting", { count: "00" }) : "00"}</SkeletonText>
        </span>
      );
    if (!ready) return null;
    const formattedCount = count.toLocaleString(locale === "en" ? undefined : locale);
    return waiting ? t("{count} waiting", { count: formattedCount }) : formattedCount;
  };
  const resellerTotals = resellerOverview.data?.totals;
  const resellerWork =
    resellerTotals &&
    (resellerTotals.deliveriesAwaitingSignature > 0 ||
      resellerTotals.reportsDue > 0 ||
      resellerTotals.amountToCollect > 0);
  const attention = [
    {
      queue: "ship" as const,
      count: counts.ship,
      label: "Prepare orders to ship",
      detail: "Paid orders · tuk-tuk or bus delivery",
      Icon: Truck,
    },
    {
      queue: "pickup" as const,
      count: counts.pickup,
      label: "Paid orders for pickup",
      detail: "Prepare books for customers to collect",
      Icon: PackageCheck,
    },
    {
      queue: "unpaidPickup" as const,
      count: counts.unpaidPickup ?? 0,
      label: "Unpaid orders for pickup",
      detail: "Find the order and collect cash or verified ABA payment",
      Icon: Wallet,
    },
    ...(manager
      ? [
          {
            queue: null,
            count: sponsorships,
            label: "Review sponsorship requests",
            detail: "Requests awaiting a price decision",
            Icon: HeartHandshake,
          },
        ]
      : []),
  ];
  return (
    <div className="staff-home">
      <section className="home-attention" aria-labelledby="attention-title">
        <div className="home-section-heading">
          <div>
            <h2 id="attention-title">{t("What needs attention?")}</h2>
            <p>{t("Unfinished work from all dates. Refresh to update.")}</p>
          </div>
          <span className="home-date">
            {new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
              timeZone: brand.operations.timeZone,
              weekday: "long",
              day: "numeric",
              month: "long",
            }).format(new Date())}
            {brand.site.copy.businessCity && (
              <small>{brand.site.copy.businessCity}</small>
            )}
          </span>
        </div>
        <StaffReadStatus
          loading={pending}
          data={ready || undefined}
          error={readError}
          reload={onRetry}
          label={t("Loading dashboard counts…")}
          indicator={null}
        />
        <div className="home-attention-list">
          {attention.map(({ queue, count, label, detail, Icon }) => (
            <button
              key={label}
              className="home-attention-row"
              onClick={() => (queue ? onTask(queue) : onSection("Sponsorship"))}
            >
              <Icon size={22} aria-hidden="true" />
              <span>
                <strong>{t(label)}</strong>
                <small>{t(detail)}</small>
              </span>
              <span className={count ? "home-count has-work" : "home-count"}>
                {displayCount(count)}
              </span>
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          ))}
          {resellerWork ? (
            <a className="home-attention-row" href={resellerHref()}>
              <BookOpenCheck size={22} aria-hidden="true" />
              <span>
                <strong>{t("Resellers")}</strong>
                <small>
                  {t("{signatures} awaiting signature · {reports} sales reports due · {amount} to collect", {
                    signatures: resellerTotals.deliveriesAwaitingSignature,
                    reports: resellerTotals.reportsDue,
                    amount: formatMoney(resellerTotals.amountToCollect),
                  })}
                </small>
              </span>
              <ArrowRight
                className="home-resellers-arrow"
                size={18}
                aria-hidden="true"
              />
            </a>
          ) : null}
        </div>
        {!pending &&
        !readError &&
        !resellerWork &&
        !attention.some((a) => a.count) ? (
          <p className="home-clear">
            <Check size={18} aria-hidden="true" />
            {t("No orders or sponsorship reviews waiting here.")}
          </p>
        ) : null}
      </section>
      <section className="home-actions" aria-labelledby="actions-title">
        <div className="home-section-heading">
          <div>
            <h2 id="actions-title">{t("Daily actions")}</h2>
          </div>
        </div>
        <div
          className={`home-action-layout${canWork ? "" : " home-action-layout-single"}`}
        >
          {canWork ? (
            <a href="/pos/index.html" className="home-sell">
              <Monitor size={28} aria-hidden="true" />
              <h3>{t("Sell books")}</h3>
              <p>{t("Scan books, take payment and print receipts.")}</p>
              <span>
                {t("Open POS")} <ArrowRight size={18} />
              </span>
              <small>{t("Prepared POS devices can take cash sales offline.")}</small>
            </a>
          ) : null}
          <div className="home-task-list">
            <Task
              title={t("Process existing orders")}
              description={t("Find orders and help customers.")}
              Icon={ClipboardList}
              onClick={() => onTask("process")}
              count={displayCount(counts.process, true)}
            />
            {canWork ? (
              <Task
                title={t("Give away books")}
                description={t("Record a free handover through Book Share.")}
                Icon={BookOpenCheck}
                onClick={() => onSection("Book Share")}
              />
            ) : (
              <Task
                title={t("Book Share report")}
                description={t("See books given to ministries and conferences.")}
                Icon={BookOpenCheck}
                onClick={() => onSection("Book Share")}
              />
            )}
            {manager ? (
              <Task
                title={t("Add a new book")}
                description={t("Enter details and publish.")}
                Icon={BookPlus}
                onClick={onNewBook}
              />
            ) : null}
          </div>
        </div>
      </section>
      <section className="home-followup" aria-labelledby="followup-title">
        <h2 id="followup-title">{t("Keep things moving")}</h2>
        <div>
          <Button variant="outline" onClick={() => onTask("payment")}>
            <Wallet size={18} />
            {t("Awaiting payment")} <strong>{displayCount(counts.payment)}</strong>
          </Button>
          <Button variant="outline" onClick={() => onTask("delivery")}>
            <Truck size={18} />
            {t("Out for delivery")} <strong>{displayCount(counts.delivery)}</strong>
          </Button>
          <Button variant="outline" onClick={() => onTask("exceptions")}>
            <TriangleAlert size={18} />
            {t("Order exceptions")} <strong>{displayCount(counts.exceptions)}</strong>
          </Button>
          {manager && syncIssues > 0 ? (
            <Button
              variant="outline"
              onClick={() => onSection("Reconciliation")}
            >
              <TriangleAlert size={18} />
              {t("Sync & exceptions")} <strong>{displayCount(syncIssues)}</strong>
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => onSection("Catalog")}>
            <PackageCheck size={18} />
            {t("Low / out of stock")} <strong>{displayCount(lowStock)}</strong>
          </Button>
        </div>
        <p>
          {t("Order counts cover all dates and may overlap. Stock counts are titles with low or no available copies. Check the POS for sales still waiting to sync on that device.")}
        </p>
      </section>
    </div>
  );
}
function Task({
  title,
  description,
  Icon,
  onClick,
  count,
}: {
  title: string;
  description: string;
  Icon: typeof ClipboardList;
  onClick: () => void;
  count?: ReactNode;
}) {
  return (
    <button className="home-task" onClick={onClick}>
      <Icon size={22} aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
        {count !== undefined ? (
          <span className="home-task-count">{count}</span>
        ) : null}
      </span>
      <ArrowRight size={18} aria-hidden="true" />
    </button>
  );
}
