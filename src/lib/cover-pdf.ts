import { requestJson } from "./shop-api";
import { COVER_PDF_MAX_BYTES, type CoverPdf } from "@/domain/book-cover-pdf";
import { cropImage, type ImageCrop } from "@/components/ui/image-cropper";

export async function readCoverPdf(file: File, page = 1): Promise<CoverPdf> {
  if (file.size > COVER_PDF_MAX_BYTES)
    throw Error("Cover PDFs must be 20 MB or smaller.");
  return requestJson(`/shop-api/book-cover-pdf?page=${page}`, {
    method: "POST",
    body: file,
    headers: { "Content-Type": "application/pdf" },
    credentials: "same-origin",
  });
}
export function pdfCoverFile(pdf: CoverPdf, crop: ImageCrop, name: string) {
  if (crop.width < 400 || crop.height < 400)
    throw Error("Choose a front cover area at least 400 pixels wide and tall.");
  return cropImage(pdf.image, crop, {
    type: "image/jpeg",
    quality: 0.95,
    name,
  });
}
export const coverCropKey = (crop: ImageCrop) =>
  JSON.stringify([
    Math.round(crop.x),
    Math.round(crop.y),
    Math.round(crop.width),
    Math.round(crop.height),
    crop.rotation || 0,
    !!crop.flipX,
    !!crop.flipY,
  ]);
