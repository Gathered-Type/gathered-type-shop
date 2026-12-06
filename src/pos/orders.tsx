import { usePosCopy } from "./language";
import { LoadingRegion, LoadingWait } from "@/components/ui/loading";
import { StatusMessage } from "@/components/ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, Undo2 } from "lucide-react";
import type { Order } from "@/domain/types";
import type { StaffTaskCounts, StaffTaskQueue } from "@/domain/staff-dashboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select-field";
import {
  OrderQueueCard,
  OrderQueueSearch,
  OrderQueueSkeleton,
} from "@/components/order-queue";
import { OrderPreparation } from "@/components/order-preparation";
import { OrderWorkflow } from "@/components/order-workflow";
import { EmptyState } from "@/components/ui/empty-state";
import { api } from "./api";

type Desk = {
  actor: { id: string; role: string };
  orders: Order[];
  total: number;
  offset: number;
  counts: StaffTaskCounts;
  policy: {
    rate: number;
    tillManagementEnabled: boolean;
    changeCurrency?: "USD" | "KHR";
  };
  sessions: { id: string; closed_at: string | null }[];
};
const queues = [
  ["all", "Find an order"],
  ["pickup", "Paid orders for pickup"],
  ["unpaidPickup", "Unpaid orders for pickup"],
  ["ship", "Prepare orders to ship"],
  ["delivery", "Confirm deliveries"],
] as const;

/** Online order operations never enter the durable offline new-sale queue. */
export function PosOrders({
  staffId,
  active,
  online,
  onSetup,
  onBusyChange,
}: {
  staffId: string;
  active: boolean;
  online: boolean;
  onSetup: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = usePosCopy();
  const [queue, setQueue] = useState<StaffTaskQueue | "all">("all");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Desk | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Order | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{
    text: string;
    tone: "info" | "success";
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [handover, setHandover] = useState<Record<string, unknown> | null>(
    null,
  );
  const [confirmed, setConfirmed] = useState(false);
  const [undoReason, setUndoReason] = useState("Accidental status change");
  const [undoConfirmed, setUndoConfirmed] = useState(false);
  const mutation = useRef(false);
  const requestKeys = useRef(new Map<string, string>());
  const detailReady = useRef(false);
  const parameters = new URLSearchParams({
    staffId,
    ...(queue === "all" ? {} : { queue }),
    q: search,
    offset: String(offset),
  }).toString();
  useEffect(() => {
    if (!active || !online) {
      detailReady.current = false;
      return;
    }
    let live = true;
    setLoading(true);
    setError("");
    detailReady.current = false;
    const timer = setTimeout(
      () => {
        void Promise.all([
          api(`pos/orders?${parameters}`),
          selectedId
            ? api(
                `pos/orders/${selectedId}?staffId=${encodeURIComponent(staffId)}`,
              )
            : Promise.resolve(null),
        ])
          .then(([list, detail]) => {
            if (!live) return;
            setData(list);
            if (selectedId) {
              const order = detail.orders[0];
              if (!order)
                throw Error(
                  "This order is no longer in the counter workspace. Ask a manager to review it in Staff.",
                );
              setSelected(order);
            }
            requestKeys.current.clear();
            detailReady.current = true;
          })
          .catch((e) => {
            if (live) setError(e.message);
          })
          .finally(() => {
            if (live) setLoading(false);
          });
      },
      search ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
      detailReady.current = false;
    };
  }, [active, online, parameters, selectedId, refresh, staffId]);
  const locked = !online || loading || busy || !data || !detailReady.current;
  async function operation(op: string, details: unknown) {
    if (mutation.current || !online || !detailReady.current) return false;
    mutation.current = true;
    onBusyChange?.(true);
    setBusy(true);
    setError("");
    setNotice(null);
    const input = { ...(details as Record<string, unknown>) };
    const intent = `${input.orderId}:${input.state}`;
    if (op === "fulfillment") {
      if (!requestKeys.current.has(intent))
        requestKeys.current.set(intent, crypto.randomUUID());
      input.key = requestKeys.current.get(intent);
    }
    try {
      const result = await api("pos/orders", { staffId, op, data: input });
      if (op === "fulfillment") requestKeys.current.delete(intent);
      if (op === "fulfillment-undo") requestKeys.current.clear();
      // Close cash collection as soon as ABA preparation is acknowledged.
      if (op === "office-cash")
        setSelected((o) => (o ? { ...o, method: "person" } : o));
      if (op === "office-payway")
        setSelected((o) => (o ? { ...o, method: "payway" } : o));
      setNotice(
        op === "check-payment"
          ? {
              tone: "info",
              text: "Payment status checked. Verify payment before handover.",
            }
          : { tone: "success", text: "Order updated." },
      );
      setHandover(null);
      setConfirmed(false);
      setUndoConfirmed(false);
      detailReady.current = false;
      setRefresh((n) => n + 1);
      return result;
    } catch (e) {
      setError(
        (e as Error).message +
          " Refresh the order before trying another action.",
      );
      // An uncertain response may have committed. Never retry automatically.
      detailReady.current = false;
      return false;
    } finally {
      mutation.current = false;
      onBusyChange?.(false);
      setBusy(false);
    }
  }
  function open(order: Order) {
    setNotice(null);
    setSelectedId(order.id);
    setSelected(order);
    setHandover(null);
    detailReady.current = false;
  }
  function back() {
    setSelectedId(null);
    setSelected(null);
    setHandover(null);
    setNotice(null);
  }
  return (
    <section className="pos-orders no-print" aria-label={t("Existing orders")}>
      <div className="pos-orders-heading">
        <div>
          <p>
            {t("Search saved orders, collect payment and prepare pickup or delivery. Your current sale stays in Sell.")}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={!online || busy || loading}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw size={18} />
          {t("Refresh orders")}
        </Button>
      </div>
      {!online ? (
        <p className="pos-orders-warning" role="status">
          {t("Connect to the internet to handle existing orders. Payments and handovers must be checked online. Sell still supports prepared offline cash sales.")}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="pos-orders-warning">
          <p>{t(error)}</p>
          <Button
            variant="outline"
            disabled={!online || busy}
            onClick={() => setRefresh((n) => n + 1)}
          >
            {t("Reload orders")}
          </Button>
          <Button variant="ghost" onClick={onSetup}>
            {t("Open Setup to sign in")}
          </Button>
        </div>
      ) : null}
      <StatusMessage tone={notice?.tone}>{notice && t(notice.text)}</StatusMessage>
      <div className="guided-queue-status">
        {loading && data ? (
          <LoadingWait label={t("Checking current orders…")} />
        ) : null}
      </div>
      {selected && data ? (
        <>
          <OrderPreparation
            key={`${selected.id}:${selected.fulfillment}`}
            order={selected}
            busy={locked}
            backDisabled={busy}
            backLabel="Back to order tasks"
            canFulfill
            error=""
            onBack={back}
            onShip={async () =>
              !!(await operation("fulfillment", {
                orderId: selected.id,
                state: "dispatched",
              }))
            }
            corrections={
              selected.fulfillmentUndo ? (
                <details className="pos-order-undo">
                  <summary>
                    <Undo2 size={16} />
                    {t("Undo last status change")}
                  </summary>
                  <p>
                    {t("This corrects a mistaken status. It leaves payment and stock unchanged.")}
                  </p>
                  <Form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await operation("fulfillment-undo", {
                        orderId: selected.id,
                        actionId: selected.fulfillmentUndo!.actionId,
                        reason: undoReason,
                        mistakenStatusConfirmed: undoConfirmed,
                      });
                    }}
                  >
                    <FormLabel>
                      {t("Reason for correction")}
                      <Input
                        value={undoReason}
                        onChange={(e) => setUndoReason(e.target.value)}
                        required
                        maxLength={500}
                      />
                    </FormLabel>
                    <FormLabel className="guide-check">
                      <input
                        type="checkbox"
                        checked={undoConfirmed}
                        onChange={(e) => setUndoConfirmed(e.target.checked)}
                      />
                      {t("This was a mistaken status click; the real handover matches the previous status.")}
                    </FormLabel>
                    <Button
                      disabled={locked || !undoConfirmed || !undoReason.trim()}
                      variant="outline"
                      type="submit"
                    >
                      {t("Undo status change")}
                    </Button>
                  </Form>
                </details>
              ) : null
            }
          >
            <OrderWorkflow
              order={selected}
              manager={false}
              canCollectPayment
              canFulfill
              busy={locked}
              sessions={data.sessions}
              rate={data.policy.rate}
              defaultChangeCurrency={data.policy.changeCurrency ?? "USD"}
              tillManagementEnabled={data.policy.tillManagementEnabled}
              onOperation={async (op, details) => {
                const d = details as Record<string, unknown>;
                if (
                  op === "fulfillment" &&
                  ["collected", "delivered"].includes(String(d.state))
                ) {
                  setHandover(d);
                  setConfirmed(false);
                  return false;
                }
                return !!(await operation(op, details));
              }}
              onPreparePayway={async () => {
                const result = await operation("office-payway", {
                  orderId: selected.id,
                });
                return result ? result.paymentUrl : null;
              }}
              onCheckPayment={async () => {
                await operation("check-payment", { orderId: selected.id });
              }}
            />
            {handover ? (
              <Form
                className="pos-order-handover"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await operation("fulfillment", handover);
                }}
              >
                <h4>
                  {handover.state === "collected"
                    ? t("Confirm pickup")
                    : t("Confirm delivery")}
                </h4>
                <FormLabel className="guide-check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  {handover.state === "collected"
                    ? t("All of these books have been handed to the customer.")
                    : t("Delivery of all of these books has been confirmed.")}
                </FormLabel>
                <div className="order-workflow-actions">
                  <Button
                    variant="default"
                    disabled={locked || !confirmed}
                    type="submit"
                  >
                    {t("Confirm handover")}
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => setHandover(null)}
                  >
                    {t("Keep current status")}
                  </Button>
                </div>
              </Form>
            ) : null}
          </OrderPreparation>
        </>
      ) : (
        <>
          <nav
            className="pos-order-queues hidden min-[701px]:flex"
            aria-label={t("Order tasks")}
          >
            {queues.map(([id, label]) => (
              <Button
                key={id}
                variant={queue === id ? "default" : "outline"}
                aria-pressed={queue === id}
                disabled={busy}
                onClick={() => {
                  setQueue(id);
                  setOffset(0);
                  setSearch("");
                }}
              >
                {t(label)}
                {id !== "all" ? (
                  <strong className={data ? undefined : "invisible"}>
                    {data?.counts[id] ?? 0}
                  </strong>
                ) : null}
              </Button>
            ))}
          </nav>
          <FormLabel className="pos-order-task-select min-[701px]:hidden">
            {t("Order task")}
            <SelectField
              aria-label={t("Order task")}
              value={queue}
              disabled={busy}
              onValueChange={(value) => {
                setQueue(value as StaffTaskQueue | "all");
                setSearch("");
                setOffset(0);
              }}
            >
              {queues.map(([id, label]) => (
                <option key={id} value={id}>
                  {t(label)}
                  {data && id !== "all" ? ` (${data.counts[id] ?? 0})` : ""}
                </option>
              ))}
            </SelectField>
          </FormLabel>
          <OrderQueueSearch
            id="pos-order-search"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setOffset(0);
            }}
          />
          {loading && !data ? (
            <LoadingRegion
              label={t("Checking current orders…")}
              indicator={<OrderQueueSkeleton />}
            />
          ) : null}
          {!data && !loading ? (
            <EmptyState
              title={t("Orders are checked online")}
              description={t("Connect and sign in, then refresh to find current orders.")}
            />
          ) : null}
          {data && !data.orders.length && !loading ? (
            <EmptyState
              title={search ? t("No matching orders") : t("No orders waiting here")}
              description={t("Try another task or search by the customer’s name, phone or order number.")}
            />
          ) : null}
          <div className="guided-order-list">
            {data?.orders.map((order) => (
              <OrderQueueCard
                key={order.id}
                order={order}
                disabled={locked}
                onView={open}
                primaryAction={null}
              />
            ))}
          </div>
          {data && data.total > 50 ? (
            <nav
              className="pos-order-pagination"
              aria-label={t("Existing order pages")}
            >
              <Button
                disabled={locked || offset === 0}
                onClick={() => setOffset((n) => Math.max(0, n - 50))}
              >
                {t("Previous orders")}
              </Button>
              <span>
                {offset + 1}–{Math.min(offset + data.orders.length, data.total)}{" "}
                {t("of") + " "} {data.total}
              </span>
              <Button
                disabled={locked || offset + 50 >= data.total}
                onClick={() => setOffset((n) => n + 50)}
              >
                {t("Next orders")}
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
