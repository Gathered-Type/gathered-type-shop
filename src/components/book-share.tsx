"use client";
import brand from "@/domain/brand.json";
import { brandFilename } from "@/domain/brand-filename";
import { StaffSort, useStaffListSort } from "./staff-sort";
import { bookShareSortFields } from "@/domain/list-sorting";
import { SkeletonText } from "./ui/loading";
import { searchDebounce, StaffReadStatus, useStaffRead } from "./staff-read";
import { bookShareDescription } from "./staff-loading";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { requestBlob } from "@/lib/shop-api";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { searchProducts } from "@/domain/search";
import type { Actor, Product } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { businessDay, defaultAnalyticsFilters } from "@/domain/analytics";
import {
  bookShareEligible,
  bookShareSchema,
  bookShareDraftSchema,
  type BookShareInput,
  type BookShareRecord,
  type BookShareReport,
} from "@/domain/book-share";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { DateField } from "./ui/date-field";
import { QuantityStepper } from "./ui/quantity-stepper";
import { SelectField } from "./ui/select-field";
import { TableRegion } from "./ui/table-region";
import { EmptyState } from "./ui/empty-state";
import { StaffDialog, useStaffConfirmation } from "./staff-dialog";
import { StaffFeedback } from "./staff-feedback";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxStatus,
} from "./ui/combobox";
import { OrderBooksPreview } from "./order-books-preview";
import { WizardSteps } from "./wizard-steps";
import { Trash2, Download, ArrowLeft } from "lucide-react";
import { StatusMessage } from "./ui/status-message";
import "./book-share.css";

type Draft = { input: BookShareInput; pending: boolean };

const reportMetrics = [
  ["books", "Books given", "1,000"],
  ["giveaways", "Giveaways", "100"],
  ["reversed", "Reversed entries", "10"],
] as const;
const bookTotalColumns = ["Book", "SKU", "Copies given"];
const bookTotalPlaceholders = [
  ["The story of a book", "BOOK-KM", "100"],
  ["A guide for readers", "GUIDE-KM", "100"],
];

function BookShareReportTotals({ report }: { report?: BookShareReport }) {
  const bookTotals = report?.byBook;
  const sorting = useStaffListSort(
    "Book Share books",
    bookTotals || [],
    [
      { key: "title", label: "Title", value: (b) => b.title.en || b.title.km },
      { key: "sku", label: "SKU", value: (b) => b.sku },
      {
        key: "quantity",
        label: "Copies",
        type: "number",
        value: (b) => b.quantity,
      },
    ],
    "quantity:desc",
  );
  return (
    <>
      <div className="staff-summary">
        {reportMetrics.map(([key, label, example]) => (
          <div key={key}>
            <div>{report ? label : <SkeletonText>{label}</SkeletonText>}</div>
            <strong>
              {report ? (
                report.summary[key].toLocaleString()
              ) : (
                <SkeletonText>{example}</SkeletonText>
              )}
            </strong>
          </div>
        ))}
      </div>

      {!bookTotals || bookTotals.length ? (
        <TableRegion label="Books given through Book Share">
          <table className="book-share-book-totals">
            <colgroup>
              {bookTotalColumns.map((column) => (
                <col key={column} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {bookTotalColumns.map((column, index) =>
                  report ? (
                    sorting.header(["title", "sku", "quantity"][index], column)
                  ) : (
                    <th key={column}>
                      <SkeletonText>{column}</SkeletonText>
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {bookTotals
                ? sorting.rows.map((book) => (
                    <tr key={book.productId}>
                      <td>{book.title.en || book.title.km}</td>
                      <td>{book.sku}</td>
                      <td>{book.quantity.toLocaleString()}</td>
                    </tr>
                  ))
                : bookTotalPlaceholders.map(([title, sku, copies]) => (
                    <tr key={sku}>
                      <td>
                        <SkeletonText>{title}</SkeletonText>
                      </td>
                      <td>
                        <SkeletonText>{sku}</SkeletonText>
                      </td>
                      <td>
                        <SkeletonText>{copies}</SkeletonText>
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </TableRegion>
      ) : null}
    </>
  );
}

function blank(): Draft {
  return {
    input: {
      key: crypto.randomUUID(),
      givenOn: businessDay(),
      recipient: "",
      reference: "",
      notes: "",
      items: [],
    },
    pending: false,
  };
}
export default function BookShare({
  actor,
  guided = false,
  onBack,
  products,
  khmerSearchEnabled = false,
  khmerSearchWords,
  refreshToken,
  onStockChange,
}: {
  actor: Actor;
  guided?: boolean;
  onBack?: () => void;
  products: Product[];
  khmerSearchEnabled?: boolean;
  khmerSearchWords?: string[];
  refreshToken: unknown;
  onStockChange: () => Promise<void>;
}) {
  const confirm = useStaffConfirmation();
  const storageKey = `${brand.site.namespace}-book-share-v1:${actor.id}`;
  const [step, setStep] = useState(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef<number | null>(null);
  function goStep(next: number) {
    focusStep.current = next;
    setStep(next);
  }
  useLayoutEffect(() => {
    if (focusStep.current !== step) return;
    focusStep.current = null;
    stepHeading.current?.focus();
  }, [step]);
  const [draft, setDraft] = useState<Draft>(blank);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [search, setSearch] = useState("");
  const [bookSearchOpen, setBookSearchOpen] = useState(false);
  const bookInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState(
    actor.role === "reader" ? "report" : "entry",
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [filters, setFilters] = useState(() => ({
    from: defaultAnalyticsFilters().from,
    to: businessDay(),
    q: "",
    status: "all",
    offset: 0,
    sort: "date:desc",
  }));
  const [reverse, setReverse] = useState<Pick<
    BookShareRecord,
    "id" | "recipient" | "givenOn" | "lines"
  > | null>(null);
  const [lastRecorded, setLastRecorded] = useState<Pick<
    BookShareRecord,
    "id" | "recipient" | "givenOn" | "lines"
  > | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [returned, setReturned] = useState(false);
  const [reverseError, setReverseError] = useState("");
  const [exportError, setReportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const manager = ["admin", "manager"].includes(actor.role);
  const reader = actor.role === "reader";
  const currentStep = draft.pending ? 2 : step;
  const locked = busy || draft.pending || !ready;
  const copies = draft.input.items.reduce((n, i) => n + i.quantity, 0);
  const eligible = products.filter(bookShareEligible);
  const byId = new Map(products.map((p) => [p.id, p]));
  const query = new URLSearchParams(
    Object.entries(filters)
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  const currentQuery = useRef(query);
  currentQuery.current = query;
  const reportRead = useStaffRead<BookShareReport>(
    query,
    (key, signal) => api(`book-share?${key}`, undefined, { signal }),
    { debounce: searchDebounce, background: refreshToken },
  );
  const report = reportRead.data;
  const fresh = report;
  const recipientSort = useStaffListSort(
    "Book Share recipients",
    report?.byRecipient || [],
    [
      { key: "name", label: "Recipient", value: (r) => r.recipient },
      {
        key: "quantity",
        label: "Copies",
        type: "number",
        value: (r) => r.quantity,
      },
      {
        key: "giveaways",
        label: "Giveaways",
        type: "number",
        value: (r) => r.giveaways,
      },
    ],
    "quantity:desc",
  );
  const matches = search.trim()
    ? searchProducts(eligible, search, khmerSearchEnabled, khmerSearchWords)
    : [];

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          typeof parsed.pending !== "boolean" ||
          !parsed.input ||
          !Array.isArray(parsed.input.items) ||
          typeof parsed.input.recipient !== "string" ||
          typeof parsed.input.givenOn !== "string" ||
          typeof parsed.input.key !== "string"
        )
          throw Error(
            "The saved Book Share draft could not be read. Ask a manager to recover it before recording another entry.",
          );
        const valid = (
          parsed.pending ? bookShareSchema : bookShareDraftSchema
        ).safeParse(parsed.input);
        if (!valid.success)
          throw Error(
            "The saved Book Share draft needs recovery. Ask a manager before recording another entry.",
          );
        setDraft(parsed);
      }
      setReady(true);
    } catch (e) {
      setStorageError((e as Error).message);
    }
  }, [storageKey]);
  useEffect(() => {
    if (!ready || reader) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setStorageError("");
    } catch {
      setStorageError(
        "This browser could not save the draft. Keep this page open and free browser storage before recording.",
      );
    }
  }, [draft, ready, reader, storageKey]);
  useEffect(() => {
    if (!ready || !draft.input.items.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [ready, draft.input.items.length]);
  function edit(change: Partial<BookShareInput>) {
    if (locked) return;
    setDraft((d) => ({ ...d, input: { ...d.input, ...change } }));
    setError("");
    setStatus("");
  }
  function add(p: Product) {
    if (locked) return;
    const old = draft.input.items.find((i) => i.productId === p.id);
    if (old && old.quantity >= 1000) {
      setError("The maximum is 1,000 copies per book.");
      return;
    }
    if (!old && draft.input.items.length >= 100) {
      setError("Use a second entry for more than 100 different books.");
      return;
    }
    edit({
      items: old
        ? draft.input.items.map((i) =>
            i.productId === p.id ? { ...i, quantity: i.quantity + 1 } : i,
          )
        : [...draft.input.items, { productId: p.id, quantity: 1 }],
    });
    setSearch("");
    setBookSearchOpen(false);
    bookInput.current?.focus();
  }
  async function save() {
    if (busyRef.current || !ready) return;
    const valid = bookShareSchema.safeParse(draft.input);
    if (!valid.success) {
      setError(valid.error.issues[0].message);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    const pending = { input: valid.data, pending: true };
    try {
      // Save the exact command before the request. A reload/lost response retries this ID unchanged.
      localStorage.setItem(storageKey, JSON.stringify(pending));
    } catch {
      setStorageError(
        "The request could not be saved in this browser. Nothing was sent. Free browser storage and try again.",
      );
      busyRef.current = false;
      setBusy(false);
      return;
    }
    setDraft(pending);
    let saved: { id: string; status: "recorded" | "reversed" };
    try {
      saved = await api("book-share", valid.data);
    } catch (e) {
      const failure = e as Error & { status?: number };
      if (
        failure.status === 400 ||
        failure.status === 409 ||
        failure.status === 403
      )
        setDraft({ input: valid.data, pending: false });
      setError(failure.message);
      busyRef.current = false;
      setBusy(false);
      return;
    }
    const next = blank();
    // A failed local reset keeps the acknowledged command locked and safe to retry.
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setDraft(next);
      setStorageError("");
    } catch {
      setStorageError(
        "The entry was saved, but the browser could not clear the draft. Retry the saved request after freeing storage; it will not deduct stock again.",
      );
    }
    setStatus(
      saved.status === "reversed"
        ? "This Book Share entry was already reversed. No additional stock was changed. Review its entry in the report."
        : `Book Share recorded: ${copies} ${copies === 1 ? "book" : "books"} for ${valid.data.recipient}. No payment due.`,
    );

    if (saved.status !== "reversed")
      setLastRecorded({
        id: saved.id,
        recipient: valid.data.recipient,
        givenOn: valid.data.givenOn,
        lines: valid.data.items.map((item) => ({
          ...item,
          title: byId.get(item.productId)?.title || {},
          sku: byId.get(item.productId)?.sku || item.productId,
        })),
      });
    setStep(0);
    busyRef.current = false;
    setBusy(false);
    await onStockChange();
  }
  async function undo() {
    if (!reverse || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setReverseError("");
    try {
      await api("book-share/reverse", {
        id: reverse.id,
        reason: reverseReason,
        stockReturned: returned,
      });
      setReverse(null);
      setLastRecorded(null);
      setStatus(
        "Entry reversed. All listed quantities were restored to stock.",
      );
      await onStockChange();
    } catch (e) {
      setReverseError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function filter(change: Partial<typeof filters>) {
    setFilters((f) => ({ ...f, ...change, offset: 0 }));
  }
  async function download() {
    if (!fresh || exporting) return;
    const requested = query;
    setExporting(true);
    setReportError("");
    try {
      const blob = await requestBlob(
        `/shop-api/book-share/export?${requested}`,
      );
      if (currentQuery.current !== requested) return;
      const url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = brandFilename("book-share.csv");
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      if (currentQuery.current === requested)
        setReportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="book-share">
      <div className="book-share-tabs" aria-label="Book Share views">
        {!reader ? (
          <Button
            variant={mode === "entry" ? "default" : "outline"}
            aria-pressed={mode === "entry"}
            onClick={() => setMode("entry")}
          >
            New giveaway
          </Button>
        ) : null}
        <Button
          variant={mode === "report" ? "default" : "outline"}
          aria-pressed={mode === "report"}
          onClick={() => setMode("report")}
        >
          Book Share report
        </Button>
      </div>
      <StaffFeedback
        active={!error && Boolean(status || lastRecorded)}
        activity={`${status}:${lastRecorded?.id || ""}`}
        recovery={!lastRecorded ? undefined : manager ? "undo" : "view"}
      >
        {status ? (
          <StatusMessage inPanel className="book-share-success">
            {status}
          </StatusMessage>
        ) : null}
        {lastRecorded ? (
          <div className="staff-undo-notice">
            <span>Recorded giveaway for {lastRecorded.recipient}.</span>
            {manager ? (
              <Button
                variant="outline"
                disabled={busy}
                aria-label="Undo giveaway"
                onClick={() => {
                  setReverse(lastRecorded);
                  setReverseReason("");
                  setReturned(false);
                  setReverseError("");
                }}
              >
                <span className="staff-feedback-action-label">
                  Undo giveaway
                </span>
                <span className="staff-feedback-short-label" aria-hidden="true">
                  Undo
                </span>
              </Button>
            ) : (
              <Button
                variant="outline"
                aria-label="View entry / ask a manager to reverse"
                onClick={() => {
                  setMode("report");
                  filter({
                    from: lastRecorded.givenOn,
                    to: lastRecorded.givenOn,
                    q: lastRecorded.recipient,
                  });
                }}
              >
                <span className="staff-feedback-action-label">
                  View entry / ask a manager to reverse
                </span>
                <span className="staff-feedback-short-label" aria-hidden="true">
                  View
                </span>
              </Button>
            )}
          </div>
        ) : null}
      </StaffFeedback>
      {mode === "entry" && !reader ? (
        <Form
          className="book-share-entry"
          onSubmit={(e) => {
            e.preventDefault();
            if (guided && currentStep < 2) return;
            void save();
          }}
        >
          {guided ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={onBack}
            >
              <ArrowLeft size={16} />
              Back to dashboard
            </Button>
          ) : null}
          <header>
            <h2 ref={stepHeading} tabIndex={guided ? -1 : undefined}>
              Give books through Book Share
            </h2>
            <p>{bookShareDescription}</p>
            <strong>Fund: Book Share · Payment due: $0.00</strong>
          </header>
          {guided ? (
            <WizardSteps
              steps={["Who is receiving?", "Choose books", "Review & give"]}
              current={currentStep}
            />
          ) : null}
          {storageError ? (
            <p role="alert" className="error">
              {storageError}
            </p>
          ) : null}
          {draft.pending ? (
            <p role="status">
              This request is awaiting confirmation. Its details are locked.
              Retry the same request to check or finish saving it.
            </p>
          ) : null}
          <fieldset disabled={locked}>
            <div
              className="book-share-fields"
              hidden={guided && currentStep !== 0}
            >
              <FormLabel>
                Recipient ministry / organization
                <Input
                  required
                  maxLength={300}
                  value={draft.input.recipient}
                  onChange={(e) => edit({ recipient: e.target.value })}
                />
              </FormLabel>
              <div>
                <span className="book-share-label">
                  {`Date given${brand.site.copy.businessCity ? ` · ${brand.site.copy.businessCity}` : ""}`}
                </span>
                <DateField
                  label="Date given"
                  value={draft.input.givenOn}
                  onChange={(givenOn) => edit({ givenOn })}
                />
              </div>
              <FormLabel>
                Conference / reference
                <Input
                  maxLength={300}
                  value={draft.input.reference}
                  onChange={(e) => edit({ reference: e.target.value })}
                />
              </FormLabel>
            </div>
            <div hidden={guided && currentStep !== 1}>
              <FormLabel htmlFor="book-share-search">
                Find or scan a book
              </FormLabel>
              <Combobox<Product>
                items={matches.slice(0, 12)}
                inputValue={search}
                open={bookSearchOpen && !!search.trim()}
                disabled={locked}
                itemToStringLabel={(p) => titleOf(p, "en")}
                isItemEqualToValue={(a, b) => a.id === b.id}
                onOpenChange={setBookSearchOpen}
                onInputValueChange={(value) => {
                  setSearch(value);
                  setBookSearchOpen(true);
                }}
                onValueChange={(p) => {
                  if (p && (p.available ?? 0) > 0) add(p);
                }}
              >
                <ComboboxInput
                  id="book-share-search"
                  inputRef={bookInput}
                  suggestionsLabel="Show matching books"
                  aria-describedby="book-share-search-help"
                  placeholder="English or Khmer title, SKU or barcode"
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) {
                      if (e.key === "Enter") {
                        e.preventDefault();
                      }
                      return;
                    }
                    if (e.key !== "Enter") return;
                    const code = search.replace(/[-\s]/g, "").toUpperCase();
                    const exact = eligible.filter((p) =>
                      [p.sku, ...p.barcodes].some(
                        (b) => b.replace(/[-\s]/g, "").toUpperCase() === code,
                      ),
                    );
                    const p =
                      exact.length === 1
                        ? exact[0]
                        : matches.length === 1
                          ? matches[0]
                          : null;
                    if (p) {
                      e.preventDefault();

                      if ((p.available ?? 0) > 0) add(p);
                      else
                        setError(
                          "This book has no available stock. Choose another book or ask a manager to review stock.",
                        );
                    } else if (!bookSearchOpen || !matches.length) {
                      e.preventDefault();
                    }
                  }}
                />
                <ComboboxContent className="book-share-popup">
                  {!matches.length ? (
                    <ComboboxStatus className="book-share-search-status">
                      No matching tracked books. Check the title, SKU or
                      barcode.
                    </ComboboxStatus>
                  ) : null}
                  <ComboboxList>
                    {(p: Product) => (
                      <ComboboxItem
                        key={p.id}
                        value={p}
                        disabled={(p.available ?? 0) < 1}
                      >
                        <span className="min-w-0 break-words">
                          <strong>{titleOf(p, "en")}</strong>
                          <small>
                            {p.sku} · {p.available ?? 0} available
                          </small>
                        </span>
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                  {matches.length > 12 ? (
                    <ComboboxStatus className="book-share-search-status">
                      Showing 12 of {matches.length} matches. Refine your
                      search.
                    </ComboboxStatus>
                  ) : null}
                </ComboboxContent>
              </Combobox>
              <p id="book-share-search-help" className="muted">
                Only active physical books with tracked stock are available. Add
                bundle books individually. Select a result or scan a barcode and
                press Enter.
              </p>
              <h3>Books to give</h3>
              {!draft.input.items.length ? (
                <p>No books added yet. Search or scan above.</p>
              ) : (
                <ul className="book-share-lines">
                  {draft.input.items.map((i) => {
                    const p = byId.get(i.productId);
                    return (
                      <li key={i.productId}>
                        <div>
                          <strong>{p ? titleOf(p, "en") : i.productId}</strong>
                          <small>
                            {p?.sku} · {p?.available ?? 0} available
                          </small>
                          {!p ||
                          !bookShareEligible(p) ||
                          (p.available ?? 0) < i.quantity ? (
                            <span className="error">
                              Review this book or quantity before saving.
                            </span>
                          ) : null}
                        </div>
                        <QuantityStepper
                          label={`Quantity for ${p ? titleOf(p, "en") : i.productId}`}
                          value={i.quantity}
                          disabled={locked}
                          onChange={(quantity) =>
                            edit({
                              items: draft.input.items.map((l) =>
                                l.productId === i.productId
                                  ? { ...l, quantity }
                                  : l,
                              ),
                            })
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={`Remove ${p ? titleOf(p, "en") : i.productId}`}
                          onClick={() =>
                            edit({
                              items: draft.input.items.filter(
                                (l) => l.productId !== i.productId,
                              ),
                            })
                          }
                        >
                          <Trash2 size={16} />
                          Remove
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div hidden={guided && currentStep !== 2}>
              {guided ? (
                <>
                  <h3>Review the giveaway</h3>
                  <p>
                    <strong>{draft.input.recipient}</strong> ·{" "}
                    {draft.input.givenOn}
                  </p>
                  <p>{draft.input.reference}</p>
                  <ul>
                    {draft.input.items.map((i) => (
                      <li key={i.productId}>
                        {i.quantity} ×{" "}
                        {byId.get(i.productId)
                          ? titleOf(byId.get(i.productId)!, "en")
                          : i.productId}
                      </li>
                    ))}
                  </ul>
                  <p>
                    Record only when the recipient takes these books. This
                    reduces stock and records no sale or payment.
                  </p>
                </>
              ) : null}
              <FormLabel>
                Staff notes
                <Textarea
                  maxLength={2000}
                  value={draft.input.notes}
                  onChange={(e) => edit({ notes: e.target.value })}
                />
              </FormLabel>
            </div>
          </fieldset>
          {guided && !draft.pending ? (
            <div className="wizard-actions">
              {step > 0 ? (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => goStep(step - 1)}
                >
                  Back
                </Button>
              ) : (
                <span />
              )}
              {step < 2 ? (
                <Button
                  type="button"
                  variant="default"
                  disabled={
                    locked ||
                    (step === 0
                      ? !draft.input.recipient.trim() || !draft.input.givenOn
                      : !draft.input.items.length ||
                        draft.input.items.some(
                          (i) =>
                            !byId.get(i.productId) ||
                            (byId.get(i.productId)?.available ?? 0) <
                              i.quantity,
                        ))
                  }
                  onClick={() => goStep(step + 1)}
                >
                  {step === 0 ? "Continue to books" : "Review giveaway"}
                </Button>
              ) : null}
            </div>
          ) : null}
          <div className="book-share-save" hidden={guided && currentStep !== 2}>
            <strong>
              {copies} {copies === 1 ? "book" : "books"} · Free
            </strong>
            {!draft.pending && draft.input.items.length ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy || !ready}
                onClick={async () => {
                  if (
                    await confirm({
                      title: "Discard this Book Share draft?",
                      description:
                        "This clears the draft from this browser. Previously recorded giveaways remain in the report.",
                      action: "Discard draft",
                      destructive: true,
                    })
                  ) {
                    setDraft(blank());
                    goStep(0);
                    setError("");
                    setStatus("");
                    setSearch("");
                  }
                }}
              >
                Discard draft
              </Button>
            ) : null}
            <Button
              pending={busy}
              pendingLabel="Recording…"
              type="submit"
              variant="default"
              disabled={
                busy || !ready || (!draft.pending && !draft.input.items.length)
              }
            >
              {draft.pending ? "Retry saved request" : "Record free giveaway"}
            </Button>
          </div>
          <p className="muted">
            Draft saved in this browser for your staff account. Internet is
            required to record Book Share. Ordinary offline cash sales remain in
            the POS.
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </Form>
      ) : null}
      {mode === "report" ? (
        <section aria-label="Book Share reporting">
          <div className="book-share-report-head">
            <div>
              <h2>Book Share report</h2>
              <p>
                Books distributed free through this fund. Reversed entries
                contribute zero books. Sales and discounts are reported
                separately.
              </p>
            </div>
            <Button
              variant="outline"
              disabled={!fresh || exporting}
              onClick={() => void download()}
            >
              <Download size={16} />
              {exporting ? "Exporting…" : "Export Book Share CSV"}
            </Button>
          </div>
          <div className="book-share-filters">
            <div>
              <span className="book-share-label">From</span>
              <DateField
                label="Book Share from"
                value={filters.from}
                onChange={(from) => filter({ from })}
              />
            </div>
            <div>
              <span className="book-share-label">To</span>
              <DateField
                label="Book Share to"
                value={filters.to}
                onChange={(to) => filter({ to })}
              />
            </div>
            {!reader ? (
              <FormLabel>
                Recipient / conference
                <Input
                  value={filters.q}
                  onChange={(e) => filter({ q: e.target.value })}
                />
              </FormLabel>
            ) : null}
            <FormLabel>
              Entry status
              <SelectField
                aria-label="Entry status"
                value={filters.status}
                onValueChange={(status) => filter({ status })}
              >
                <option value="all">All entries</option>
                <option value="recorded">Recorded</option>
                <option value="reversed">Reversed</option>
              </SelectField>
            </FormLabel>
          </div>
          <StaffSort
            label="Book Share entries"
            value={filters.sort}
            onChange={(sort) => filter({ sort })}
            fields={
              reader
                ? bookShareSortFields.filter((field) =>
                    ["date", "recorded"].includes(field.key),
                  )
                : bookShareSortFields
            }
          />
          <div className="book-share-tabs">
            <Button
              variant="outline"
              onClick={() => filter({ from: "", to: "" })}
            >
              All dates
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                filter({
                  from: defaultAnalyticsFilters().from,
                  to: businessDay(),
                })
              }
            >
              Past 30 days
            </Button>
            <Button variant="outline" onClick={reportRead.reload}>
              Refresh report
            </Button>
          </div>
          <p className="muted">
            {`Dates refer to the handover day${brand.site.copy.businessCity ? ` in ${brand.site.copy.businessCity}` : ""}.`}{" "}
            {report?.scope === "own"
              ? "You see entries recorded by your staff account. Managers can report on all staff."
              : reader
                ? "Aggregate reporting access; recipient and staff details are hidden."
                : "All staff entries."}
          </p>
          {exportError ? (
            <p className="error" role="status">
              {exportError}
            </p>
          ) : null}
          <StaffReadStatus
            {...reportRead}
            label="Loading Book Share report…"
            indicator={<BookShareReportTotals />}
          />
          {fresh ? (
            <>
              <BookShareReportTotals report={report} />
              {report.byRecipient.length ? (
                <details>
                  <summary>Totals by recipient</summary>

                  <TableRegion label="Book Share recipients">
                    <table>
                      <thead>
                        <tr>
                          {recipientSort.header("name", "Recipient")}
                          {recipientSort.header("giveaways", "Giveaways")}
                          {recipientSort.header("quantity", "Copies given")}
                        </tr>
                      </thead>
                      <tbody>
                        {recipientSort.rows.map((r) => (
                          <tr key={r.recipient}>
                            <td>{r.recipient}</td>
                            <td>{r.giveaways}</td>
                            <td>{r.quantity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableRegion>
                </details>
              ) : null}
              <h3>Giveaway entries</h3>
              {!report.count ? (
                <EmptyState
                  title="No Book Share entries in this view"
                  description="Try All dates or a different recipient. Recorded giveaways will appear here."
                />
              ) : (
                <>
                  <ul className="book-share-history">
                    {report.records.map((r) => (
                      <li key={r.id}>
                        <div className="book-share-record-head">
                          <div>
                            <strong>{r.recipient || "Book Share"}</strong>
                            <span>
                              {r.givenOn} ·{" "}
                              {r.lines.reduce((n, l) => n + l.quantity, 0)}{" "}
                              {r.lines.reduce((n, l) => n + l.quantity, 0) === 1
                                ? "book"
                                : "books"}
                            </span>
                            {r.reference ? <span>{r.reference}</span> : null}
                          </div>
                        </div>
                        <OrderBooksPreview
                          label="Books in this giveaway"
                          lines={r.lines.map((line) => ({
                            ...line,
                            title: line.title.en || line.title.km || line.sku,
                          }))}
                        />

                        <div className="book-share-record-actions">
                          <span
                            className="book-share-state"
                            data-state={r.status}
                          >
                            {r.status === "reversed"
                              ? "Reversed"
                              : "Recorded · Free"}
                          </span>
                          {r.status !== "reversed" && manager ? (
                            <Button
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setReverse(r);
                                setReverseReason("");
                                setReturned(false);
                                setReverseError("");
                              }}
                            >
                              Reverse entry
                            </Button>
                          ) : null}
                        </div>
                        {r.notes ? (
                          <p className="book-share-record-notes">{r.notes}</p>
                        ) : null}
                        <small className="book-share-record-meta">
                          Entry {r.id} · Recorded{" "}
                          {new Date(r.recordedAt).toLocaleString("en-GB", {
                            timeZone: brand.operations.timeZone,
                          })}
                          {brand.site.copy.businessCity
                            ? ` (${brand.site.copy.businessCity})`
                            : ""}
                          {r.actor ? ` · Staff ${r.actor}` : ""}
                        </small>
                        {r.status === "reversed" ? (
                          <p className="book-share-record-meta">
                            Reversed{" "}
                            {new Date(r.reversedAt!).toLocaleString("en-GB", {
                              timeZone: brand.operations.timeZone,
                            })}
                            {brand.site.copy.businessCity
                              ? ` (${brand.site.copy.businessCity})`
                              : ""}
                            {r.reversalReason ? ` · ${r.reversalReason}` : ""}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  <div className="staff-pagination">
                    <Button
                      variant="outline"
                      disabled={!filters.offset}
                      onClick={() =>
                        setFilters((f) => ({
                          ...f,
                          offset: Math.max(0, f.offset - 30),
                        }))
                      }
                    >
                      Previous entries
                    </Button>
                    <span>
                      {report.records.length ? filters.offset + 1 : 0}–
                      {Math.min(filters.offset + 30, report.count)} of{" "}
                      {report.count}
                    </span>
                    <Button
                      variant="outline"
                      disabled={filters.offset + 30 >= report.count}
                      onClick={() =>
                        setFilters((f) => ({ ...f, offset: f.offset + 30 }))
                      }
                    >
                      Next entries
                    </Button>
                  </div>
                </>
              )}
            </>
          ) : null}
        </section>
      ) : null}
      {reverse ? (
        <StaffDialog
          title="Reverse Book Share entry"
          busy={busy}
          onClose={() => setReverse(null)}
        >
          <Form
            onSubmit={(e) => {
              e.preventDefault();
              void undo();
            }}
          >
            <p>
              {reverse.recipient} · {reverse.givenOn}
            </p>
            <p>
              This restores every listed book to stock and removes the entry
              from net giveaway totals. Use it only for a mistaken handover or a
              complete physical return. For partial returns, ask a manager to
              reconcile stock separately.
            </p>
            <ul>
              {reverse.lines.map((l) => (
                <li key={l.productId}>
                  {l.quantity} × {l.title.en || l.title.km}
                </li>
              ))}
            </ul>
            <fieldset disabled={busy}>
              <FormLabel>
                Reversal reason
                <Textarea
                  required
                  maxLength={1000}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                />
              </FormLabel>
              <FormLabel className="book-share-confirm">
                <input
                  type="checkbox"
                  required
                  checked={returned}
                  onChange={(e) => setReturned(e.target.checked)}
                />
                All listed books are physically back in stock.
              </FormLabel>
            </fieldset>
            {reverseError ? (
              <p className="error" role="alert">
                {reverseError}
              </p>
            ) : null}
            <Button
              pending={busy}
              pendingLabel="Reversing…"
              disabled={busy || !returned || !reverseReason.trim()}
            >
              Reverse and restore stock
            </Button>
          </Form>
        </StaffDialog>
      ) : null}
    </div>
  );
}
