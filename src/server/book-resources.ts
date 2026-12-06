import installation from "./installation.json";
import { bookResources, type VerifiedReadingFiles } from "@/domain/book-resources";

export const verifiedReadingFiles: VerifiedReadingFiles =
  installation.site.verifiedReadingFiles as VerifiedReadingFiles;

export function installedBookResources(product: Parameters<typeof bookResources>[0]) {
  return bookResources(product, verifiedReadingFiles);
}
