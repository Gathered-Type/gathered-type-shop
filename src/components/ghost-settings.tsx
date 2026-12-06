"use client";
import brand from "@/domain/brand.json";
import { brandFilename } from "@/domain/brand-filename";
import {
  ghostNewslettersDescription,
  GhostSettingsSkeleton,
} from "./settings-loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { api, requestBlob } from "@/lib/shop-api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { TableRegion } from "./ui/table-region";
import { SettingsSummary, type SettingsState } from "./settings-workspace";
import "./ghost.css";

export default function GhostSettings({
  view = "all",
  onStateChange,
}: {
  view?: "all" | "newsletters" | "contests";
  onStateChange?: (state: SettingsState) => void;
}) {
  const confirm = useStaffConfirmation();
  const read = useStaffRead("ghost", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const data = read.data;
  const [contests, setContests] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [editing, setEditing] = useState<any>(null);
  const [draftEnabled, setDraftEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState("");
  const [contestDirty, setContestDirty] = useState(false);
  const dirty =
    contestDirty ||
    Boolean(reason.trim()) ||
    (draftEnabled !== null && draftEnabled !== data?.settings.enabled);
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  async function action(path: string, body?: unknown) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      return await api(path, body);
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function download(path: string, filename: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const blob = await requestBlob("/shop-api/" + path);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // Older servers answer without signups; show none rather than fail.
  const downloads = data?.downloads ?? { total: 0, recent: [] };
  async function editContest(next: typeof editing) {
    if (
      contestDirty &&
      !(await confirm({
        title: "Discard unsaved contest details?",
        description: "Your edits will be lost when you open another contest.",
        action: "Discard and continue",
        destructive: true,
      }))
    )
      return;
    setEditing(next);
    setContestDirty(false);
  }
  return (
    <section className="ghost-settings" aria-busy={busy}>
      <h2>
        {view === "newsletters"
          ? "Ghost newsletters"
          : "Landing pages & contests"}
      </h2>
      <p>
        {view === "newsletters"
          ? ghostNewslettersDescription
          : "Create and edit landing pages in Ghost. Contests accept a name and phone number, without requiring an email or sign-in."}
      </p>
      {error && <p role="alert">{error}</p>}
      <StatusMessage>{message}</StatusMessage>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          if (
            dirty &&
            !(await confirm({
              title: "Refresh Ghost status?",
              description: "Refreshing clears unsaved edits on this page.",
              action: "Refresh status",
            }))
          )
            return;
          setDraftEnabled(null);
          setReason("");
          setContestDirty(false);
          setEditing(null);
          void read.reload();
        }}
      >
        Refresh Ghost status
      </Button>
      <StaffReadStatus
        {...read}
        label="Loading Ghost integration…"
        indicator={<GhostSettingsSkeleton />}
      />
      {data ? (
        <>
          <div className="settings-status">
            <p>
              Shop contact sync:{" "}
              <strong>{data.settings.enabled ? "Enabled" : "Disabled"}</strong>.
              Server setup: {data.configured ? "Available" : "Needs setup"}.
            </p>
            {data.adminUrl ? (
              <Button asChild variant="outline">
                <a
                  href={data.adminUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open Ghost
                </a>
              </Button>
            ) : null}
          </div>
          {data.settings.error && (
            <p role="alert">
              Synchronization needs review. Check the connection and retained
              queue.
            </p>
          )}
          <Button
            variant="outline"
            disabled={busy || !data.configured}
            onClick={async () => {
              if (await action("ghost/check", {}))
                setMessage("Ghost and the contest service are connected.");
            }}
          >
            Check Ghost connection
          </Button>
          {view !== "contests" ? (
            <>
              <Form
                key={data.settings.version}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  if (
                    await action("ghost/settings", {
                      enabled: draftEnabled ?? data.settings.enabled,
                      version: data.settings.version,
                      reason,
                    })
                  ) {
                    setMessage("Ghost settings saved.");
                    setDraftEnabled(null);
                    setReason("");
                    void read.revalidate();
                  }
                }}
              >
                <fieldset disabled={busy}>
                  <legend>Connect shop contacts</legend>
                  <FormLabel className="check">
                    <Input
                      type="checkbox"
                      name="enabled"
                      checked={draftEnabled ?? data.settings.enabled}
                      onChange={(e) => setDraftEnabled(e.target.checked)}
                    />
                    Sync shop contacts with Ghost
                  </FormLabel>
                  <p>
                    Subscribers and customer updates go to Ghost. Existing
                    opt-outs are preserved. Pausing keeps pending changes for
                    later; order emails continue. Mautic stays off while Ghost
                    sync is enabled.
                  </p>
                  <FormLabel>
                    Reason for this change
                    <Input
                      name="reason"
                      required
                      maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </FormLabel>
                  <Button
                    variant="default"
                    type="submit"
                    disabled={
                      !dirty ||
                      ((draftEnabled ?? data.settings.enabled) &&
                        !data.configured)
                    }
                  >
                    Save Ghost settings
                  </Button>
                </fieldset>
              </Form>
              <h3>Download signups</h3>
              <p>
                Readers sign up before free eBook and audio downloads. Emails
                join Ghost only after they confirm; phone numbers stay in the
                shop and the contact service, unverified. Turn the signup on or
                off in Settings → Storefront.
              </p>
              <p>
                {downloads.total} signups in total.{" "}
                {downloads.total ? (
                  <a
                    href="/shop-api/ghost/downloads.csv"
                    aria-disabled={busy}
                    onClick={(e) => {
                      e.preventDefault();
                      void download(
                        "ghost/downloads.csv",
                        brandFilename("download-signups.csv"),
                      );
                    }}
                  >
                    Download signups CSV
                  </a>
                ) : null}
              </p>
              <TableRegion label="Download signups">
                <table className="download-signups">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Contact</th>
                      <th>Book</th>
                      <th>Signed up</th>
                    </tr>
                  </thead>
                  <tbody>
                    {downloads.recent.map((d: any) => (
                      <tr key={d.id}>
                        <td>{d.name}</td>
                        <td className="download-contact">
                          {d.phone ? <span>{d.phone} · unverified</span> : null}
                          {d.email ? (
                            <span>
                              {d.email} · {newsletterLabel(d.newsletter)}
                            </span>
                          ) : null}
                        </td>
                        <td>{d.book}</td>
                        <td>{new Date(d.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                    {!downloads.recent.length && (
                      <tr>
                        <td colSpan={4}>No download signups yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableRegion>
            </>
          ) : null}
          {view !== "newsletters" ? (
            <>
              <h3>Contests</h3>
              <p>
                Publish the page in Ghost, then use its exact slug below. Times
                use this computer’s local timezone. One entry per phone number
                per contest.
              </p>
              <Button
                variant="outline"
                disabled={busy || !data.configured}
                onClick={async () => {
                  const r = await action("ghost/contests");
                  if (r) setContests(r.contests);
                }}
              >
                Load contests
              </Button>
              {contests.map((c) => (
                <p key={c.slug}>
                  {c.title} ({c.slug}) — {c.enabled ? "Enabled" : "Disabled"}{" "}
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void editContest(c)}
                  >
                    Edit {c.slug}
                  </Button>
                </p>
              ))}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void editContest({})}
              >
                New contest
              </Button>
              {editing && (
                <Form
                  key={editing.slug || "new"}
                  onChange={() => setContestDirty(true)}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const d = {
                      slug: f.get("slug"),
                      title: f.get("title"),
                      rulesUrl: f.get("rulesUrl"),
                      startsAt: Date.parse(String(f.get("startsAt"))) / 1000,
                      endsAt: Date.parse(String(f.get("endsAt"))) / 1000,
                      enabled: f.get("enabled") === "on",
                      version: editing.version || 0,
                    };
                    const result = await action("ghost/contests", d);
                    if (result) {
                      setEditing(result);
                      setContestDirty(false);
                      setMessage(
                        "Contest saved. Add the HTML card to its Ghost page.",
                      );
                    }
                  }}
                >
                  <fieldset disabled={busy}>
                    <legend>Contest settings</legend>
                    <FormLabel>
                      Ghost page slug
                      <Input
                        name="slug"
                        required
                        pattern="[a-z0-9-]+"
                        hint="Use lowercase letters, numbers and hyphens only; for example, book-giveaway. This address cannot be changed after saving."
                        maxLength={63}
                        defaultValue={editing.slug}
                        readOnly={!!editing.slug}
                      />
                    </FormLabel>
                    <FormLabel>
                      Contest title
                      <Input
                        name="title"
                        required
                        maxLength={191}
                        defaultValue={editing.title}
                      />
                    </FormLabel>
                    <FormLabel>
                      Rules URL
                      <Input
                        name="rulesUrl"
                        type="url"
                        hint="Enter the full address of the contest rules, starting with https://."
                        required
                        defaultValue={editing.rulesUrl}
                      />
                    </FormLabel>
                    {["startsAt", "endsAt"].map((k, i) => (
                      <FormLabel key={k}>
                        {i ? "Closes" : "Opens"}
                        <Input
                          name={k}
                          type="datetime-local"
                          required
                          defaultValue={editing[k] ? localTime(editing[k]) : ""}
                        />
                      </FormLabel>
                    ))}
                    <FormLabel className="check">
                      <Input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={editing.enabled}
                      />
                      Enable contest entry
                    </FormLabel>
                    <Button variant="default" type="submit">
                      Save contest
                    </Button>
                  </fieldset>
                  {editing.slug && (
                    <>
                      <p>
                        <a
                          aria-disabled={busy}
                          onClick={(e) => {
                            e.preventDefault();
                            void download(
                              "ghost/entries.csv?contest=" +
                                encodeURIComponent(editing.slug),
                              brandFilename("contest-entries.csv"),
                            );
                          }}
                          href={
                            "/shop-api/ghost/entries.csv?contest=" +
                            encodeURIComponent(editing.slug)
                          }
                        >
                          Download contest entries CSV
                        </a>
                      </p>
                      {data?.widgetUrl && (
                        <>
                          <p>
                            Paste this into a Ghost HTML card. Use{" "}
                            <code>data-language="en"</code> for English.
                          </p>
                          <pre
                            style={{
                              whiteSpace: "pre-wrap",
                              overflowWrap: "anywhere",
                            }}
                          >{`<div data-${brand.site.namespace}-contest="${editing.slug}" data-language="km"></div>\n<script defer src="${data.widgetUrl}"></script>`}</pre>
                        </>
                      )}
                    </>
                  )}
                </Form>
              )}
              <h3>Recent contest entries</h3>
              <p>Export entries for a contest from its edit form.</p>
              <TableRegion label="Ghost contest entries">
                <table>
                  <thead>
                    <tr>
                      <th>Contest</th>
                      <th>Name</th>
                      <th>Phone</th>
                      <th>Entered</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.entries.map((e: any) => (
                      <tr key={e.id}>
                        <td>{e.contest}</td>
                        <td>{e.name}</td>
                        <td>{e.phone} (unverified)</td>
                        <td>{new Date(e.entered_at).toLocaleString()}</td>
                      </tr>
                    ))}
                    {!data.entries.length && (
                      <tr>
                        <td colSpan={4}>
                          No contest entries have been imported.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableRegion>
            </>
          ) : null}
          <details className="settings-details">
            <SettingsSummary>
              Sync activity &amp; troubleshooting
            </SettingsSummary>

            {data.jobs.map((j: any) => (
              <div key={j.id}>
                <p>
                  {j.kind}: {j.state} ({j.tries} attempts)
                  {j.error ? " — needs review" : ""}
                </p>
                {j.state === "failed" && (
                  <Form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      if (
                        await action("ghost/retry", {
                          id: j.id,
                          reason: f.get("reason"),
                        })
                      )
                        void read.revalidate();
                    }}
                  >
                    <fieldset disabled={busy}>
                      <FormLabel>
                        Reason for retry
                        <Input name="reason" required maxLength={1000} />
                      </FormLabel>
                      <Button variant="outline" type="submit">
                        Retry Ghost job
                      </Button>
                    </fieldset>
                  </Form>
                )}
              </div>
            ))}
            {!data.jobs.length && <p>No unfinished Ghost sync jobs.</p>}
          </details>
        </>
      ) : null}
    </section>
  );
}
function newsletterLabel(status: string) {
  return status === "subscribed"
    ? "subscribed"
    : status === "pending"
      ? "awaiting confirmation"
      : status === "unsubscribed"
        ? "unsubscribed"
        : "not subscribed";
}
function localTime(seconds: number) {
  const d = new Date(seconds * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
