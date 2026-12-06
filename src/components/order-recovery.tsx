"use client";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useState } from "react";
import type { Order } from "@/domain/types";
import {
  physicalHandoverStates,
  type FulfillmentUndo,
} from "@/domain/fulfillment-undo";
import { isPaid } from "@/domain/operations";
import { formatMoney } from "@/domain/money";
import { fulfillmentLabel } from "./order-labels";
import { StaffDialog } from "./staff-dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { OrderBooksPreview } from "./order-books-preview";

export function FulfillmentUndoDialog({
  action,
  busy,
  error,
  onClose,
  onUndo,
}: {
  action: FulfillmentUndo;
  busy: boolean;
  error: string;
  onClose: () => void;
  onUndo: (data: Record<string, unknown>) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("Accidental status change");
  const [confirmed, setConfirmed] = useState(false);
  const physical = physicalHandoverStates.includes(action.after);
  return (
    <StaffDialog title="Undo order status" busy={busy} onClose={onClose}>
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void onUndo({
            orderId: action.orderId,
            actionId: action.actionId,
            reason,
            ...(physical ? { mistakenStatusConfirmed: confirmed } : {}),
          });
        }}
      >
        <p>
          <strong>{action.customerName || action.reference}</strong>
          {action.customerName ? <> · {action.reference}</> : null}
        </p>
        <p>
          Change “{fulfillmentLabel(action.after)}” back to “
          {fulfillmentLabel(action.before)}”.
        </p>
        <OrderBooksPreview lines={action.books} />
        <p>
          This corrects a mistaken status click. Recorded payments and stock
          stay unchanged. For books actually handed over, use the return
          process.
        </p>
        <FormLabel>
          Reason for correction
          <Input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
          />
        </FormLabel>
        {physical ? (
          <FormLabel className="guide-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              disabled={busy}
            />
            This was a mistaken status click. The real handover or delivery
            matches the previous status.
          </FormLabel>
        ) : null}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="wizard-actions">
          <Button type="button" disabled={busy} onClick={onClose}>
            Keep current status
          </Button>
          <Button
            variant="default"
            disabled={busy || !reason.trim() || (physical && !confirmed)}
          >
            {busy ? "Undoing…" : "Undo status change"}
          </Button>
        </div>
      </Form>
    </StaffDialog>
  );
}

export function OrderCancellation({
  order,
  manager,
  busy,
  error,
  onCancel,
  onRefund,
}: {
  order: Order;
  manager: boolean;
  busy: boolean;
  error: string;
  onCancel: () => Promise<boolean>;
  onRefund: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (
    !manager ||
    order.state === "cancelled" ||
    order.historical ||
    order.legacy
  )
    return null;
  const paid = isPaid(order);
  const needsRefund = paid && order.quote.total > order.refunded;
  const needsReturnReview =
    !!order.sponsorship?.acceptedAt &&
    paid &&
    order.quote.lines.some(
      (line) => (order.returned[line.productId] || 0) < line.quantity,
    );
  return (
    <section className="order-cancellation">
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        Cancel order
      </Button>
      {open ? (
        <StaffDialog
          title={
            needsRefund
              ? "Paid order: review refund first"
              : needsReturnReview
                ? "Review book returns before cancellation"
                : order.payment === "refunded"
                  ? "Cancel this refunded order?"
                  : order.quote.total === 0
                    ? "Cancel this free order?"
                    : "Cancel this unpaid order?"
          }
          busy={busy}
          onClose={() => setOpen(false)}
        >
          <p>
            <strong>{order.customer?.name || order.reference}</strong> ·{" "}
            {order.reference}
          </p>
          <OrderBooksPreview lines={order.quote.lines} />
          {needsRefund || needsReturnReview ? (
            <>
              <p>
                This order has recorded payment of{" "}
                {formatMoney(order.quote.total)}. Cancelling does not refund
                money. Review the remaining refundable amount and record the
                refund first; any physical return needs a separate disposition.
              </p>
              {needsReturnReview ? (
                <p>
                  Record the book return disposition before cancelling this paid
                  sponsorship. Its return controls are locked after
                  cancellation.
                </p>
              ) : null}
              <p>
                {order.method === "external"
                  ? "Arrange the refund through the external payment provider and record its reference. This does not pay cash from the shop."
                  : "Bank refunds must be made in the merchant portal and recorded with their reference."}
              </p>
              <div className="wizard-actions">
                <Button disabled={busy} onClick={() => setOpen(false)}>
                  Keep order
                </Button>
                <Button
                  variant="default"
                  onClick={() => {
                    setOpen(false);
                    onRefund();
                  }}
                >
                  Review refund & returns
                </Button>
              </div>
            </>
          ) : (
            <>
              <p>
                {paid
                  ? order.quote.total === 0
                    ? "This order has no money to refund. Cancelling preserves its history and does not restock books; record any physical goods return separately."
                    : "This order is fully refunded. Cancelling removes it from current work queues and preserves payment and handover history. Stock stays unchanged; record any physical goods return separately."
                  : "This releases the unpaid order’s stock holds and removes it from current work queues. The order remains in Cancelled orders. A bank payment received later still needs reconciliation. You can reopen an ordinary unpaid order if stock is still available."}
              </p>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="wizard-actions">
                <Button disabled={busy} onClick={() => setOpen(false)}>
                  Keep order
                </Button>
                <Button
                  variant="default"
                  disabled={busy}
                  onClick={async () => {
                    if (await onCancel()) setOpen(false);
                  }}
                >
                  {busy ? "Cancelling…" : "Confirm cancellation"}
                </Button>
              </div>
            </>
          )}
        </StaffDialog>
      ) : null}
    </section>
  );
}

export function ReopenUnpaidDialog({
  orderId,
  reference,
  busy,
  error,
  onClose,
  onReopen,
}: {
  orderId: string;
  reference: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onReopen: (data: Record<string, unknown>) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("Accidentally cancelled order");
  return (
    <StaffDialog title="Reopen unpaid order" busy={busy} onClose={onClose}>
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void onReopen({ orderId, reason });
        }}
      >
        <p>
          <strong>{reference}</strong>
        </p>
        <p>
          The shop will check stock again and restore a seven-day hold at the
          order’s saved prices. If another customer has reserved the books, the
          order stays cancelled. This does not collect payment.
        </p>
        <FormLabel>
          Reason for reopening
          <Input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
          />
        </FormLabel>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="wizard-actions">
          <Button type="button" disabled={busy} onClick={onClose}>
            Keep cancelled
          </Button>
          <Button variant="default" disabled={busy || !reason.trim()}>
            {busy ? "Checking stock…" : "Reopen order"}
          </Button>
        </div>
      </Form>
    </StaffDialog>
  );
}
