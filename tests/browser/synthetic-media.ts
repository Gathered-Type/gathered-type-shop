import type { APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { coverPdf } from "../fixtures/cover-pdfs";

export async function uploadTestCover(request: APIRequestContext, origin: string) {
  const buffer = await sharp({
    create: { width: 160, height: 240, channels: 3, background: "#365e55" },
  }).png().toBuffer();
  const response = await request.post("/api/media", {
    headers: { Origin: origin },
    multipart: {
      _payload: JSON.stringify({ alt: "Synthetic book cover" }),
      file: { name: `test-${crypto.randomUUID()}.png`, mimeType: "image/png", buffer },
    },
  });
  if (!response.ok()) throw new Error(`Test cover upload failed: ${await response.text()}`);
  return new URL((await response.json()).doc.url, origin).pathname;
}

export async function uploadTestPdf(request: APIRequestContext, origin: string) {
  const response = await request.post("/api/media", {
    headers: { Origin: origin },
    multipart: {
      _payload: JSON.stringify({ alt: "Synthetic test PDF" }),
      file: {
        name: `test-${crypto.randomUUID()}.pdf`,
        mimeType: "application/pdf",
        buffer: Buffer.from(await coverPdf({ frontOnly: true })),
      },
    },
  });
  if (!response.ok()) throw new Error(`Test PDF upload failed: ${await response.text()}`);
  return (await response.json()).doc.url as string;
}
