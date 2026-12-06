import { brandFilename } from "@/domain/brand-filename";
import {
  deactivateResellerImportProfile,
  listResellerImportProfiles,
  proposeImportProfile,
  saveResellerImportProfile,
} from "./reseller-import-profiles";
import {
  manualSalesReview,
  readResellerPaymentSlip,
  readResellerSalesSheet,
} from "./reseller-imports";
import {
  downloadResellerDeliveryNote,
  downloadResellerStatement,
} from "./reseller-pdf";
import { CSV, XLSX } from "./reseller-spreadsheet";
import { RESELLER_UPLOAD_MAX_BYTES } from "@/domain/resellers";
import type { Actor } from "@/domain/types";
import { actor, requireRole, ShopError } from "./auth";
import { resellerOperationsRoles } from "./reseller-store";
import {
  acknowledgeResellerDelivery,
  archiveReseller,
  attachResellerDocument,
  createReseller,
  lookupResellerAliases,
  readResellerDocument,
  recordResellerAdjustment,
  recordResellerDelivery,
  recordResellerPayment,
  recordResellerReturn,
  recordResellerSalesReport,
  removeResellerDocument,
  resellerAccountCsv,
  resellerDeliveryDetail,
  resellerDetail,
  resellerHoldingsCsv,
  resellerOverview,
  resellerProductHoldings,
  resellerSettings,
  saveResellerAliases,
  saveResellerSettings,
  updateReseller,
  uploadResellerDocument,
  voidResellerAdjustment,
  voidResellerDelivery,
  voidResellerPayment,
  voidResellerReturn,
  voidResellerSalesReport,
} from "./resellers";

const writes = new Map<string, (a: Actor, input: unknown) => Promise<unknown>>([
  ["", createReseller],
  ["update", updateReseller],
  ["archive", archiveReseller],
  ["deliveries", recordResellerDelivery],
  ["deliveries/acknowledge", acknowledgeResellerDelivery],
  ["deliveries/void", voidResellerDelivery],
  ["sales-reports", recordResellerSalesReport],
  ["sales-reports/void", voidResellerSalesReport],
  ["payments", recordResellerPayment],
  ["payments/void", voidResellerPayment],
  ["returns", recordResellerReturn],
  ["returns/void", voidResellerReturn],
  ["adjustments", recordResellerAdjustment],
  ["adjustments/void", voidResellerAdjustment],
  ["documents/attach", attachResellerDocument],
  ["documents/remove", removeResellerDocument],
  ["aliases", saveResellerAliases],
  ["import-profiles/propose", proposeImportProfile],
  ["import-profiles", saveResellerImportProfile],
  ["import-profiles/deactivate", deactivateResellerImportProfile],
  ["settings", saveResellerSettings],
]);

function json(result: unknown) {
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
function csvDownload(contents: string, name: string) {
  return privateDocument(
    new TextEncoder().encode(contents),
    "text/csv; charset=utf-8",
    name,
  );
}

function privateDocument(
  content: Uint8Array,
  type: string,
  filename: string,
  inline = false,
) {
  return new Response(new Uint8Array(content), {
    headers: {
      "Content-Type": type,
      "Content-Length": String(content.byteLength),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'none'; frame-ancestors 'none'; sandbox",
    },
  });
}

async function readUpload(
  req: Request,
  bodyBytes: (req: Request, limit: number) => Promise<Uint8Array<ArrayBuffer>>,
) {
  const contentType = req.headers.get("content-type");
  if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType))
    throw new ShopError("Upload the document as multipart form data", 415);
  const bytes = await bodyBytes(req, RESELLER_UPLOAD_MAX_BYTES + 64_000);
  let form: FormData;
  try {
    form = await new Response(bytes, {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    throw new ShopError("Invalid document upload");
  }
  const fields = [...form.entries()];
  if (new Set(fields.map(([key]) => key)).size !== fields.length)
    throw new ShopError("Each upload field may appear once");
  return Object.fromEntries(fields);
}

export async function resellerRoute(
  req: Request,
  parts: string[],
  body: (req: Request) => Promise<unknown>,
  bodyBytes: (req: Request, limit: number) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<Response> {
  const path = parts.join("/");
  const a = await actor(req.headers);
  if (req.method === "POST") {
    if (path === "documents") {
      requireRole(a, resellerOperationsRoles);
      return json(
        await uploadResellerDocument(a, await readUpload(req, bodyBytes)),
      );
    }
    if (parts.length === 3 && parts[0] === "documents") {
      if (parts[2] === "read-sales-sheet")
        return json(await readResellerSalesSheet(a, parts[1], await body(req)));
      if (parts[2] === "read-payment-slip")
        return json(
          await readResellerPaymentSlip(a, parts[1], await body(req)),
        );
    }
    if (parts.length === 3 && parts[1] === "aliases" && parts[2] === "lookup")
      return json(await lookupResellerAliases(a, parts[0], await body(req)));
    const write = writes.get(path);
    if (write) return json(await write(a, await body(req)));
    throw new ShopError("Not found", 404);
  }

  if (!parts.length) return json(await resellerOverview(a));
  if (path === "settings") return json(await resellerSettings(a));
  if (path === "product-holdings") {
    const params = new URL(req.url).searchParams;
    if ([...params.keys()].some((key) => key !== "productId"))
      throw new ShopError("Use productId to filter product holdings");
    return json(
      await resellerProductHoldings(a, {
        productIds: params.getAll("productId"),
      }),
    );
  }
  if (parts.length === 1) return json(await resellerDetail(a, parts[0]));
  if (parts.length === 2 && parts[0] === "deliveries")
    return json(await resellerDeliveryDetail(a, parts[1]));
  if (parts.length === 2 && parts[0] === "documents") {
    const { content, document } = await readResellerDocument(a, parts[1]);
    const type = document.contentType;
    const extension =
      type === XLSX ? "xlsx" : type === CSV ? "csv" : type.split("/")[1];
    return privateDocument(
      content,
      type,
      `document.${extension}`,
      type.startsWith("image/"),
    );
  }
  if (
    parts.length === 3 &&
    parts[0] === "deliveries" &&
    parts[2] === "note.pdf"
  )
    return privateDocument(
      await downloadResellerDeliveryNote(a, parts[1]),
      "application/pdf",
      brandFilename("consignment-delivery-note.pdf"),
    );
  if (parts.length === 2 && parts[1] === "statement.pdf")
    return privateDocument(
      await downloadResellerStatement(a, parts[0]),
      "application/pdf",
      brandFilename("reseller-statement.pdf"),
    );
  if (parts.length === 2 && parts[1] === "import-profiles")
    return json(await listResellerImportProfiles(a, parts[0]));
  if (parts.length === 2 && parts[1] === "sales-review")
    return json(
      await manualSalesReview(
        a,
        parts[0],
        new URL(req.url).searchParams.get("periodEnd") ?? undefined,
      ),
    );
  if (parts.length === 2 && parts[1] === "holdings.csv")
    return csvDownload(
      await resellerHoldingsCsv(a, parts[0]),
      brandFilename("reseller-holdings.csv"),
    );
  if (parts.length === 2 && parts[1] === "account.csv")
    return csvDownload(
      await resellerAccountCsv(a, parts[0]),
      brandFilename("reseller-account.csv"),
    );
  throw new ShopError("Not found", 404);
}
