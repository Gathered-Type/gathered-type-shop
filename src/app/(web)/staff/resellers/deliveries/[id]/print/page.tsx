import { headers } from "next/headers";
import { getPayload } from "payload";
import config from "@payload-config";
import { ResellerPrintNote } from "@/components/resellers-note";
import { actor, ShopError } from "@/server/auth";
import { receiptIdentity } from "@/server/receipts";
import { resellerDeliveryDetail } from "@/server/reseller-queries";

export const metadata = {
  title: "Print consignment delivery note",
  robots: { index: false, follow: false },
};

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const requestHeaders = await headers();
  try {
    const viewer = await actor(requestHeaders, [
      "admin",
      "manager",
      "cashier",
      "fulfillment",
    ]);
    const [{ delivery }, store] = await Promise.all([
      resellerDeliveryDetail(viewer, id),
      receiptIdentity(),
    ]);
    let deliveredBy = viewer.id === delivery.actor ? viewer.name : undefined;
    if (!deliveredBy && delivery.actor) {
      const payload = await getPayload({ config });
      // Access to the note was checked above. Only disclose the named staff member.
      const staff = await payload.findByID({
        collection: "users",
        id: delivery.actor,
        select: { name: true },
        depth: 0,
        disableErrors: true,
      });
      deliveredBy = staff?.name;
    }
    return (
      <ResellerPrintNote
        id={id}
        delivery={delivery}
        store={store}
        deliveredBy={deliveredBy}
      />
    );
  } catch (error) {
    const message =
      error instanceof ShopError && error.status === 401
        ? "Sign in to view this delivery note."
        : error instanceof ShopError && error.status === 403
          ? "This delivery note needs a different staff role."
          : "The delivery note could not be loaded. Check the link or try again.";
    return <ResellerPrintNote id={id} error={message} />;
  }
}
