"use client";
import { useId } from "react";
import {
  ArrowUp,
  FilePlusCorner,
  FileUp,
  Headphones,
  Trash2,
} from "lucide-react";
import { BookOpen } from "./ui/preserved-icons";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { FileDropzone } from "./ui/file-dropzone";
import { SelectField } from "./ui/select-field";
import type { BookResource } from "@/domain/book-resources";
import {
  resourcePurpose,
  resourceTitle,
  resourceUrl,
  unavailableLegacyFile,
} from "@/domain/book-resources";
import type { Locale } from "@/domain/types";

/** What staff call an entry: "eBook (PDF)", "Audiobook", "Sample (PDF)"... */
export function entryName(r: Pick<BookResource, "format" | "kind">) {
  return r.format === "pdf"
    ? {
        full: "eBook (PDF)",
        sample: "Sample (PDF)",
        supplement: "Companion file (PDF)",
        download: "PDF download",
      }[r.kind]
    : {
        full: "Audiobook",
        sample: "Audio sample",
        supplement: "Companion audio",
        download: "Audio",
      }[r.kind];
}

const choices: {
  format: BookResource["format"];
  kind: BookResource["kind"];
  name: string;
  hint: string;
  icon: typeof BookOpen;
}[] = [
  {
    format: "pdf",
    kind: "full",
    name: "Add eBook (PDF)",
    hint: "Upload the PDF customers can download.",
    icon: BookOpen,
  },
  {
    format: "audio",
    kind: "full",
    name: "Add audiobook (link)",
    hint: "Paste a link to the listening page or audio file.",
    icon: Headphones,
  },
  {
    format: "pdf",
    kind: "sample",
    name: "Add a sample or other file",
    hint: "A free sample chapter, study guide or other PDF or audio.",
    icon: FilePlusCorner,
  },
];

export function BookFilesEditor({
  resources,
  visible,
  disabled,
  uploading,
  ebookOnly,
  onChange,
  onUpload,
}: {
  resources: BookResource[];
  visible: Locale[];
  disabled: boolean;
  /** The id of the entry whose PDF is uploading, if any. */
  uploading?: string | null;
  /** The book is sold as an eBook only, so it needs a full-book PDF. */
  ebookOnly?: boolean;
  onChange: (resources: BookResource[]) => void;
  onUpload: (files: File[], id: string) => void;
}) {
  const fieldId = useId();
  function change(id: string, patch: Partial<BookResource>) {
    onChange(resources.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  function add(format: BookResource["format"], kind: BookResource["kind"]) {
    onChange([
      ...resources,
      {
        id: crypto.randomUUID(),
        url: "",
        format,
        language: "unknown",
        kind,
        shops: visible.length ? [...visible] : ["en", "km"],
      },
    ]);
  }
  const full = resources.some(
    (r) => r.format === "pdf" && r.kind === "full" && resourceUrl(r.url),
  );
  return (
    <section className="book-files-editor" aria-label="eBook and audiobook">
      <div className="book-files-heading">
        <h4>eBook & audiobook</h4>
        <p>
          Optional. If this book has an eBook or an audiobook, add it here.
          Customers find them under Read & listen on the book’s page. You can
          also add a free sample or a companion file.
        </p>
      </div>
      {ebookOnly && !full ? (
        <p className="book-files-required" role="note">
          This book is eBook only, so it needs the full-book PDF before it can
          be published. Add it with Add eBook (PDF).
        </p>
      ) : null}
      {resources.map((r, i) => (
        <fieldset key={r.id} className="book-file-row" disabled={disabled}>
          <legend>
            {r.format === "pdf" ? (
              <BookOpen size={17} aria-hidden="true" />
            ) : (
              <Headphones size={17} aria-hidden="true" />
            )}
            File {i + 1}: {entryName(r)}
          </legend>
          {r.format === "pdf" ? (
            <div className="book-file-source">
              <FileDropzone
                compact
                aria-label={`Upload PDF for file ${i + 1}`}
                title={
                  r.url
                    ? "Drag a new PDF here to replace it, or choose one"
                    : "Drag the PDF here, or choose it"
                }
                hint="PDF, up to 10 MB."
                typeName="a PDF"
                accept="application/pdf,.pdf"
                icon={<FileUp size={18} />}
                disabled={disabled}
                busy={uploading === r.id ? "Uploading PDF…" : false}
                onFiles={(files) => onUpload(files, r.id)}
              />
              <label>
                PDF link
                <Input
                  aria-label={`File URL ${i + 1}`}
                  value={r.url}
                  maxLength={4000}
                  inputMode="url"
                  placeholder="https://… public link to a PDF"
                  onChange={(e) => change(r.id, { url: e.target.value })}
                  onBlur={(e) => {
                    if (e.target.value !== e.target.value.trim())
                      change(r.id, { url: e.target.value.trim() });
                  }}
                />
                <small>
                  Uploading fills this in. Or paste a public link to a PDF
                  instead.
                </small>
              </label>
            </div>
          ) : (
            <div className="book-file-source">
              <label>
                Audiobook link
                <Input
                  aria-label={`File URL ${i + 1}`}
                  value={r.url}
                  maxLength={4000}
                  inputMode="url"
                  placeholder="https://… listening page or audio file"
                  onChange={(e) => change(r.id, { url: e.target.value })}
                  onBlur={(e) => {
                    if (e.target.value !== e.target.value.trim())
                      change(r.id, { url: e.target.value.trim() });
                  }}
                />
                <small>
                  Audio is too large to upload here. Paste a public link: a
                  listening page, or a hosted MP3, M4A, OGG or WAV file.
                </small>
              </label>
            </div>
          )}
          {unavailableLegacyFile(r.url) ? (
            <p className="book-file-help error">
              This imported link points to an old computer file. Upload a
              replacement PDF or enter its public link before saving.
            </p>
          ) : null}
          <div className="book-file-details">
            <label>
              Language
              <SelectField
                aria-label={`File language ${i + 1}`}
                value={r.language}
                onValueChange={(language) =>
                  change(r.id, {
                    language: language as BookResource["language"],
                  })
                }
              >
                <option value="unknown">Language not confirmed</option>
                <option value="km">Khmer</option>
                <option value="en">English</option>
                <option value="bilingual">Khmer & English</option>
                <option value="other">Other language</option>
              </SelectField>
            </label>
            <label>
              What is it?
              <SelectField
                aria-label={`File purpose ${i + 1}`}
                value={r.kind}
                onValueChange={(kind) =>
                  change(r.id, { kind: kind as BookResource["kind"] })
                }
              >
                <option value="full">Full book</option>
                <option value="sample">Sample / excerpt</option>
                <option value="supplement">Companion resource</option>
                <option value="download">Download (scope not confirmed)</option>
              </SelectField>
            </label>
            <label>
              Type
              <SelectField
                aria-label={`File type ${i + 1}`}
                value={r.format}
                onValueChange={(format) =>
                  change(r.id, { format: format as BookResource["format"] })
                }
              >
                <option value="pdf">PDF file</option>
                <option value="audio">Audio link</option>
              </SelectField>
            </label>
            <label>
              Show in
              <SelectField
                aria-label={`File shops ${i + 1}`}
                value={r.shops.length === 2 ? "both" : r.shops[0]}
                onValueChange={(value) =>
                  change(r.id, {
                    shops: value === "both" ? ["en", "km"] : [value as Locale],
                  })
                }
              >
                <option value="both">Both shops</option>
                <option value="km">Khmer shop</option>
                <option value="en">English shop</option>
              </SelectField>
            </label>
          </div>
          {r.language === "unknown" ? (
            <p className="book-file-help">
              Choose the language of this file itself; it can differ from the
              printed book. Until then, staff see “Language not confirmed”.
            </p>
          ) : null}
          <details className="book-file-labels">
            <summary>Edition or description</summary>
            <p>
              Use this when two files have the same language, such as a
              large-print edition and a standard edition. These are labels, not
              filenames.
            </p>
            <div className="book-field-pair">
              <label>
                English file label
                <Input
                  aria-label={`English file label ${i + 1}`}
                  maxLength={300}
                  value={r.label?.en || ""}
                  onChange={(e) =>
                    change(r.id, { label: { ...r.label, en: e.target.value } })
                  }
                />
              </label>
              <label>
                Khmer file label
                <Input
                  aria-label={`Khmer file label ${i + 1}`}
                  maxLength={300}
                  value={r.label?.km || ""}
                  onChange={(e) =>
                    change(r.id, { label: { ...r.label, km: e.target.value } })
                  }
                />
              </label>
            </div>
          </details>
          <div className="book-file-footer">
            <p>
              <strong>Customers see: {resourceTitle(r, "en")}</strong>
              <span>{resourcePurpose(r, "en")}</span>
            </p>
            <div>
              {resourceUrl(r.url) ? (
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open file ${i + 1}`}
                >
                  Open file
                </a>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                aria-label={`Move file ${i + 1} earlier`}
                disabled={disabled || i === 0}
                onClick={() => {
                  const next = [...resources];
                  [next[i - 1], next[i]] = [next[i], next[i - 1]];
                  onChange(next);
                }}
              >
                <ArrowUp size={16} />
                Move earlier
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove file ${i + 1}`}
                disabled={disabled}
                onClick={() => onChange(resources.filter((x) => x.id !== r.id))}
              >
                <Trash2 size={16} />
                Remove
              </Button>
            </div>
          </div>
        </fieldset>
      ))}
      <div className="book-files-add" role="group" aria-label="Add a file">
        {choices.map(({ format, kind, name, hint, icon: Icon }, n) => (
          <Button
            key={name}
            type="button"
            variant="outline"
            className="grid h-auto min-h-[76px] grid-cols-[auto_minmax(0,1fr)] content-start gap-x-3 gap-y-0.5 px-3.5 py-3.5 text-left [&>svg]:size-5"
            aria-label={name}
            aria-describedby={`${fieldId}-add-${n}`}
            disabled={disabled || resources.length >= 30}
            onClick={() => add(format, kind)}
          >
            <Icon size={20} aria-hidden="true" />
            <strong>{name}</strong>
            <small id={`${fieldId}-add-${n}`} className="col-start-2">
              {hint}
            </small>
          </Button>
        ))}
      </div>
      {resources.length >= 30 ? (
        <p className="book-file-help">A book can have up to 30 files.</p>
      ) : null}
      {resources.length ? (
        <p className="book-file-help">
          Remove only detaches an entry from this book; an uploaded file stays
          in the media library. A file’s language never changes the printed
          book’s language or the shops that list it.
        </p>
      ) : null}
    </section>
  );
}
