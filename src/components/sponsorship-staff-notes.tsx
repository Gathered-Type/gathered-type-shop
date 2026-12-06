"use client";

import brand from "@/domain/brand.json";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { SponsorshipStaffNote } from "@/domain/sponsorship";

export function SponsorshipStaffNotes({
  orderId,
  notes,
  busy,
  onSave,
  onDraftChange,
}: {
  orderId: string;
  notes: SponsorshipStaffNote[];
  busy: boolean;
  onSave: (data: Record<string, unknown>) => Promise<boolean>;
  onDraftChange: (hasDraft: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<{ key: string; text: string } | null>(null);
  async function save() {
    if (busy || !text.trim()) return;
    pending.current ??= { key: crypto.randomUUID(), text: text.trim() };
    setError("");
    try {
      if (!(await onSave({ orderId, ...pending.current })))
        throw Error(
          "Your note has not been confirmed. Retry saving it to check whether it was recorded.",
        );
      pending.current = null;
      setText("");
      onDraftChange(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <section
      className="sponsorship-staff-notes"
      aria-labelledby="sponsorship-staff-notes-heading"
    >
      <h3 id="sponsorship-staff-notes-heading">Private staff notes</h3>
      <p>
        Only managers and admins can see these notes. They are not sent to the
        customer.
      </p>
      {notes.length ? (
        <ol aria-label="Saved staff notes">
          {notes.map((note) => (
            <li key={note.id}>
              <p className="staff-note-meta">
                <strong>{note.authorName}</strong>
                {" · "}
                <time dateTime={note.createdAt}>
                  {new Intl.DateTimeFormat("en-GB", {
                    timeZone: brand.operations.timeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(note.createdAt))}
                </time>
                {brand.site.copy.offerTimeZone ? ` (${brand.site.copy.offerTimeZone})` : ""}
              </p>
              <p className="staff-note-text">{note.text}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No staff notes yet.</p>
      )}
      <label>
        Add a private staff note
        <Textarea
          name="staff-note"
          rows={3}
          maxLength={3000}
          disabled={busy}
          readOnly={!!pending.current}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onDraftChange(!!e.target.value.trim());
          }}
        />
      </label>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={busy || !text.trim()}
        onClick={() => void save()}
      >
        {pending.current && !busy ? "Retry saving note" : "Save staff note"}
      </Button>
    </section>
  );
}
