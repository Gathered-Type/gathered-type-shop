"use client";

import brand from "@/domain/brand.json";
import { LoadingRegion, SkeletonText } from "./ui/loading";
import { useId, useState } from "react";
import { businessDay } from "@/domain/analytics";
import { formatMoney, MAX_MONEY_MINOR } from "@/domain/money";
import {
  recordResellerAdjustmentSchema,
  recordResellerPaymentSchema,
  recordResellerReturnSchema,
  resellerCopyValue,
  resellerDispositionSchema,
  type RecordResellerAdjustmentInput,
  type RecordResellerPaymentInput,
  type RecordResellerReturnInput,
  type ResellerAdjustmentKind,
  type ResellerDisposition,
  type ResellerDocument,
  type ResellerRecordReceipt,
} from "@/domain/resellers";
import { resellerEvidenceDraft } from "@/lib/resellers-client";
import { ResellerBookPicker } from "./resellers-book-picker";
import { ResellerUpload } from "./resellers-documents";
import {
  emptyPayment,
  paymentInput,
  ResellerPaymentFields,
  type PaymentFields,
} from "./resellers-payment";
import {
  balanceLabel,
  ResellerReadStatus,
  resellerDisplayDay,
  resellerName,
} from "./resellers-shared";
import {
  DraftDiscard,
  heldOn,
  planHeldCopies,
  ResellerChoice,
  ResellerDate,
  ResellerFacts,
  ResellerRecorded,
  resellerAmount,
  resellerHeldCatalog,
  ResellerWorkflow,
  useResellerCommand,
  useResellerDetail,
  validResellerDate,
  workflowDraftKey,
  type ResellerWorkflowProps,
} from "./resellers-workflow";
import { Button } from "./ui/button";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { QuantityStepper } from "./ui/quantity-stepper";
import { SelectField } from "./ui/select-field";
import { StatusMessage } from "./ui/status-message";
import { Textarea } from "./ui/textarea";

type PaymentDraft = {
  resellerId: string;
  payment: PaymentFields;
  pending?: RecordResellerPaymentInput;
};

function StandalonePayment({ resellerId = "", actor }: ResellerWorkflowProps) {
  const key = workflowDraftKey(actor, `payment:${resellerId || "select"}`);
  const [result, setResult] = useState<ResellerRecordReceipt>();
  const [busy, setBusy] = useState(false);
  const { draft, storage, save, edit, record } = useResellerCommand<
    PaymentDraft,
    ResellerRecordReceipt
  >(key, { resellerId, payment: emptyPayment() }, "payments", setResult);
  const detail = useResellerDetail(draft.resellerId);
  const input = paymentInput(draft.payment);
  const evidenceKey = `${key}:${draft.resellerId}:slip`;
  const command =
    input &&
    recordResellerPaymentSchema.safeParse({
      ...input,
      key: draft.resellerId,
      resellerId: draft.resellerId,
    });
  if (result) return <ResellerRecorded result={result} />;
  return (
    <ResellerWorkflow
      title="Record payment"
      resellerId={resellerId}
      ready={storage.ready}
      storageError={storage.storageError}
      pending={draft.pending}
      save={save}
      discard={() => {
        save.clearError();
        edit({ pending: undefined });
        void detail.revalidate();
      }}
    >
      <fieldset className="resellers-plain-fieldset" disabled={busy}>
        <ResellerChoice
          value={draft.resellerId}
          onChange={(resellerId) =>
            edit({ resellerId, payment: emptyPayment() })
          }
        />
      </fieldset>
      {draft.resellerId ? (
        <>
          {detail.data ? (
            <ResellerReadStatus
              {...detail}
              loading={false}
              label="reseller account"
              indicator={null}
            />
          ) : null}
          <ResellerPaymentFields
            key={evidenceKey}
            resellerId={draft.resellerId}
            draftKey={evidenceKey}
            fields={draft.payment}
            autoRead
            due={detail.data?.account.balance}
            pendingDue={
              <ResellerReadStatus
                {...detail}
                label="reseller account"
                indicator={
                  <dl
                    className="resellers-facts resellers-workflow-facts"
                    data-count={3}
                  >
                    {["Amount due", "Amount received", "Due less payment"].map(
                      (label) => (
                        <div key={label}>
                          <dt>
                            <SkeletonText>{label}</SkeletonText>
                          </dt>
                          <dd>
                            <SkeletonText>$100.00</SkeletonText>
                          </dd>
                        </div>
                      ),
                    )}
                  </dl>
                }
              />
            }
            onChange={(changes) =>
              edit({ payment: { ...draft.payment, ...changes } })
            }
            onBusy={setBusy}
          />
          {!input ? (
            <p className="muted">
              Enter an amount greater than zero and a valid date received.
            </p>
          ) : null}
          {command && !command.success ? (
            <StatusMessage tone="error">
              {command.error.issues[0].message}
            </StatusMessage>
          ) : null}
        </>
      ) : null}
      <div className="resellers-actions">
        <Button
          variant="default"
          disabled={
            !detail.data ||
            detail.loading ||
            busy ||
            !command ||
            !command.success
          }
          onClick={() => {
            if (command?.success)
              record({ ...command.data, key: crypto.randomUUID() });
          }}
        >
          Record payment
        </Button>
        {!busy ? (
          <DraftDiscard
            onDiscard={() => {
              if (storage.store(null))
                void resellerEvidenceDraft(evidenceKey, "delete").catch(
                  () => {},
                );
            }}
          />
        ) : null}
      </div>
    </ResellerWorkflow>
  );
}

const adjustmentChoices: Record<
  ResellerAdjustmentKind,
  { label: string; description: string }
> = {
  "write-off": {
    label: "Write off copies",
    description:
      "Mark lost or damaged copies as no longer held. The shop absorbs the cost.",
  },
  charge: {
    label: "Charge for missing copies",
    description:
      "Remove the missing copies from books held and charge the price agreed at delivery.",
  },
  credit: {
    label: "Credit the account",
    description: "Reduce the balance by a set amount.",
  },
  debit: {
    label: "Debit the account",
    description: "Increase the balance by a set amount.",
  },
};

type StockLine = {
  id: string;
  productId: string;
  quantity: number;
  disposition: ResellerDisposition;
};
type StockDraft = {
  resellerId: string;
  step: number;
  date: string;
  lines: StockLine[];
  documents: ResellerDocument[];
  kind: ResellerAdjustmentKind;
  reason: string;
  amount: string;
  pending?: RecordResellerAdjustmentInput | RecordResellerReturnInput;
};

const returnSteps = ["Reseller", "Books and condition", "Review return"];

function CopiesWorkflow({
  resellerId = "",
  actor,
  products,
  khmerSearchEnabled,
  khmerSearchWords,
  onStockChange,
  adjusting,
}: ResellerWorkflowProps & { adjusting: boolean }) {
  const key = workflowDraftKey(
    actor,
    `${adjusting ? "adjustment" : "return"}:${resellerId || "select"}`,
  );
  const [result, setResult] = useState<ResellerRecordReceipt>();
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const { draft, storage, save, edit, record } = useResellerCommand<
    StockDraft,
    ResellerRecordReceipt
  >(
    key,
    {
      resellerId,
      step: 0,
      date: businessDay(),
      lines: [],
      documents: [],
      kind: "write-off",
      reason: "",
      amount: "",
    },
    adjusting ? "adjustments" : "returns",
    (receipt) => {
      setResult(receipt);
      if (!adjusting) void onStockChange();
    },
  );
  const detail = useResellerDetail(draft.resellerId);
  const held = heldOn(detail.data, draft.date);
  const catalog = resellerHeldCatalog(detail.data, products).filter(
    (book) => (held.get(book.id) ?? 0) > 0,
  );
  const byId = new Map(
    detail.data?.holdings.map((book) => [book.productId, book]),
  );
  const totals = new Map<string, number>();
  for (const line of draft.lines)
    totals.set(
      line.productId,
      (totals.get(line.productId) ?? 0) + line.quantity,
    );
  const amount = resellerAmount(draft.amount);
  const moneyOnly =
    adjusting && (draft.kind === "credit" || draft.kind === "debit");
  const shortage = draft.lines.some(
    (line) =>
      (totals.get(line.productId) ?? 0) > (held.get(line.productId) ?? 0),
  );
  const duplicate =
    new Set(
      draft.lines.map(
        (row) => `${row.productId}/${adjusting ? "" : row.disposition}`,
      ),
    ).size !== draft.lines.length;
  const copies = draft.lines.reduce((sum, row) => sum + row.quantity, 0);
  const restock = draft.lines.reduce(
    (sum, row) => sum + (row.disposition === "restock" ? row.quantity : 0),
    0,
  );
  const allocation = planHeldCopies(detail.data, draft.lines, draft.date);
  const charge =
    draft.kind === "charge" && !shortage
      ? resellerCopyValue(
          allocation.lines.flatMap((parts) =>
            parts.map((part) => ({
              quantity: part.quantity,
              unit: part.netUnit,
            })),
          ),
        )
      : 0;
  const delta = moneyOnly
    ? (amount ?? 0) * (draft.kind === "credit" ? -1 : 1)
    : charge;
  const balance = detail.data?.account.balance ?? 0;
  const heldNow =
    detail.data?.holdings.reduce((sum, book) => sum + book.held, 0) ?? 0;
  const evidenceKey = `${key}:${draft.resellerId}:return`;
  const bookProblem = shortage
    ? "Reduce the quantities to the copies this reseller holds."
    : duplicate
      ? "Use one line per book and condition."
      : !draft.lines.length
        ? "Choose at least one book."
        : "";
  const block =
    !detail.data ||
    detail.loading ||
    !validResellerDate(draft.date) ||
    uploading ||
    (moneyOnly ? !amount : Boolean(bookProblem)) ||
    charge > MAX_MONEY_MINOR ||
    (adjusting && !draft.reason.trim());

  function changeLine(id: string, changes: Partial<StockLine>) {
    setError("");
    edit({
      lines: draft.lines.map((line) =>
        line.id === id ? { ...line, ...changes } : line,
      ),
    });
  }

  function submit() {
    if (block) return;
    const common = {
      key: crypto.randomUUID(),
      resellerId: draft.resellerId,
      documentIds: draft.documents.map((doc) => doc.id),
    };
    const items = draft.lines.map(({ productId, quantity }) => ({
      productId,
      quantity,
    }));
    const parsed = adjusting
      ? recordResellerAdjustmentSchema.safeParse({
          ...common,
          adjustedOn: draft.date,
          kind: draft.kind,
          reason: draft.reason,
          ...(moneyOnly ? { amount } : { items }),
        })
      : recordResellerReturnSchema.safeParse({
          ...common,
          returnedOn: draft.date,
          items: items.map((row, index) => ({
            ...row,
            disposition: draft.lines[index].disposition,
          })),
        });
    if (parsed.success) record(parsed.data);
    else setError(parsed.error.issues[0].message);
  }

  const books = (
    <div className="resellers-form">
      {catalog.length ? (
        <ResellerBookPicker
          products={catalog.filter((book) =>
            adjusting
              ? !totals.has(book.id)
              : draft.lines.filter((row) => row.productId === book.id).length <
                  2 && (totals.get(book.id) ?? 0) < (held.get(book.id) ?? 0),
          )}
          khmerSearchEnabled={khmerSearchEnabled}
          khmerSearchWords={khmerSearchWords}
          disabled={draft.lines.length >= 200}
          onAdd={(book) => {
            const disposition = draft.lines.some(
              (row) =>
                row.productId === book.id && row.disposition === "restock",
            )
              ? "damaged"
              : "restock";
            edit({
              lines: [
                ...draft.lines,
                {
                  id: crypto.randomUUID(),
                  productId: book.id,
                  quantity: 1,
                  disposition,
                },
              ],
            });
          }}
        />
      ) : (
        <StatusMessage tone="info">
          This reseller has no books held.
        </StatusMessage>
      )}
      {draft.lines.length ? (
        <ul className="resellers-book-lines">
          {draft.lines.map((line, index) => {
            const book = byId.get(line.productId);
            const limit = Math.min(
              5000,
              (held.get(line.productId) ?? 0) -
                ((totals.get(line.productId) ?? 0) - line.quantity),
            );
            const title =
              book?.title.en || book?.title.km || book?.sku || "Book";
            return (
              <li key={line.id}>
                <div className="resellers-section-head">
                  <p>
                    <strong>{title}</strong>
                    <small>
                      {book?.sku} · {held.get(line.productId) ?? 0} held
                    </small>
                  </p>
                  <Button
                    variant="ghost"
                    aria-label={`Remove ${title}, line ${index + 1}`}
                    onClick={() =>
                      edit({
                        lines: draft.lines.filter(
                          (item) => item.id !== line.id,
                        ),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
                <div className="resellers-fields">
                  <QuantityStepper
                    value={line.quantity}
                    label={`Copies, line ${index + 1}`}
                    max={Math.max(1, limit)}
                    onChange={(quantity) => changeLine(line.id, { quantity })}
                  />
                  {!adjusting ? (
                    <SelectField
                      aria-label={`Condition, line ${index + 1}`}
                      value={line.disposition}
                      onValueChange={(value) =>
                        changeLine(line.id, {
                          disposition: resellerDispositionSchema.parse(value),
                        })
                      }
                    >
                      <option
                        value="restock"
                        disabled={draft.lines.some(
                          (row) =>
                            row.id !== line.id &&
                            row.productId === line.productId &&
                            row.disposition === "restock",
                        )}
                      >
                        Back to shop stock
                      </option>
                      <option
                        value="damaged"
                        disabled={draft.lines.some(
                          (row) =>
                            row.id !== line.id &&
                            row.productId === line.productId &&
                            row.disposition === "damaged",
                        )}
                      >
                        Damaged — write off
                      </option>
                    </SelectField>
                  ) : null}
                </div>
                {line.quantity > limit ? (
                  <StatusMessage tone="error">
                    This is more than the reseller holds.
                  </StatusMessage>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {detail.data && bookProblem && (draft.lines.length || catalog.length) ? (
        <p className="muted" role="status">
          {bookProblem}
        </p>
      ) : null}
    </div>
  );
  const stockSummary = (
    <ResellerFacts
      items={[
        ["Back to shop stock", restock],
        ["Damaged copies written off", copies - restock],
      ]}
    />
  );
  const choice = useId();
  const choose = (
    <ResellerChoice
      value={draft.resellerId}
      onChange={(resellerId) => edit({ resellerId, lines: [], documents: [] })}
    />
  );
  const date = (
    <ResellerDate
      label={adjusting ? "Adjustment date" : "Return date"}
      value={draft.date}
      onChange={(date) => edit({ date })}
    />
  );
  const discard = (
    <DraftDiscard
      onDiscard={() => {
        if (storage.store(null) && !adjusting)
          void resellerEvidenceDraft(evidenceKey, "delete").catch(() => {});
      }}
    />
  );
  if (result) return <ResellerRecorded result={result} />;
  return (
    <ResellerWorkflow
      title={adjusting ? "Adjust" : "Record a return"}
      resellerId={resellerId}
      heading={adjusting ? undefined : returnSteps[draft.step]}
      steps={adjusting ? undefined : returnSteps}
      step={draft.step}
      ready={storage.ready}
      storageError={storage.storageError}
      pending={draft.pending}
      save={save}
      discard={() => {
        save.clearError();
        edit({ pending: undefined, step: adjusting ? 0 : 1 });
        void detail.revalidate();
      }}
    >
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {draft.resellerId && (!adjusting || detail.error) ? (
        <div className={adjusting ? undefined : "resellers-account-read"}>
          <ResellerReadStatus
            {...detail}
            loading={!adjusting && detail.loading}
            label="reseller account"
            indicator={<SkeletonText>Account balance</SkeletonText>}
          />
        </div>
      ) : null}
      {adjusting ? (
        <div className="resellers-form">
          {choose}
          {date}
          <div>
            <FormLabel htmlFor={choice}>Adjustment</FormLabel>
            <SelectField
              id={choice}
              value={draft.kind}
              onValueChange={(kind) =>
                edit({ kind: kind as ResellerAdjustmentKind })
              }
            >
              {Object.entries(adjustmentChoices).map(([value, option]) => (
                <option value={value} key={value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
            <p className="muted">{adjustmentChoices[draft.kind].description}</p>
          </div>
          {moneyOnly ? (
            <FormLabel>
              Amount (USD)
              <Input
                inputMode="decimal"
                value={draft.amount}
                onChange={(event) => edit({ amount: event.target.value })}
              />
            </FormLabel>
          ) : detail.data ? (
            books
          ) : draft.resellerId && detail.loading ? (
            <LoadingRegion
              announce={false}
              label="Loading reseller account…"
              indicator={
                <div className="resellers-form">
                  <StatusMessage tone="info">
                    <SkeletonText>
                      This reseller has no books held.
                    </SkeletonText>
                  </StatusMessage>
                </div>
              }
            />
          ) : null}
          <FormLabel>
            Reason <span aria-hidden="true">*</span>
            <Textarea
              required
              maxLength={1000}
              rows={3}
              value={draft.reason}
              onChange={(event) => edit({ reason: event.target.value })}
            />
          </FormLabel>
          {charge > MAX_MONEY_MINOR ? (
            <StatusMessage tone="error">
              The charge is too large to record in one adjustment.
            </StatusMessage>
          ) : null}
          {detail.data ? (
            <ResellerFacts
              items={[
                ["Copies held before", heldNow],
                [
                  "Copies held after",
                  moneyOnly ? heldNow : shortage ? "—" : heldNow - copies,
                ],
                ["Balance before", balanceLabel(balance)],
                [
                  "Balance after",
                  shortage && !moneyOnly ? "—" : balanceLabel(balance + delta),
                ],
              ]}
            />
          ) : draft.resellerId && detail.loading ? (
            <LoadingRegion
              label="Loading reseller account…"
              indicator={
                <dl
                  className="resellers-facts resellers-workflow-facts"
                  data-count={4}
                >
                  {[
                    "Copies held before",
                    "Copies held after",
                    "Balance before",
                    "Balance after",
                  ].map((label, i) => (
                    <div key={label}>
                      <dt>
                        <SkeletonText>{label}</SkeletonText>
                      </dt>
                      <dd>
                        <SkeletonText>
                          {i < 2 ? "10" : "$100.00 due"}
                        </SkeletonText>
                      </dd>
                    </div>
                  ))}
                </dl>
              }
            />
          ) : null}
          <div className="resellers-actions">
            <Button variant="default" disabled={block} onClick={submit}>
              Record adjustment
            </Button>
            {discard}
          </div>
        </div>
      ) : (
        <>
          {draft.step === 0 ? (
            <div className="resellers-form">
              {choose}
              {date}
              <p className="muted">Use {brand.site.copy.financeDates} up to today.</p>
            </div>
          ) : null}
          {draft.step > 0 && detail.data ? (
            <p className="muted">
              {resellerName(detail.data.reseller)} ·{" "}
              {resellerDisplayDay(draft.date)}
            </p>
          ) : null}
          {draft.step === 1 ? (
            <>
              <p>
                Choose the condition of each line. Add the book twice to split
                saleable and damaged copies.
              </p>
              {detail.data ? books : null}
              <ResellerUpload
                key={evidenceKey}
                label="Add return photos"
                kind="other"
                resellerId={draft.resellerId}
                draftKey={evidenceKey}
                photosOnly
                max={20}
                documents={draft.documents}
                onUploaded={(documents) => edit({ documents })}
                onRemove={(document) =>
                  edit({
                    documents: draft.documents.filter(
                      (doc) => doc.id !== document.id,
                    ),
                  })
                }
                onBusy={setUploading}
              />
            </>
          ) : null}
          {draft.step === 2 ? (
            <>
              {stockSummary}
              <ul className="resellers-book-lines">
                {draft.lines.map((line) => {
                  const book = byId.get(line.productId);
                  return (
                    <li key={line.id}>
                      <strong>
                        {book?.title.en ||
                          book?.title.km ||
                          book?.sku ||
                          "Book"}
                      </strong>
                      <p>
                        {line.quantity} ·{" "}
                        {line.disposition === "restock"
                          ? "Back to shop stock"
                          : "Damaged — write off"}
                      </p>
                    </li>
                  );
                })}
              </ul>
              {draft.documents.length ? (
                <p className="muted">
                  {draft.documents.length}{" "}
                  {draft.documents.length === 1 ? "photo" : "photos"} attached
                </p>
              ) : null}
              {bookProblem ? (
                <StatusMessage tone="error">{bookProblem}</StatusMessage>
              ) : null}
            </>
          ) : null}
          <div className="resellers-actions">
            {draft.step > 0 ? (
              <Button
                disabled={uploading}
                onClick={() => edit({ step: draft.step - 1 })}
              >
                Back
              </Button>
            ) : null}
            {draft.step < 2 ? (
              <Button
                variant="default"
                disabled={
                  uploading ||
                  !detail.data ||
                  detail.loading ||
                  !validResellerDate(draft.date) ||
                  (draft.step === 1 && Boolean(bookProblem))
                }
                onClick={() => {
                  edit({ step: draft.step + 1 });
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
              >
                {draft.step === 0 ? "Continue" : "Review return"}
              </Button>
            ) : (
              <Button variant="default" disabled={block} onClick={submit}>
                Record return
              </Button>
            )}
            {!uploading ? discard : null}
          </div>
        </>
      )}
    </ResellerWorkflow>
  );
}

export default function ResellerAccountWorkflow(
  props: ResellerWorkflowProps & {
    kind: "payment" | "return" | "adjust";
  },
) {
  return props.kind === "payment" ? (
    <StandalonePayment {...props} />
  ) : (
    <CopiesWorkflow {...props} adjusting={props.kind === "adjust"} />
  );
}
