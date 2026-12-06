"use client";
import { DotRing, LoadingRegion } from "./loading";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";

/** Whether a file matches an `accept` list of MIME types, `type/*` or `.ext`. */
export function acceptsFile(
  file: { name: string; type: string },
  accept?: string,
) {
  if (!accept) return true;
  const name = file.name.toLowerCase(),
    type = file.type.toLowerCase();
  return accept
    .split(",")
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean)
    .some((rule) =>
      rule.startsWith(".")
        ? name.endsWith(rule)
        : rule.endsWith("/*")
          ? type.startsWith(rule.slice(0, -1))
          : type === rule,
    );
}

const carriesFiles = (e: { dataTransfer: DataTransfer | null }) =>
  Array.from(e.dataTransfer?.types || []).includes("Files");

/*
 * One page-level guard for every mounted drop zone. A file dropped beside a
 * zone must not make the browser open it and leave the page with unsaved
 * work, and zones show that they can take the file while one is dragged.
 */
const watchers = new Set<(dragging: boolean) => void>();
let idle: ReturnType<typeof setTimeout> | undefined;
const outsideZone = (target: EventTarget | null) =>
  !(target instanceof Element) || !target.closest(".ui-dropzone");
function announce(dragging: boolean) {
  for (const watcher of watchers) watcher(dragging);
}
function onWindowDragOver(e: globalThis.DragEvent) {
  if (!carriesFiles(e)) return;
  announce(true);
  clearTimeout(idle);
  // dragover repeats while a file is held over the page; silence means it left.
  idle = setTimeout(() => announce(false), 250);
  if (outsideZone(e.target)) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  }
}
function onWindowDrop(e: globalThis.DragEvent) {
  if (!carriesFiles(e)) return;
  clearTimeout(idle);
  announce(false);
  if (outsideZone(e.target)) e.preventDefault();
}
function watch(watcher: (dragging: boolean) => void) {
  if (!watchers.size) {
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
  }
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
    if (!watchers.size) {
      clearTimeout(idle);
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
    }
  };
}

/**
 * A file upload area: drop files on it, or click it or press Enter or Space
 * on it to choose them. The native file input stays in the tab order with `aria-label` as its
 * name, so keyboard, screen reader and the browser's own picker all work.
 */
export function FileDropzone({
  "aria-label": label,
  title,
  hint,
  typeName,
  accept,
  multiple = false,
  disabled = false,
  busy,
  compact = false,
  icon,
  className,
  onFiles,
}: {
  "aria-label": string;
  /** What to drop, e.g. "Drag cover images here". */
  title: string;
  /** Accepted types and limits, e.g. "JPG or PNG, up to 10 MB each." */
  hint?: ReactNode;
  /** The accepted kind in a sentence, e.g. "a PDF", for a mismatched drop. */
  typeName: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** Text shown while the files are being used, e.g. "Uploading…". */
  busy?: string | false;
  compact?: boolean;
  icon?: ReactNode;
  className?: string;
  onFiles: (files: File[]) => void;
}) {
  const inputId = useId(),
    hintId = useId();
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const locked = disabled || Boolean(busy);
  useEffect(() => watch(setDragging), []);

  function take(list: FileList | null) {
    const files = Array.from(list || []);
    if (!files.length) return;
    if (!multiple && files.length > 1) {
      setNotice(`Choose one file: this takes ${typeName}.`);
      return;
    }
    const wrong = files.find((file) => !acceptsFile(file, accept));
    if (wrong) {
      setNotice(
        `Choose ${typeName}. “${wrong.name}” is a different kind of file, so nothing was uploaded.`,
      );
      return;
    }
    setNotice("");
    onFiles(files);
  }

  const leave = () => {
    depth.current = 0;
    setOver(false);
  };
  return (
    <div
      className={cn(
        "ui-dropzone",
        compact && "is-compact",
        over && !locked && "is-over",
        dragging && !locked && "is-ready",
        locked && "is-disabled",
        className,
      )}
      onDragEnter={(e: DragEvent) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e: DragEvent) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = locked ? "none" : "copy";
      }}
      onDragLeave={(e: DragEvent) => {
        if (!carriesFiles(e)) return;
        depth.current -= 1;
        if (depth.current <= 0) leave();
      }}
      onDrop={(e: DragEvent) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        leave();
        if (!locked) take(e.dataTransfer.files);
      }}
    >
      <input
        ref={input}
        id={inputId}
        className="ui-dropzone-input"
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={locked}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      {/* A div, not a label: page-level label styles must not reach it. The
          input above is the keyboard and screen reader target. */}
      <div
        className="ui-dropzone-body"
        onClick={() => {
          if (!locked) input.current?.click();
        }}
      >
        <span className="ui-dropzone-icon">
          {busy ? (
            <LoadingRegion as="span" label={busy} indicator={<DotRing />} />
          ) : (
            <span aria-hidden="true">
              {icon ?? <Upload size={compact ? 18 : 22} />}
            </span>
          )}
        </span>
        <span className="ui-dropzone-text">
          <strong>
            <span aria-hidden={busy ? true : undefined}>
              {busy || (over && !locked ? "Drop to upload" : title)}
            </span>
          </strong>
          {hint ? <span id={hintId}>{hint}</span> : null}
        </span>
        <span className="ui-dropzone-choose" aria-hidden="true">
          {multiple ? "Choose files" : "Choose file"}
        </span>
      </div>
      {notice ? (
        <p className="ui-dropzone-notice" role="alert">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
