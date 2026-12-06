import brand from "./installation.json" with { type: "json" };
import type { ReceiptIdentity } from "@/domain/receipts";

// Historical orders without a snapshot retain the original identity. Never use today's settings.
export const originalReceiptIdentity: ReceiptIdentity = {
  version: 0,
  displayName: brand.name.en,
  legalName: brand.operations.receipt.legalName,
  address: brand.operations.receipt.address,
  phone: brand.operations.receipt.phone,
  email: brand.operations.receipt.email,
  website: brand.operations.receipt.website,
  registration: brand.operations.receipt.registration,
  note: brand.operations.receipt.note,
  logo: brand.logo,
};
