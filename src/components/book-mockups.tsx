"use client";
import { LoadingWait } from "./ui/loading";
import { api, requestBlob } from "@/lib/shop-api";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select-field";
import {
  bindings,
  coverAspect,
  isStorePhoto,
  type MockupTemplate,
  rankMockupTemplates,
  BOOKLET_PAGES,
  THIN_PAGES,
  type Binding,
} from "@/domain/book-mockups";

type Result = { key: string; image: string; notes: string[]; template: string };
export type BookMockupHandle = {
  prepare: (images?: Record<string, string>) => Promise<string | null>;
  replaceImage: (
    oldUrl: string | undefined,
    newUrl: string,
    spine?: string | null,
  ) => void;
};
const PLAIN_SPINE = "plain";

/** The cover's shape without a plain white margin, as the photo shows it. */
function measuredShape(img: HTMLImageElement) {
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h) return undefined;
  try {
    const scale = Math.min(1, 400 / Math.max(w, h)),
      cw = Math.max(1, Math.round(w * scale)),
      ch = Math.max(1, Math.round(h * scale));
    const context = Object.assign(document.createElement("canvas"), {
      width: cw,
      height: ch,
    }).getContext("2d", { willReadFrequently: true });
    if (!context) return w / h;
    context.drawImage(img, 0, 0, cw, ch);
    return coverAspect(context.getImageData(0, 0, cw, ch).data, cw, ch);
  } catch {
    return w / h;
  }
}
const PDF_SPINE = "pdf-spine";

export function BookMockupPanel({
  ref,
  templates,
  images,
  pages,
  showPages,
  onPages,
  disabled,
  fileName,
  onUse,
  onBusyChange,
  beforeRender,
  pdfSpine,
  isNew,
}: {
  ref?: Ref<BookMockupHandle>;
  templates: MockupTemplate[];
  images: string[];
  pages?: number;
  /** Ask for the page count here (guided entry, where the details step is hidden). */
  showPages: boolean;
  onPages: (pages: number | undefined) => void;
  disabled: boolean;
  fileName: string;
  onUse: (file: File) => Promise<string | false>;
  onBusyChange: (busy: boolean) => void;
  beforeRender: () => Promise<Record<string, string>>;
  pdfSpine?: string;
  isNew: boolean;
}) {
  const [requested, setRequested] = useState(isNew);
  const [binding, setBinding] = useState<Binding>();
  const [source, setSource] = useState<string>();
  const [spine, setSpine] = useState(PLAIN_SPINE);
  const [chosen, setChosen] = useState<string>();
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<"render" | "use" | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const rendered = useRef<Result | null>(null);
  const uploaded = useRef<{ key: string; url: string } | null>(null);
  const inFlight = useRef(false);
  // A generated store photo is never offered as the flat cover; the original
  // cover stays in the gallery after saving.
  const covers = images.some((src) => !isStorePhoto(src))
    ? images.filter((src) => !isStorePhoto(src))
    : images;
  const cover = source
    ? images.includes(source)
      ? source
      : undefined
    : covers[0];
  const aspect = cover ? shapes[cover] : undefined;
  const suggested = rankMockupTemplates(
    { binding, pages, aspect },
    templates,
  )[0];
  const template = templates.find((t) => t.id === chosen) || suggested;
  function photoRequest(replacements: Record<string, string> = {}) {
    const sourceUrl = source || covers[0];
    const spineUrl =
      spine === PDF_SPINE
        ? pdfSpine
        : spine !== PLAIN_SPINE
          ? spine
          : undefined;
    return {
      template: template.id,
      cover: replacements[sourceUrl] || sourceUrl,
      ...(template.spine && spineUrl
        ? { spine: replacements[spineUrl] || spineUrl }
        : {}),
    };
  }
  const request = photoRequest();
  const key = JSON.stringify(request);
  const preview = result?.key === key ? result : null;
  const locked = disabled || busy !== null;
  const changed = () => {
    setResult(null);
    setError("");
  };

  function validateImages(
    active = request,
    replacements: Record<string, string> = {},
  ) {
    const available = [...images, ...Object.values(replacements)];
    if (!active.cover || !available.includes(active.cover))
      throw Error("Choose a flat front cover to create the store photo.");
    if (
      active.spine &&
      !available.includes(active.spine) &&
      active.spine !== pdfSpine
    )
      throw Error("Choose an available spine image or the plain spine colour.");
  }

  async function render(replacements: Record<string, string> = {}) {
    const active = photoRequest(replacements),
      activeKey = JSON.stringify(active);
    validateImages(active, replacements);
    setSource(active.cover);
    if (rendered.current?.key !== activeKey) {
      setBusy("render");
      const data = await api("book-mockups", active);
      if (!data.image)
        throw Error(
          "The store photo could not be made. Your book details are still here; try again.",
        );
      rendered.current = {
        key: activeKey,
        image: data.image,
        notes: data.notes || [],
        template: template.id,
      };
    }
    setResult(rendered.current);
    return rendered.current;
  }

  async function make() {
    if (disabled || inFlight.current || !requested) return;
    inFlight.current = true;
    onBusyChange(true);
    setBusy("render");
    setError("");
    try {
      await render(await beforeRender());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      inFlight.current = false;
      onBusyChange(false);
    }
  }

  async function prepare(replacements: Record<string, string> = {}) {
    if (!requested || (!images.length && !source && !binding && !chosen))
      return null;
    const active = photoRequest(replacements),
      activeKey = JSON.stringify(active);
    validateImages(active, replacements);
    if (
      uploaded.current?.key === activeKey &&
      images.includes(uploaded.current.url)
    )
      return uploaded.current.url;
    if (inFlight.current)
      throw Error("Wait for the store photo preview, then save again.");
    inFlight.current = true;
    onBusyChange(true);
    setError("");
    try {
      const photo = await render(replacements);
      setBusy("use");
      const blob = await requestBlob(photo.image);
      const url = await onUse(
        new File([blob], fileName, { type: "image/jpeg" }),
      );
      if (!url)
        throw Error("The store photo could not be added. Save again to retry.");
      uploaded.current = { key: activeKey, url };
      return url;
    } finally {
      setBusy(null);
      inFlight.current = false;
      onBusyChange(false);
    }
  }
  useImperativeHandle(ref, () => ({
    prepare,
    replaceImage: (oldUrl, newUrl, spineUrl) => {
      if (!oldUrl || source === oldUrl || cover === oldUrl) setSource(newUrl);
      if (spineUrl !== undefined) setSpine(spineUrl ? PDF_SPINE : PLAIN_SPINE);
      changed();
    },
  }));

  return (
    <section
      className="book-mockup-panel"
      aria-labelledby="book-mockup-heading"
      aria-busy={busy !== null}
    >
      <h4 id="book-mockup-heading">Store photo</h4>
      <p className="muted">
        {isNew
          ? "A store photo is created automatically when you save a book with a cover. Choose a binding or photo style to change the result."
          : "Choose a binding or photo style to create a new store photo when you save the book."}{" "}
        Preview is optional. Every style keeps the full cover and matches its
        original proportions.
      </p>
      {!images.length ? (
        <p className="book-empty-cover">
          {isNew
            ? "Upload the flat front cover above. The suggested store photo will be created when you save."
            : "Upload the flat front cover above, then choose a binding or photo style."}
        </p>
      ) : (
        <>
          <fieldset className="book-mockup-covers">
            <legend>Flat front cover</legend>
            {images.map((src, i) =>
              covers.includes(src) ? (
                <label key={`${src}-${i}`}>
                  <Input
                    type="radio"
                    name="mockup-cover"
                    value={src}
                    checked={src === cover}
                    disabled={locked}
                    onChange={() => {
                      setSource(src);
                      changed();
                    }}
                  />
                  <img
                    src={src}
                    alt=""
                    width={96}
                    height={96}
                    onLoad={(e) => {
                      const shape = measuredShape(e.currentTarget);
                      if (shape) setShapes((s) => ({ ...s, [src]: shape }));
                    }}
                  />
                  <span>Image {i + 1}</span>
                </label>
              ) : null,
            )}
          </fieldset>
          <fieldset>
            <legend>Binding</legend>
            <div className="book-language-options book-mockup-bindings">
              {bindings.map((b) => (
                <label key={b.value}>
                  <Input
                    type="radio"
                    name="mockup-binding"
                    value={b.value}
                    checked={binding === b.value}
                    disabled={locked}
                    onChange={() => {
                      setBinding(b.value);
                      setRequested(true);
                      setChosen(undefined);
                      changed();
                    }}
                  />
                  <span>
                    <strong>{b.label}</strong>
                    <small>{b.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {showPages ? (
            <label>
              Number of pages
              <Input
                type="number"
                inputMode="numeric"
                aria-label="Number of pages"
                aria-describedby="book-mockup-pages-help"
                min={1}
                max={10000}
                step={1}
                value={pages ?? ""}
                disabled={locked}
                onChange={(e) => {
                  onPages(
                    e.target.value === "" ? undefined : Number(e.target.value),
                  );
                  setChosen(undefined);
                  changed();
                }}
              />
              <small id="book-mockup-pages-help">
                Paperbacks with {BOOKLET_PAGES} pages or fewer suggest the
                stapled booklet, and up to {THIN_PAGES} pages the thin
                paperback. The page count also appears on the book’s page.
              </small>
            </label>
          ) : (
            <p className="muted">
              {pages
                ? `Page count: ${pages}, from Titles & details.`
                : "Add the page count in Titles & details for a better suggestion."}
            </p>
          )}
          <fieldset className="book-mockup-styles">
            <legend>Photo style</legend>
            {templates.map((t) => {
              return (
                <label key={t.id}>
                  <Input
                    type="radio"
                    name="mockup-style"
                    value={t.id}
                    checked={requested && t.id === template.id}
                    disabled={locked}
                    onChange={() => {
                      setChosen(t.id);
                      setRequested(true);
                      changed();
                    }}
                  />
                  <img
                    src={`/book-mockups/${t.id}.jpg`}
                    alt=""
                    width={160}
                    height={160}
                    loading="lazy"
                  />
                  <span>
                    <strong>
                      {t.name}
                      {t.id === suggested.id ? <em> · Suggested</em> : null}
                    </strong>
                    <small>{t.description}</small>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {template.spine ? (
            <label>
              Spine
              <SelectField
                aria-label="Spine"
                value={spine}
                disabled={locked}
                onValueChange={(value) => {
                  setSpine(value);
                  changed();
                }}
              >
                <option value={PLAIN_SPINE}>
                  Plain colour from the cover’s left edge
                </option>
                {pdfSpine ? (
                  <option value={PDF_SPINE}>
                    Printed spine from the cover PDF
                  </option>
                ) : null}
                {images.map((src, i) =>
                  src === cover ? null : (
                    <option key={`${src}-${i}`} value={src}>
                      Image {i + 1}
                    </option>
                  ),
                )}
              </SelectField>
              <small>
                This style shows the spine. Upload a spine image above to show
                printed spine text.
              </small>
            </label>
          ) : null}
          <div className="book-mockup-actions">
            <Button
              type="button"
              variant="outline"
              disabled={locked || !cover || !requested}
              onClick={make}
            >
              Preview
            </Button>
          </div>
          {busy === "render" ? (
            <LoadingWait label="Making the store photo… This takes a few seconds." />
          ) : null}
          {error ? (
            <p role="alert" className="book-mockup-error">
              {error}
            </p>
          ) : null}
          {preview ? (
            <div className="book-mockup-result">
              <img
                src={preview.image}
                alt={`Store photo preview: ${templates.find((t) => t.id === preview.template)?.name}`}
                width={480}
                height={480}
              />
              <div>
                {preview.notes.length ? (
                  <ul className="book-mockup-notes">
                    {preview.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">The whole cover fits this style.</p>
                )}
                {busy === "use" ? (
                  <LoadingWait label="Adding the photo…" />
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
