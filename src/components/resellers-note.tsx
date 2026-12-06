"use client";

import brand from "@/domain/brand.json";
import type { ReceiptIdentity } from "@/domain/receipts";
import { formatMoney } from "@/domain/money";
import { resellerCopyValue, type ResellerDelivery } from "@/domain/resellers";
import {
  resellerHref,
  resellerPercent,
  resellerApiUrl,
} from "@/lib/resellers-client";
import {
  resellerName,
  resellerDisplayDay,
  resellerDisplayTime,
} from "./resellers-shared";
import { Button } from "./ui/button";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";
import "./resellers.css";

export const consignmentTerms =
  `Books remain ${brand.shortName}’s property until sold. Sold copies are paid at the listed net price. Saleable unsold copies may be returned.`;

export function ResellerDeliveryLines({
  delivery,
  print = false,
}: {
  delivery: ResellerDelivery;
  print?: boolean;
}) {
  const copies = delivery.lines.reduce((sum, line) => sum + line.quantity, 0);
  const table = (
    <table className="resellers-note-lines">
      <thead>
        <tr>
          <th scope="col">Book</th>
          <th scope="col" aria-label="Copies">
            <span className="resellers-note-full-heading">Copies</span>
            <span className="resellers-note-short-heading" aria-hidden="true">
              Qty
            </span>
          </th>
          <th scope="col">Retail unit</th>
          <th scope="col" aria-label="Discount">
            <span className="resellers-note-full-heading">Discount</span>
            <span className="resellers-note-short-heading" aria-hidden="true">
              Disc.
            </span>
          </th>
          <th scope="col">Net unit</th>
          <th scope="col">Net amount</th>
        </tr>
      </thead>
      <tbody>
        {delivery.lines.map((line) => (
          <tr key={line.id}>
            <th scope="row">
              {line.title.en || line.title.km || line.sku}
              {line.title.en && line.title.km ? (
                <small lang="km">{line.title.km}</small>
              ) : null}
              <small>
                {print && line.barcodes.length
                  ? line.barcodes.join(" · ")
                  : line.sku}
              </small>
            </th>
            <td data-print-label="Copies">{line.quantity}</td>
            <td data-print-label="Retail unit">
              {formatMoney(line.retailUnit)}
            </td>
            <td data-print-label="Discount">
              {resellerPercent(line.discountBps)}%
            </td>
            <td data-print-label="Net unit">{formatMoney(line.netUnit)}</td>
            <td data-print-label="Net amount">
              {formatMoney(
                resellerCopyValue([
                  { quantity: line.quantity, unit: line.netUnit },
                ]),
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      {print ? (
        table
      ) : (
        <TableRegion label="Delivery books">{table}</TableRegion>
      )}
      <dl
        className="resellers-facts resellers-note-totals"
        data-tax={delivery.taxEstimate.policy.mode}
      >
        <div>
          <dt>Copies</dt>
          <dd>{copies}</dd>
        </div>
        <div>
          <dt>Retail value</dt>
          <dd>{formatMoney(delivery.retailTotal)}</dd>
        </div>
        <div>
          <dt>Discount</dt>
          <dd>
            {formatMoney(delivery.retailTotal - delivery.taxEstimate.netTotal)}
          </dd>
        </div>
        {delivery.taxEstimate.policy.mode !== "none" ? (
          <>
            <div>
              <dt>Net if all sold</dt>
              <dd>{formatMoney(delivery.taxEstimate.netTotal)}</dd>
            </div>
            <div>
              <dt>Tax estimate if all sold</dt>
              <dd>{formatMoney(delivery.taxEstimate.tax)}</dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>Total if all sold</dt>
          <dd>{formatMoney(delivery.taxEstimate.total)}</dd>
        </div>
      </dl>
    </>
  );
}

export function ResellerPrintNote({
  id,
  delivery,
  store,
  deliveredBy,
  error,
}: {
  id: string;
  delivery?: ResellerDelivery;
  store?: ReceiptIdentity;
  deliveredBy?: string;
  error?: string;
}) {
  const acknowledgement = delivery?.acknowledgement;
  const signature =
    acknowledgement?.method === "drawn"
      ? acknowledgement.documentIds?.[0]
      : undefined;
  return (
    <main id="main" className="resellers-print-page">
      <div className="resellers-actions resellers-print-controls">
        <Button asChild>
          <a href={resellerHref(`deliveries/${encodeURIComponent(id)}`)}>
            Back to delivery
          </a>
        </Button>
        {delivery ? (
          <Button variant="default" onClick={() => window.print()}>
            Print
          </Button>
        ) : null}
      </div>
      {error ? (
        <div className="resellers-panel">
          <StatusMessage tone="error">{error}</StatusMessage>
          <div>
            <Button onClick={() => window.location.reload()}>Retry</Button>
          </div>
        </div>
      ) : null}
      {delivery ? (
        <article className="resellers-print-sheet">
          <header>
            {store ? (
              <div className="resellers-print-brand">
                {store.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={store.logo} alt="" width="160" height="72" />
                ) : null}
                <div>
                  <p className="resellers-print-identity">
                    {store.legalName || store.displayName}
                  </p>
                  {store.legalName && store.legalName !== store.displayName ? (
                    <p>{store.displayName}</p>
                  ) : null}
                  {store.address ? (
                    <p className="resellers-print-address">{store.address}</p>
                  ) : null}
                  {store.phone || store.email || store.website ? (
                    <p>
                      {[store.phone, store.email, store.website]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {store.registration ? (
                    <p>Tax / registration no. {store.registration}</p>
                  ) : null}
                </div>
              </div>
            ) : null}
            <h1>Consignment delivery note</h1>
            <p lang="km">ប័ណ្ណប្រគល់សៀវភៅផ្ញើលក់</p>
            <p>
              <strong>{delivery.reference}</strong> · Date{" "}
              {resellerDisplayDay(delivery.effectiveOn)}
            </p>
            {delivery.state === "voided" ? (
              <p>
                <strong>Voided</strong>
              </p>
            ) : null}
            {delivery.deliveryKind === "opening" ? (
              <p>Opening balance</p>
            ) : null}
          </header>
          <div className="resellers-print-recipient">
            <strong>{resellerName(delivery.recipient)}</strong>
            {delivery.recipient.nameEn && delivery.recipient.nameKm ? (
              <p lang="km">{delivery.recipient.nameKm}</p>
            ) : null}
            {delivery.recipient.contactPerson ? (
              <p>{delivery.recipient.contactPerson}</p>
            ) : null}
            {delivery.recipient.address ? (
              <p>{delivery.recipient.address}</p>
            ) : null}
            {delivery.recipient.phone || delivery.recipient.email ? (
              <p>
                {[delivery.recipient.phone, delivery.recipient.email]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </div>
          <ResellerDeliveryLines delivery={delivery} print />
          {delivery.notes ? <p>{delivery.notes}</p> : null}
          <p>{consignmentTerms}</p>
          <div className="resellers-print-signers">
            <section>
              <h2>Delivered by</h2>
              <div className="resellers-print-ink" />
              <p>{deliveredBy || "Staff member"}</p>
            </section>
            <section>
              <h2>Received by</h2>
              <div className="resellers-print-ink">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {signature ? (
                  <img
                    src={resellerApiUrl(`documents/${signature}`)}
                    alt="Recipient signature"
                  />
                ) : null}
              </div>
              {acknowledgement?.signerName ? (
                <p>
                  {acknowledgement.signerName}
                  {acknowledgement.signerRole
                    ? ` · ${acknowledgement.signerRole}`
                    : ""}
                </p>
              ) : null}
              {acknowledgement ? (
                <p>
                  {acknowledgement.method === "photo"
                    ? "Signed paper note on file"
                    : acknowledgement.method === "drawn"
                      ? "Signed on screen"
                      : "Signature waived"}
                  {" · "}
                  {resellerDisplayTime(acknowledgement.acknowledgedAt)}
                </p>
              ) : (
                <p>Awaiting signature</p>
              )}
            </section>
          </div>
        </article>
      ) : null}
    </main>
  );
}
