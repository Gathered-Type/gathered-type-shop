"use client";

import brand from "@/domain/brand.json";
import {
  LoadingWait,
  LoadingRegion,
  SkeletonForm,
  SkeletonDataTable,
  SkeletonText,
} from "./ui/loading";
import { useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { businessDay } from "@/domain/analytics";
import { formatMoney, parseMoney } from "@/domain/money";
import {
  recordResellerDeliverySchema,
  resellerCopyValue,
  resellerEligible,
  resellerNetUnit,
  resellerTaxTotals,
  type RecordResellerDeliveryInput,
  type ResellerDetail,
  type ResellerOverview,
  type ResellerRecordReceipt,
} from "@/domain/resellers";
import { taxPolicyFrom, type TaxPolicy } from "@/domain/tax";
import { titleOf, type Actor, type Product } from "@/domain/types";
import {
  parseResellerPercent,
  resellerDraftKey,
  resellerPercent,
} from "@/lib/resellers-client";
import { ResellerBookPicker } from "./resellers-book-picker";
import {
  ResellerBack,
  ResellerReadStatus,
  canManageResellers,
  resellerName,
  resellerDisplayDay,
  taxLabels,
  useResellerDraft,
  useResellerMutation,
  useResellerRead,
} from "./resellers-shared";
import { useStaffConfirmation } from "./staff-dialog";
import { Button } from "./ui/button";
import { DateField } from "./ui/date-field";
import { Form } from "./ui/form";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { QuantityStepper } from "./ui/quantity-stepper";
import { SelectField } from "./ui/select-field";
import { StatusMessage } from "./ui/status-message";
import { TableRegion } from "./ui/table-region";
import { Textarea } from "./ui/textarea";
import { WizardSteps } from "./wizard-steps";

type BookLine = {
  productId: string;
  quantity: number;
  discount: string;
  retail: string;
};
type DeliveryDraft = {
  resellerId: string;
  date: string;
  notes: string;
  discount: string;
  items: BookLine[];
  step: number;
  pending?: RecordResellerDeliveryInput;
};

const steps = ["Reseller", "Books", "Review"];
const stageHeadings = ["Choose a reseller", "Choose books", "Review delivery"];

function deliveryCatalog(products: Product[]) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const parts = new Map<string, Map<string, number> | null>();
  function expand(
    id: string,
    ancestors = new Set<string>(),
  ): Map<string, number> | null {
    if (ancestors.has(id)) return null;
    if (parts.has(id)) return parts.get(id) ?? null;
    const product = byId.get(id);
    if (!product || !resellerEligible(product)) return null;
    const leaves = new Map<string, number>();
    const next = new Set(ancestors).add(id);
    if (!product.components.length) leaves.set(id, 1);
    for (const component of product.components) {
      const children = expand(component.productId, next);
      if (
        !children ||
        !Number.isSafeInteger(component.quantity) ||
        component.quantity < 1
      ) {
        parts.set(id, null);
        return null;
      }
      for (const [id, quantity] of children) {
        const total = (leaves.get(id) ?? 0) + quantity * component.quantity;
        if (!Number.isSafeInteger(total) || total > 2_147_483_647) {
          parts.set(product.id, null);
          return null;
        }
        leaves.set(id, total);
      }
    }
    parts.set(id, leaves);
    return leaves;
  }
  const eligible = products.filter((product) => expand(product.id));
  const stock = (id: string) => Math.max(0, byId.get(id)?.available ?? 0);
  const available = (product: Product) => {
    const leaves = parts.get(product.id);
    if (!leaves) return 0;
    return Math.min(
      ...Array.from(leaves, ([id, quantity]) =>
        Math.floor(stock(id) / quantity),
      ),
    );
  };
  return { eligible, parts, byId, stock, available };
}

export default function ResellerDeliveryWizard({
  kind,
  resellerId = "",
  actor,
  products,
  tax,
  khmerSearchEnabled,
  khmerSearchWords,
  refreshToken,
  onRecorded,
  onStockChange,
}: {
  kind: RecordResellerDeliveryInput["kind"];
  resellerId?: string;
  actor: Actor;
  products: Product[];
  tax: TaxPolicy;
  khmerSearchEnabled: boolean;
  khmerSearchWords?: string[];
  refreshToken: unknown;
  onRecorded: (receipt: ResellerRecordReceipt) => void;
  onStockChange: () => Promise<void>;
}) {
  const opening = kind === "opening";
  const manager = canManageResellers(actor);
  const overview = useResellerRead<ResellerOverview>("", refreshToken);
  const storage = useResellerDraft<DeliveryDraft>(
    resellerDraftKey(actor.id, kind),
  );
  const draft = storage.value ?? {
    resellerId,
    date: businessDay(),
    notes: "",
    discount: "",
    items: [],
    step: 0,
  };
  const selected = draft.resellerId;
  const catalog = useMemo(() => deliveryCatalog(products), [products]);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const confirm = useStaffConfirmation();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef(false);
  const save = useResellerMutation<ResellerRecordReceipt>(
    "deliveries",
    (result) => {
      storage.store(null);
      onRecorded(result);
    },
  );

  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    heading.current?.focus();
  }, [draft.step]);

  function update(values: Partial<DeliveryDraft>) {
    setError("");
    setFeedback("");
    return storage.store(
      { ...draft, ...values },
      { keepInMemory: !("pending" in values) },
    );
  }
  function go(step: number) {
    focusStep.current = true;
    update({ step });
  }

  const totalsRequested = new Map<string, number>();
  if (!opening) {
    for (const line of draft.items) {
      for (const [id, multiplier] of catalog.parts.get(line.productId) ?? []) {
        totalsRequested.set(
          id,
          (totalsRequested.get(id) ?? 0) + multiplier * line.quantity,
        );
      }
    }
  }
  function lineProblem(line: BookLine) {
    const parts = catalog.parts.get(line.productId);
    if (!parts)
      return "This book is no longer eligible. Remove it to continue.";
    if (!opening)
      for (const id of parts.keys()) {
        const available = catalog.stock(id);
        const requested = totalsRequested.get(id) ?? 0;
        if (requested > available) {
          const name = catalog.byId.get(id)?.sku ?? id;
          return `Only ${available} available for ${name}. These lines need ${requested} copies. Reduce quantities or refresh stock.`;
        }
      }
    return "";
  }
  function add(product: Product) {
    const old = draft.items.find((line) => line.productId === product.id);
    if (!opening) {
      const parts = catalog.parts.get(product.id);
      for (const [id, quantity] of parts ?? []) {
        if ((totalsRequested.get(id) ?? 0) + quantity > catalog.stock(id)) {
          setError(
            `There is not enough available stock to add ${titleOf(product, "en")}. Reduce quantities or choose another book.`,
          );
          return;
        }
      }
    }
    if (old ? old.quantity >= 5000 : draft.items.length >= 200) {
      setError(
        old
          ? "Use up to 5,000 copies per title."
          : "Use up to 200 titles per delivery.",
      );
      return;
    }
    update({
      items: old
        ? draft.items.map((line) =>
            line === old ? { ...line, quantity: line.quantity + 1 } : line,
          )
        : [
            ...draft.items,
            { productId: product.id, quantity: 1, discount: "", retail: "" },
          ],
    });
  }
  function changeLine(id: string, changes: Partial<BookLine>) {
    update({
      items: draft.items.map((line) =>
        line.productId === id ? { ...line, ...changes } : line,
      ),
    });
  }

  const reseller = overview.data?.resellers.find((row) => row.id === selected);
  const activeResellers =
    overview.data?.resellers.filter((row) => !row.archived) ?? [];
  const locked = !!draft.pending;
  const label = opening ? "Record opening balance" : "Deliver books";

  return (
    <>
      <ResellerBack path={resellerId}>
        {resellerId ? "Back to reseller" : "Back to resellers"}
      </ResellerBack>
      <section className="staff-card resellers-panel resellers-wizard">
        <header className="resellers-section-head">
          <div>
            <h2>{label}</h2>
            {opening ? (
              <p className="muted">
                Record books this reseller already holds. Shop stock will stay
                the same.
              </p>
            ) : null}
          </div>
        </header>
        <WizardSteps steps={steps} current={draft.pending ? 2 : draft.step} />
        <ResellerReadStatus
          {...overview}
          loading={false}
          label="resellers"
          indicator={null}
        />
        {storage.storageError ? (
          <StatusMessage tone="error">{storage.storageError}</StatusMessage>
        ) : null}
        {!storage.ready ? (
          <LoadingRegion
            label="Loading your draft…"
            indicator={<SkeletonForm fields={2} />}
          />
        ) : null}
        {save.busy ? (
          <LoadingWait
            label={`Recording ${opening ? "opening balance" : "delivery"}…`}
          />
        ) : null}
        {error || save.error ? (
          <StatusMessage tone="error">{error || save.error}</StatusMessage>
        ) : null}
        {feedback ? (
          <StatusMessage tone="info">{feedback}</StatusMessage>
        ) : null}
        {locked ? (
          <div>
            <StatusMessage tone="info">
              This request is locked while it awaits confirmation. Retry the
              saved request to check or finish recording it.
            </StatusMessage>
            <div className="resellers-actions">
              <Button
                type="button"
                variant="default"
                disabled={save.busy}
                onClick={() => void save.send(draft.pending)}
              >
                Retry saved request
              </Button>
              {save.status &&
              [400, 403, 404, 409, 422].includes(save.status) ? (
                <Button
                  type="button"
                  disabled={save.busy}
                  onClick={() => {
                    save.clearError();
                    update({ pending: undefined, step: 1 });
                    void onStockChange();
                  }}
                >
                  Edit rejected request
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        <h3 ref={heading} tabIndex={-1}>
          {stageHeadings[locked ? 2 : draft.step]}
        </h3>
        {reseller && storage.value && resellerId && selected !== resellerId ? (
          <p className="muted">
            Your saved draft is for {resellerName(reseller)}. Finish it, choose
            a different reseller on the first step, or discard the draft.
          </p>
        ) : null}
        {storage.ready && draft.step === 0 && !locked ? (
          <div className="resellers-form">
            {overview.data && activeResellers.length === 0 ? (
              <p className="muted">
                Add or restore a reseller before starting a delivery.
              </p>
            ) : null}
            <FormLabel>
              Reseller
              {overview.loading && !overview.data ? (
                <LoadingRegion
                  as="span"
                  className="ui-select-field block"
                  label="Loading resellers…"
                  indicator={
                    <span className="ui-skeleton resellers-choice-skeleton" />
                  }
                />
              ) : (
                <SelectField
                  aria-label="Reseller"
                  value={selected}
                  disabled={!activeResellers.length}
                  onValueChange={(value) =>
                    update({
                      resellerId: value,
                      discount: "",
                      items: draft.items.map((item) => ({
                        ...item,
                        discount: "",
                      })),
                    })
                  }
                >
                  <option value="">Choose a reseller</option>
                  {activeResellers.map((row) => (
                    <option key={row.id} value={row.id}>
                      {resellerName(row)}
                    </option>
                  ))}
                </SelectField>
              )}
            </FormLabel>
            <div>
              <p className="resellers-label">
                {`Delivery date${brand.site.copy.businessCity ? ` · ${brand.site.copy.businessCity}` : ""}`}{" "}
                <span aria-hidden="true">*</span>
              </p>
              <DateField
                label="Delivery date"
                value={draft.date}
                onChange={(date) => update({ date })}
              />
            </div>
            <FormLabel>
              Delivery notes
              <Textarea
                value={draft.notes}
                maxLength={2000}
                rows={2}
                onChange={(event) => update({ notes: event.target.value })}
              />
            </FormLabel>
          </div>
        ) : null}
        {storage.ready && (draft.step > 0 || locked) && selected ? (
          <DeliveryTerms
            key={selected}
            selected={selected}
            refreshToken={refreshToken}
            draft={draft}
            kind={kind}
            manager={manager}
            locked={locked}
            catalog={catalog}
            tax={tax}
            khmerSearchEnabled={khmerSearchEnabled}
            khmerSearchWords={khmerSearchWords}
            update={update}
            changeLine={changeLine}
            add={add}
            lineProblem={lineProblem}
            onContinue={() => go(2)}
            onRecord={(command) => {
              if (update({ pending: command })) void save.send(command);
            }}
          />
        ) : null}
        {!locked && storage.ready ? (
          <div className="resellers-actions">
            {draft.step > 0 ? (
              <Button type="button" onClick={() => go(draft.step - 1)}>
                Back
              </Button>
            ) : (
              <Button
                variant="default"
                type="button"
                disabled={!reseller || reseller.archived}
                onClick={() => {
                  if (!draft.date || draft.date > businessDay()) {
                    setError(
                      `Pick a delivery date on or before today${brand.site.copy.businessCity ? ` in ${brand.site.copy.businessCity}` : ""}.`,
                    );
                    return;
                  }
                  go(1);
                }}
              >
                Continue to books
              </Button>
            )}
            {storage.value ? (
              <Button
                type="button"
                variant="ghost"
                onClick={async () => {
                  if (
                    await confirm({
                      title: "Discard this delivery draft?",
                      description:
                        "This removes the saved draft from this browser.",
                      action: "Discard draft",
                      destructive: true,
                    })
                  ) {
                    setError("");
                    if (storage.store(null)) setFeedback("Draft discarded.");
                  }
                }}
              >
                Discard draft
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </>
  );
}

function DeliveryTerms({
  selected,
  refreshToken,
  draft,
  kind,
  manager,
  locked,
  catalog,
  tax,
  khmerSearchEnabled,
  khmerSearchWords,
  update,
  changeLine,
  add,
  lineProblem,
  onContinue,
  onRecord,
}: {
  selected: string;
  refreshToken: unknown;
  draft: DeliveryDraft;
  kind: RecordResellerDeliveryInput["kind"];
  manager: boolean;
  locked: boolean;
  catalog: ReturnType<typeof deliveryCatalog>;
  tax: TaxPolicy;
  khmerSearchEnabled: boolean;
  khmerSearchWords?: string[];
  update: (values: Partial<DeliveryDraft>) => void;
  changeLine: (id: string, changes: Partial<BookLine>) => void;
  add: (product: Product) => void;
  lineProblem: (line: BookLine) => string;
  onContinue: () => void;
  onRecord: (command: RecordResellerDeliveryInput) => void;
}) {
  const detail = useResellerRead<ResellerDetail>(selected, refreshToken);
  const [validation, setValidation] = useState("");
  const terms = detail.data?.terms;
  const bookStep = !locked && draft.step === 1;
  if (!terms)
    return (
      <ResellerReadStatus
        {...detail}
        label="reseller terms"
        indicator={
          <div className="resellers">
            <p>
              <SkeletonText>Reseller · 19 Nov 2026 · No tax</SkeletonText>
            </p>
            {bookStep ? (
              <div className="resellers-form">
                <div className="resellers-fields resellers-book-fields">
                  <label>
                    <SkeletonText>Find or scan a book</SkeletonText>
                    <Input readOnly />
                  </label>
                  {manager ? (
                    <label>
                      <SkeletonText>Delivery discount (%)</SkeletonText>
                      <Input readOnly />
                      <small className="ui-field-hint">
                        <SkeletonText>Reseller default 10%</SkeletonText>
                      </small>
                    </label>
                  ) : (
                    <p>
                      <SkeletonText>Reseller discount: 10%</SkeletonText>
                    </p>
                  )}
                </div>
                <p className="muted">
                  <SkeletonText>No books added yet.</SkeletonText>
                </p>
                <Button type="button" variant="default">
                  <SkeletonText>Review delivery</SkeletonText>
                </Button>
              </div>
            ) : (
              <SkeletonDataTable
                label="Delivery review"
                columns={[
                  ["Book", "A guide for readers"],
                  ["Copies", "10"],
                  ["Retail unit", "$10.00"],
                  ["Discount", "10%"],
                  ["Net unit", "$9.00"],
                  ["Net amount", "$90.00"],
                ]}
                rowHeading
              />
            )}
          </div>
        }
      />
    );
  const opening = kind === "opening";
  const deliveryDiscount = draft.discount
    ? tryPercent(draft.discount)
    : terms.discountBps;
  const validFields =
    deliveryDiscount !== null &&
    draft.items.every(
      (item) =>
        (!item.discount || tryPercent(item.discount) !== null) &&
        (!opening || !item.retail || tryMoney(item.retail) !== null),
    );
  const lines = draft.items.flatMap((item) => {
    const product = catalog.byId.get(item.productId);
    if (!product) return [];
    const discount =
      (item.discount ? tryPercent(item.discount) : deliveryDiscount) ??
      terms.discountBps;
    const retailUnit =
      (opening && item.retail ? tryMoney(item.retail) : null) ?? product.price;
    const netUnit = resellerNetUnit(retailUnit, discount);
    return [
      { product, quantity: item.quantity, retailUnit, discount, netUnit },
    ];
  });
  const copies = draft.items.reduce((total, line) => total + line.quantity, 0);
  const retail = resellerCopyValue(
    lines.map((line) => ({ quantity: line.quantity, unit: line.retailUnit })),
  );
  const net = resellerCopyValue(
    lines.map((line) => ({ quantity: line.quantity, unit: line.netUnit })),
  );
  const estimate = resellerTaxTotals(
    net,
    taxPolicyFrom({ rateBps: tax.rateBps, mode: terms.taxMode }),
  );
  const blocked =
    terms.archived ||
    !draft.items.length ||
    !validFields ||
    draft.items.some(lineProblem);

  return (
    <>
      <ResellerReadStatus {...detail} label="reseller terms" indicator={null} />
      <p>
        <strong>{resellerName(terms)}</strong> ·{" "}
        {resellerDisplayDay(draft.date)} · {taxLabels[terms.taxMode]}
      </p>
      {terms.archived ? (
        <StatusMessage tone="error">
          Restore this reseller before recording a delivery.
        </StatusMessage>
      ) : null}
      {bookStep ? (
        <Form
          className="resellers-form"
          instructions={false}
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked) onContinue();
          }}
        >
          <div className="resellers-fields resellers-book-fields">
            <ResellerBookPicker
              products={catalog.eligible}
              onAdd={add}
              available={opening ? undefined : catalog.available}
              disabled={terms.archived}
              khmerSearchEnabled={khmerSearchEnabled}
              khmerSearchWords={khmerSearchWords}
            />
            {manager ? (
              <FormLabel>
                Delivery discount (%)
                <Input
                  value={draft.discount}
                  inputMode="decimal"
                  placeholder={resellerPercent(terms.discountBps)}
                  onChange={(event) => update({ discount: event.target.value })}
                  aria-invalid={deliveryDiscount === null || undefined}
                  aria-describedby={
                    deliveryDiscount === null
                      ? "delivery-discount-error"
                      : undefined
                  }
                />
                <small className="ui-field-hint">
                  Reseller default {resellerPercent(terms.discountBps)}%
                </small>
                {deliveryDiscount === null ? (
                  <small id="delivery-discount-error" className="error">
                    Enter a percentage from 0 to 100.
                  </small>
                ) : null}
              </FormLabel>
            ) : (
              <p>Reseller discount: {resellerPercent(terms.discountBps)}%</p>
            )}
          </div>
          {!draft.items.length ? (
            <p className="muted">No books added yet.</p>
          ) : (
            <ul className="resellers-book-lines">
              {draft.items.map((line, index) => {
                const product = catalog.byId.get(line.productId);
                const title = product ? titleOf(product, "en") : line.productId;
                const problem = lineProblem(line);
                const badDiscount =
                  !!line.discount && tryPercent(line.discount) === null;
                const badRetail =
                  !!line.retail && tryMoney(line.retail) === null;
                return (
                  <li key={line.productId}>
                    <div className="resellers-section-head">
                      <div>
                        <strong>{title}</strong>
                        <small>
                          {product?.sku}
                          {product && !opening
                            ? ` · ${catalog.available(product)} available in shop`
                            : ""}
                        </small>
                      </div>
                      <div className="resellers-actions">
                        <QuantityStepper
                          label={`Quantity for ${title}`}
                          value={line.quantity}
                          max={5000}
                          onChange={(quantity) =>
                            changeLine(line.productId, { quantity })
                          }
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          type="button"
                          aria-label={`Remove ${title}`}
                          onClick={() =>
                            update({
                              items: draft.items.filter(
                                (item) => item !== line,
                              ),
                            })
                          }
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    {problem ? (
                      <p className="error" role="alert">
                        {problem}
                      </p>
                    ) : null}
                    {manager ? (
                      <div className="resellers-fields">
                        {opening ? (
                          <FormLabel>
                            Agreed retail unit (USD)
                            <Input
                              value={line.retail}
                              placeholder={
                                product
                                  ? formatMoney(product.price).slice(1)
                                  : undefined
                              }
                              inputMode="decimal"
                              onChange={(event) =>
                                changeLine(line.productId, {
                                  retail: event.target.value,
                                })
                              }
                              aria-invalid={badRetail || undefined}
                              aria-describedby={
                                badRetail
                                  ? `delivery-retail-${index}`
                                  : undefined
                              }
                            />
                            {badRetail ? (
                              <small
                                id={`delivery-retail-${index}`}
                                className="error"
                              >
                                Enter a valid USD amount.
                              </small>
                            ) : null}
                          </FormLabel>
                        ) : null}
                        <FormLabel>
                          Line discount (%)
                          <Input
                            value={line.discount}
                            inputMode="decimal"
                            placeholder={resellerPercent(
                              deliveryDiscount ?? terms.discountBps,
                            )}
                            onChange={(event) =>
                              changeLine(line.productId, {
                                discount: event.target.value,
                              })
                            }
                            aria-invalid={badDiscount || undefined}
                            aria-describedby={
                              badDiscount ? `line-discount-${index}` : undefined
                            }
                          />
                          {badDiscount ? (
                            <small
                              id={`line-discount-${index}`}
                              className="error"
                            >
                              Enter a percentage from 0 to 100.
                            </small>
                          ) : null}
                        </FormLabel>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <Button type="submit" variant="default" disabled={Boolean(blocked)}>
            Review delivery
          </Button>
        </Form>
      ) : (
        <>
          {lines.length ? (
            <TableRegion label="Delivery review">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Book</th>
                    <th scope="col">Copies</th>
                    <th scope="col">Retail unit</th>
                    <th scope="col">Discount</th>
                    <th scope="col">Net unit</th>
                    <th scope="col">Net amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.product.id}>
                      <th scope="row">{titleOf(line.product, "en")}</th>
                      <td>{line.quantity}</td>
                      <td>{formatMoney(line.retailUnit)}</td>
                      <td>{resellerPercent(line.discount)}%</td>
                      <td>{formatMoney(line.netUnit)}</td>
                      <td>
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
            </TableRegion>
          ) : null}
          <dl
            className="resellers-facts resellers-note-totals"
            data-tax={estimate.policy.mode}
          >
            <div>
              <dt>Copies</dt>
              <dd>{copies}</dd>
            </div>
            <div>
              <dt>Retail value</dt>
              <dd>{formatMoney(retail)}</dd>
            </div>
            <div>
              <dt>Discount</dt>
              <dd>{formatMoney(retail - net)}</dd>
            </div>
            {estimate.policy.mode !== "none" ? (
              <>
                <div>
                  <dt>Net if all sold</dt>
                  <dd>{formatMoney(net)}</dd>
                </div>
                <div>
                  <dt>Tax estimate if all sold</dt>
                  <dd>{formatMoney(estimate.tax)}</dd>
                </div>
              </>
            ) : null}
            <div>
              <dt>Total if all sold</dt>
              <dd>{formatMoney(estimate.total)}</dd>
            </div>
          </dl>
          {draft.notes.trim() ? <p>{draft.notes}</p> : null}
          {!locked && draft.items.some(lineProblem) ? (
            <StatusMessage tone="error">
              Stock or eligibility changed. Go back to review the books and
              quantities.
            </StatusMessage>
          ) : null}
          {validation ? (
            <StatusMessage tone="error">{validation}</StatusMessage>
          ) : null}
          {!locked ? (
            <Button
              type="button"
              variant="default"
              disabled={Boolean(blocked)}
              onClick={() => {
                const items = draft.items.map((item) => ({
                  productId: item.productId,
                  quantity: item.quantity,
                  discountBps:
                    manager && item.discount
                      ? parseResellerPercent(item.discount)
                      : undefined,
                  ...(opening && item.retail
                    ? { retailUnit: parseMoney(item.retail) }
                    : {}),
                }));
                const result = recordResellerDeliverySchema.safeParse({
                  key: crypto.randomUUID(),
                  kind,
                  resellerId: selected,
                  deliveredOn: draft.date,
                  discountBps:
                    manager && draft.discount
                      ? parseResellerPercent(draft.discount)
                      : undefined,
                  notes: draft.notes,
                  items,
                });
                if (!result.success) {
                  setValidation(result.error.issues[0].message);
                  return;
                }
                onRecord(result.data);
              }}
            >
              {opening ? "Save opening balance" : "Record delivery"}
            </Button>
          ) : null}
        </>
      )}
    </>
  );
}

function tryPercent(value: string) {
  try {
    return parseResellerPercent(value);
  } catch {
    return null;
  }
}
function tryMoney(value: string) {
  try {
    return parseMoney(value);
  } catch {
    return null;
  }
}
