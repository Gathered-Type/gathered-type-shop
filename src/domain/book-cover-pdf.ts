export const COVER_PDF_MAX_BYTES = 20 * 1024 * 1024;
export const COVER_PDF_MAX_PAGES = 20;
export type CoverCrop = { x: number; y: number; width: number; height: number };
export type CoverPdf = {
  image: string;
  width: number;
  height: number;
  page: number;
  pages: number;
  layout: "front" | "spread-right";
  front: CoverCrop;
  back: CoverCrop | null;
  spine: CoverCrop | null;
  notes: string[];
};
