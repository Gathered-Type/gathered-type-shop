import { notFound } from "next/navigation";
import type { Locale } from "@/domain/types";

export function storefrontChannel(code: string): Locale {
  if (code === "en" || code === "km") return code;
  notFound();
}

// Next can supply the encoded segment when rendering and its decoded value for metadata.
export function storefrontSlug(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
