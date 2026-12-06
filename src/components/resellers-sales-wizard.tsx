"use client";

import brand from "@/domain/brand.json";
import { LoadingRegion, LoadingWait, SkeletonText } from "./ui/loading";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { businessDay } from "@/domain/analytics";
import { formatMoney, MAX_MONEY_MINOR } from "@/domain/money";
import type {
  ReadResellerSalesSheetInput,
  ResellerReadingPath,
  ResellerSalesReview,
  ResellerSalesSheetReading,
  SaveResellerImportProfileInput,
} from "@/domain/reseller-import";
import {
  normalizeResellerCode,
  recordResellerSalesReportSchema,
  resellerTaxTotals,
  type RecordResellerSalesReportInput,
  type ResellerAlias,
  type ResellerDocument,
  type ResellerSalesReportReceipt,
} from "@/domain/resellers";
import { taxPolicyFrom, type TaxPolicy } from "@/domain/tax";
import {
  resellerApi,
  resellerError,
  resellerEvidenceDraft,
} from "@/lib/resellers-client";
import { ResellerUpload } from "./resellers-documents";
import {
  emptyPayment,
  paymentInput,
  paymentMethods,
  ResellerPaymentFields,
  type PaymentFields,
} from "./resellers-payment";
import {
  resellerReviewMessages,
  ResellerSalesRows,
  salesReviewInventory,
  salesReviewRows,
  type ExtraSalesRow,
  type SalesRowEdits,
} from "./resellers-sales-review";
import {
  balanceLabel,
  ResellerReadStatus,
  resellerDisplayDay,
  resellerName,
} from "./resellers-shared";
import { ResellerLearnSheet } from "./resellers-sheet-format";
import {
  DraftDiscard,
  ResellerChoice,
  ResellerDate,
  ResellerFacts,
  ResellerRecorded,
  ResellerWorkflow,
  resellerHeldCatalog,
  useResellerCommand,
  useResellerDetail,
  validResellerDate,
  workflowDraftKey,
  type ResellerWorkflowProps,
} from "./resellers-workflow";
import { Button } from "./ui/button";
import { FormLabel } from "./ui/form-label";
import { Input } from "./ui/input";
import { StatusMessage } from "./ui/status-message";

const stages = {
  period: "Reseller and period",
  documents: "Documents",
  learn: "Learn this format",
  books: "Books sold",
  payment: "Payment",
  review: "Review and record",
};
type Stage = keyof typeof stages;

type Draft = {
  resellerId: string;
  stage: Stage;
  from: string;
  to: string;
  statement: string;
  sheet?: ResellerDocument;
  path?: "sheet" | "manual";
  learned?: boolean;
  edits: SalesRowEdits;
  extra: ExtraSalesRow[];
  paid: boolean;
  payment: PaymentFields;
  printedAcknowledged?: string;
  paymentAcknowledged?: string;
  formatRequest?: SaveResellerImportProfileInput;
  pending?: RecordResellerSalesReportInput;
};
function emptyDraft(resellerId: string): Draft {
  return {
    resellerId,
    stage: "period",
    from: businessDay(),
    to: businessDay(),
    statement: "",
    edits: {},
    extra: [],
    paid: false,
    payment: emptyPayment(),
  };
}
export const resellerReadingLabels: Record<ResellerReadingPath, string> = {
  spreadsheet: "Read from spreadsheet",
  "fast-model": "Transcribed by AI and checked",
  "strong-model": "Transcribed by AI and checked",
  manual: "Entered by hand",
};

function SalesBookFactsSkeleton() {
  return (
    <dl className="resellers-facts resellers-workflow-facts" data-count={2}>
      {["Copies entered", "Billed so far"].map((label, index) => (
        <div key={label}>
          <dt>
            <SkeletonText>{label}</SkeletonText>
          </dt>
          <dd>
            <SkeletonText>{index === 0 ? "10" : "$100.00"}</SkeletonText>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function ResellerSalesWizard({
  resellerId = "",
  actor,
  products,
  tax,
  khmerSearchEnabled,
  khmerSearchWords,
}: ResellerWorkflowProps & { tax: TaxPolicy }) {
  const title = "Record sales and payment";
  const key = workflowDraftKey(actor, `sales:${resellerId || "select"}`);
  const [result, setResult] = useState<ResellerSalesReportReceipt>();
  const { draft, storage, save, edit, record } = useResellerCommand<
    Draft,
    ResellerSalesReportReceipt
  >(key, emptyDraft(resellerId), "sales-reports", setResult);
  const detail = useResellerDetail(draft.resellerId);
  const catalog = useMemo(
    () => resellerHeldCatalog(detail.data, products, true),
    [detail.data, products],
  );
  const [review, setReview] = useState<ResellerSalesReview | null>(null);
  const [readError, setReadError] = useState("");
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState<Draft["path"]>();
  const [sheetBusy, setSheetBusy] = useState(false);
  const [slipBusy, setSlipBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef(false);
  const { stage: draftStage, sheet, resellerId: selected } = draft;
  const stage =
    reading === "manual" && draftStage === "documents" ? "books" : draftStage;
  const evidenceKey = (kind: string) => `${key}:${selected}:${kind}`;

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!storage.ready || loaded.current) return;
    loaded.current = true;
    if (
      draft.pending ||
      !draft.path ||
      stage === "period" ||
      stage === "documents"
    )
      return;
    void read(draft.path, stage);
    // Reload the saved sheet from the server once when restoring the browser draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage.ready]);

  async function read(
    path: NonNullable<Draft["path"]>,
    target?: Stage,
    resetRows = false,
    reread = false,
  ) {
    controller.current?.abort();
    const attempt = new AbortController();
    controller.current = attempt;
    setReading(path);
    setReadError("");
    setError("");
    if (stage === "documents") setNotice("");
    try {
      let next: ResellerSalesReview;
      if (path === "sheet" && sheet) {
        const input: ReadResellerSalesSheetInput = {
          resellerId: selected,
          periodEnd: draft.to,
          ...(reread ? { reread: true } : {}),
        };
        const reading = await resellerApi<ResellerSalesSheetReading>(
          `documents/${sheet.id}/read-sales-sheet`,
          input,
          attempt.signal,
        );
        if (attempt.signal.aborted) return;
        next = reading.review;
        if (reading.status === "could-not-read") {
          path = "manual";
          target = "books";
          resetRows = true;
          setNotice(
            reading.failure === "disabled"
              ? "Photo and PDF reading is unavailable, so enter the quantities by hand. The file stays attached."
              : "The sheet could not be read, so enter the quantities by hand. The file stays attached.",
          );
        }
      } else {
        next = await resellerApi<ResellerSalesReview>(
          `${selected}/sales-review?${new URLSearchParams({ periodEnd: draft.to })}`,
          undefined,
          attempt.signal,
        );
      }
      if (attempt.signal.aborted) return;
      setReview(next);
      edit({
        path,
        stage: next.learningNeeded && next.grid ? "learn" : (target ?? "books"),
        ...(resetRows
          ? {
              edits: {},
              extra: [],
              printedAcknowledged: undefined,
              paymentAcknowledged: undefined,
            }
          : {}),
        ...(next.grid?.fields.statementNumber && !draft.statement
          ? { statement: next.grid.fields.statementNumber.slice(0, 300) }
          : {}),
      });
    } catch (failure) {
      if (!attempt.signal.aborted) setReadError(resellerError(failure));
    } finally {
      if (!attempt.signal.aborted) {
        controller.current = null;
        setReading(undefined);
      }
    }
  }
  function go(next: Stage) {
    setError("");
    setNotice("");
    edit({ stage: next });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function changePayment(changes: Partial<PaymentFields>) {
    return edit({ payment: { ...draft.payment, ...changes } });
  }
  function chooseReseller(id: string) {
    setReview(null);
    setNotice("");
    setReadError("");
    edit({
      ...emptyDraft(id),
      from: draft.from,
      to: draft.to,
      sheet: undefined,
      path: undefined,
      learned: undefined,
      printedAcknowledged: undefined,
      paymentAcknowledged: undefined,
      formatRequest: undefined,
    });
  }
  function discard() {
    if (storage.store(null)) {
      setReview(null);
      setNotice("");
      setReadError("");
      setError("");
      for (const kind of ["sheet", "slip"])
        void resellerEvidenceDraft(evidenceKey(kind), "delete").catch(() => {});
    }
  }

  const editRow = useCallback(
    (id: string, change: SalesRowEdits[string]) => {
      edit((current) => {
        const previous = current.edits[id];
        return {
          edits: {
            ...current.edits,
            [id]: { ...previous, ...change },
          },
        };
      });
    },
    [edit],
  );
  const inventory = useMemo(
    () => salesReviewInventory(detail.data, catalog, draft.to),
    [detail.data, catalog, draft.to],
  );
  const calc = useMemo(
    () => salesReviewRows(review, draft.edits, draft.extra, inventory),
    [review, draft.edits, draft.extra, inventory],
  );
  const policy = taxPolicyFrom({
    mode: detail.data?.terms?.taxMode,
    rateBps: tax.rateBps,
  });
  const totals = resellerTaxTotals(calc.net, policy);
  const problem =
    calc.problem ||
    (totals.total > MAX_MONEY_MINOR
      ? resellerReviewMessages["amount-out-of-range"]
      : "");
  const before = detail.data?.account.balance ?? 0;
  const payment = draft.paid ? paymentInput(draft.payment) : null;
  const paid = payment?.amount ?? 0;
  const printed = review?.totals.printedAmount ?? null;
  const printedDelta = printed === null ? 0 : printed - totals.total;
  const paymentDelta = totals.total - paid;
  const printedDifference = printedDelta
    ? `The sheet’s total is ${formatMoney(Math.abs(printedDelta))} ${printedDelta > 0 ? "more" : "less"} than the amount due.`
    : "";
  const printedCheck = printedDelta ? `${printed}/${totals.total}` : "";
  const paymentCheck = paymentDelta
    ? `${paid}/${totals.total}/${draft.paid}`
    : "";
  const blocked =
    !review ||
    !detail.data?.terms ||
    Boolean(problem || readError || reading) ||
    detail.loading;
  const sheetPath =
    draft.path === "sheet" ? (review?.path ?? "manual") : "manual";
  const matchingRequired =
    (printedCheck && printedCheck !== draft.printedAcknowledged) ||
    (paymentCheck && paymentCheck !== draft.paymentAcknowledged);

  function submit() {
    if (blocked || matchingRequired || (draft.paid && !payment)) return;
    const billable = calc.rows.filter(
      (row) => row.quantity && row.quantity > 0,
    );
    const items = billable.map((row) => {
      const evidence = row.line?.printed;
      return {
        productId: row.productId,
        quantity: row.quantity!,
        printedCode: evidence?.code?.slice(0, 120),
        printedDescription: evidence?.description ?? undefined,
        printedUnit: evidence?.unit ?? undefined,
        printedAmount: evidence?.amount ?? undefined,
      };
    });
    const aliases: ResellerAlias[] = [];
    const mappings = new Map<string, Set<string>>();
    // Mirror the server's description normalization for the uniqueness check.
    const descriptions = (value: string) =>
      value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
    for (const item of items) {
      for (const [kind, value] of [
        ["code", normalizeResellerCode(item.printedCode ?? "")],
        ["description", descriptions(item.printedDescription ?? "")],
      ] as const) {
        if (!value) continue;
        const key = `${kind}:${value}`;
        const books = mappings.get(key) ?? new Set<string>();
        books.add(item.productId);
        mappings.set(key, books);
      }
    }
    for (const [index, item] of items.entries()) {
      const row = billable[index];
      if (!draft.edits[row.id]?.productId) continue;
      const code = row.line?.printed.code;
      const normalized = normalizeResellerCode(code ?? "");
      const description = item.printedDescription;
      if (
        code &&
        code.length <= 120 &&
        normalized.length <= 120 &&
        mappings.get(`code:${normalized}`)?.size === 1
      ) {
        aliases.push({ code, productId: item.productId });
      } else if (
        description &&
        descriptions(description).length <= 1000 &&
        mappings.get(`description:${descriptions(description)}`)?.size === 1
      ) {
        aliases.push({
          code: description,
          kind: "description",
          productId: item.productId,
        });
      }
    }
    const schema = recordResellerSalesReportSchema.safeParse({
      key: crypto.randomUUID(),
      resellerId: selected,
      periodStart: draft.from,
      periodEnd: draft.to,
      statementNumber: draft.statement,
      printedTotal: printed ?? undefined,
      notes: resellerReadingLabels[sheetPath],
      items,
      aliases,
      documentIds: sheet ? [sheet.id] : [],
      payment: payment ?? undefined,
    });
    if (schema.success) record(schema.data);
    else setError(schema.error.issues[0].message);
  }

  const stepKeys = (Object.keys(stages) as Stage[]).filter(
    (id) => id !== "learn" || stage === "learn" || draft.learned,
  );
  const periodValid =
    selected &&
    validResellerDate(draft.from) &&
    validResellerDate(draft.to) &&
    draft.from <= draft.to;
  if (result) return <ResellerRecorded result={result} />;
  return (
    <ResellerWorkflow
      title={title}
      resellerId={resellerId}
      heading={stages[stage]}
      steps={stepKeys.map((id) => stages[id])}
      step={stepKeys.indexOf(stage)}
      ready={storage.ready}
      storageError={storage.storageError}
      pending={draft.pending}
      save={save}
      discard={() => {
        save.clearError();
        edit({ pending: undefined, stage: "books" });
        void detail.revalidate();
        void read(draft.path ?? "manual", "books");
      }}
    >
      {stage !== "period" && detail.data ? (
        <p className="muted">
          {resellerName(detail.data.reseller)} ·{" "}
          {resellerDisplayDay(draft.from)} – {resellerDisplayDay(draft.to)}
        </p>
      ) : null}
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {stage === "period" ? (
        <div className="resellers-form">
          <ResellerChoice value={selected} onChange={chooseReseller} />
          <div className="resellers-fields">
            <ResellerDate
              label="Period from"
              value={draft.from}
              onChange={(from) => edit({ from })}
            />
            <ResellerDate
              label="Period to"
              value={draft.to}
              onChange={(to) =>
                edit({
                  to,
                  printedAcknowledged: undefined,
                  paymentAcknowledged: undefined,
                })
              }
            />
          </div>
          <p className="muted">Use {brand.site.copy.financeDates} up to today.</p>
          {draft.from > draft.to ? (
            <StatusMessage tone="error">
              The period end must be on or after the start.
            </StatusMessage>
          ) : null}
          <FormLabel>
            Statement number
            <Input
              maxLength={300}
              value={draft.statement}
              onChange={(event) => edit({ statement: event.target.value })}
            />
          </FormLabel>
          <div className="resellers-actions">
            <Button
              variant="default"
              disabled={!periodValid}
              onClick={() => go("documents")}
            >
              Continue
            </Button>
            <DraftDiscard onDiscard={discard} />
          </div>
        </div>
      ) : null}
      {stage === "documents" ? (
        <div className="resellers-form">
          <p>
            The shop reads CSV and Excel files itself. Photos and PDFs are
            transcribed by an external AI service when an administrator has
            turned on reading. Otherwise, enter the quantities by hand.
          </p>
          <ResellerUpload
            key={evidenceKey("sheet")}
            label="Add sales sheet"
            kind="sales-sheet"
            resellerId={selected}
            draftKey={evidenceKey("sheet")}
            documents={sheet ? [sheet] : []}
            disabled={!!reading || slipBusy}
            onBusy={setSheetBusy}
            onUploaded={([sheet]) =>
              edit({
                sheet,
                path: undefined,
                learned: undefined,
                edits: {},
                extra: [],
              })
            }
            onRemove={() =>
              edit({
                sheet: undefined,
                path: undefined,
                learned: undefined,
                edits: {},
                extra: [],
              })
            }
          />
          <p className="muted">
            You can attach a payment slip now or on the payment step.
          </p>
          <ResellerUpload
            key={evidenceKey("slip")}
            label="Add payment slip"
            kind="payment-slip"
            resellerId={selected}
            draftKey={evidenceKey("slip")}
            documents={draft.payment.slip ? [draft.payment.slip] : []}
            disabled={!!reading || sheetBusy}
            onBusy={setSlipBusy}
            onUploaded={([slip]) =>
              edit({
                payment: { ...draft.payment, slip, readFromSlip: false },
                paid: true,
              })
            }
            onRemove={() =>
              changePayment({ slip: undefined, readFromSlip: false })
            }
          />
          <div className="resellers-actions">
            <Button
              disabled={!!reading || sheetBusy || slipBusy}
              onClick={() => go("period")}
            >
              Back
            </Button>
            {sheet && !reading ? (
              <Button
                variant="default"
                disabled={sheetBusy || slipBusy}
                onClick={() =>
                  void read(
                    "sheet",
                    undefined,
                    draft.path !== "sheet",
                    !!readError,
                  )
                }
              >
                {readError ? "Retry reading sheet" : "Read sales sheet"}
              </Button>
            ) : null}
            <Button
              variant={sheet ? "outline" : "default"}
              disabled={reading === "manual" || sheetBusy || slipBusy}
              onClick={() =>
                void read("manual", "books", draft.path !== "manual")
              }
            >
              {reading === "sheet"
                ? "Cancel reading and enter by hand"
                : "Enter by hand"}
            </Button>
          </div>
        </div>
      ) : null}
      {reading === "sheet" ? (
        <LoadingWait label="Reading the sales sheet. This can take a moment…" />
      ) : null}
      {notice ? <StatusMessage tone="info">{notice}</StatusMessage> : null}
      {readError ? (
        <div className="resellers-form">
          <StatusMessage tone="error">{readError}</StatusMessage>
          {stage !== "documents" ? (
            <Button onClick={() => void read(draft.path ?? "manual", stage)}>
              Retry loading review
            </Button>
          ) : null}
        </div>
      ) : null}
      {stage === "learn" && review?.grid && !reading ? (
        <ResellerLearnSheet
          resellerId={selected}
          review={review}
          pending={draft.formatRequest}
          onSaveRequest={(formatRequest) => edit({ formatRequest })}
          onEditRequest={() => edit({ formatRequest: undefined })}
          onSaved={() => {
            edit({
              formatRequest: undefined,
              learned: true,
              stage: "books",
              edits: {},
              extra: [],
            });
            setNotice("Sheet format saved.");
            void read("sheet", "books", true);
          }}
          onBack={() => go("documents")}
        />
      ) : null}
      {stage === "books" ? (
        <>
          <div className="resellers-review-summary">
            {reading === "manual" ? (
              <LoadingRegion
                label="Loading books for manual entry…"
                indicator={<SalesBookFactsSkeleton />}
              />
            ) : (
              <ResellerReadStatus
                {...detail}
                label="books held"
                indicator={<SalesBookFactsSkeleton />}
              />
            )}
            {review && detail.data && !reading ? (
              <div>
                <ResellerFacts
                  items={[
                    [problem ? "Copies entered" : "Copies sold", calc.copies],
                    [
                      problem ? "Billed so far" : "Billed amount",
                      formatMoney(calc.net),
                    ],
                    ...(printed === null
                      ? []
                      : [
                          ["Sheet total", formatMoney(printed)] as [
                            string,
                            string,
                          ],
                        ]),
                  ]}
                />
                {printedDifference && !problem ? (
                  <p>{printedDifference}</p>
                ) : null}
              </div>
            ) : null}
            <div className="resellers-actions">
              <Button
                onClick={() => go("documents")}
                disabled={reading === "manual"}
              >
                Back
              </Button>
              <Button
                variant="default"
                disabled={blocked}
                onClick={() => go("payment")}
              >
                Continue to payment
              </Button>
            </div>
          </div>
          {review && problem && !reading ? (
            <StatusMessage tone="info">{problem}</StatusMessage>
          ) : null}
          {review && detail.data && !reading ? (
            <ResellerSalesRows
              review={review}
              calculated={calc}
              catalog={catalog}
              onEdit={editRow}
              onAdd={(productId) => {
                const id = crypto.randomUUID();
                edit((current) => ({
                  extra: [...current.extra, { id, productId }],
                }));
                return id;
              }}
              onLearn={review.grid ? () => go("learn") : undefined}
              khmerSearchEnabled={khmerSearchEnabled}
              khmerSearchWords={khmerSearchWords}
            />
          ) : null}
        </>
      ) : null}
      {stage === "payment" ? (
        <div className="resellers-form">
          <fieldset disabled={slipBusy}>
            <legend>Has the reseller paid?</legend>
            <label className="resellers-check">
              <input
                type="radio"
                name="reseller-paid"
                checked={draft.paid}
                onChange={() => edit({ paid: true })}
              />{" "}
              Payment received
            </label>
            <label className="resellers-check">
              <input
                type="radio"
                name="reseller-paid"
                checked={!draft.paid}
                onChange={() => edit({ paid: false })}
              />{" "}
              No payment yet
            </label>
          </fieldset>
          {draft.paid ? (
            <ResellerPaymentFields
              resellerId={selected}
              draftKey={evidenceKey("slip")}
              autoRead
              fields={draft.payment}
              due={totals.total}
              onChange={changePayment}
              onBusy={setSlipBusy}
            />
          ) : (
            <ResellerFacts
              items={[
                ["Amount due", formatMoney(totals.total)],
                ["Amount received", formatMoney(0)],
                ["Due less payment", formatMoney(totals.total)],
              ]}
            />
          )}
          <div className="resellers-actions">
            <Button disabled={slipBusy} onClick={() => go("books")}>
              Back
            </Button>
            <Button
              variant="default"
              disabled={
                blocked ||
                slipBusy ||
                (draft.paid ? !payment : !!draft.payment.slip)
              }
              onClick={() => go("review")}
            >
              Continue to review
            </Button>
          </div>
          {draft.paid && !payment ? (
            <p className="muted">
              Enter an amount greater than zero and a valid date received.
            </p>
          ) : null}
          {!draft.paid && draft.payment.slip ? (
            <StatusMessage tone="info">
              A payment slip is attached. Record the payment or remove the slip
              on the Documents step.
            </StatusMessage>
          ) : null}
          {problem ? (
            <StatusMessage tone="info">
              {problem} Go back to Books sold to check the report.
            </StatusMessage>
          ) : null}
        </div>
      ) : null}
      {stage === "review" ? (
        <div className="resellers-form">
          <ResellerFacts
            items={[
              ["Copies sold", calc.copies],
              ["Billed amount", formatMoney(calc.net)],
              ...(policy.mode !== "none"
                ? [["Tax", formatMoney(totals.tax)] as [string, string]]
                : []),
              ["Total due", formatMoney(totals.total)],
              ...(printed !== null
                ? [["Printed total", formatMoney(printed)] as [string, string]]
                : []),
              [
                "Payment",
                payment
                  ? `${formatMoney(paid)} · ${paymentMethods[payment.method]}`
                  : "No payment yet",
              ],
              ["Balance before", balanceLabel(before)],
              ["Balance after", balanceLabel(before + paymentDelta)],
            ]}
          />
          {draft.statement ? <p>Statement {draft.statement}</p> : null}
          <p className="muted">{resellerReadingLabels[sheetPath]}</p>
          {printedDifference ? <p>{printedDifference}</p> : null}
          {printedCheck ? (
            <label className="resellers-check">
              <input
                type="checkbox"
                checked={printedCheck === draft.printedAcknowledged}
                onChange={(event) =>
                  edit({
                    printedAcknowledged: event.target.checked
                      ? printedCheck
                      : undefined,
                  })
                }
              />
              I checked the difference between the printed total and the amount
              due.
            </label>
          ) : null}
          {paymentCheck ? (
            <label className="resellers-check">
              <input
                type="checkbox"
                checked={paymentCheck === draft.paymentAcknowledged}
                onChange={(event) =>
                  edit({
                    paymentAcknowledged: event.target.checked
                      ? paymentCheck
                      : undefined,
                  })
                }
              />
              {!draft.paid
                ? "I understand the amount due will be added to the reseller’s balance."
                : paymentDelta > 0
                  ? "I checked the short payment and understand the difference will stay on the account."
                  : "I checked the extra payment and understand the difference will be credited to the account."}
            </label>
          ) : null}
          {problem ? (
            <StatusMessage tone="info">
              {problem} Go back to Books sold to check the report.
            </StatusMessage>
          ) : null}
          <div className="resellers-actions">
            <Button onClick={() => go("payment")}>Back</Button>
            <Button
              variant="default"
              disabled={
                blocked || Boolean(matchingRequired) || (draft.paid && !payment)
              }
              onClick={submit}
            >
              {draft.paid ? "Record sales and payment" : "Record sales"}
            </Button>
          </div>
        </div>
      ) : null}
    </ResellerWorkflow>
  );
}
