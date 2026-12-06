"use client";
import { LoadingWait } from "./ui/loading";
import { useStaffConfirmation } from "./staff-dialog";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { SelectField } from "@/components/ui/select-field";
import { uploadMedia } from "@/lib/staff-media";
import { useEffect, useId, useRef, useState } from "react";
import type { StorefrontLocale } from "@/domain/storefront-localization";
import type { Locale, Product } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { formatMoney, parseMoney } from "@/domain/money";
import { formatTaxPercent, type TaxPolicy } from "@/domain/tax";
import {
  additionalBookLanguage,
  bookLanguageName,
  bookSteps,
  generateBookCode,
  bookPriceLocale,
  setBookLanguage,
  validateBookIdentity,
  withBookSlugs,
  withEbookPricing,
  validateEbook,
} from "@/domain/book-authoring";
import { productSchema } from "@/domain/validation";
import { ArrowLeft, ArrowRight, Check, ImagePlus, Save } from "lucide-react";
import { BookFilesEditor } from "./book-files-editor";
import { BookMockupPanel, type BookMockupHandle } from "./book-mockups";
import { isStorePhoto, type MockupTemplate } from "@/domain/book-mockups";
import {
  BookCoverPdf,
  type CoverPdfDraft,
  type CoverPdfHandle,
} from "./book-cover-pdf";
import { readCoverPdf, pdfCoverFile } from "@/lib/cover-pdf";
import { cropImage } from "./ui/image-cropper";
import {
  bookResources,
  resourceTitle,
  resourcePurpose,
  unavailableLegacyFile,
} from "@/domain/book-resources";

type Mode = "wizard" | "regular";
const locales: Locale[] = ["en", "km"];
const shopName = (locale: Locale) =>
  locale === "en" ? "English shop" : "Khmer shop";
const split = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const stepHelp = [
  "Choose the language printed in the book and the shops where it belongs.",
  "Add the book’s identity and the titles customers will see in each shop.",
  "Choose the cover, then add any samples, free PDFs or audio links with their file languages.",
  "Set shop and till prices and any authorized sponsorship options.",
  "Set stock tracking, delivery weight and any books included in a set.",
  "Check the details, then publish the book or keep it as a draft.",
];
export function BookEditor({
  product,
  tax,
  isNew,
  initialMode,
  mockupTemplates,
  storefrontLocales,
  save,
  close,
  onDirtyChange,
}: {
  product: Product;
  /** The shop's tax setting (Settings → Tax), used for every book. */
  tax: Pick<TaxPolicy, "mode" | "rateBps">;
  isNew: boolean;
  initialMode: Mode;
  mockupTemplates: MockupTemplate[];
  storefrontLocales: Pick<StorefrontLocale, "code" | "label" | "direction" | "channel">[];
  save: (
    p: Product,
    initialStock: number,
    stockReason: string,
  ) => Promise<void>;
  close: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const confirm = useStaffConfirmation();
  const [p, setP] = useState<Product>(() => ({
    ...product,
    title: product.originalTitle
      ? {
          en: product.title.en === product.originalTitle ? undefined : product.title.en,
          km: product.title.km === product.originalTitle ? undefined : product.title.km,
        }
      : product.title,
    ebookOnly: product.ebookOnly ?? false,
    resources: bookResources(product),
  }));
  const fieldId = useId();
  const [mode, setMode] = useState(initialMode);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [mockupBusy, setMockupBusy] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [pdfDraft, setPdfDraft] = useState<CoverPdfDraft | null>(null);
  // What is uploading: "covers" or a file entry's id.
  const [uploading, setUploading] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [useShopPriceAtPOS, setUseShopPriceAtPOS] = useState(isNew);
  const [freeConfirmed, setFreeConfirmed] = useState(false);
  const [review, setReview] = useState<Product | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mockup = useRef<BookMockupHandle>(null);
  const coverPdf = useRef<CoverPdfHandle>(null);
  const submitBusy = useRef(false);
  const skuInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  const editing = saving || uploading !== null || mockupBusy;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  function update<K extends keyof Product>(key: K, value: Product[K]) {
    setP((x) => ({ ...x, [key]: value }));
    setDirty(true);
  }
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [step, mode]);
  function reportError(text: string) {
    setError(text);
    requestAnimationFrame(() => {
      errorSummary.current?.focus({ preventScroll: true });
      errorSummary.current?.scrollIntoView({
        block: "center",
        behavior: "instant",
      });
    });
  }
  useEffect(() => {
    if (!dirty) return;
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  const originalLanguage = additionalBookLanguage(p.bookLanguage);
  const originalPack = storefrontLocales.find(({ code }) => code === originalLanguage);
  const primary: Locale = originalPack?.channel ?? (
    p.bookLanguage === "en" || p.bookLanguage === "bilingual"
      ? "en"
      : p.bookLanguage === "km"
        ? "km"
        : p.title.en
          ? "en"
          : "km");
  // English books are listed only in the English shop and have no Khmer title or listing.
  const orderedLocales: Locale[] =
    p.bookLanguage === "en"
      ? ["en"]
      : [primary, primary === "en" ? "km" : "en"];
  const requiresBothTitles =
    p.bookLanguage === "km" || p.bookLanguage === "bilingual";
  const priceLocale = bookPriceLocale(p);
  const priceLocales: Locale[] = [
    priceLocale,
    priceLocale === "en" ? "km" : "en",
  ];
  function changeLanguage(value: NonNullable<Product["bookLanguage"]>) {
    const channel = storefrontLocales.find(({ code }) => code === value)?.channel;
    setP((x) => setBookLanguage(x, value, channel));
    setDirty(true);
  }
  function checkIdentity() {
    validateBookIdentity({ ...p, active: false }, isNew);
    if (
      p.pages !== undefined &&
      !(Number.isInteger(p.pages) && p.pages >= 1 && p.pages <= 10000)
    )
      throw Error(
        "Enter the number of pages as a whole number from 1 to 10,000, or leave it empty.",
      );
  }
  function updateStorefrontCopy(code: string, field: "title" | "description", value: string) {
    setP((current) => ({
      ...current,
      storefrontCopy: {
        ...current.storefrontCopy,
        [code]: { ...current.storefrontCopy?.[code], [field]: value },
      },
    }));
  }
  function serialize(active = p.active): Product {
    checkFiles();
    const f = new FormData(form.current!);
    // One price in every shop and one shop-wide tax rate; sponsorship
    // suggestions stay per shop.
    const price = p.ebookOnly ? 0 : parseMoney(String(f.get("price")));
    const policies = { ...p.localePolicies };
    for (const locale of locales) {
      const old = policies[locale];
      policies[locale] = {
        posPrice: null,
        posChoices: [],
        ...old,
        price,
        taxBps: tax.rateBps,
        posTaxBps: tax.rateBps,
        choices: p.ebookOnly
          ? []
          : split(String(f.get(`choices-${locale}`) || "")).map((x) =>
              parseMoney(x),
            ),
      };
    }
    const pos = String(f.get("pos-price") || "").trim();
    const next = withEbookPricing(
      withBookSlugs({
        ...p,
        active,
        localePolicies: policies,
        price,
        posPrice:
          p.ebookOnly || useShopPriceAtPOS
            ? null
            : pos
              ? parseMoney(pos)
              : null,
        choices: p.ebookOnly
          ? []
          : split(String(f.get("default-choices") || "")).map((x) =>
              parseMoney(x),
            ),
        posChoices: p.ebookOnly
          ? []
          : split(String(f.get("pos-choices") || "")).map((x) => parseMoney(x)),
        taxBps: tax.rateBps,
        posTaxBps: tax.rateBps,
        content:
          JSON.parse(String(f.get("content-json") || "null")) || undefined,
        components: JSON.parse(String(f.get("bundle-json") || "[]")),
        attributes:
          JSON.parse(String(f.get("attributes-json") || "null")) || undefined,
        categories: split(String(f.get("categories") || "")),
        localeCategories: {
          en: split(String(f.get("categories") || "")),
          ...(String(f.get("categories-km") || "").trim()
            ? { km: split(String(f.get("categories-km"))) }
            : {}),
        },
        barcodes: split(String(f.get("barcodes") || "")),
      }),
    );
    try {
      validateEbook(next);
    } catch (e) {
      throw new BookFilesError((e as Error).message);
    }
    return productSchema.parse(next) as Product;
  }
  function checkFiles() {
    const missing =
      p.resources?.findIndex((r) => unavailableLegacyFile(r.url)) ?? -1;
    if (missing >= 0)
      throw new BookFilesError(
        `File ${missing + 1}: Replace the old computer-file link with an uploaded file or a public URL, or remove the entry.`,
      );
    const result = productSchema.shape.resources.safeParse(p.resources);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new BookFilesError(
        `File ${Number(issue.path[0] || 0) + 1}: ${issue.message}`,
      );
    }
  }
  function stockDetails() {
    if (p.ebookOnly) return { quantity: 0, reason: "" };
    const f = new FormData(form.current!);
    const quantity = isNew ? Number(f.get("initial-stock")) : 0;
    const reason = String(f.get("stock-reason") || "").trim();
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1_000_000)
      throw Error(
        "Opening quantity must be a whole number between 0 and 1,000,000.",
      );
    if (quantity && (!p.managed || p.components.length))
      throw Error(
        "Opening stock is only for tracked individual books. Set the opening quantity to zero for a bundle or untracked stock.",
      );
    if (quantity && !reason)
      throw Error(
        "Enter a delivery reference or reason for the opening stock.",
      );
    if (!Number.isSafeInteger(p.weightGrams) || p.weightGrams < 0)
      throw Error("Enter a nonnegative whole number for the weight in grams.");
    return { quantity, reason };
  }
  function go(n: number) {
    setError("");
    if (n === 5) {
      try {
        setReview(serialize());
      } catch (e) {
        reportError(message(e));
        setStep(e instanceof BookFilesError ? 2 : 3);
        return;
      }
    }
    setStep(n);
    setReached((x) => Math.max(n, x));
  }
  function changeMode() {
    setError("");
    if (mode === "regular" && step === 5) {
      try {
        setReview(serialize());
      } catch (e) {
        reportError(message(e));
        setStep(e instanceof BookFilesError ? 2 : 3);
      }
    }
    setMode(mode === "wizard" ? "regular" : "wizard");
  }
  function next() {
    setError("");
    try {
      if (step === 0 && isNew && !p.bookLanguage)
        throw Error("Choose the language printed in the book.");
      if (step === 0 && p.active && !p.visible.length)
        throw Error(
          "Choose a shop for this book. You can also save it as a draft.",
        );
      if (step === 1) checkIdentity();
      if (step === 2) checkFiles();
      if (step === 3) serialize();
      if (step === 4) {
        stockDetails();
        setReview(serialize());
      }
      go(Math.min(5, step + 1));
    } catch (e) {
      reportError(message(e));
    }
  }
  async function submit(asDraft = false) {
    if (submitBusy.current || editing) return;
    submitBusy.current = true;
    setError("");
    try {
      try {
        checkIdentity();
      } catch (e) {
        if (mode === "wizard") setStep(p.bookLanguage ? 1 : 0);
        throw e;
      }
      let next: Product;
      try {
        next = serialize(asDraft ? false : p.active);
      } catch (e) {
        if (mode === "wizard") setStep(e instanceof BookFilesError ? 2 : 3);
        throw e;
      }
      validateBookIdentity(next, isNew);
      if (
        next.active &&
        !next.ebookOnly &&
        !freeConfirmed &&
        (next.visible.some(
          (locale) =>
            (next.localePolicies?.[locale]?.price ?? next.price) === 0,
        ) ||
          (next.posPrice ?? next.price) === 0)
      ) {
        if (mode === "wizard") {
          setReview(next);
          setStep(5);
          setReached(5);
        }
        throw Error(
          "A shop or POS price is $0.00. Confirm the free price below, or return to Prices to change it.",
        );
      }
      let stock: ReturnType<typeof stockDetails>;
      try {
        stock = stockDetails();
      } catch (e) {
        if (mode === "wizard") setStep(4);
        throw e;
      }
      setSaving(true);
      setPreparingPhoto(true);
      try {
        const replacements = await preparePdfCover();
        next = {
          ...next,
          images: next.images.map((url) => replacements[url] || url),
        };
        const image = await mockup.current?.prepare(replacements);
        if (image)
          next = {
            ...next,
            // The new photo replaces the previously generated one.
            images: [
              image,
              ...next.images.filter(
                (url) => url !== image && !isStorePhoto(url),
              ),
            ],
          };
      } catch (e) {
        if (mode === "wizard") setStep(2);
        throw e;
      } finally {
        setPreparingPhoto(false);
      }
      await save(next, stock.quantity, stock.reason);
      setDirty(false);
    } catch (e) {
      reportError(message(e));
    } finally {
      setSaving(false);
      submitBusy.current = false;
    }
  }
  async function storeFile(file: File, resourceId?: string) {
    const allowed = resourceId
      ? ["application/pdf"]
      : ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];
    if (!allowed.includes(file.type))
      throw Error(
        resourceId
          ? "Choose a PDF for this file."
          : "Choose a JPG, PNG, WebP, AVIF or GIF cover image.",
      );
    if (file.size > 10 * 1024 * 1024)
      throw Error(
        "This file is larger than 10 MB. Choose a smaller file and try again.",
      );
    const body = new FormData();
    body.append("file", file);
    body.append(
      "_payload",
      JSON.stringify({
        alt: `${titleOf(p, primary) || p.sku || "Book"} ${resourceId ? "PDF" : "cover"}`,
      }),
    );
    const data = await uploadMedia(primary, body);
    const url = new URL(data.doc?.url, location.origin);
    if (!url.pathname.startsWith("/api/media/file/"))
      throw Error("The upload did not return a usable local file URL.");
    return url.pathname;
  }
  async function loadPdfCover(file: File, page = 1, focusPage = false) {
    setUploading("cover-pdf");
    const pdf = await readCoverPdf(file, page);
    const base = file.name.replace(/\.pdf$/i, "").slice(0, 100);
    const frontUrl = await storeFile(
      await pdfCoverFile(pdf, pdf.front, `${base}-front.jpg`),
    );
    const spineUrl = pdf.spine
      ? await storeFile(
          await cropImage(pdf.image, pdf.spine, {
            type: "image/png",
            name: `${base}-spine.png`,
          }),
        )
      : undefined;
    setP((x) => ({
      ...x,
      images: [
        frontUrl,
        ...x.images.filter((url) => url !== pdfDraft?.frontUrl),
      ],
    }));
    setPdfDraft({
      id: crypto.randomUUID(),
      file,
      pdf,
      frontUrl,
      spineUrl,
      focusPage,
    });
    mockup.current?.replaceImage(undefined, frontUrl, spineUrl || null);
    setDirty(true);
    return frontUrl;
  }
  async function applyPdfCrop(file: File, oldUrl: string) {
    const url = await storeFile(file);
    setP((x) => ({
      ...x,
      images: x.images.map((image) => (image === oldUrl ? url : image)),
    }));
    setPdfDraft((x) => (x ? { ...x, frontUrl: url } : x));
    mockup.current?.replaceImage(oldUrl, url);
    return url;
  }
  async function preparePdfCover() {
    return (await coverPdf.current?.prepare()) || {};
  }
  async function changePdfPage(page: number) {
    if (!pdfDraft || editing) return;
    setUploading("cover-pdf");
    setError("");
    try {
      await loadPdfCover(pdfDraft.file, page, true);
    } catch (e) {
      reportError(message(e));
    } finally {
      setUploading(null);
    }
  }
  async function upload(
    files: FileList | File[] | null,
    resourceId?: string,
    main = false,
  ) {
    if (!files?.length) return false;
    setUploading(resourceId ?? "covers");
    setError("");
    try {
      let uploadedUrl: string | false = false;
      const pdfs =
        !resourceId &&
        Array.from(files).filter(
          (file) =>
            file.type === "application/pdf" || /\.pdf$/i.test(file.name),
        );
      if (pdfs && pdfs.length) {
        if (files.length !== 1)
          throw Error(
            "Upload cover PDFs one at a time. Cover images can be added together.",
          );
        if (
          p.images.length >= 30 &&
          !p.images.includes(pdfDraft?.frontUrl || "")
        )
          throw Error("A book can have up to 30 cover and gallery images.");
        return await loadPdfCover(pdfs[0]);
      }
      if (!resourceId && p.images.length + files.length > 30)
        throw Error("A book can have up to 30 cover and gallery images.");
      for (const file of Array.from(files)) {
        const url = await storeFile(file, resourceId);
        uploadedUrl = url;
        setP((x) =>
          resourceId
            ? {
                ...x,
                resources: x.resources!.map((r) =>
                  r.id === resourceId ? { ...r, url } : r,
                ),
              }
            : {
                ...x,
                images: main ? [url, ...x.images] : [...x.images, url],
              },
        );
        setDirty(true);
      }
      return uploadedUrl;
    } catch (e) {
      if (main) throw e;
      reportError((e as Error).message);
      return false;
    } finally {
      setUploading(null);
    }
  }
  async function leave() {
    if (
      !dirty ||
      (await confirm({
        title: "Discard unsaved book details?",
        description: "Your edits will be lost when you return to Catalog.",
        action: "Discard and return",
        destructive: true,
      }))
    )
      close();
  }
  const shown = (n: number) => mode === "regular" || step === n;
  const priceInput = (locale: Locale) =>
    p.localePolicies?.[locale]?.price ?? p.price;
  const primaryPrice =
    review?.localePolicies?.[priceLocale]?.price ?? review?.price ?? 0;
  const priceTax =
    tax.mode === "added"
      ? `plus ${formatTaxPercent(tax.rateBps)} tax`
      : tax.mode === "none"
        ? "no tax"
        : `tax ${formatTaxPercent(tax.rateBps)} included`;
  return (
    <section
      className="book-editor"
      aria-label={isNew ? "Add a book" : "Edit book"}
      aria-busy={editing}
    >
      <div className="book-editor-heading">
        <div>
          <Button
            variant="link"
            type="button"
            className="text-button"
            disabled={editing}
            onClick={leave}
          >
            <ArrowLeft size={16} />
            Back to catalog
          </Button>
          <h2>{isNew ? "Add a book" : titleOf(p, "en")}</h2>
          <p>
            {mode === "wizard"
              ? "A few clear steps, from the book’s language to the shelf."
              : "All book fields in one place. Switch to guided entry whenever it helps."}
          </p>
        </div>
        <Button
          variant="secondary"
          type="button"
          className="secondary"
          disabled={editing}
          onClick={changeMode}
        >
          {mode === "wizard" ? "Use regular editor" : "Use guided entry"}
        </Button>
      </div>
      {mode === "regular" ? (
        <nav className="book-section-nav" aria-label="Book details sections">
          {bookSteps.map((name, index) => (
            <Button
              key={name}
              variant="ghost"
              type="button"
              disabled={editing}
              onClick={() =>
                document
                  .getElementById(`${fieldId}-section-${index}`)
                  ?.scrollIntoView({ block: "start" })
              }
            >
              {name}
            </Button>
          ))}
        </nav>
      ) : null}
      <div
        className={`book-editor-layout ${mode === "regular" ? "book-editor-regular" : ""}`}
      >
        {mode === "wizard" ? (
          <nav className="book-steps" aria-label="Book setup steps">
            <ol>
              {bookSteps.map((name, i) => (
                <li key={name}>
                  <Button
                    variant="ghost"
                    type="button"
                    // Utilities outrank the step list's stylesheet, so the
                    // left alignment and size are set here.
                    className="justify-start text-left text-sm max-[760px]:whitespace-nowrap"
                    disabled={editing || i > reached}
                    aria-current={i === step ? "step" : undefined}
                    onClick={() => go(i)}
                  >
                    <span className={i < step ? "is-complete" : ""}>
                      {i < step ? <Check size={15} /> : i + 1}
                    </span>
                    {name}
                  </Button>
                </li>
              ))}
            </ol>
            <p>
              One book record.
              <br />
              One shared stock count.
            </p>
          </nav>
        ) : null}
        <Form
          ref={form}
          noValidate
          onChange={(e) => {
            setDirty(true);
            const target = e.target;
            if (target instanceof HTMLInputElement && target.type === "file")
              return;
            setError("");
            if (!(target instanceof HTMLInputElement)) return;
            if (target.name === "price" || target.name === "pos-price")
              setFreeConfirmed(false);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === "wizard" && step < 5) next();
            else void submit();
          }}
        >
          {/* Keep the first form child stable so switching modes preserves input values. */}
          <>
            {mode === "wizard" ? (
              <p className="book-step-count">
                Step {step + 1} of {bookSteps.length}
              </p>
            ) : null}
            <h3 ref={heading} tabIndex={-1} className="book-step-title">
              {mode === "wizard" ? bookSteps[step] : "Book details"}
            </h3>
          </>
          {mode === "wizard" ? (
            <p className="book-step-help">{stepHelp[step]}</p>
          ) : null}
          <fieldset className="book-editor-fields" disabled={editing}>
            <div
              id={`${fieldId}-section-0`}
              className="book-editor-section"
              hidden={!shown(0)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[0]}</h4>
              ) : null}
              <fieldset>
                <legend>Book format</legend>
                <FormLabel className="check">
                  <Input
                    type="checkbox"
                    checked={p.ebookOnly ?? false}
                    disabled={p.components.length > 0}
                    onChange={(e) => update("ebookOnly", e.target.checked)}
                  />
                  eBook only — free download
                </FormLabel>
                <p className="muted">
                  Offer the full PDF and optional audiobook links without
                  checkout, physical delivery or POS sales. Add files in Covers
                  & files.
                  {p.components.length
                    ? " Remove bundle components before choosing eBook only."
                    : ""}
                </p>
              </fieldset>
              <fieldset>
                <legend>Which language is printed in the book?</legend>
                <p className="muted">
                  This is the language of the book. A translated title does not
                  change it.
                </p>
                <div className="book-language-options">
                  {(
                    [
                      [
                        "km",
                        "Khmer",
                        "A Khmer book. Both Khmer and English titles are required.",
                      ],
                      [
                        "en",
                        "English",
                        "English books appear only in the English shop.",
                      ],
                      [
                        "bilingual",
                        "Khmer and English",
                        "Both languages are printed in the same book.",
                      ],
                      ...storefrontLocales.map(({ code, label }) =>
                        [code, label, "Use the title printed on the book."] as const,
                      ),
                      ...(originalLanguage && !originalPack
                        ? [[originalLanguage, bookLanguageName(originalLanguage), "Saved book language."]] as const
                        : []),
                    ] as const
                  ).map(([value, label, hint]) => (
                    <FormLabel key={value}>
                      <Input
                        type="radio"
                        name="book-language"
                        value={value}
                        checked={p.bookLanguage === value}
                        onChange={() => changeLanguage(value)}
                      />
                      <span>
                        <strong>{label}</strong>
                        <small>{hint}</small>
                      </span>
                    </FormLabel>
                  ))}
                </div>
                {!isNew && !p.bookLanguage ? (
                  <p className="muted">
                    This imported book has no confirmed book language. Its
                    existing shop visibility stays as saved until you choose
                    one.
                  </p>
                ) : null}
              </fieldset>
              <fieldset>
                <legend>Where should customers see it?</legend>
                {locales.map((locale) => (
                  <FormLabel className="check" key={locale}>
                    <Input
                      type="checkbox"
                      checked={p.visible.includes(locale)}
                      disabled={locale === "km" && p.bookLanguage === "en"}
                      onChange={(e) =>
                        update(
                          "visible",
                          e.target.checked
                            ? [...new Set([...p.visible, locale])]
                            : p.visible.filter((x) => x !== locale),
                        )
                      }
                    />
                    {shopName(locale)}
                  </FormLabel>
                ))}
                <p className="muted">
                  Physical books share inventory with POS. Drafts stay off both
                  shops and the selling catalog.
                </p>
              </fieldset>
            </div>
            <div
              id={`${fieldId}-section-1`}
              className="book-editor-section"
              hidden={!shown(1)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[1]}</h4>
              ) : null}
              <p>
                {originalLanguage
                  ? "Enter the title printed on the cover. Shops can use it when no translated title is supplied."
                  : p.bookLanguage === "km"
                  ? "Enter the Khmer title printed on the cover and its English translation. Both titles are required."
                  : p.bookLanguage === "en"
                    ? "Enter the English title printed on the cover. English books are listed only in the English shop and need no Khmer title; a Khmer translation is added as its own book."
                    : p.bookLanguage === "bilingual"
                      ? "Enter both titles printed on the cover. Both titles are required."
                      : "Use the title printed on the cover. Add a translated title when it helps customers find the book."}
              </p>
              <div className="book-code-field">
                <FormLabel>
                  ISBN
                  <Input
                    ref={skuInput}
                    name="sku"
                    value={p.sku}
                    aria-label="ISBN"
                    aria-describedby={`${fieldId}-sku-help`}
                    onChange={(e) => update("sku", e.target.value)}
                    required
                    maxLength={100}
                  />
                </FormLabel>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label="Generate internal shop code"
                  aria-describedby={`${fieldId}-sku-help`}
                  disabled={editing || Boolean(p.sku.trim())}
                  onClick={() => {
                    if (editing || p.sku.trim()) return;
                    update("sku", generateBookCode());
                    skuInput.current?.focus();
                  }}
                >
                  Generate
                </Button>
                <small id={`${fieldId}-sku-help`}>
                  Enter an ISBN or unique book code. No ISBN? Generate an
                  internal shop code for lookup and scanning. Clear the field to
                  generate a new code.
                </small>
              </div>
              {originalLanguage ? (
                <FormLabel>
                  Original title
                  <Input
                    lang={originalLanguage}
                    dir={originalPack?.direction ?? "auto"}
                    value={p.originalTitle ?? ""}
                    required
                    maxLength={500}
                    onChange={(e) => update("originalTitle", e.target.value)}
                  />
                </FormLabel>
              ) : null}
              {orderedLocales.map((locale) => {
                const fields = (
                  <fieldset key={locale}>
                    <legend>{locale === "en" ? "English" : "ខ្មែរ"}</legend>
                    <FormLabel>
                      Title
                      <Input
                        lang={locale}
                        aria-label="Title"
                        aria-describedby={`${fieldId}-${locale}-title-help`}
                        value={p.title[locale] || ""}
                        required={!originalLanguage && (locale === primary || requiresBothTitles)}
                        maxLength={500}
                        onChange={(e) =>
                          update("title", {
                            ...p.title,
                            [locale]: e.target.value,
                          })
                        }
                      />
                      <small id={`${fieldId}-${locale}-title-help`}>
                        {originalLanguage
                          ? "Optional translated title for this shop."
                          : p.bookLanguage === "km" && locale === "en"
                          ? "Required English translation for the listing."
                          : locale === primary || requiresBothTitles
                            ? "Required. Use the title printed on this book."
                            : "Optional translation; it does not publish the book in another shop."}
                      </small>
                    </FormLabel>
                    <FormLabel>
                      Description
                      <Textarea
                        lang={locale}
                        rows={4}
                        value={p.description[locale] || ""}
                        onChange={(e) =>
                          setP((x) => ({
                            ...x,
                            description: {
                              ...x.description,
                              [locale]: e.target.value,
                            },
                            content: { ...x.content, [locale]: undefined },
                          }))
                        }
                      />
                    </FormLabel>
                    {p.content?.[locale]?.length ? (
                      <p className="muted">
                        Editing this description replaces its existing formatted
                        version. Advanced content is preserved unless you change
                        it.
                      </p>
                    ) : null}
                    <details>
                      <summary>Edit the shop URL</summary>
                      <FormLabel>
                        URL slug
                        <Input
                          value={p.slug[locale] || ""}
                          maxLength={300}
                          placeholder="Generated from the title when saved"
                          onChange={(e) =>
                            update("slug", {
                              ...p.slug,
                              [locale]: e.target.value,
                            })
                          }
                        />
                      </FormLabel>
                    </details>
                  </fieldset>
                );
                return mode === "wizard" &&
                  locale !== primary &&
                  !requiresBothTitles ? (
                  <details key={locale} className="book-translation">
                    <summary>
                      Add {locale === "en" ? "English" : "Khmer"} listing
                      details
                    </summary>
                    {fields}
                  </details>
                ) : (
                  fields
                );
              })}
              {storefrontLocales.map(({ code, label, direction }) => (
                <details key={code} className="book-translation">
                  <summary>{label} storefront listing ({code})</summary>
                  <fieldset>
                    <legend>{label} storefront copy</legend>
                    <p className="muted">Leave a field blank to use the storefront’s fallback text.</p>
                    <FormLabel>
                      Title
                      <Input
                        lang={code}
                        dir={direction}
                        maxLength={500}
                        value={p.storefrontCopy?.[code]?.title ?? ""}
                        onChange={(e) => updateStorefrontCopy(code, "title", e.target.value)}
                      />
                    </FormLabel>
                    <FormLabel>
                      Description
                      <Textarea
                        lang={code}
                        dir={direction}
                        rows={4}
                        maxLength={100000}
                        value={p.storefrontCopy?.[code]?.description ?? ""}
                        onChange={(e) => updateStorefrontCopy(code, "description", e.target.value)}
                      />
                    </FormLabel>
                  </fieldset>
                </details>
              ))}
              <FormLabel>
                Khmer category names, separated by commas
                <Input
                  name="categories-km"
                  defaultValue={p.localeCategories?.km?.join(", ") || ""}
                />
                <small>
                  Shown as category links and filters in the Khmer shop. Leave
                  empty to use the main category names.
                </small>
              </FormLabel>
              <div className="book-field-pair">
                <FormLabel>
                  Author
                  <Input
                    value={p.author}
                    maxLength={300}
                    onChange={(e) => update("author", e.target.value)}
                  />
                </FormLabel>
                <FormLabel>
                  Number of pages
                  <Input
                    type="number"
                    inputMode="numeric"
                    aria-label="Number of pages"
                    aria-describedby={`${fieldId}-pages-help`}
                    min={1}
                    max={10000}
                    step={1}
                    value={p.pages ?? ""}
                    onChange={(e) =>
                      update(
                        "pages",
                        e.target.value === ""
                          ? undefined
                          : Number(e.target.value),
                      )
                    }
                  />
                  <small id={`${fieldId}-pages-help`}>
                    Optional. Shown on the book’s page, and used to suggest a
                    store photo style.
                  </small>
                </FormLabel>
              </div>
              <FormLabel>
                Categories, separated by commas
                <Input
                  name="categories"
                  defaultValue={p.categories.join(", ")}
                  onBlur={(e) => update("categories", split(e.target.value))}
                />
              </FormLabel>
              <FormLabel>
                Barcode aliases, separated by commas
                <Input
                  name="barcodes"
                  aria-label="Barcode aliases, separated by commas"
                  defaultValue={p.barcodes.join(", ")}
                  onBlur={(e) => update("barcodes", split(e.target.value))}
                />
                <small>
                  Use aliases for any additional ISBN or scanner codes printed
                  on this book.
                </small>
              </FormLabel>
            </div>
            <div
              id={`${fieldId}-section-2`}
              className="book-editor-section"
              hidden={!shown(2)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[2]}</h4>
              ) : null}
              <p>
                The first image is the main cover. Add the back cover or other
                pages after it. You can skip this and add images later.
              </p>
              <FileDropzone
                aria-label="Upload cover images"
                title="Drag cover images or a PDF here, or choose files"
                hint="Images up to 10 MB each, or one cover PDF up to 20 MB. Full cover spreads are supported."
                typeName="a JPG, PNG, WebP, AVIF or GIF image, or a cover PDF"
                accept="image/jpeg,image/png,image/webp,image/avif,image/gif,application/pdf,.pdf"
                multiple
                icon={<ImagePlus size={22} />}
                disabled={editing}
                busy={
                  uploading === "cover-pdf"
                    ? "Converting PDF…"
                    : uploading === "covers"
                      ? "Uploading images…"
                      : false
                }
                onFiles={(files) => void upload(files)}
              />
              {pdfDraft && p.images.includes(pdfDraft.frontUrl) ? (
                <BookCoverPdf
                  ref={coverPdf}
                  key={pdfDraft.id}
                  draft={pdfDraft}
                  disabled={editing}
                  dirty={() => setDirty(true)}
                  onPage={(page) => void changePdfPage(page)}
                  upload={applyPdfCrop}
                />
              ) : null}
              <div className="book-cover-list">
                {p.images.map((src, i) => (
                  <div key={`${src}-${i}`}>
                    <img
                      src={src}
                      width={120}
                      height={150}
                      alt={`${i === 0 ? "Main" : "Gallery"} cover ${i + 1}`}
                    />
                    <span>{i === 0 ? "Main cover" : `Image ${i + 1}`}</span>
                    <div className="book-cover-actions">
                      <Button
                        variant="secondary"
                        type="button"
                        className="secondary"
                        aria-label={`Move image ${i + 1} earlier`}
                        disabled={editing || i === 0}
                        onClick={() => {
                          const images = [...p.images];
                          [images[i - 1], images[i]] = [
                            images[i],
                            images[i - 1],
                          ];
                          update("images", images);
                        }}
                      >
                        Move earlier
                      </Button>
                      <Button
                        variant="link"
                        type="button"
                        className="text-button"
                        disabled={editing}
                        onClick={() =>
                          update(
                            "images",
                            p.images.filter((_, j) => j !== i),
                          )
                        }
                      >
                        Remove image {i + 1}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              {!p.images.length ? (
                <p className="book-empty-cover">
                  No cover added yet. The book can still be saved as a draft.
                </p>
              ) : null}
              {mockupTemplates.length ? (
                <BookMockupPanel
                  ref={mockup}
                  templates={mockupTemplates}
                  isNew={isNew}
                  images={p.images}
                  pages={p.pages}
                  showPages={mode === "wizard"}
                  onPages={(pages) => update("pages", pages)}
                  disabled={editing}
                  fileName={`${(p.slug.en || p.slug.km || p.sku || "book").replace(/[^a-z0-9-]+/gi, "-").slice(0, 80) || "book"}-store-photo.jpg`}
                  onUse={(file) => upload([file], undefined, true)}
                  onBusyChange={setMockupBusy}
                  beforeRender={preparePdfCover}
                  pdfSpine={pdfDraft && p.images.includes(pdfDraft.frontUrl) ? pdfDraft.spineUrl : undefined}
                />
              ) : (
                <p className="muted">Store photos are unavailable. Upload a finished cover image above.</p>
              )}
              <details>
                <summary>Use images already in the media library</summary>
                <FormLabel>
                  Image URLs (one per line, upload in Payload Media)
                  <Textarea
                    value={p.images.join("\n")}
                    onChange={(e) =>
                      update(
                        "images",
                        e.target.value
                          .split("\n")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      )
                    }
                  />
                </FormLabel>
                <a
                  href="/admin/collections/media"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open media library
                </a>
                <p>
                  Removing an image here only detaches it from this book; it
                  does not delete the file.
                </p>
              </details>
              <BookFilesEditor
                resources={p.resources || []}
                visible={p.visible}
                disabled={editing}
                uploading={uploading}
                ebookOnly={p.ebookOnly}
                onChange={(resources) => update("resources", resources)}
                onUpload={(files, id) => {
                  void upload(files, id);
                }}
              />
              {uploading ? (
                <LoadingWait
                  label={
                    uploading === "cover-pdf"
                      ? "Converting the cover PDF… Keep this editor open."
                      : "Uploading your file… Keep this editor open."
                  }
                />
              ) : null}
            </div>
            <div
              id={`${fieldId}-section-3`}
              className="book-editor-section"
              hidden={!shown(3)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[3]}</h4>
              ) : null}
              {p.ebookOnly ? (
                <p className="book-review-note">
                  This eBook is free to download. No payment, sponsorship or POS
                  price is needed.
                </p>
              ) : null}
              <div hidden={p.ebookOnly}>
                <p>
                  {tax.mode === "added"
                    ? `Prices are in USD before tax. The shop adds ${formatTaxPercent(tax.rateBps)} tax at checkout and at the POS (Settings → Tax).`
                    : tax.mode === "none"
                      ? "Prices are in USD. The shop charges no tax (Settings → Tax)."
                      : `Prices are in USD and include tax at the shop’s rate of ${formatTaxPercent(tax.rateBps)}, set in Settings → Tax.`}{" "}
                  Existing receipts keep their original prices and tax.
                </p>
                <FormLabel>
                  Price (USD)
                  <Input
                    name="price"
                    aria-label="Price (USD)"
                    inputMode="decimal"
                    aria-describedby={`${fieldId}-price-help`}
                    defaultValue={(priceInput(priceLocale) / 100).toFixed(2)}
                  />
                  <small id={`${fieldId}-price-help`}>
                    One price in every shop that lists this book. An English
                    edition of a Khmer book is its own book with its own price.
                  </small>
                </FormLabel>
                {priceLocales.map((locale) => (
                  <fieldset
                    key={locale}
                    hidden={mode === "wizard" && !p.visible.includes(locale)}
                  >
                    <legend>{locale === "en" ? "English" : "ខ្មែរ"}</legend>
                    <p className="muted">
                      {p.visible.includes(locale)
                        ? `Shown in the ${shopName(locale)}.`
                        : `Not shown in the ${shopName(locale)}. These values are kept for future use.`}
                    </p>
                    <FormLabel>
                      Sponsorship price suggestions (USD, comma separated)
                      <Input
                        name={`choices-${locale}`}
                        defaultValue={(
                          p.localePolicies?.[locale]?.choices ?? p.choices
                        )
                          .map((x) => (x / 100).toFixed(2))
                          .join(", ")}
                      />
                      <small>
                        Optional suggestions; Khmer-language books allow
                        sponsorship even when this is empty. Every online
                        request needs review and customer confirmation.
                        English-language books never offer sponsorship. POS
                        pricing remains separately editable.
                      </small>
                    </FormLabel>
                  </fieldset>
                ))}
                <fieldset>
                  <legend>In-store POS</legend>
                  <FormLabel className="check">
                    <Input
                      type="checkbox"
                      checked={useShopPriceAtPOS}
                      onChange={(e) => setUseShopPriceAtPOS(e.target.checked)}
                    />
                    Use this price at POS
                  </FormLabel>
                  <FormLabel>
                    POS price (USD, empty uses the book price)
                    <Input
                      name="pos-price"
                      disabled={useShopPriceAtPOS}
                      inputMode="decimal"
                      defaultValue={
                        p.posPrice === null ? "" : (p.posPrice / 100).toFixed(2)
                      }
                    />
                  </FormLabel>
                  <FormLabel>
                    POS preset prices (USD, comma separated)
                    <Input
                      name="pos-choices"
                      defaultValue={p.posChoices
                        .map((x) => (x / 100).toFixed(2))
                        .join(", ")}
                    />
                  </FormLabel>
                </fieldset>
                <details>
                  <summary>Default pricing and captured POS profiles</summary>
                  <FormLabel>
                    Default preset prices (USD, comma separated)
                    <Input
                      name="default-choices"
                      defaultValue={p.choices
                        .map((x) => (x / 100).toFixed(2))
                        .join(", ")}
                    />
                  </FormLabel>
                  {p.posProfiles ? (
                    <>
                      <p>
                        Captured profiles are retained for comparison. Copy a
                        verified price into the fields above. Tax always uses
                        the shop’s rate.
                      </p>
                      {Object.entries(p.posProfiles).map(([id, v]) => (
                        <div key={id}>
                          <p>
                            {id}:{" "}
                            {v.posPrice === null
                              ? "uses web price"
                              : formatMoney(v.posPrice)}
                          </p>
                          <Button
                            variant="secondary"
                            type="button"
                            className="secondary"
                            onClick={() => {
                              const locale = id.startsWith("english")
                                ? "en"
                                : "km";
                              const policy = p.localePolicies?.[locale];
                              const fields = form.current!.elements;
                              (
                                fields.namedItem(
                                  "pos-price",
                                ) as HTMLInputElement
                              ).value = (
                                (v.posPrice ?? policy?.price ?? p.price) / 100
                              ).toFixed(2);
                              (
                                fields.namedItem(
                                  "pos-choices",
                                ) as HTMLInputElement
                              ).value = (policy?.choices ?? p.choices)
                                .map((x) => (x / 100).toFixed(2))
                                .join(", ");
                              setUseShopPriceAtPOS(false);
                              setDirty(true);
                              setFreeConfirmed(false);
                            }}
                          >
                            Use this profile for POS
                          </Button>
                        </div>
                      ))}
                    </>
                  ) : null}
                </details>
              </div>
            </div>
            <div
              id={`${fieldId}-section-4`}
              className="book-editor-section"
              hidden={!shown(4)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[4]}</h4>
              ) : null}
              {p.ebookOnly ? (
                <p className="book-review-note">
                  Digital download only: no opening stock or delivery. Existing
                  physical inventory and past sales stay recorded.
                </p>
              ) : null}
              <div hidden={p.ebookOnly}>
                <p>
                  Both shops and POS use one physical stock count. Enter the
                  book’s packed weight for delivery calculations.
                </p>
                <FormLabel className="check">
                  <Input
                    type="checkbox"
                    checked={p.managed}
                    onChange={(e) => update("managed", e.target.checked)}
                  />
                  <span>
                    Track physical stock <small>(managed)</small>
                  </span>
                </FormLabel>
                {isNew ? (
                  <div className="book-field-pair">
                    <FormLabel>
                      Opening quantity
                      <Input
                        name="initial-stock"
                        aria-label="Opening quantity"
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        defaultValue="0"
                      />
                      <small>
                        Copies physically on hand. Leave 0 to receive stock
                        later.
                      </small>
                    </FormLabel>
                    <FormLabel>
                      Opening stock reference
                      <Input
                        name="stock-reason"
                        aria-label="Opening stock reference"
                        maxLength={1000}
                        placeholder="Delivery note or physical count"
                      />
                      <small>
                        Required when the opening quantity is greater than zero.
                      </small>
                    </FormLabel>
                  </div>
                ) : (
                  <p className="muted">
                    Use Update stock in Catalog to change physical inventory.
                    Editing this book never resets its stock.
                  </p>
                )}
                <FormLabel className="check">
                  <Input
                    type="checkbox"
                    checked={p.backorder}
                    onChange={(e) => update("backorder", e.target.checked)}
                  />
                  Allow orders when tracked stock runs out (backorders)
                </FormLabel>
                <FormLabel>
                  Weight in grams
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    value={p.weightGrams}
                    onChange={(e) =>
                      update("weightGrams", Number(e.target.value))
                    }
                  />
                </FormLabel>
                {locales.map((locale) => (
                  <fieldset key={locale}>
                    <legend>{locale === "en" ? "English" : "ខ្មែរ"}</legend>
                    <FormLabel>
                      Unmanaged stock status
                      <SelectField
                        aria-label="Unmanaged stock status"
                        value={
                          p.localePolicies?.[locale]?.stockStatus ??
                          p.stockStatus ??
                          "instock"
                        }
                        onValueChange={(value) =>
                          update("localePolicies", {
                            ...p.localePolicies,
                            [locale]: {
                              price: p.price,
                              posPrice: null,
                              choices: p.choices,
                              posChoices: [],
                              taxBps: p.taxBps,
                              posTaxBps: p.posTaxBps,
                              ...p.localePolicies?.[locale],
                              stockStatus: value as NonNullable<
                                Product["stockStatus"]
                              >,
                            },
                          })
                        }
                      >
                        <option value="instock">In stock</option>
                        <option value="outofstock">Out of stock</option>
                        <option value="onbackorder">On backorder</option>
                      </SelectField>
                      <small>
                        Used only when physical stock tracking is off.
                      </small>
                    </FormLabel>
                    <FormLabel className="check">
                      <Input
                        type="checkbox"
                        checked={
                          p.localePolicies?.[locale]?.virtual ??
                          p.virtual ??
                          false
                        }
                        onChange={(e) =>
                          update("localePolicies", {
                            ...p.localePolicies,
                            [locale]: {
                              price: p.price,
                              posPrice: null,
                              choices: p.choices,
                              posChoices: [],
                              taxBps: p.taxBps,
                              posTaxBps: p.posTaxBps,
                              ...p.localePolicies?.[locale],
                              virtual: e.target.checked,
                            },
                          })
                        }
                      />
                      No physical delivery (virtual)
                    </FormLabel>
                  </fieldset>
                ))}
                <details>
                  <summary>Advanced book data</summary>
                  <p>
                    These fields preserve imported formatting, book
                    specifications and bundles. Manage downloadable files under
                    Covers & files; these fields can be left unchanged for
                    ordinary books.
                  </p>
                  <FormLabel>
                    Content blocks JSON
                    <Textarea
                      name="content-json"
                      key={JSON.stringify(p.content)}
                      defaultValue={JSON.stringify(p.content, null, 2)}
                    />
                  </FormLabel>
                  <FormLabel>
                    Book specifications JSON
                    <Textarea
                      name="attributes-json"
                      defaultValue={JSON.stringify(p.attributes, null, 2)}
                    />
                  </FormLabel>
                  <FormLabel>
                    Bundle components JSON
                    <Textarea
                      name="bundle-json"
                      defaultValue={JSON.stringify(p.components, null, 2)}
                    />
                  </FormLabel>
                </details>
              </div>
            </div>
            <div
              id={`${fieldId}-section-5`}
              className="book-editor-section"
              hidden={!shown(5)}
            >
              {mode === "regular" ? (
                <h4 className="book-section-heading">{bookSteps[5]}</h4>
              ) : null}
              {mode === "wizard" && review ? (
                <>
                  <div className="book-review-heading">
                    {p.images[0] ? (
                      <img
                        src={p.images[0]}
                        width={120}
                        height={165}
                        alt="Main cover preview"
                      />
                    ) : null}
                    <div>
                      <h4 lang={originalLanguage}>{originalLanguage ? p.originalTitle : titleOf(p, primary)}</h4>
                      {p.title.en && p.title.km ? (
                        <p>{titleOf(p, primary === "en" ? "km" : "en")}</p>
                      ) : null}
                      <p>
                        {p.sku} ·{" "}
                        {originalLanguage
                          ? bookLanguageName(originalLanguage)
                          : p.bookLanguage === "km"
                          ? "Khmer"
                          : p.bookLanguage === "en"
                            ? "English"
                            : p.bookLanguage === "bilingual"
                              ? "Khmer and English"
                              : "Language not confirmed"}
                        {p.pages ? ` · ${p.pages} pages` : ""}
                      </p>
                    </div>
                  </div>
                  <dl className="book-review-totals">
                    {p.visible.map((locale) => (
                      <div key={locale}>
                        <dt>{shopName(locale)}</dt>
                        <dd>
                          {formatMoney(
                            review.localePolicies?.[locale]?.price ??
                              review.price,
                          )}{" "}
                          · {priceTax}
                        </dd>
                      </div>
                    ))}
                    <div>
                      <dt>POS price</dt>
                      <dd>
                        {p.ebookOnly ? (
                          "Not sold at POS"
                        ) : (
                          <>
                            {formatMoney(review.posPrice ?? review.price)} ·{" "}
                            {priceTax}
                          </>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Opening stock</dt>
                      <dd>
                        {p.ebookOnly
                          ? "Not required for eBooks"
                          : isNew
                            ? String(
                                new FormData(form.current!).get(
                                  "initial-stock",
                                ) || 0,
                              )
                            : "Kept unchanged"}{" "}
                        {isNew && !p.ebookOnly
                          ? "copies in one shared pool"
                          : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>Samples & downloads</dt>
                      <dd>
                        {p.resources?.length ? (
                          <ul className="book-review-files">
                            {p.resources.map((r) => (
                              <li key={r.id}>
                                {resourceTitle(r, "en")} ·{" "}
                                {resourcePurpose(r, "en")} ·{" "}
                                {r.shops.length === 2
                                  ? "Both shops"
                                  : shopName(r.shops[0])}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          "None"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Packed weight</dt>
                      <dd>
                        {p.ebookOnly
                          ? "No physical delivery"
                          : `${p.weightGrams} g`}
                      </dd>
                    </div>
                  </dl>
                  {!p.images.length ? (
                    <p className="book-review-note">
                      No cover image yet. Save a draft if you want to add it
                      before customers see the book.
                    </p>
                  ) : null}
                  {primaryPrice === 0 ? (
                    <p className="book-review-note">
                      The main shop price is $0.00. This will offer the book for
                      free.
                    </p>
                  ) : null}
                  {!p.ebookOnly &&
                  p.managed &&
                  isNew &&
                  Number(new FormData(form.current!).get("initial-stock")) ===
                    0 &&
                  !p.backorder ? (
                    <p className="book-review-note">
                      No opening stock. Customers can see a published listing
                      but cannot order until stock is received.
                    </p>
                  ) : null}
                </>
              ) : null}
              <FormLabel className="check">
                <Input
                  type="checkbox"
                  checked={p.active}
                  onChange={(e) => update("active", e.target.checked)}
                />
                {p.ebookOnly
                  ? "Published as a free eBook in the selected shops"
                  : "Published in the selected shops and available to POS"}
              </FormLabel>
              {!p.ebookOnly &&
              (mode === "regular" ||
                !review ||
                review.visible.some(
                  (locale) =>
                    (review.localePolicies?.[locale]?.price ?? review.price) ===
                    0,
                ) ||
                (review.posPrice ?? review.price) === 0) ? (
                <FormLabel className="check">
                  <Input
                    type="checkbox"
                    checked={freeConfirmed}
                    onChange={(e) => setFreeConfirmed(e.target.checked)}
                  />
                  I intend any $0.00 shop or POS price to offer the book for
                  free
                </FormLabel>
              ) : null}
              <p className="muted">
                Clear this to keep a draft. Saving a draft does not publish it.
                A translated title never changes shop visibility.
              </p>
            </div>
          </fieldset>
          {preparingPhoto ? (
            <LoadingWait label="Preparing the store photo before saving…" />
          ) : null}
          <p
            className="book-editor-error"
            role="alert"
            aria-live="assertive"
            ref={errorSummary}
            tabIndex={-1}
          >
            {error}
          </p>
          <div className="book-editor-actions">
            {mode === "wizard" && step > 0 ? (
              <Button
                variant="secondary"
                type="button"
                className="secondary"
                disabled={editing}
                onClick={() => go(step - 1)}
              >
                <ArrowLeft size={16} />
                Back
              </Button>
            ) : null}
            <Button
              variant="link"
              type="button"
              className="text-button"
              disabled={editing}
              onClick={() => void submit(true)}
            >
              <Save size={16} />
              Save draft
            </Button>
            {mode === "wizard" && step < 5 ? (
              <Button
                variant="default"
                type="submit"
                className="button"
                disabled={editing}
              >
                Continue
                <ArrowRight size={16} />
              </Button>
            ) : (
              <Button
                pending={saving}
                pendingLabel="Saving…"
                variant="default"
                type="submit"
                className="button"
                disabled={editing}
              >
                {isNew
                  ? p.active
                    ? "Add book"
                    : "Save book draft"
                  : "Save catalog changes"}
              </Button>
            )}
          </div>
        </Form>
      </div>
    </section>
  );
}
class BookFilesError extends Error {}
function message(e: unknown) {
  if (e && typeof e === "object" && "issues" in e)
    return "Check the book’s prices, image URLs and advanced fields. Prices need at most two decimal places.";
  return (
    (e as Error).message ||
    "The book could not be saved. Your details are still here; try again."
  );
}
