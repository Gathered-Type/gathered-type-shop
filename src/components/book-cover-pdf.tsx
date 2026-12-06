"use client";

import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { Button } from "./ui/button";
import { SelectField } from "./ui/select-field";
import { FormLabel } from "./ui/form-label";
import { LoadingWait } from "./ui/loading";
import {
  ImageCropper,
  ImageCropperViewport,
  ImageCropperImage,
  ImageCropperSelection,
  ImageCropperHandle,
  ImageCropperRotate,
  type ImageCrop,
} from "./ui/image-cropper";
import type { CoverPdf } from "@/domain/book-cover-pdf";
import { coverCropKey, pdfCoverFile } from "@/lib/cover-pdf";

export type CoverPdfDraft = {
  id: string;
  file: File;
  pdf: CoverPdf;
  frontUrl: string;
  spineUrl?: string;
  focusPage?: boolean;
};
export type CoverPdfHandle = { prepare: () => Promise<Record<string, string>> };

export function BookCoverPdf({
  ref,
  draft,
  disabled,
  dirty,
  onPage,
  upload,
}: {
  ref?: Ref<CoverPdfHandle>;
  draft: CoverPdfDraft;
  disabled: boolean;
  dirty: () => void;
  onPage: (page: number) => void;
  upload: (file: File, oldUrl: string) => Promise<string>;
}) {
  const [crop, setCrop] = useState<ImageCrop>(draft.pdf.front);
  const pageId = useId();
  const focusedPage = useRef(false);
  useEffect(() => {
    if (draft.focusPage && !disabled && !focusedPage.current) {
      document.getElementById(pageId)?.focus({ preventScroll: true });
      focusedPage.current = true;
    }
  }, [draft.focusPage, disabled, pageId]);
  const saved = useRef({
    key: coverCropKey(draft.pdf.front),
    url: draft.frontUrl,
  });
  const [preview, setPreview] = useState(draft.frontUrl);
  const [previewing, setPreviewing] = useState(false);
  const changed = coverCropKey(crop) !== saved.current.key;
  const name = `${draft.file.name.replace(/\.pdf$/i, "").slice(0, 100)}-front.jpg`;
  useEffect(() => {
    if (!changed) {
      setPreview(draft.frontUrl);
      setPreviewing(false);
      return;
    }
    let current = true,
      url: string | undefined;
    setPreviewing(true);
    const timer = setTimeout(() => {
      void pdfCoverFile(draft.pdf, crop, name)
        .then((file) => {
          if (!current) return;
          url = URL.createObjectURL(file);
          setPreview(url);
        })
        .catch(() => {})
        .finally(() => {
          if (current) setPreviewing(false);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [changed, crop, draft.frontUrl, draft.pdf, name]);
  useImperativeHandle(ref, () => ({
    prepare: async () => {
      const key = coverCropKey(crop);
      if (key === saved.current.key) return {};
      const old = saved.current.url;
      const url = await upload(await pdfCoverFile(draft.pdf, crop, name), old);
      saved.current = { key, url };
      return { [old]: url };
    },
  }));
  return (
    <section className="book-pdf-cover" aria-label="PDF cover">
      <h4>PDF front cover</h4>
      <p>
        The selected front cover will be used for the store photo. Crop changes
        apply when you save the book or preview the mockup.
      </p>
      <img
        className="book-pdf-front"
        src={preview}
        alt="PDF front cover preview"
        width={180}
        height={240}
      />
      {previewing ? (
        <LoadingWait label="Updating the front-cover preview…" />
      ) : null}
      {draft.pdf.notes.length ? (
        <ul>
          {draft.pdf.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      {draft.spineUrl ? (
        <p className="muted">
          The printed spine is available for photo styles that show it.
        </p>
      ) : null}
      <details open={draft.focusPage || undefined}>
        <summary>Adjust PDF front cover</summary>
        {draft.pdf.pages > 1 ? (
          <FormLabel>
            PDF page
            <SelectField
              id={pageId}
              aria-label="PDF page"
              value={String(draft.pdf.page)}
              disabled={disabled}
              onValueChange={(value) => onPage(Number(value))}
            >
              {Array.from({ length: draft.pdf.pages }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  Page {i + 1}
                </option>
              ))}
            </SelectField>
          </FormLabel>
        ) : null}
        <div className="book-pdf-layouts">
          <Button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCrop(draft.pdf.front);
              dirty();
            }}
          >
            Detected front
          </Button>
          {draft.pdf.back ? (
            <Button
              type="button"
              disabled={disabled}
              onClick={() => {
                setCrop(draft.pdf.back!);
                dirty();
              }}
            >
              Front on left
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCrop({
                x: 0,
                y: 0,
                width: draft.pdf.width,
                height: draft.pdf.height,
              });
              dirty();
            }}
          >
            Whole page
          </Button>
        </div>
        <p className="muted">
          Drag the selection or its corners. With the selection focused, use
          arrow keys to move it; R rotates the page.
        </p>
        <ImageCropper
          aria-label="PDF front cover crop"
          src={draft.pdf.image}
          crop={crop}
          minWidth={400}
          minHeight={400}
          disabled={disabled}
          onCropChange={(value, details) => {
            setCrop(value);
            if (details.reason !== "image-load") dirty();
          }}
        >
          <ImageCropperViewport className="book-pdf-crop-viewport">
            <ImageCropperImage alt="Cover PDF page" />
            <ImageCropperSelection aria-label="Front cover selection" />
            <ImageCropperHandle
              position="nw"
              aria-label="Resize cover top left"
            />
            <ImageCropperHandle
              position="se"
              aria-label="Resize cover bottom right"
            />
          </ImageCropperViewport>
          <ImageCropperRotate render={<Button type="button" />}>
            Rotate page
          </ImageCropperRotate>
        </ImageCropper>
      </details>
    </section>
  );
}
