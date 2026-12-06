"use client";
import { staffOrderStatus } from "@/staff-languages/order-status";
import { useStaffLanguage } from "@/staff-languages/provider";
import { StaffReadStatus } from "./staff-read";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { Order } from "@/domain/types";
import { taskLabels, type StaffTaskQueue } from "@/domain/staff-dashboard";
import { fulfillmentOptions } from "@/domain/operations";
import { Button } from "./ui/button";
import {
  OrderQueueCard,
  OrderQueueSearch,
  OrderQueueSkeleton,
} from "./order-queue";
import { EmptyState } from "./ui/empty-state";
import { OrderBooksPreview } from "./order-books-preview";
import { StaffDialog } from "./staff-dialog";

const queueLoadingLabels: Record<StaffTaskQueue, string> = {
  process: "Loading existing orders…",
  ship: "Loading orders to ship…",
  pickup: "Loading paid orders for pickup…",
  unpaidPickup: "Loading unpaid orders for pickup…",
  payment: "Loading payments to follow up…",
  delivery: "Loading deliveries to confirm…",
  exceptions: "Loading order exceptions…",
};

export function GuidedOrders({
  sortControl,
  queue,
  orders,
  total,
  offset,
  loading,
  ready,
  readError,
  onRetry,
  search,
  canSearchCustomers,
  canPrepare,
  busy,
  pendingOrderId,
  onPrepare,
  onHandover,
  onView,
  error,
  onSearch,
  onOffset,
  onOpen,
  onBack,
}: {
  queue: StaffTaskQueue;
  orders: Order[];
  total: number;
  offset: number;
  loading: boolean;
  sortControl?: React.ReactNode;
  ready: boolean;
  readError: string;
  onRetry: () => void;
  search: string;
  canSearchCustomers: boolean;
  canPrepare: boolean;
  busy: boolean;
  pendingOrderId: string | null;
  onPrepare: (order: Order, state: "preparing" | "ready") => void;
  onHandover: (
    order: Order,
    state: "collected" | "delivered",
  ) => Promise<boolean>;
  onView: (order: Order) => void;
  error: string;
  onSearch: (value: string) => void;
  onOffset: (n: number) => void;
  onOpen: (o: Order) => void;
  onBack: () => void;
}) {
  const { t } = useStaffLanguage();
  const [handover, setHandover] = useState<{
    order: Order;
    state: "collected" | "delivered";
  } | null>(null);
  const [handoverConfirmed, setHandoverConfirmed] = useState(false);
  return (
    <section className="guided-orders">
      <Button variant="ghost" onClick={onBack}>
        <ArrowLeft size={16} />
        {t("Back to dashboard")}
      </Button>
      <div className="home-section-heading">
        <div>
          <h2>{t(taskLabels[queue])}</h2>
          <p>
            {queue === "ship"
              ? "Paid delivery orders only. Choose an order to check the books, pack and hand over."
              : "Choose one order. We’ll show the books, payment and next safe action."}{" "}
            All dates.
          </p>
        </div>
        <strong className="guided-search-count">
          <span aria-live="polite">
            {ready
              ? `${total.toLocaleString()} ${search ? "matching" : "waiting"}`
              : null}
          </span>
        </strong>
      </div>
      {sortControl}
      <OrderQueueSearch
        id="guided-customer-search"
        value={search}
        onChange={onSearch}
        canSearchCustomers={canSearchCustomers}
      />
      <div className="guided-queue-results">
        {!ready ? (
          <StaffReadStatus
            loading={loading}
            error={readError}
            reload={onRetry}
            label={queueLoadingLabels[queue]}
            indicator={<OrderQueueSkeleton prepare={canPrepare} />}
          />
        ) : null}
        {ready && !orders.length ? (
          <EmptyState
            title={search ? "No matching orders" : "You’re up to date"}
            description={
              search
                ? "Check the order number or customer details, or clear the search to see every order in this queue."
                : "There are no orders in this queue. Return to the dashboard to choose another task."
            }
          />
        ) : null}
        {ready && orders.length ? (
          <div className="guided-order-list">
            {orders.map((o) => {
              const actionable =
                canPrepare &&
                o.state === "placed" &&
                !o.exception &&
                !o.historical &&
                !o.legacy &&
                !["partially-refunded", "refunded"].includes(o.payment) &&
                (!o.sponsorship || o.sponsorship.status === "accepted");
              const options = actionable ? fulfillmentOptions(o) : [];
              const pending = pendingOrderId === o.id;
              let next: { label: string; run: () => void } | null = null;
              const confirmHandover = (state: "collected" | "delivered") => {
                setHandoverConfirmed(false);
                setHandover({ order: o, state });
              };
              if (actionable && o.payment !== "confirmed")
                next = {
                  label:
                    o.method === "person" ? "Collect payment" : "Check payment",
                  run: () => onOpen(o),
                };
              else if (
                actionable &&
                o.quote.method === "delivery" &&
                ["unfulfilled", "preparing"].includes(o.fulfillment)
              )
                next = { label: "Prepare shipment", run: () => onOpen(o) };
              else if (options.includes("preparing"))
                next = {
                  label: "Start preparing",
                  run: () => onPrepare(o, "preparing"),
                };
              else if (options.includes("ready"))
                next = {
                  label: "Mark ready for pickup",
                  run: () => onPrepare(o, "ready"),
                };
              else if (options.includes("collected"))
                next = {
                  label: "Mark picked up",
                  run: () => confirmHandover("collected"),
                };
              else if (options.includes("delivered"))
                next = {
                  label: "Mark delivered",
                  run: () => confirmHandover("delivered"),
                };
              return (
                <OrderQueueCard
                  key={o.id}
                  order={o}
                  pending={pending}
                  status={staffOrderStatus(o, t)}
                  onView={onView}
                  primaryAction={
                    next ? (
                      <Button
                        variant="default"
                        pending={pending}
                        pendingLabel="Saving preparation…"
                        disabled={pending}
                        onClick={next.run}
                      >
                        {t(next.label)}
                      </Button>
                    ) : null
                  }
                />
              );
            })}
          </div>
        ) : null}
      </div>
      {ready && readError ? (
        <StaffReadStatus
          loading={false}
          data={ready}
          error={readError}
          reload={onRetry}
          label=""
          indicator={null}
        />
      ) : null}
      {handover ? (
        <StaffDialog
          title={
            handover.state === "collected"
              ? "Confirm pickup"
              : "Confirm delivery"
          }
          busy={busy}
          onClose={() => setHandover(null)}
        >
          <p>
            <strong>
              {handover.order.customer?.name || handover.order.reference}
            </strong>{" "}
            · {handover.order.reference}
          </p>
          <OrderBooksPreview lines={handover.order.quote.lines} />
          <label className="guide-check">
            <input
              type="checkbox"
              checked={handoverConfirmed}
              disabled={busy}
              onChange={(e) => setHandoverConfirmed(e.target.checked)}
            />
            {handover.state === "collected"
              ? "All of these books have been handed to the customer."
              : "Delivery of all of these books has been confirmed."}
          </label>
          <p className="muted">
            This records the handover status. If clicked by mistake, an
            unchanged order can be corrected with Undo.
          </p>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          <div className="wizard-actions">
            <Button disabled={busy} onClick={() => setHandover(null)}>
              Keep current status
            </Button>
            <Button
              variant="default"
              pending={busy}
              pendingLabel="Saving…"
              disabled={busy || !handoverConfirmed}
              onClick={async () => {
                if (await onHandover(handover.order, handover.state))
                  setHandover(null);
              }}
            >
              {handover.state === "collected"
                ? "Confirm pickup"
                : "Confirm delivery"}
            </Button>
          </div>
        </StaffDialog>
      ) : null}
      {ready && total > 50 ? (
        <nav className="staff-pagination" aria-label="Guided order pages">
          <Button
            disabled={!offset}
            onClick={() => onOffset(Math.max(0, offset - 50))}
          >
            Previous orders
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + orders.length, total)} of {total}
          </span>
          <Button
            disabled={offset + 50 >= total}
            onClick={() => onOffset(offset + 50)}
          >
            Next orders
          </Button>
        </nav>
      ) : null}
    </section>
  );
}
