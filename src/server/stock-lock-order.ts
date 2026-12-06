import { Buffer } from "node:buffer";

/** PostgreSQL's UTF-8 COLLATE "C" order, including supplementary characters. */
export function compareStockProductIds(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}
