"use client";

import brand from "@/domain/brand.json";
import { Button } from "@/components/ui/button";
import type { Order, Locale } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { StatusIcon, StatusMessage } from "./ui/status-message";
export function SponsorshipStatus({
  order: o,
  locale,
  busy,
  onRespond,
}: {
  order: Order;
  locale: Locale;
  busy: boolean;
  onRespond: (action: "confirm" | "cancel") => void;
}) {
  const s = o.sponsorship;
  if (!s) return null;
  const km = locale === "km",
    expired =
      s.status === "expired" ||
      (s.status === "offered" && Date.parse(s.expiresAt || "") <= Date.now());
  if (s.status === "accepted")
    return (
      <StatusMessage>
        {km
          ? "អ្នកបានបញ្ជាក់តម្លៃដែលបានផ្តល់។"
          : "You confirmed the reviewed price."}
      </StatusMessage>
    );
  if (s.status === "cancelled")
    return (
      <StatusMessage tone="info">
        {km
          ? "សំណើត្រូវបានបោះបង់។ មិនត្រូវបង់ប្រាក់ទេ។"
          : "This request was cancelled. No payment is due."}
      </StatusMessage>
    );
  const tone = expired
    ? "warning"
    : s.status === "pending"
      ? "progress"
      : "info";
  return (
    <section className="sponsorship-status">
      <div
        className="sponsorship-acknowledgement status-surface"
        data-tone={tone}
      >
        <StatusIcon tone={tone} />
        <div>
          <h2>
            {expired
              ? km
                ? "តម្លៃនេះផុតសុពលភាពហើយ"
                : "This offer has expired"
              : s.status === "pending"
                ? km
                  ? "កំពុងរង់ចាំការពិនិត្យសំណើ"
                  : "Your request is awaiting review"
                : km
                  ? "ពិនិត្យតម្លៃដែលយើងអាចផ្តល់"
                  : "Review the price we can offer"}
          </h2>
          <p>
            {expired
              ? km
                ? "សូមទាក់ទងហាងសម្រាប់តម្លៃថ្មី ឬបោះបង់សំណើនេះ។"
                : "Contact the shop for a new offer, or cancel this request."
              : s.status === "pending"
                ? km
                  ? "យើងនឹងផ្ញើអ៊ីមែលពេលពិនិត្យរួច។ មិនទាន់ត្រូវបង់ប្រាក់ទេ។"
                  : "We will email you when the review is complete. There is no payment to make yet."
                : s.decision === "declined"
                  ? km
                    ? "យើងមិនអាចអនុម័តការឧបត្ថម្ភបានទេ។ អ្នកអាចបញ្ជាក់ការទិញក្នុងតម្លៃធម្មតា ឬបោះបង់។"
                    : "We could not approve sponsorship. You can confirm the order at the regular price or cancel it."
                  : km
                    ? "សូមពិនិត្យតម្លៃខាងក្រោម។ បញ្ជាក់តម្លៃនេះ មុនពេលបង់ប្រាក់ ឬបោះបង់ ប្រសិនបើមិនសមស្រប។"
                    : "Please review the price below. Confirm it before payment, or cancel if it does not work for you."}
          </p>
        </div>
      </div>
      {s.note ? <p className="decision-note">{s.note}</p> : null}
      {s.lines.map((l) => {
        const q = (s.offeredQuote || s.requestedQuote).lines.find(
          (x) => x.productId === l.productId,
        );
        return (
          <div className="request-line" key={l.productId}>
            <strong>{q?.title}</strong>
            <p>
              {km
                ? "តម្លៃដែលអ្នកបានស្នើក្នុងមួយក្បាល"
                : "You requested per copy"}
              : {formatMoney(l.requestedUnit)}
              {s.offeredQuote ? (
                <>
                  {" "}
                  · {km ? "តម្លៃដែលបានផ្តល់" : "Offered price"}:{" "}
                  <strong>{formatMoney(q?.unit ?? l.regularUnit)}</strong>
                </>
              ) : null}
            </p>
            {s.status === "pending" ? (
              <>
                <p>{l.reason}</p>
                <small>
                  {km
                    ? "បានស្វែងរកការឧបត្ថម្ភផ្សេង"
                    : "Sought sponsorship elsewhere"}
                  :{" "}
                  {l.soughtElsewhere
                    ? km
                      ? "បាទ/ចាស"
                      : "Yes"
                    : km
                      ? "ទេ"
                      : "No"}
                </small>
              </>
            ) : null}
          </div>
        );
      })}
      {s.expiresAt ? (
        <p>
          {km ? "សុពលភាពតម្លៃរហូតដល់" : "Offer valid until"}{" "}
          <time dateTime={s.expiresAt}>
            {new Intl.DateTimeFormat(km ? "km-KH" : "en-GB", {
              timeZone: brand.operations.timeZone,
              dateStyle: "long",
            }).format(new Date(s.expiresAt))}
          </time>{" "}
          ({km ? "៣០ ថ្ងៃ" : "30 days"}).
        </p>
      ) : null}
      <div className="actions no-print">
        {s.status === "offered" && !expired ? (
          <Button
            variant="default"
            className="button"
            disabled={busy}
            onClick={() => onRespond("confirm")}
          >
            {km ? "បញ្ជាក់តម្លៃនេះ និងបន្ត" : "Confirm this price and continue"}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          className="secondary"
          disabled={busy}
          onClick={() => onRespond("cancel")}
        >
          {km ? "បោះបង់សំណើ" : "Cancel this request"}
        </Button>
      </div>
    </section>
  );
}
