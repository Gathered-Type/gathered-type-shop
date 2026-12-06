"use client";

import brand from "@/domain/brand.json";
import { useRef, type ReactNode } from "react";
import { Search, X, TriangleAlert } from "lucide-react";
import type { Order } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { paymentLabel, fulfillmentLabel } from "./order-labels";
import { Button } from "./ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/input-group";
import { SkeletonText } from "./ui/loading";
import { OrderBooksPreview } from "./order-books-preview";
import { sponsorshipCosts } from "@/domain/sponsorship";

export function OrderQueueSearch({
  id,
  value,
  onChange,
  canSearchCustomers = true,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  canSearchCustomers?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="guided-order-search">
      <label htmlFor={id}>
        {canSearchCustomers ? "Find a customer" : "Find an order"}
      </label>
      <InputGroup>
        <InputGroupInput
          id={id}
          ref={input}
          type="search"
          value={value}
          maxLength={200}
          placeholder={
            canSearchCustomers
              ? "Search by customer name…"
              : "Search by order number…"
          }
          aria-describedby={`${id}-help`}
          onChange={(e) => onChange(e.target.value)}
        />
        <InputGroupAddon aria-hidden="true">
          <Search size={18} />
        </InputGroupAddon>
        {value ? (
          <InputGroupAddon align="inline-end">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Clear search"
              onClick={() => {
                onChange("");
                input.current?.focus();
              }}
            >
              <X size={18} />
            </Button>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      <p id={`${id}-help`}>
        {canSearchCustomers ? "Phone or order number also works. " : ""}Searches
        this queue across all dates.
      </p>
    </div>
  );
}

export function OrderQueueSkeleton({
  prepare = false,
  stacked = false,
}: {
  prepare?: boolean;
  stacked?: boolean;
}) {
  return (
    <div className="guided-order-list">
      {[0, 1].map((row) => (
        <article
          key={row}
          className={`guided-order-card${stacked ? " is-stacked" : ""}`}
        >
          <div className="guided-order-identity">
            <strong className="guided-order-customer">
              <SkeletonText>Shop customer</SkeletonText>
            </strong>
            <span className="guided-order-phone">
              <SkeletonText>{brand.site.copy.examplePhone}</SkeletonText>
            </span>
            <small className="guided-order-reference">
              <SkeletonText>ORDER-0000</SkeletonText>
            </small>
            <small>
              <SkeletonText>3 copies · Pickup · 19 Nov 2026</SkeletonText>
            </small>
            <small>
              <SkeletonText>Online · English</SkeletonText>
            </small>
          </div>
          <div className="order-books-preview">
            <span className="order-books-label">
              <SkeletonText>Books in this order · 3 copies</SkeletonText>
            </span>
            <ul>
              {[
                "The story of a book",
                "A guide for readers",
                "A book from the shop",
              ].map((title) => (
                <li key={title}>
                  <strong>
                    <SkeletonText>1 ×</SkeletonText>
                  </strong>
                  <span>
                    <SkeletonText>{title}</SkeletonText>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="guided-order-actions">
            <div className="guided-order-status">
              <strong>
                <SkeletonText>$10.00</SkeletonText>
              </strong>
              <small>
                <SkeletonText>Paid · Unfulfilled</SkeletonText>
              </small>
            </div>
            <div className="guided-order-buttons">
              {prepare ? (
                <Button variant="default">
                  <SkeletonText>Prepare order</SkeletonText>
                </Button>
              ) : null}
              <Button variant="outline">
                <SkeletonText>View order</SkeletonText>
              </Button>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

export function OrderQueueCard({
  order: o,
  status,
  amountLabel,
  sponsorshipReview = false,
  hasOutOfStockBooks = false,
  referenceLink = false,
  stacked = false,
  pending = false,
  disabled = false,
  primaryAction,
  onView,
}: {
  order: Order;
  status?: string;
  amountLabel?: string;
  sponsorshipReview?: boolean;
  hasOutOfStockBooks?: boolean;
  referenceLink?: boolean;
  stacked?: boolean;
  pending?: boolean;
  disabled?: boolean;
  primaryAction?: ReactNode;
  onView: (o: Order) => void;
}) {
  const copies = o.quote.lines.reduce((sum, l) => sum + l.quantity, 0);
  const s = sponsorshipReview ? o.sponsorship : undefined;
  const offered = s?.offeredQuote;
  const costs = s ? sponsorshipCosts(offered || s.requestedQuote) : undefined;
  return (
    <article
      className={`guided-order-card${stacked ? " is-stacked" : ""}`}
      aria-busy={pending}
    >
      <div className="guided-order-identity">
        <strong className="guided-order-customer">
          {o.customer?.name?.trim() || o.customer?.phone || o.reference}
        </strong>
        {o.customer?.name?.trim() && o.customer?.phone ? (
          <span className="guided-order-phone">{o.customer.phone}</span>
        ) : null}
        {referenceLink ? (
          <Button
            variant="link"
            className="guided-order-reference"
            disabled={disabled || pending}
            onClick={() => onView(o)}
          >
            {o.reference}
          </Button>
        ) : (
          <small className="guided-order-reference">{o.reference}</small>
        )}
        <small>
          {copies} {copies === 1 ? "copy" : "copies"} ·{" "}
          {o.quote.method === "delivery" ? "Delivery" : "Pickup"} ·{" "}
          {new Date(o.created_at).toLocaleDateString("en-GB", {
            timeZone: brand.operations.timeZone,
          })}
        </small>
        <small>
          {o.channel === "pos" ? "POS" : "Online"} ·{" "}
          {o.locale === "km" ? "Khmer" : "English"}
          {o.historical || o.legacy ? " · Historical" : ""}
        </small>
        {hasOutOfStockBooks ? (
          <span className="stock-flag stock-flag-out">
            <TriangleAlert size={14} aria-hidden="true" />
            Out of stock
          </span>
        ) : null}
      </div>
      <OrderBooksPreview lines={o.quote.lines} />
      <div className="guided-order-actions">
        <div className="guided-order-status">
          {s ? (
            <>
              <small>
                {offered ? "Offered customer total" : "Sponsorship for books"}
              </small>
              <strong>
                {formatMoney(
                  offered
                    ? offered.total
                    : s.regularQuote.total - s.requestedQuote.total,
                )}
              </strong>
              <small>
                Books {formatMoney(costs!.books)}
                {costs!.bookTax
                  ? ` + tax ${formatMoney(costs!.bookTax)}`
                  : ""}{" "}
                · Delivery {formatMoney(costs!.delivery)}
              </small>
              {!offered ? (
                <small>Customer would pay {formatMoney(costs!.total)}</small>
              ) : null}
            </>
          ) : (
            <>
              {amountLabel ? <small>{amountLabel}</small> : null}
              <strong>{formatMoney(o.quote.total)}</strong>
            </>
          )}
          <small>
            {status ||
              (o.state === "cancelled"
                ? "Cancelled"
                : o.exception
                  ? "Needs review"
                  : `${paymentLabel(o.payment)} · ${fulfillmentLabel(o.fulfillment)}`)}
          </small>
          {o.external_payment ? (
            <small>{o.external_payment.label}</small>
          ) : null}
        </div>
        <div className="guided-order-buttons">
          {primaryAction}
          <Button
            variant="outline"
            disabled={disabled || pending}
            aria-label={referenceLink ? undefined : `View order ${o.reference}`}
            onClick={() => onView(o)}
          >
            View order
          </Button>
        </div>
      </div>
    </article>
  );
}
