"use client";

import brand from "@/domain/brand.json";
import { SkeletonForm } from "./ui/loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { WizardSteps } from "./wizard-steps";
import { ChevronDown } from "lucide-react";
import type { Product } from "@/domain/types";
import { isOrderable } from "@/domain/catalog";
import { signupPhone } from "@/domain/download-signups";
import { z } from "zod";
import { useEffect, useRef, useState } from "react";
import type { StaffSponsorshipOrder } from "@/domain/sponsorship";
import {
  sponsorshipCosts,
  sponsorshipDiscount,
  sponsorshipDiscountPrice,
  sponsorshipPreview,
} from "@/domain/sponsorship";
import { api } from "./shop";
import { SponsorshipCommunication } from "./sponsorship-communication";
import { SponsorshipEmailPreview } from "./sponsorship-email-preview";
import type { SponsorshipEmailPreview as EmailPreview } from "@/domain/sponsorship-emails";
import { SponsorshipStaffNotes } from "./sponsorship-staff-notes";
import { formatMoney, parseMoney } from "@/domain/money";
import "./sponsorship-emails.css";
import "./sponsorship-review.css";

type Choice = "requested" | "custom" | "declined";
function Costs({
  costs,
  support,
  regularBooks,
  title,
  request = false,
  method,
}: {
  costs: { books: number; bookTax: number; delivery: number; total: number };
  support: number;
  regularBooks: number;
  title: string;
  request?: boolean;
  method: "pickup" | "delivery";
}) {
  return (
    <section className="sponsorship-costs" aria-label={title}>
      {!request ? <h3>{title}</h3> : null}
      <dl>
        <div className="sponsorship-cost-total">
          <dt>Customer would pay</dt>
          <dd>{formatMoney(costs.total)}</dd>
        </div>
        <div className="sponsorship-cost-breakdown">
          <dt className="sr-only">Customer total breakdown</dt>
          <dd>
            <span>Books {formatMoney(costs.books)}</span>
            {costs.bookTax > 0 ? (
              <span>+ Book tax {formatMoney(costs.bookTax)}</span>
            ) : null}
            <span>
              + {method === "pickup" ? "Pickup" : "Delivery"}{" "}
              {formatMoney(costs.delivery)}
            </span>
          </dd>
        </div>
        <div>
          <dt>
            {request
              ? "Total requested sponsorship"
              : "Total sponsorship offered"}
          </dt>
          <dd>
            {formatMoney(support)}
            {!request ? (
              <span className="sponsorship-discount">
                {" "}
                · {sponsorshipDiscount(regularBooks, costs.books).label} off
                books
              </span>
            ) : null}
          </dd>
        </div>
      </dl>
    </section>
  );
}
export function SponsorshipReview({
  order: o,
  products,
  busy,
  onReview,
  onAddNote,
  onEmailPreviewLoaded,
}: {
  order: StaffSponsorshipOrder;
  products: Product[];
  busy: boolean;
  onReview: (data: Record<string, unknown>) => Promise<boolean>;
  onAddNote: (data: Record<string, unknown>) => Promise<boolean>;
  onEmailPreviewLoaded?: () => void;
}) {
  const s = o.sponsorship!;
  const phone = o.customer.phone?.trim();
  const phoneNumber = phone ? signupPhone(phone) : null;
  const email = o.customer.email?.trim();
  const emailHref =
    email && z.email().safeParse(email).success
      ? `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`
      : undefined;
  const unavailable = s.requestedQuote.lines.filter((l) => {
    const base = products.find((p) => p.id === l.productId);
    const p = base
      ? { ...base, ...base.localePolicies?.[o.locale] }
      : undefined;
    return (
      !p ||
      !isOrderable(p) ||
      (!p.backorder &&
        (p.managed || p.components.length > 0) &&
        (p.available ?? 0) < l.quantity)
    );
  });
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<Choice>(
    s.offeredQuote ? "custom" : "requested",
  );
  const [noteDraft, setNoteDraft] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      s.lines.map((l) => [
        l.productId,
        (
          (s.offeredQuote?.lines.find((x) => x.productId === l.productId)
            ?.unit ?? l.requestedUnit) / 100
        ).toFixed(2),
      ]),
    ),
  );
  const [discountDrafts, setDiscountDrafts] = useState<Record<string, string>>(
    {},
  );
  function discountValue(productId: string, regular: number) {
    if (discountDrafts[productId] !== undefined)
      return discountDrafts[productId];
    try {
      return sponsorshipDiscount(regular, parseMoney(prices[productId])).value;
    } catch {
      return "";
    }
  }
  function clearDiscountDraft(productId: string) {
    setDiscountDrafts((d) => {
      const next = { ...d };
      delete next[productId];
      return next;
    });
  }
  // Each decision keeps its own message draft when staff go back to compare choices.
  const [messages, setMessages] = useState<Partial<Record<Choice, string>>>(
    () => (s.note ? { custom: s.note } : {}),
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [error, setError] = useState("");
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const decision = choice === "declined" ? "declined" : "approved";
  const message = messages[choice];
  function goStep(next: number) {
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function choose(next: Choice) {
    setChoice(next);
    setPreviewOpen(false);
    goStep(1);
  }
  let proposed: ReturnType<typeof sponsorshipPreview> | undefined;
  let priceError = "";
  let offeredPrices: Record<string, number> = {};
  try {
    if (choice === "custom")
      for (const l of s.lines)
        if (discountDrafts[l.productId] !== undefined)
          sponsorshipDiscountPrice(l.regularUnit, discountDrafts[l.productId]);
    offeredPrices = Object.fromEntries(
      s.lines.map((l) => [
        l.productId,
        choice === "declined"
          ? l.regularUnit
          : choice === "requested"
            ? l.requestedUnit
            : parseMoney(prices[l.productId]),
      ]),
    );
    proposed = sponsorshipPreview(s, offeredPrices);
  } catch (e) {
    priceError = (e as Error).message;
  }
  const draft =
    proposed && (message === undefined || !!message.trim())
      ? {
          version: s.version,
          decision,
          prices: decision === "declined" ? {} : offeredPrices,
          note: "",
          ...(message !== undefined ? { emailMessage: message.trim() } : {}),
        }
      : null;
  const signature = draft ? JSON.stringify(draft) : "";
  const previewRead = useStaffRead<EmailPreview>(
    step > 0 && signature ? JSON.stringify([o.id, signature]) : null,
    (key, signal) => {
      const [orderId, requested] = JSON.parse(key);
      return api(
        "sponsorship/email-preview",
        { orderId, decisionDraft: JSON.parse(requested) },
        { signal },
      );
    },
    {
      debounce: 250,
      errorMessage: (failure) =>
        (failure as { status?: number }).status
          ? (failure as Error).message
          : "Could not load the email. Nothing was sent. Try again.",
    },
  );
  const preview = previewRead.data;
  const previewCurrent = Boolean(preview);
  const loading = previewRead.loading;
  useEffect(() => {
    if (!preview) return;
    setError("");
    setRefreshNeeded(false);
    onEmailPreviewLoaded?.();
  }, [preview, onEmailPreviewLoaded]);
  const expired =
    s.status === "expired" ||
    (s.status === "offered" && Date.parse(s.expiresAt || "") <= Date.now());
  const requestDetails = (
    <div className="sponsorship-request-details">
      {s.lines.map((l) => {
        const line = s.requestedQuote.lines.find(
          (x) => x.productId === l.productId,
        )!;
        return (
          <section className="request-line" key={l.productId}>
            <div className="sponsorship-book-overview">
              <h3>
                {line.quantity} × {line.title}
              </h3>
              <dl className="sponsorship-line-prices">
                <div>
                  <dt>
                    Regular / copy
                    {s.regularQuote.taxMode === "added" ? " (before tax)" : ""}
                  </dt>
                  <dd>{formatMoney(l.regularUnit)}</dd>
                </div>
                <div>
                  <dt>Requested / copy</dt>
                  <dd>
                    <strong>{formatMoney(l.requestedUnit)}</strong>
                  </dd>
                </div>
                <div>
                  <dt>Discount</dt>
                  <dd>
                    {sponsorshipDiscount(l.regularUnit, l.requestedUnit).label}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="sponsorship-request-reason">
              <h4>Why they need help</h4>
              <p>{l.reason}</p>
            </div>
            <p className="sponsorship-elsewhere">
              Asked for sponsorship elsewhere:{" "}
              <strong>{l.soughtElsewhere ? "Yes" : "No"}</strong>
            </p>
          </section>
        );
      })}
      {s.regularQuote.lines.some(
        (l) => !s.lines.some((r) => r.productId === l.productId),
      ) ? (
        <section className="sponsorship-other-books">
          <h3>Other books at regular price</h3>
          <ul>
            {s.regularQuote.lines
              .filter((l) => !s.lines.some((r) => r.productId === l.productId))
              .map((l) => (
                <li key={l.productId}>
                  {l.quantity} × {l.title} · {formatMoney(l.unit)} per copy
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      {o.customer.notes?.trim() ? (
        <section
          className="sponsorship-request-reason"
          aria-label="Customer message"
        >
          <h3>Additional customer message</h3>
          <p>{o.customer.notes}</p>
        </section>
      ) : null}
    </div>
  );
  const action =
    choice === "declined"
      ? "Send decline"
      : choice === "custom"
        ? "Send revised offer"
        : "Send approval";
  return (
    <Form
      className="sponsorship-review"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          step === 0 ||
          busy ||
          noteDraft ||
          !draft ||
          !previewCurrent ||
          loading
        )
          return;
        try {
          const saved = await onReview({
            orderId: o.id,
            ...draft,
            emailTemplateVersion: preview!.templateVersion,
          });
          if (!saved) setRefreshNeeded(true);
        } catch (e) {
          setError((e as Error).message);
        }
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        Review sponsorship · {o.reference}
      </h2>
      <WizardSteps
        steps={["Evaluate request", "Confirm & send"]}
        current={step}
      />
      <p className="sponsorship-requester">
        <strong>{o.customer.name}</strong>
        {phone ? (
          phoneNumber ? (
            <a href={`tel:${phoneNumber}`} aria-label={`Call ${phone}`}>
              {phone}
            </a>
          ) : (
            <span>{phone}</span>
          )
        ) : null}
        {email ? (
          emailHref ? (
            <a href={emailHref} aria-label={`Email ${email}`}>
              {email}
            </a>
          ) : (
            <span>{email}</span>
          )
        ) : null}
      </p>
      {unavailable.length ? (
        <p role="status" className="error">
          Not enough stock for:{" "}
          {unavailable.map((l) => `${l.quantity} × ${l.title}`).join(", ")}.
          Restock before approving. You can still decline this request.
        </p>
      ) : null}
      {s.offeredQuote ? (
        <p className="sponsorship-existing-offer">
          {expired ? "Offer expired" : "Awaiting customer confirmation"} ·
          Current offer total:{" "}
          <strong>{formatMoney(s.offeredQuote.total)}</strong>
          {s.expiresAt ? (
            <>
              {" "}
              · {expired ? "Expired" : "Expires"}{" "}
              {new Intl.DateTimeFormat("en-GB", {
                timeZone: brand.operations.timeZone,
                dateStyle: "medium",
              }).format(new Date(s.expiresAt))}
              {brand.site.copy.offerTimeZone ? ` (${brand.site.copy.offerTimeZone})` : ""}
            </>
          ) : null}
        </p>
      ) : null}
      {step === 0 ? (
        <>
          {requestDetails}
          <Costs
            title="What the customer is requesting"
            request
            method={s.requestedQuote.method}
            costs={sponsorshipCosts(s.requestedQuote)}
            support={s.regularQuote.total - s.requestedQuote.total}
            regularBooks={sponsorshipCosts(s.regularQuote).books}
          />
          <section
            className="sponsorship-choose"
            aria-label="Choose a sponsorship decision"
          >
            <h3>Can we grant this sponsorship?</h3>
            <div className="sponsorship-decision-actions">
              <Button
                type="button"
                variant="default"
                disabled={busy || unavailable.length > 0}
                onClick={() => choose("requested")}
              >
                Approve requested amount
              </Button>
              <Button
                type="button"
                disabled={busy || unavailable.length > 0}
                onClick={() => choose("custom")}
              >
                Offer a different amount
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => choose("declined")}
              >
                Decline sponsorship
              </Button>
            </div>
            <p className="muted">
              Next: check the total and send the decision. Nothing is sent yet.
            </p>
          </section>
        </>
      ) : (
        <>
          <h3 className="sponsorship-choice-title">
            {choice === "declined"
              ? "Decline sponsorship — offer regular prices"
              : choice === "custom"
                ? "Offer a different amount"
                : "Approve the customer's requested contribution"}
          </h3>
          {choice === "custom" ? (
            <fieldset disabled={busy} className="sponsorship-offer-prices">
              {s.lines.map((l) => (
                <div
                  className="sponsorship-offer-book"
                  key={l.productId}
                  role="group"
                  aria-label={
                    s.requestedQuote.lines.find(
                      (x) => x.productId === l.productId,
                    )?.title
                  }
                >
                  {s.lines.length > 1 ? (
                    <h4>
                      {
                        s.requestedQuote.lines.find(
                          (x) => x.productId === l.productId,
                        )?.title
                      }
                    </h4>
                  ) : null}
                  <p className="muted">
                    Regular price: {formatMoney(l.regularUnit)} per copy
                  </p>
                  <div className="sponsorship-offer-fields">
                    <FormLabel>
                      Discount to offer (%)
                      <Input
                        name={`discount-${l.productId}`}
                        inputMode="decimal"
                        required
                        value={discountValue(l.productId, l.regularUnit)}
                        onChange={(e) => {
                          const value = e.target.value;
                          setDiscountDrafts((d) => ({
                            ...d,
                            [l.productId]: value,
                          }));
                          try {
                            const unit = sponsorshipDiscountPrice(
                              l.regularUnit,
                              value,
                            );
                            setPrices((p) => ({
                              ...p,
                              [l.productId]: (unit / 100).toFixed(2),
                            }));
                          } catch {
                            // Invalid percentage drafts block preview and sending below.
                          }
                        }}
                        onBlur={() => {
                          try {
                            sponsorshipDiscountPrice(
                              l.regularUnit,
                              discountDrafts[l.productId] ??
                                discountValue(l.productId, l.regularUnit),
                            );
                            clearDiscountDraft(l.productId);
                          } catch {
                            // Keep invalid input visible so staff can correct it.
                          }
                        }}
                      />
                    </FormLabel>
                    <FormLabel>
                      Price we can offer per copy (USD)
                      <Input
                        name={l.productId}
                        aria-label={
                          s.lines.length === 1
                            ? "Price we can offer per copy (USD)"
                            : undefined
                        }
                        inputMode="decimal"
                        required
                        value={prices[l.productId]}
                        onChange={(e) => {
                          clearDiscountDraft(l.productId);
                          setPrices((p) => ({
                            ...p,
                            [l.productId]: e.target.value,
                          }));
                        }}
                      />
                    </FormLabel>
                  </div>
                </div>
              ))}
              <p className="muted">
                Edit either field. Prices round to cents; the discount updates
                to match. Delivery stays unchanged.
              </p>
            </fieldset>
          ) : null}
          {proposed ? (
            <Costs
              title="Decision summary"
              method={s.regularQuote.method}
              costs={{
                books: proposed.subtotal,
                bookTax: proposed.tax ?? 0,
                delivery: proposed.shipping,
                total: proposed.total,
              }}
              support={proposed.support}
              regularBooks={sponsorshipCosts(s.regularQuote).books}
            />
          ) : null}
          {priceError ? (
            <p role="alert" className="error">
              {priceError}
            </p>
          ) : null}
          <section
            className="sponsorship-outgoing-message"
            aria-label="Customer email"
          >
            <p>
              The {o.locale === "km" ? "Khmer" : "English"} email will go to{" "}
              <strong>{o.customer.email || "the requester"}</strong>.
            </p>
            <p className="muted">
              {message === undefined
                ? "Using the default email."
                : "Using your edited message for this decision."}
            </p>
            <div className="sponsorship-email-actions">
              <Button
                type="button"
                aria-expanded={previewOpen}
                disabled={!previewCurrent || loading}
                onClick={() => setPreviewOpen((v) => !v)}
              >
                {previewOpen ? "Hide preview" : "Preview email"}
              </Button>
              {message === undefined ? (
                <Button
                  type="button"
                  disabled={!previewCurrent || loading || busy}
                  onClick={() =>
                    setMessages((m) => ({
                      ...m,
                      [choice]: preview!.message,
                    }))
                  }
                >
                  Edit message
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setMessages((m) => ({ ...m, [choice]: undefined }))
                  }
                >
                  Use default email
                </Button>
              )}
            </div>
            {message !== undefined ? (
              <div className="sponsorship-message-editor">
                <FormLabel htmlFor="sponsorship-customer-message">
                  Message to the customer
                </FormLabel>
                <Textarea
                  id="sponsorship-customer-message"
                  name="emailMessage"
                  autoComplete="off"
                  rows={4}
                  required
                  maxLength={3000}
                  disabled={busy}
                  value={message}
                  aria-invalid={!message.trim()}
                  aria-describedby={
                    !message.trim() ? "sponsorship-message-error" : undefined
                  }
                  onChange={(e) =>
                    setMessages((m) => ({ ...m, [choice]: e.target.value }))
                  }
                />
                {!message.trim() ? (
                  <p
                    id="sponsorship-message-error"
                    role="alert"
                    className="error"
                  >
                    Enter a message or choose “Use default email”.
                  </p>
                ) : null}
                <p className="muted">
                  Write in {o.locale === "km" ? "Khmer" : "English"}. Prices and
                  confirmation instructions are added automatically.
                </p>
              </div>
            ) : null}
            <StaffReadStatus
              {...previewRead}
              retryLabel="Refresh email preview"
              label="Loading email preview…"
              indicator={previewOpen ? <SkeletonForm fields={3} /> : null}
            />
            {previewOpen && preview ? (
              <SponsorshipEmailPreview preview={preview} />
            ) : null}
            {error ? (
              <p role="alert" className="error">
                {error}
              </p>
            ) : null}
            {!previewRead.error && (error || refreshNeeded) ? (
              <Button
                type="button"
                variant="link"
                disabled={busy || loading || !signature}
                onClick={previewRead.reload}
              >
                Refresh email preview
              </Button>
            ) : null}
          </section>
          <p className="muted">
            Sending queues the email. The customer must confirm the price before
            payment. The offer lasts 30 days.
          </p>
          <div className="sponsorship-decision-actions">
            <Button type="button" disabled={busy} onClick={() => goStep(0)}>
              Back to request
            </Button>
            <Button
              variant="default"
              disabled={
                busy ||
                !proposed ||
                noteDraft ||
                !previewCurrent ||
                loading ||
                (decision === "approved" && unavailable.length > 0)
              }
            >
              {action}
            </Button>
          </div>
          {noteDraft ? (
            <p role="status">
              Save your private staff note or clear its text before sending a
              decision.
            </p>
          ) : null}
          <details className="sponsorship-secondary">
            <summary>
              Request details <ChevronDown size={16} aria-hidden="true" />
            </summary>
            {requestDetails}
          </details>
        </>
      )}
      <details className="sponsorship-secondary">
        <summary>
          Private staff notes
          {o.staffNotes?.length ? ` (${o.staffNotes.length})` : ""}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <SponsorshipStaffNotes
          orderId={o.id}
          notes={o.staffNotes || []}
          busy={busy}
          onSave={onAddNote}
          onDraftChange={setNoteDraft}
        />
      </details>
      {step === 1 ? (
        <details
          className="sponsorship-secondary"
          onToggle={(e) => setDeliveryOpen(e.currentTarget.open)}
        >
          <summary>
            Email delivery details <ChevronDown size={16} aria-hidden="true" />
          </summary>
          {deliveryOpen ? <SponsorshipCommunication orderId={o.id} /> : null}
        </details>
      ) : null}
    </Form>
  );
}
