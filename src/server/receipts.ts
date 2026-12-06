import path from "node:path";
import brand from "@/server/installation.json";
import sharp from "sharp";
import { z } from "zod";
import { pool } from "./db";
import { ShopError } from "./auth";
import { storeDetailsSchema } from "@/domain/store-details";
import { pickupContact } from "@/domain/pickup";
import { originalReceiptIdentity } from "./receipt-identity";
import { receiptIdentitySchema, } from "@/domain/receipts";

const configuredReceiptDefaults = {
  ...originalReceiptIdentity,
  displayName: brand.name.en,
};
let configuredLogo: Promise<string> | undefined;

export async function receiptIdentity(db: Pick<typeof pool, "query"> = pool) {
  const row = (
    await db.query("SELECT data FROM shop.settings WHERE key='receipts'")
  ).rows[0];
  if (row) return receiptIdentitySchema.parse(row.data);
  const logo =
    brand.logo === originalReceiptIdentity.logo
      ? originalReceiptIdentity.logo
      : await (configuredLogo ??= sharp(
          path.join(process.cwd(), "public", brand.logo),
        )
          .resize(360, 144, { fit: "inside", withoutEnlargement: true })
          .png({ compressionLevel: 9 })
          .toBuffer()
          .then((bytes) =>
            receiptIdentitySchema.shape.logo.parse(
              `data:image/png;base64,${bytes.toString("base64")}`,
            ),
          )
          .catch((error) => {
            configuredLogo = undefined;
            throw error;
          }));
  return { ...configuredReceiptDefaults, logo };
}
export async function storeDetails(db: Pick<typeof pool, "query"> = pool) {
  const row = (
    await db.query("SELECT data FROM shop.settings WHERE key='receipts'")
  ).rows[0];
  return storeDetailsSchema.parse(row?.data ?? configuredReceiptDefaults);
}
export async function shopPickupContact(db: Pick<typeof pool, "query"> = pool) {
  return pickupContact(await storeDetails(db));
}
export async function normalizeReceiptIdentity(data: unknown) {
  const input = receiptIdentitySchema
    .omit({ logo: true })
    .extend({ logo: z.string().max(1500000) })
    .parse(data);
  let logo = input.logo;
  if (logo && logo !== originalReceiptIdentity.logo) {
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(logo))
      throw new ShopError("Upload a PNG, JPEG or WebP logo (up to 1 MB)");
    const bytes = Buffer.from(logo.split(",")[1], "base64");
    if (bytes.length > 1048576)
      throw new ShopError("Choose a logo smaller than 1 MB");
    try {
      const image = await sharp(bytes, {
        limitInputPixels: 16000000,
        animated: false,
      })
        .rotate()
        .resize(600, 240, { fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
      if (image.length > 250000) throw Error("too large");
      logo = `data:image/png;base64,${image.toString("base64")}`;
    } catch {
      throw new ShopError(
        "This logo could not be prepared. Try a smaller PNG, JPEG or WebP image.",
      );
    }
  }
  return receiptIdentitySchema.parse({ ...input, logo });
}
