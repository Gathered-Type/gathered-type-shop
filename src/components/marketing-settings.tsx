"use client";

import brand from "@/domain/brand.json";
import {
  marketingDescription,
  MarketingSettingsSkeleton,
} from "./settings-loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { TableRegion } from "./ui/table-region";
import { EmptyState } from "./ui/empty-state";
import type { SettingsState } from "./settings-workspace";
import "./marketing.css";
export default function MarketingSettings({
  onStateChange,
}: {
  onStateChange?: (state: SettingsState) => void;
}) {
  const confirm = useStaffConfirmation();
  const read = useStaffRead("marketing", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const data = read.data;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [draftReload, setDraftReload] = useState(0);
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  async function action(path: string, body: unknown) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api(path, body);
      // Read-only checks must not replace a settings draft with newer values.
      if (path.endsWith("/settings") || !dirty) void read.revalidate();
      return result;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  const subscribed =
    data?.counts
      .filter((c: any) => c.status === "subscribed")
      .reduce((s: number, c: any) => s + c.count, 0) || 0;
  const suppressed =
    data?.counts
      .filter((c: any) => c.suppression !== "none")
      .reduce((s: number, c: any) => s + c.count, 0) || 0;
  async function refresh() {
    if (
      dirty &&
      !(await confirm({
        title: "Reload saved Mautic settings?",
        description:
          "This replaces your unsaved changes with the last saved settings.",
        action: "Reload settings",
      }))
    )
      return;
    setError("");
    setDirty(false);
    setDraftReload((v) => v + 1);
    void read.reload();
  }
  return (
    <section className="marketing-settings" aria-busy={busy}>
      <div className="marketing-heading">
        <div>
          <h2>Mautic &amp; book news</h2>
          <p>{marketingDescription}</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={refresh}>
          Refresh marketing
        </Button>
      </div>
      {error && !read.error ? (
        <div role="alert">
          <p className="error">{error}</p>
          <Button variant="outline" disabled={busy} onClick={refresh}>
            Retry marketing status
          </Button>
        </div>
      ) : null}
      <StaffReadStatus
        {...read}
        retryLabel="Retry marketing status"
        reload={() => void refresh()}
        label="Loading marketing integration…"
        indicator={<MarketingSettingsSkeleton />}
      />
      {data ? (
        <>
          <dl className="marketing-summary">
            <div>
              <dt>Mautic integration</dt>
              <dd>{data.settings.enabled ? "Enabled" : "Disabled"}</dd>
            </div>
            <div>
              <dt>Book-news subscribers</dt>
              <dd>{subscribed}</dd>
            </div>
            <div>
              <dt>Delivery paused</dt>
              <dd>{suppressed}</dd>
            </div>
            <div>
              <dt>Server connection</dt>
              <dd>{data.configured ? "Configured" : "Needs setup"}</dd>
            </div>
          </dl>
          <p>
            {data.webhookConfigured
              ? "Unsubscribe verification is configured."
              : "Unsubscribe verification needs server setup."}{" "}
            Customer enrollment follows the owner’s instruction. Existing
            opt-outs and delivery blocks are preserved.
          </p>
          <div className="marketing-actions">
            <Button
              variant="outline"
              disabled={busy || !data.configured}
              onClick={async () => {
                const r = await action("marketing/check", {});
                if (r)
                  setMessage(
                    r.missingFields.length || r.missingSegments.length
                      ? "Connection works. Complete the shop fields and audiences before enabling sync."
                      : "Mautic connection, shop fields and audiences are ready.",
                  );
              }}
            >
              Check Mautic connection
            </Button>
          </div>
          <Form
            key={`${data.settings.version}:${draftReload}`}
            onChange={() => setDirty(true)}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await action("marketing/settings", {
                  enabled: f.get("enabled") === "on",
                  version: data.settings.version,
                  reason: f.get("reason"),
                })
              ) {
                setMessage("Marketing sync settings saved.");
                setDirty(false);
              }
            }}
          >
            <fieldset disabled={busy}>
              <legend>Optional integration</legend>
              <FormLabel className="check">
                <Input
                  type="checkbox"
                  name="enabled"
                  defaultChecked={data.settings.enabled}
                />
                Enable Mautic integration
              </FormLabel>
              <p>
                Disabling stops automatic Mautic synchronization and retains
                queued changes. A request already in progress may finish. Local
                email confirmation, preferences and direct order mail continue.
                Manage campaign sending in Mautic. Customer enrollment follows
                the owner's instruction; recorded opt-outs are preserved.
              </p>
              <FormLabel>
                Reason for this change
                <Input name="reason" required maxLength={1000} />
              </FormLabel>
              <Button
                pending={busy}
                pendingLabel="Saving…"
                variant="outline"
                type="submit"
              >
                Save marketing settings
              </Button>
            </fieldset>
          </Form>
          <h3>Integration queue</h3>
          <p>
            Latest 30 unfinished jobs. Changes retry automatically; failed jobs
            need review.
          </p>
          <TableRegion label="Marketing jobs">
            <table>
              <thead>
                <tr>
                  <th>Queued</th>
                  <th>Kind</th>
                  <th>State</th>
                  <th>Attempts</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.length ? (
                  data.jobs.map((j: any) => (
                    <tr key={j.id}>
                      <td>
                        {new Date(j.created_at).toLocaleString("en-GB", {
                          timeZone: brand.operations.timeZone,
                        })}
                      </td>
                      <td>
                        {j.kind === "sync"
                          ? "Contact sync"
                          : "Email confirmation"}
                      </td>
                      <td>{j.state}</td>
                      <td>{j.tries}</td>
                      <td>
                        {j.error ? <p>{j.error.replaceAll("_", " ")}</p> : null}
                        {j.state === "failed" ? (
                          <Form
                            className="marketing-retry"
                            onSubmit={async (e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              if (
                                await action("marketing/retry", {
                                  id: j.id,
                                  reason: f.get("reason"),
                                })
                              )
                                setMessage(
                                  "Marketing job queued for another attempt.",
                                );
                            }}
                          >
                            <FormLabel>
                              Reason for retry
                              <Input
                                name="reason"
                                required
                                maxLength={1000}
                                disabled={busy}
                              />
                            </FormLabel>
                            <Button
                              type="submit"
                              variant="outline"
                              disabled={busy}
                            >
                              Retry job
                            </Button>
                          </Form>
                        ) : null}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState
                        title="No unfinished marketing jobs"
                        description="New subscription and customer updates appear here while they are waiting to sync."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableRegion>
        </>
      ) : null}
      <StatusMessage>{message}</StatusMessage>
    </section>
  );
}
