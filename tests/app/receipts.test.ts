import brand from "../../src/server/installation.json";
import { expect, it } from "vitest";
import sharp from "sharp";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";
import { receiptIdentitySchema, } from "../../src/domain/receipts";
import { normalizeReceiptIdentity } from "../../src/server/receipts";

it("keeps the legal business separate and rejects unsafe snapshot images", () => {
  expect(
    receiptIdentitySchema.parse({
      ...originalReceiptIdentity,
      legalName: "Different legal business",
    }).displayName,
  ).toBe(brand.name.en);
  for (const logo of [
    "https://external.test/logo.png",
    "javascript:alert(1)",
    "data:image/svg+xml;base64,PHN2Zz4=",
  ])
    expect(
      receiptIdentitySchema.safeParse({ ...originalReceiptIdentity, logo })
        .success,
    ).toBe(false);
  expect(
    receiptIdentitySchema.safeParse({
      ...originalReceiptIdentity,
      displayName: "   ",
    }).success,
  ).toBe(false);
});
it("prepares a self-contained bounded receipt logo and rejects corrupt images", async () => {
  const data = await sharp({
    create: { width: 1000, height: 500, channels: 4, background: "#cf4c28" },
  })
    .png()
    .toBuffer();
  const identity = await normalizeReceiptIdentity({
    ...originalReceiptIdentity,
    logo: `data:image/png;base64,${data.toString("base64")}`,
  });
  const meta = await sharp(
    Buffer.from(identity.logo.split(",")[1], "base64"),
  ).metadata();
  expect(meta.width).toBeLessThanOrEqual(600);
  expect(meta.height).toBeLessThanOrEqual(240);
  expect(identity.logo.length).toBeLessThan(350000);
  await expect(
    normalizeReceiptIdentity({
      ...originalReceiptIdentity,
      logo: "data:image/png;base64,AAAA",
    }),
  ).rejects.toThrow("could not be prepared");
  await expect(
    normalizeReceiptIdentity({
      ...originalReceiptIdentity,
      logo: "https://external.test/image.png",
    }),
  ).rejects.toThrow("Upload a PNG");
});
