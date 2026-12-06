"use client";
import brand from "@/domain/brand.json";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { ImagePlus } from "lucide-react";
import { Input } from "./ui/input";
import { FileDropzone } from "./ui/file-dropzone";
import { Button } from "./ui/button";
import { SalesReceipt } from "./sales-receipt";
import { api } from "./shop";
import type { ReceiptIdentity } from "@/domain/receipts";
import {
  withOfficeHours,
  type OfficeHours,
  type StoreDetails,
} from "@/domain/pickup";
import type { Quote } from "@/domain/types";

const sample: Quote = {
  lines: [
    {
      productId: "sample",
      sku: "SAMPLE",
      title: "Sample book / សៀវភៅគំរូ",
      quantity: 2,
      unit: 300,
      discount: 0,
      tax: 0,
      gross: 600,
      weightGrams: 0,
      components: [],
      managed: false,
      backorder: false,
    },
  ],
  subtotal: 600,
  discount: 0,
  shipping: 0,
  shippingTax: 0,
  tax: 0,
  total: 600,
  weightGrams: 0,
  method: "pickup",
  currency: "USD",
  version: "preview",
  coupon: "",
  channel: "pos",
};
const identityFields = {
  displayName: "Shop display name",
  legalName: "Legal business name",
  address: "Business address",
  phone: "Phone",
  email: "Email",
  website: "Website",
  registration: "Tax / registration number",
  note: "Receipt note",
  logo: "Receipt logo",
  officeHoursEn: "Office hours (English)",
  officeHoursKm: "Office hours (Khmer)",
} as const;
type IdentityField = keyof typeof identityFields;
export function ReceiptSettings({
  initial,
  onDirtyChange,
  onBusyChange,
  onSaved,
}: {
  initial: ReceiptIdentity & Partial<OfficeHours>;
  onDirtyChange: (value: boolean) => void;
  onBusyChange: (value: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(() => withOfficeHours(initial));
  const [saved, setSaved] = useState(() => withOfficeHours(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<{
    text: string;
    tone: "info" | "success";
  } | null>(null);
  const [latest, setLatest] = useState<StoreDetails | null>(null);
  const [choices, setChoices] = useState<
    Partial<Record<IdentityField, "mine" | "saved">>
  >({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const changed = latest
    ? (Object.keys(identityFields) as IdentityField[]).filter(
        (key) => latest[key] !== saved[key],
      )
    : [];
  const conflicts = changed.filter(
    (key) => draft[key] !== saved[key] && draft[key] !== latest![key],
  );
  useEffect(() => {
    if (busy || initial.version <= saved.version) return;
    const next = withOfficeHours(initial);
    if (dirty) {
      setLatest(next);
      setChoices({});
      setError("Newer store details are available. Review them before saving.");
    } else {
      setDraft(next);
      setSaved(next);
    }
  }, [initial, saved.version, dirty, busy]);
  useEffect(() => {
    onDirtyChange(dirty || busy);
  }, [dirty, busy, onDirtyChange]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty || busy) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, busy]);
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  function edit(key: keyof StoreDetails, value: string) {
    setDraft((old) => ({ ...old, [key]: value }));
    setStatus(null);
    setError("");
  }
  async function upload(file?: File) {
    if (!file) return;
    setError("");
    setStatus(null);
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 1048576
    ) {
      setError("Choose a PNG, JPEG or WebP logo smaller than 1 MB.");
      return;
    }
    setBusy(true);
    try {
      const value = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () =>
          reject(Error("Logo could not be read. Try again."));
        reader.readAsDataURL(file);
      });
      edit("logo", value);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="receipt-settings-section"
      aria-labelledby="receipt-settings-title"
    >
      <h2 id="receipt-settings-title">Store & receipts</h2>
      <p className="muted">
        The legal business name can differ from the shop name. These details
        appear on new receipts in both shops and the POS. The address, phone and
        office hours also help customers collect their books.
      </p>
      <div className="receipt-settings-layout">
        <Form
          className="staff-card receipt-settings-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            setStatus(null);
            try {
              const result = await api("operations", {
                op: "receipt-settings",
                data: draft,
              });
              setDraft(withOfficeHours(result));
              setSaved(withOfficeHours(result));
              setStatus({
                tone: "success",
                text: "Store and receipt details saved. Refresh each POS till while online to use them for new sales.",
              });
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
              if ((e as Error & { status?: number }).status === 409) {
                try {
                  const current = await api("staff");
                  setLatest(withOfficeHours(current.receipts));
                  setChoices({});
                } catch {
                  setError(
                    "Store details changed. Refresh to load the newer saved details; your edits are kept.",
                  );
                }
              }
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy || Boolean(latest)}>
            <legend>Business details</legend>
            <FormLabel>
              Shop display name
              <Input
                required
                maxLength={200}
                value={draft.displayName}
                onChange={(e) => edit("displayName", e.target.value)}
              />
            </FormLabel>
            <FormLabel>
              Legal business name
              <Input
                aria-label="Legal business name"
                maxLength={300}
                value={draft.legalName}
                onChange={(e) => edit("legalName", e.target.value)}
              />
              <small className="muted">
                Printed above the shop name when provided.
              </small>
            </FormLabel>
            <FormLabel>
              Business address
              <textarea
                aria-label="Business address"
                rows={3}
                maxLength={1000}
                value={draft.address}
                onChange={(e) => edit("address", e.target.value)}
              />
            </FormLabel>
            <div className="receipt-settings-fields">
              <FormLabel>
                Phone
                <Input
                  type="tel"
                  maxLength={100}
                  value={draft.phone}
                  onChange={(e) => edit("phone", e.target.value)}
                />
              </FormLabel>
              <FormLabel>
                Email
                <Input
                  type="email"
                  maxLength={200}
                  value={draft.email}
                  onChange={(e) => edit("email", e.target.value)}
                />
              </FormLabel>
            </div>
            <FormLabel>
              Website
              <Input
                maxLength={200}
                value={draft.website}
                onChange={(e) => edit("website", e.target.value)}
              />
            </FormLabel>
            <FormLabel>
              Tax / registration number
              <Input
                maxLength={200}
                value={draft.registration}
                onChange={(e) => edit("registration", e.target.value)}
              />
            </FormLabel>
          </fieldset>
          <fieldset disabled={busy || Boolean(latest)}>
            <legend>Office hours for pickup</legend>
            <p className="muted">
              Shown at checkout, on pickup instructions and in order emails.
              Include days and times in {brand.site.copy.businessTime}. Leave a
              language blank to omit its hours. Earlier receipts stay unchanged.
            </p>
            <FormLabel>
              Office hours (English)
              <textarea
                lang="en"
                rows={3}
                maxLength={1000}
                value={draft.officeHoursEn}
                onChange={(e) => edit("officeHoursEn", e.target.value)}
              />
            </FormLabel>
            <FormLabel>
              Office hours (Khmer)
              <textarea
                lang="km"
                rows={3}
                maxLength={1000}
                value={draft.officeHoursKm}
                onChange={(e) => edit("officeHoursKm", e.target.value)}
              />
            </FormLabel>
          </fieldset>
          <fieldset disabled={busy || Boolean(latest)}>
            <legend>Receipt appearance</legend>
            <div className="receipt-logo-upload">
              <span className="receipt-logo-upload-label">Receipt logo</span>
              <FileDropzone
                aria-label="Receipt logo"
                title={
                  draft.logo
                    ? "Drag a new logo here to replace it, or choose one"
                    : "Drag the receipt logo here, or choose it"
                }
                hint="PNG, JPEG or WebP, up to 1 MB. A transparent PNG works well. The public site logo stays unchanged."
                typeName="a PNG, JPEG or WebP image"
                accept="image/png,image/jpeg,image/webp"
                icon={<ImagePlus size={22} />}
                disabled={busy || Boolean(latest)}
                onFiles={(files) => void upload(files[0])}
              />
            </div>
            {draft.logo ? (
              <div className="receipt-logo-choice">
                <img src={draft.logo} alt="Selected receipt logo" />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => edit("logo", "")}
                >
                  Remove receipt logo
                </Button>
              </div>
            ) : (
              <p className="muted">
                Receipts will show the business name without a logo.
              </p>
            )}
            <FormLabel>
              Receipt note
              <textarea
                aria-label="Receipt note"
                rows={3}
                maxLength={1000}
                value={draft.note}
                onChange={(e) => edit("note", e.target.value)}
              />
            </FormLabel>
          </fieldset>
          <p className="muted">
            A4 portrait is the default. Completed receipts keep the saved
            business details and logo, including offline sales. Earlier receipts
            are not rewritten.
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {latest ? (
            <section
              className="receipt-settings-conflict"
              aria-labelledby="receipt-conflict-title"
            >
              <h3 id="receipt-conflict-title">Review newer saved details</h3>
              <p>
                Your entries and selected logo are kept. Review what changed
                elsewhere, then choose between conflicting edits. Changes you
                did not edit will use the latest saved values.
              </p>
              {changed.length ? (
                changed.map((key) => (
                  <div className="receipt-review-field" key={key}>
                    <h4>{identityFields[key]}</h4>
                    <div className="receipt-review-values">
                      <div>
                        <strong>Latest saved</strong>
                        {key === "logo" && latest.logo ? (
                          <img
                            src={latest.logo}
                            alt="Latest saved receipt logo"
                          />
                        ) : (
                          <p>{latest[key] || "Not set"}</p>
                        )}
                      </div>
                      <div>
                        <strong>Your draft</strong>
                        {key === "logo" && draft.logo ? (
                          <img
                            src={draft.logo}
                            alt="Your selected receipt logo"
                          />
                        ) : (
                          <p>{draft[key] || "Not set"}</p>
                        )}
                      </div>
                    </div>
                    {conflicts.includes(key) ? (
                      <fieldset>
                        <legend>Choose which value to keep</legend>
                        <FormLabel className="radio">
                          <Input
                            type="radio"
                            name={`resolve-${key}`}
                            aria-label={`${identityFields[key]}: keep my change`}
                            checked={choices[key] === "mine"}
                            onChange={() =>
                              setChoices((old) => ({ ...old, [key]: "mine" }))
                            }
                          />
                          Keep my change
                        </FormLabel>
                        <FormLabel className="radio">
                          <Input
                            type="radio"
                            name={`resolve-${key}`}
                            aria-label={`${identityFields[key]}: use latest saved`}
                            checked={choices[key] === "saved"}
                            onChange={() =>
                              setChoices((old) => ({ ...old, [key]: "saved" }))
                            }
                          />
                          Use latest saved
                        </FormLabel>
                      </fieldset>
                    ) : (
                      <p className="muted">
                        {draft[key] === latest[key]
                          ? "Both versions agree."
                          : "Your draft did not change this field; the latest saved value will be used."}
                      </p>
                    )}
                  </div>
                ))
              ) : (
                <p>
                  The saved values are unchanged, but their version is newer.
                  Your edits will be retained.
                </p>
              )}
              <div className="actions">
                <Button
                  type="button"
                  variant="default"
                  disabled={busy || conflicts.some((key) => !choices[key])}
                  onClick={() => {
                    const merged = { ...latest };
                    for (const key of Object.keys(
                      identityFields,
                    ) as IdentityField[])
                      if (
                        draft[key] !== saved[key] &&
                        (!conflicts.includes(key) || choices[key] === "mine")
                      )
                        merged[key] = draft[key];
                    setSaved(latest);
                    setDraft(merged);
                    setLatest(null);
                    setChoices({});
                    setError("");
                    setStatus({
                      tone: "info",
                      text: "Latest changes reviewed. Your remaining edits and selected logo are kept. Save when ready.",
                    });
                  }}
                >
                  Apply reviewed changes
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setLatest(null);
                    setError("");
                  }}
                >
                  Keep editing my draft
                </Button>
              </div>
            </section>
          ) : null}
          <div className="actions">
            <Button
              pending={busy}
              pendingLabel="Saving…"
              variant="default"
              disabled={busy || !dirty || Boolean(latest)}
            >
              Save store & receipt details
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !dirty || Boolean(latest)}
              onClick={() => {
                setDraft(saved);
                setError("");
                setStatus(null);
              }}
            >
              Reset changes
            </Button>
          </div>
          <StatusMessage tone={status?.tone}>{status?.text}</StatusMessage>
        </Form>
        <div
          role="complementary"
          className="receipt-settings-preview"
          aria-label="Receipt preview"
        >
          <div className="receipt-preview-label">
            <strong>A4 receipt preview</strong>
            <span>Sample only · not a sale</span>
          </div>
          <SalesReceipt
            identity={draft}
            reference="SAMPLE-RECEIPT"
            date="2026-10-24T02:30:00Z"
            customer={{ name: "Sample customer", phone: "" }}
            quote={sample}
            paid
          />
        </div>
      </div>
    </section>
  );
}
