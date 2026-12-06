"use client";

import { LoadingWait } from "./ui/loading";
import { useEffect, useId, useRef, useState } from "react";
import { Camera, FileText } from "lucide-react";
import {
  RESELLER_IMAGE_MAX_EDGE,
  RESELLER_UPLOAD_MAX_BYTES,
  type ResellerDocument,
  type UploadResellerDocumentInput,
} from "@/domain/resellers";
import {
  resellerApiUrl,
  resellerError,
  resellerEvidenceDraft,
  uploadResellerDocument,
} from "@/lib/resellers-client";
import { Button } from "./ui/button";
import { FileDropzone } from "./ui/file-dropzone";
import { StatusMessage } from "./ui/status-message";

export function ResellerDocumentLink({
  document,
}: {
  document: ResellerDocument;
}) {
  if (document.removedAt) {
    return (
      <span className="resellers-document">
        <FileText aria-hidden="true" size={18} />
        <span>
          {document.filename} · Removed
          {document.removalReason ? ` (${document.removalReason})` : ""}
        </span>
      </span>
    );
  }
  const url = resellerApiUrl(`documents/${document.id}`);
  return (
    <a
      className="resellers-document"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      {document.contentType.startsWith("image/") ? (
        // Private images use the browser session, not the public Next image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={url} loading="lazy" />
      ) : (
        <FileText aria-hidden="true" size={18} />
      )}
      <span>{document.filename}</span>
    </a>
  );
}

export function canvasFile(
  canvas: HTMLCanvasElement,
  name: string,
  type: string,
  quality?: number,
) {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.size > RESELLER_UPLOAD_MAX_BYTES)
          reject(
            Error("Could not prepare this image within the upload limit."),
          );
        else resolve(new File([blob], name, { type }));
      },
      type,
      quality,
    );
  });
}

export async function prepareResellerPhoto(file: File) {
  let source: ImageBitmap | HTMLImageElement | null = null;
  let url: string | undefined;
  try {
    try {
      source = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
    } catch {
      const image = new Image();
      url = URL.createObjectURL(file);
      image.src = url;
      await image.decode();
      source = image;
    }
    const width =
      source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const height =
      source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (!width || !height) throw Error();
    const scale = Math.min(
      1,
      RESELLER_IMAGE_MAX_EDGE / Math.max(width, height),
    );
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await canvasFile(
      canvas,
      file.name.replace(/\.[^.]+$/, "") + ".jpg",
      "image/jpeg",
      0.86,
    );
  } catch {
    throw Error(
      `Could not open “${file.name}”. Choose a JPEG or PNG, or retake the photo.`,
    );
  } finally {
    if (source && "close" in source) source.close();
    if (url) URL.revokeObjectURL(url);
  }
}

export type ResellerPhoto = {
  key: string;
  file: File;
  document?: ResellerDocument;
};

export function ResellerPhotoPicker({
  label,
  photos,
  onChange,
  disabled,
  max = 20,
}: {
  label: string;
  photos: readonly ResellerPhoto[];
  onChange: (photos: ResellerPhoto[]) => void | Promise<void>;
  disabled?: boolean;
  max?: number;
}) {
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const camera = useId();

  async function take(files: File[]) {
    if (!files.length || disabled || processing) return;
    if (photos.length + files.length > max) {
      setError(`Choose up to ${max} ${max === 1 ? "photo" : "photos"}.`);
      return;
    }
    setProcessing(true);
    setError("");
    const results: ResellerPhoto[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        results.push({
          key: crypto.randomUUID(),
          file: await prepareResellerPhoto(file),
        });
      } catch (error) {
        errors.push(resellerError(error));
      }
    }
    try {
      if (results.length) await onChange([...photos, ...results]);
    } catch (error) {
      errors.push(resellerError(error));
    } finally {
      setError(errors.join(" "));
      setProcessing(false);
    }
  }

  return (
    <div className="resellers-photos">
      <FileDropzone
        aria-label={label}
        title={label}
        typeName="a photo"
        accept="image/*,.heic,.heif"
        multiple={max > 1}
        compact
        disabled={disabled}
        busy={processing ? "Preparing photos…" : false}
        onFiles={(files) => void take(files)}
      />
      <div className="resellers-camera">
        <input
          id={camera}
          aria-label="Take a photo"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={disabled || processing || photos.length >= max}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void take(files);
          }}
        />
        <label htmlFor={camera} aria-hidden="true">
          <Camera size={16} /> Take a photo
        </label>
      </div>
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {photos.length ? (
        <ul className="resellers-documents">
          {photos.map((photo) => (
            <li key={photo.key}>
              {photo.document ? (
                <ResellerDocumentLink document={photo.document} />
              ) : (
                <ResellerPhotoPreview file={photo.file} />
              )}
              {!disabled ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={processing}
                  onClick={() => {
                    void Promise.resolve(
                      onChange(
                        photos.filter((entry) => entry.key !== photo.key),
                      ),
                    ).catch((failure) => setError(resellerError(failure)));
                  }}
                  aria-label={`Remove ${photo.file.name}`}
                >
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ResellerPhotoPreview({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    <span className="resellers-document">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img alt="" src={url} /> : null}
      <span>{file.name}</span>
    </span>
  );
}

/** A selected file keeps its upload ID across failures and reloads. */
export function ResellerUpload({
  label,
  kind,
  resellerId,
  draftKey,
  documents,
  onUploaded,
  onRemove,
  photosOnly = false,
  max = 1,
  disabled,
  onBusy,
}: {
  label: string;
  kind: UploadResellerDocumentInput["kind"];
  resellerId: string;
  draftKey: string;
  documents: ResellerDocument[];
  onUploaded: (documents: ResellerDocument[]) => boolean;
  onRemove: (document: ResellerDocument) => void;
  photosOnly?: boolean;
  max?: number;
  disabled?: boolean;
  onBusy?: (busy: boolean) => void;
}) {
  const [files, setFiles] = useState<ResellerPhoto[]>([]);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number>();
  const busy = useRef(false);
  const camera = useId();

  useEffect(() => {
    let active = true;
    void resellerEvidenceDraft<ResellerPhoto[]>(draftKey, "read").then(
      (saved) => {
        if (active) {
          setFiles(saved ?? []);
          setReady(true);
        }
      },
      () => {
        if (active) setError("Could not open the saved upload.");
      },
    );
    return () => {
      active = false;
    };
  }, [draftKey, attempt]);

  async function send(selected?: File[]) {
    if (busy.current || disabled) return;
    busy.current = true;
    onBusy?.(true);
    setError("");
    setProgress(0);
    let pending = files;
    try {
      if (selected) {
        if (documents.length + selected.length > max)
          throw Error(`Choose up to ${max} ${max === 1 ? "file" : "files"}.`);
        pending = await Promise.all(
          selected.map(async (file) => ({
            key: crypto.randomUUID(),
            file:
              !photosOnly && /\.(pdf|csv|xlsx)$/i.test(file.name)
                ? file
                : await prepareResellerPhoto(file),
          })),
        );
        setFiles(pending);
      }
      await resellerEvidenceDraft(draftKey, "write", pending);
      const uploaded = [...documents];
      for (const file of pending) {
        const document = await uploadResellerDocument(
          { key: file.key, kind, resellerId, file: file.file },
          setProgress,
        );
        if (!uploaded.some((item) => item.id === document.id))
          uploaded.push(document);
      }
      if (!onUploaded(uploaded))
        throw Error("Could not save the attached files in this draft.");
      await resellerEvidenceDraft(draftKey, "delete");
      setFiles([]);
    } catch (failure) {
      setError(resellerError(failure));
    } finally {
      busy.current = false;
      setProgress(undefined);
      onBusy?.(false);
    }
  }

  const locked =
    disabled ||
    !ready ||
    progress !== undefined ||
    files.length > 0 ||
    documents.length >= max;
  const subject = label.replace(/^Add /, "").toLowerCase();
  const accept =
    "image/*,.heic,.heif" +
    (photosOnly ? "" : kind === "sales-sheet" ? ",.pdf,.csv,.xlsx" : ",.pdf");
  return (
    <div className="resellers-photos">
      {documents.length < max ? (
        <div className="resellers-photos">
          <FileDropzone
            aria-label={label}
            title={label}
            typeName={photosOnly ? "a photo" : "a file"}
            accept={accept}
            multiple={max > 1}
            compact
            disabled={locked}
            onFiles={(files) => void send(files)}
          />
          <div className="resellers-camera">
            <input
              id={camera}
              aria-label={`Take a photo for ${subject}`}
              type="file"
              accept="image/*"
              capture="environment"
              disabled={locked}
              onChange={(event) => {
                const list = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (list.length) void send(list);
              }}
            />
            <label htmlFor={camera} aria-hidden="true">
              <Camera size={16} /> Take a photo
            </label>
          </div>
        </div>
      ) : null}
      {!ready && !error ? (
        <LoadingWait label="Checking for a saved upload…" />
      ) : null}
      {progress !== undefined ? (
        <StatusMessage tone="progress">
          Uploading {subject}… {progress}%
        </StatusMessage>
      ) : null}
      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      {!ready && error ? (
        <Button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry loading upload
        </Button>
      ) : null}
      {files.length && progress === undefined ? (
        <div className="resellers-actions">
          <Button disabled={disabled} onClick={() => void send()}>
            Retry saved upload
          </Button>
          <Button
            disabled={disabled}
            onClick={() => {
              void resellerEvidenceDraft(draftKey, "delete").then(
                () => {
                  setFiles([]);
                  setError("");
                },
                (failure) => setError(resellerError(failure)),
              );
            }}
          >
            Remove saved upload
          </Button>
        </div>
      ) : null}
      {documents.length ? (
        <ul className="resellers-documents">
          {documents.map((document) => (
            <li key={document.id}>
              <ResellerDocumentLink document={document} />
              <Button
                type="button"
                variant="ghost"
                disabled={disabled || progress !== undefined}
                aria-label={`Remove ${document.filename}`}
                onClick={() => onRemove(document)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
