"use client";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";
import { SkeletonText } from "./ui/loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { api } from "./shop";
import { StatusMessage } from "./ui/status-message";
type Text = { en: string; km: string };
type Page = {
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  slug: string;
  published: boolean;
  title: Text;
  body: Text;
  formatted: { en: boolean; km: boolean };
};
const blank: Page = {
  slug: "",
  published: false,
  title: { en: "", km: "" },
  body: { en: "", km: "" },
  formatted: { en: false, km: false },
};
function PageEditor({
  initial,
  onDone,
}: {
  initial: Page;
  onDone: (saved: boolean) => void;
}) {
  const [page, setPage] = useState(initial);
  const [edited, setEdited] = useState({ en: false, km: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Form
      className="staff-card page-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await api("staff-pages", {
            id: page.id,
            slug: page.slug,
            published: page.published,
            title: page.title,
            body: page.body,
            edited,
          });
          onDone(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{page.id ? "Edit page" : "New page"}</h2>
      <div className="page-editor-meta">
        <FormLabel>
          Address
          <Input
            aria-label="Address"
            value={page.slug}
            required
            maxLength={120}
            pattern="[a-z0-9][a-z0-9_\-]*"
            hint="Start with a lowercase letter or number. Use only lowercase letters, numbers, hyphens or underscores; for example, about-us."
            disabled={busy}
            onChange={(e) =>
              setPage({ ...page, slug: e.target.value.toLowerCase() })
            }
          />
          <small>
            Shown as /en/pages/{page.slug || "address"} and /km/pages/
            {page.slug || "address"}.
          </small>
        </FormLabel>
        <FormLabel className="check">
          <Input
            type="checkbox"
            checked={page.published}
            disabled={busy}
            onChange={(e) => setPage({ ...page, published: e.target.checked })}
          />
          Published in both shops
        </FormLabel>
      </div>
      {(["en", "km"] as const).map((locale) => (
        <fieldset key={locale} lang={locale}>
          <legend>{locale === "en" ? "English" : "ខ្មែរ"}</legend>
          <FormLabel>
            Title
            <Input
              aria-label="Title"
              value={page.title[locale]}
              maxLength={300}
              disabled={busy}
              onChange={(e) =>
                setPage({
                  ...page,
                  title: { ...page.title, [locale]: e.target.value },
                })
              }
            />
          </FormLabel>
          <FormLabel>
            Text
            <Textarea
              aria-label="Text"
              rows={14}
              value={page.body[locale]}
              disabled={busy}
              onChange={(e) => {
                setEdited({ ...edited, [locale]: true });
                setPage({
                  ...page,
                  body: { ...page.body, [locale]: e.target.value },
                });
              }}
            />
            <small>
              Separate paragraphs with a blank line.
              {page.formatted[locale] && !edited[locale]
                ? " This text came from the old site with headings, lists and links. Editing it replaces that formatting with plain paragraphs."
                : ""}
            </small>
          </FormLabel>
        </fieldset>
      ))}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions">
        <Button
          pending={busy}
          pendingLabel="Saving…"
          variant="default"
          className="button"
          disabled={busy}
        >
          Save page
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="secondary"
          disabled={busy}
          onClick={() => onDone(false)}
        >
          Cancel
        </Button>
      </div>
    </Form>
  );
}
export function StaffPages() {
  const read = useStaffRead<Page[]>("staff-pages", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const pages = read.data;
  const sorting = useStaffListSort<Page>(
    "pages",
    pages || [],
    [
      {
        key: "title",
        label: "Title",
        value: (p) => p.title.en || p.title.km || p.slug,
      },
      { key: "address", label: "Address", value: (p) => p.slug },
      {
        key: "created",
        label: "Date added",
        type: "date",
        value: (p) => sortDate(p.createdAt),
      },
      {
        key: "updated",
        label: "Last edited",
        type: "date",
        value: (p) => sortDate(p.updatedAt),
      },
    ],
    "address:asc",
  );
  const [editing, setEditing] = useState<Page | null>(null);
  const [saved, setSaved] = useState("");
  if (editing)
    return (
      <PageEditor
        initial={editing}
        onDone={(saved) => {
          setEditing(null);
          if (saved) {
            setSaved("Page saved.");
            void read.revalidate();
          }
        }}
      />
    );
  return (
    <section className="staff-pages">
      <div className="actions">
        <Button
          variant="default"
          className="button"
          onClick={() => {
            setSaved("");
            setEditing(blank);
          }}
        >
          New page
        </Button>
      </div>
      {sorting.control}
      <StatusMessage>{saved}</StatusMessage>
      <StaffReadStatus
        {...read}
        label="Loading pages…"
        indicator={
          <ul className="staff-list staff-page-list">
            {["privacy", "returns"].map((slug) => (
              <li key={slug}>
                <div>
                  <strong>
                    <SkeletonText>
                      {slug === "privacy" ? "Privacy policy" : "Returns policy"}
                    </SkeletonText>
                  </strong>
                  <span>
                    <SkeletonText>{`/pages/${slug}`}</SkeletonText>
                  </span>
                </div>
                <span className="staff-status">
                  <SkeletonText>Published</SkeletonText>
                </span>
                <div className="staff-actions">
                  <Button type="button" variant="outline">
                    <SkeletonText>View</SkeletonText>
                  </Button>
                  <Button type="button" variant="default">
                    <SkeletonText>Edit</SkeletonText>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        }
      />
      {pages ? (
        <ul className="staff-list staff-page-list">
          {sorting.rows.map((p) => (
            <li key={p.id}>
              <div>
                <strong>{p.title.en || p.title.km || p.slug}</strong>
                <span>/pages/{p.slug}</span>
              </div>
              <span className="staff-status">
                {p.published ? "Published" : "Draft"}
              </span>
              <div className="staff-actions">
                {p.published ? (
                  <Button asChild variant="outline">
                    <a href={`/en/pages/${p.slug}`}>View</a>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="default"
                  onClick={() => {
                    setSaved("");
                    setEditing(p);
                  }}
                >
                  Edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
