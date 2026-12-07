"use client";
import { LoadingRegion } from "./ui/loading";
import { StaffReceiptSkeleton } from "./staff-receipt-loading";
import { useStaffRead } from "./staff-read";
import { Printer } from "lucide-react";
import { Button } from "./ui/button";
import { api } from "./shop";
import { SalesReceipt } from "./sales-receipt";
import type { Order } from "@/domain/types";
import { receiptDocumentKind } from "@/domain/receipts";
export function StaffReceipt({ id }: { id: string }) {
  const read = useStaffRead<Order>(
    id,
    (key, signal) => api(`staff-receipt/${key}`, undefined, { signal }),
    {
      errorMessage: (failure) => {
        const status = (failure as { status?: number }).status;
        return status === 401
          ? "Sign in to view this receipt."
          : status === 403
            ? "Your staff account does not have access to this receipt."
            : status === 404
              ? "This receipt could not be found."
              : status === 400
                ? "This receipt link is invalid. Open the order from Staff and try again."
                : "The receipt could not be loaded. Check your connection and try again.";
      },
    },
  );
  const { data: order, error } = read;
  return (
    <main className="staff-receipt-page">
      <div className="receipt-page-actions no-print">
        <a href="/staff">Back to Staff</a>
        <Button
          variant="default"
          disabled={!order}
          onClick={() => window.print()}
        >
          <Printer size={16} /> Print / save PDF
        </Button>
      </div>
      {error ? (
        <div className="order-recovery" role="alert">
          <h1>Receipt unavailable</h1>
          <p>{error}</p>
          {error === "Sign in to view this receipt." ? (
            <a className="button" href="/staff">
              Open Staff to sign in
            </a>
          ) : (
            <Button type="button" variant="outline" onClick={read.reload}>
              Try again
            </Button>
          )}
        </div>
      ) : !order ? (
        <LoadingRegion
          label="Loading receipt…"
          indicator={<StaffReceiptSkeleton />}
        />
      ) : (
        <SalesReceipt
          identity={order.receipt}
          donationMode={order.donation_mode}
          reference={order.reference}
          date={order.created_at}
          customer={order.customer}
          quote={order.quote}
          cash={order.cash}
          method={order.method}
          externalPaymentLabel={order.external_payment?.label}
          documentKind={receiptDocumentKind(order)}
          paid={["confirmed", "partially-refunded", "refunded"].includes(
            order.payment,
          )}
          cancelled={order.state === "cancelled"}
          refunded={order.refunded}
          locale={order.locale}
        />
      )}
    </main>
  );
}
