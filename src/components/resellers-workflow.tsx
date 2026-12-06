"use client";

import {
  LoadingWait,
  LoadingRegion,
  SkeletonForm,
  SkeletonText,
} from "./ui/loading";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { businessDay } from "@/domain/analytics";
import { formatMoney, parseMoney } from "@/domain/money";
import {
  planResellerFifo,
  resellerDaySchema,
  type ResellerDetail,
  type ResellerFifoRequest,
  type ResellerOverview,
  type ResellerRecordReceipt,
  type ResellerSalesReportReceipt,
} from "@/domain/resellers";
import type { Actor, Product } from "@/domain/types";
import { resellerDraftKey, resellerHref } from "@/lib/resellers-client";
import {
  balanceLabel,
  ResellerBack,
  ResellerReadStatus,
  resellerName,
  useResellerDraft,
  useResellerMutation,
  useResellerRead,
} from "./resellers-shared";
import { useStaffConfirmation } from "./staff-dialog";
import { Button } from "./ui/button";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { StatusMessage } from "./ui/status-message";
import { WizardSteps } from "./wizard-steps";

export type ResellerWorkflowProps = {
  resellerId?: string;
  actor: Actor;
  products: Product[];
  khmerSearchEnabled?: boolean;
  khmerSearchWords?: string[];
  onStockChange: () => Promise<void>;
};

export function useResellerCommand<D extends { pending?: object }, R>(
  key: string,
  initial: D,
  path: string,
  onSaved: (result: R) => void,
) {
  const storage = useResellerDraft<D>(key);
  const draft = storage.value ?? initial;
  const latest = useRef(draft);
  latest.current = draft;
  const save = useResellerMutation<R>(path, (result) => {
    storage.store(null);
    onSaved(result);
  });
  const { store } = storage;
  const edit = useCallback(
    (change: Partial<D> | ((draft: D) => Partial<D>)) => {
      const next =
        typeof change === "function" ? change(latest.current) : change;
      const value = { ...latest.current, ...next };
      const keepInMemory = !("pending" in next);
      const stored = store(value, { keepInMemory });
      if (stored || keepInMemory) latest.current = value;
      return stored;
    },
    [store],
  );
  function record(command: NonNullable<D["pending"]>) {
    if (latest.current.pending) return;
    if (edit({ pending: command } as Partial<D>)) void save.send(command);
  }
  return { storage, draft, save, edit, record };
}

export function ResellerWorkflow({
  title,
  resellerId,
  heading,
  steps,
  step = 0,
  ready,
  storageError,
  pending,
  save,
  discard,
  children,
}: {
  title: string;
  resellerId: string;
  heading?: string;
  steps?: string[];
  step?: number;
  ready: boolean;
  storageError: string;
  pending?: object;
  save: {
    busy: boolean;
    error: string;
    status?: number;
    send: (command: unknown) => Promise<void>;
    clearError: () => void;
  };
  discard: () => void;
  children: ReactNode;
}) {
  const focus = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (ready) focus.current?.focus({ preventScroll: true });
  }, [heading, ready, pending]);
  return (
    <>
      <ResellerBack path={resellerId}>
        {resellerId ? "Back to reseller" : "Back to resellers"}
      </ResellerBack>
      <section className="staff-card resellers-panel resellers-wizard">
        <h2 ref={heading ? undefined : focus} tabIndex={-1}>
          {title}
        </h2>
        {steps ? <WizardSteps steps={steps} current={step} /> : null}
        {heading ? (
          <h3 ref={focus} tabIndex={-1}>
            {heading}
          </h3>
        ) : null}
        {!ready ? (
          <LoadingRegion
            label="Loading your draft…"
            indicator={<SkeletonForm fields={2} />}
          />
        ) : null}
        {storageError ? (
          <StatusMessage tone="error">{storageError}</StatusMessage>
        ) : null}
        {save.busy ? <LoadingWait label="Recording…" /> : null}
        {save.error ? (
          <StatusMessage tone="error">{save.error}</StatusMessage>
        ) : null}
        {pending ? (
          <>
            <StatusMessage tone="info">
              This request is locked while it awaits confirmation. Retry the
              saved request to check or finish recording it.
            </StatusMessage>
            <div className="resellers-actions">
              <Button
                type="button"
                variant="default"
                disabled={save.busy}
                onClick={() => void save.send(pending)}
              >
                Retry saved request
              </Button>
              {save.status &&
              [400, 403, 404, 409, 422].includes(save.status) ? (
                <Button type="button" disabled={save.busy} onClick={discard}>
                  Edit rejected request
                </Button>
              ) : null}
            </div>
          </>
        ) : ready ? (
          children
        ) : null}
      </section>
    </>
  );
}

export function DraftDiscard({ onDiscard }: { onDiscard: () => void }) {
  const confirm = useStaffConfirmation();
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={async () => {
        if (
          await confirm({
            title: "Discard this draft?",
            description: "This removes the saved draft from this browser.",
            action: "Discard draft",
            destructive: true,
          })
        )
          onDiscard();
      }}
    >
      Discard draft
    </Button>
  );
}

export function ResellerChoice({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const overview = useResellerRead<ResellerOverview>("");
  const id = useId();
  return (
    <div>
      <FormLabel htmlFor={id}>Reseller</FormLabel>
      <ResellerReadStatus
        {...overview}
        loading={overview.loading && !overview.data}
        label="resellers"
        indicator={<Input type="text" readOnly />}
      />
      {overview.loading && !overview.data ? null : (
        <SelectField id={id} required value={value} onValueChange={onChange}>
          <option value="">Choose a reseller</option>
          {overview.data?.resellers
            .filter((row) => !row.archived || row.id === value)
            .map((row) => (
              <option value={row.id} key={row.id}>
                {resellerName(row)}
                {row.archived ? " (archived)" : ""}
              </option>
            ))}
        </SelectField>
      )}
    </div>
  );
}

export function ResellerDate({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <FormLabel>
      {label}
      <Input
        type="date"
        required
        value={value}
        max={businessDay()}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormLabel>
  );
}

export function validResellerDate(value: string) {
  return resellerDaySchema.safeParse(value).success && value <= businessDay();
}

export function resellerAmount(value: string) {
  try {
    return parseMoney(value);
  } catch {
    return null;
  }
}

export function ResellerFacts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl
      className="resellers-facts resellers-workflow-facts"
      data-count={items.length}
    >
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function useResellerDetail(id: string) {
  const detail = useResellerRead<ResellerDetail>(id || null);
  return {
    ...detail,
    data: detail.data?.reseller.id === id ? detail.data : null,
  };
}

export function ResellerRecorded({
  result,
}: {
  result: ResellerRecordReceipt | ResellerSalesReportReceipt;
}) {
  const detail = useResellerDetail(result.resellerId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="staff-card resellers-panel resellers-wizard">
      <h2 ref={heading} tabIndex={-1}>
        Recorded
      </h2>
      <StatusMessage>
        {result.reference} recorded.
        {"payment" in result && result.payment
          ? ` Payment ${result.payment.reference} recorded.`
          : ""}
      </StatusMessage>
      <ResellerReadStatus
        {...detail}
        label="new balance"
        indicator={
          <p>
            <SkeletonText>New balance $100.00 due</SkeletonText>
          </p>
        }
      />
      {detail.data ? (
        <p>
          New balance{" "}
          <strong>{balanceLabel(detail.data.account.balance)}</strong>
        </p>
      ) : null}
      <div className="resellers-actions">
        <Button variant="default" asChild>
          <a href={resellerHref(result.resellerId)}>View reseller</a>
        </Button>
        <Button asChild>
          <a href={resellerHref(`${result.resellerId}/account`)}>
            View account
          </a>
        </Button>
      </div>
    </section>
  );
}

export function heldDeliveryLots(
  detail: ResellerDetail | null,
  cutoff?: string,
) {
  return (
    detail?.timeline.flatMap((entry) =>
      entry.kind === "delivery" &&
      !entry.voidedAt &&
      (!cutoff || entry.effectiveOn <= cutoff)
        ? entry.lines.map((line) => ({
            id: line.id,
            deliveryId: entry.id,
            productId: line.productId,
            deliveredOn: entry.effectiveOn,
            recordedAt: entry.recordedAt,
            remaining: line.remaining,
            netUnit: line.netUnit,
          }))
        : [],
    ) ?? []
  );
}
export function heldOn(detail: ResellerDetail | null, cutoff?: string) {
  const held = new Map<string, number>();
  for (const lot of heldDeliveryLots(detail, cutoff)) {
    held.set(lot.productId, (held.get(lot.productId) ?? 0) + lot.remaining);
  }
  return held;
}
export function planHeldCopies(
  detail: ResellerDetail | null,
  items: ResellerFifoRequest[],
  cutoff?: string,
) {
  return planResellerFifo(heldDeliveryLots(detail, cutoff), items);
}

export function resellerHeldCatalog(
  detail: ResellerDetail | null,
  products: Product[],
  includePast = false,
) {
  if (!detail) return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  const snapshots = detail.timeline.flatMap((entry) =>
    entry.kind === "delivery" && !entry.voidedAt ? entry.lines : [],
  );
  return detail.holdings
    .filter((book) => includePast || book.held > 0)
    .flatMap<
      Pick<Product, "id" | "sku" | "title" | "barcodes"> &
        Partial<Pick<Product, "author">>
    >((book) => {
      const snapshot = snapshots.find(
        (line) => line.productId === book.productId,
      );
      const product = byId.get(book.productId);
      if (product)
        return [
          {
            ...product,
            barcodes: [
              ...new Set([...product.barcodes, ...(snapshot?.barcodes ?? [])]),
            ],
          },
        ];
      // The picker only reads these catalog fields. Delivery snapshots remain searchable after catalog retirement.
      if (!snapshot) return [];
      return [
        {
          id: book.productId,
          sku: book.sku,
          title: book.title,
          barcodes: snapshot.barcodes,
        },
      ];
    });
}

export const workflowDraftKey = (actor: Actor, workflow: string) =>
  resellerDraftKey(actor.id, workflow);
export function resellerDifference(amount: number) {
  return amount < 0 ? `−${formatMoney(-amount)}` : formatMoney(amount);
}
