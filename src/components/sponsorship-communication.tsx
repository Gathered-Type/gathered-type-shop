"use client";

import brand from "@/domain/brand.json";
import { SkeletonText } from "./ui/loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { api } from "./shop";
import { Button } from "./ui/button";
import { sponsorshipEmailLabels } from "@/domain/sponsorship-emails";
import type { SponsorshipEmailStage } from "@/domain/sponsorship-emails";
type Communication = {
  recipient: string;
  validEmail: boolean;
  locale: string;
  paused: boolean;
  local: boolean;
  messages: {
    id: string;
    stage: string;
    state: string;
    tries: number;
    createdAt: string;
    outcome?: string;
    reason?: string;
  }[];
};
export function SponsorshipCommunication({ orderId }: { orderId: string }) {
  const read = useStaffRead<Communication>(orderId, (id, signal) =>
    api(
      `sponsorship/communication?orderId=${encodeURIComponent(id)}`,
      undefined,
      { signal },
    ),
  );
  const data = read.data;
  function status(m: Communication["messages"][number]) {
    if (m.state === "failed") return "Needs attention — delivery failed";
    if (m.state === "pending")
      return data?.paused
        ? "Paused — kept in the email queue"
        : m.tries
          ? "Waiting to retry"
          : "Queued for email";
    if (m.outcome === "accepted")
      return data?.local
        ? "Accepted by local test inbox"
        : "Accepted by email provider";
    if (m.outcome === "skipped")
      return m.reason === "superseded"
        ? "Not sent — request moved to a later stage"
        : "Not sent — no valid email address";
    return "Processed — original delivery result unavailable";
  }
  return (
    <section
      className="sponsorship-communication"
      aria-labelledby="sponsorship-communication-heading"
    >
      <h3 id="sponsorship-communication-heading">
        Communication with the requester
      </h3>
      <StaffReadStatus
        {...read}
        label="Loading email status…"
        indicator={
          <>
            <p>
              <strong>
                <SkeletonText>Email:</SkeletonText>
              </strong>{" "}
              <SkeletonText>reader@example.test · English</SkeletonText>
            </p>
            <p>
              <SkeletonText>
                Email only. The phone number is for staff follow-up; the shop
                does not send automatic SMS. Private staff notes are never
                included.
              </SkeletonText>
            </p>
            <details>
              <summary>
                <SkeletonText>What they receive at each stage</SkeletonText>
              </summary>
            </details>
            <h4>
              <SkeletonText>Email activity for this request</SkeletonText>
            </h4>
            <ul className="sponsorship-email-activity">
              <li>
                <strong>
                  <SkeletonText>Price offer</SkeletonText>
                </strong>
                <span>
                  <SkeletonText>Queued for email</SkeletonText>
                </span>
                <time>
                  <SkeletonText>Queued 19 Nov 2026</SkeletonText>
                </time>
              </li>
            </ul>
          </>
        }
      />
      {data ? (
        <>
          <p>
            <strong>Email:</strong> {data.recipient || "No email address saved"}{" "}
            · {data.locale === "km" ? "Khmer" : "English"}
          </p>
          <p>
            Email only. The phone number is for staff follow-up; the shop does
            not send automatic SMS. Private staff notes are never included.
          </p>
          {!data.validEmail ? (
            <p role="status">
              This request has no valid email address. Contact the requester
              directly; a queued email cannot reach them.
            </p>
          ) : null}
          {data.paused ? (
            <p role="status">
              Email delivery is paused. Messages stay queued until it is resumed
              in Settings → Email delivery.
            </p>
          ) : null}
          <details>
            <summary>What they receive at each stage</summary>
            <ul>
              <li>
                <strong>Request submitted:</strong> automatic acknowledgment
                with their requested books and a protected request link.
              </li>
              <li>
                <strong>Your decision:</strong> the approved or regular prices,
                your message below, a 30-day expiry and a link to confirm or
                cancel. Saving a private note sends nothing.
              </li>
              <li>
                <strong>Customer confirms:</strong> automatic confirmation and
                the next payment step, if anything is due.
              </li>
              <li>
                <strong>Request cancelled:</strong> automatic cancellation
                message.
              </li>
              <li>
                <strong>Payment confirmed or accepted free order:</strong> an
                automatic sponsorship receipt email. Offer expiry alone sends no
                email.
              </li>
            </ul>
          </details>
          <h4>Email activity for this request</h4>
          {data.messages.length ? (
            <ul className="sponsorship-email-activity">
              {data.messages.map((m) => (
                <li key={m.id}>
                  <strong>
                    {sponsorshipEmailLabels[m.stage as SponsorshipEmailStage] ||
                      (m.stage === "offer"
                        ? "Price offer"
                        : m.stage === "paid"
                          ? "Payment receipt"
                          : "Order update")}
                  </strong>
                  <span>{status(m)}</span>
                  <time dateTime={m.createdAt}>
                    Queued{" "}
                    {new Intl.DateTimeFormat("en-GB", {
                      timeZone: brand.operations.timeZone,
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(m.createdAt))}
                    {brand.site.copy.offerTimeZone ? ` (${brand.site.copy.offerTimeZone})` : ""}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <p>No customer emails are recorded for this request.</p>
          )}
          <p className="muted">
            Provider acceptance does not confirm arrival or that the email was
            read.
          </p>
        </>
      ) : null}
      <Button type="button" onClick={read.reload}>
        Refresh email status
      </Button>{" "}
      <a
        href="/staff#settings/sponsorship-emails"
        target="_blank"
        rel="noopener noreferrer"
      >
        Edit default emails (new tab)
      </a>
    </section>
  );
}
