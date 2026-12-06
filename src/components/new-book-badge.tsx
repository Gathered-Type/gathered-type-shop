import type { Locale } from "@/domain/types";

export function NewBookBadge({ locale }: { locale: Locale }) {
  return (
    <span className="new-book-badge">
      <span>{locale === "km" ? "ថ្មី" : "New"}</span>
    </span>
  );
}
