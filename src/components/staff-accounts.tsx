"use client";
import { useStaffListSort } from "./staff-sort";
import { sortDate } from "@/domain/list-sorting";
import { SkeletonText } from "./ui/loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { api } from "./shop";
type StaffUser = {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  name: string;
  email: string;
  role: string;
  disabled: boolean;
};
export const STAFF_ROLES = [
  ["admin", "Admin", "Everything, including staff accounts."],
  ["manager", "Manager", "Everything except staff accounts."],
  [
    "cashier",
    "Cashier",
    "Sells at the POS; collects payment and prepares current orders there; sees the catalog and stock.",
  ],
  [
    "fulfillment",
    "Fulfillment",
    "Prepares and sends orders; sees customers, the catalog and stock.",
  ],
  ["reader", "Reader", "Can look at orders, the catalog and stock."],
] as const;
type Invite = { sent: boolean; link?: string; email: string };
function InviteResult({ invite }: { invite: Invite }) {
  if (invite.sent)
    return (
      <StatusMessage>
        Invite sent to {invite.email}. The link works for 7 days.
      </StatusMessage>
    );
  return (
    <div role="alert" className="staff-invite">
      <p>
        The invite email to {invite.email} could not be sent. Send this link
        yourself; it works for 7 days and lets them choose a password.
      </p>
      <Input readOnly value={invite.link} onFocus={(e) => e.target.select()} />
      <Button
        type="button"
        variant="secondary"
        className="secondary"
        onClick={() => navigator.clipboard?.writeText(invite.link || "")}
      >
        Copy link
      </Button>
    </div>
  );
}
export function StaffAccounts({ me }: { me: string }) {
  const read = useStaffRead<StaffUser[]>("staff-accounts", (key, signal) =>
    api(key, undefined, { signal }),
  );
  const staff = read.data;
  const sorting = useStaffListSort<StaffUser>(
    "staff",
    staff || [],
    [
      { key: "name", label: "Name", value: (u) => u.name },
      { key: "email", label: "Email", value: (u) => u.email },
      { key: "role", label: "Role", value: (u) => u.role },
      {
        key: "created",
        label: "Date added",
        type: "date",
        value: (u) => sortDate(u.createdAt),
      },
    ],
    "name:asc",
  );
  const confirm = useStaffConfirmation();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [notice, setNotice] = useState("");
  async function act(data: Record<string, unknown>, email?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await api("staff-accounts", data);
      if (email && "sent" in r) setInvite({ ...r, email });
      if (data.action === "update") {
        setNotice(
          data.disabled === true
            ? "Staff account disabled."
            : data.disabled === false
              ? "Staff account enabled."
              : "Staff account saved.",
        );
      }
      await read.revalidate();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="staff-accounts">
      {notice ? <StatusMessage>{notice}</StatusMessage> : null}
      <Form
        className="staff-card staff-add"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          setInvite(null);
          const email = String(f.get("email"));
          if (
            await act(
              {
                action: "create",
                name: f.get("name"),
                email,
                role: f.get("role"),
              },
              email,
            )
          )
            form.reset();
        }}
      >
        <h2>Add a staff member</h2>
        <p>
          They get an email to choose their own password, then sign in at the
          staff page with their email address.
        </p>
        <div className="staff-add-fields">
          <FormLabel>
            Name
            <Input name="name" required maxLength={100} disabled={busy} />
          </FormLabel>
          <FormLabel>
            Email
            <Input
              name="email"
              type="email"
              required
              maxLength={200}
              disabled={busy}
            />
          </FormLabel>
          <FormLabel>
            Role
            <select
              name="role"
              aria-label="Role"
              defaultValue="cashier"
              disabled={busy}
              className="staff-select"
            >
              {STAFF_ROLES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormLabel>
        </div>
        <dl className="staff-role-help">
          {STAFF_ROLES.map(([value, label, help]) => (
            <div key={value}>
              <dt>{label}</dt>
              <dd>{help}</dd>
            </div>
          ))}
        </dl>
        <Button variant="default" className="button" disabled={busy}>
          {busy ? "Adding…" : "Add and send invite"}
        </Button>
      </Form>
      {invite ? <InviteResult invite={invite} /> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <h2>Staff accounts</h2>
      <StaffReadStatus
        {...read}
        label="Loading staff…"
        indicator={
          <ul className="staff-list">
            {["Administrator", "Staff member"].map((name) => (
              <li key={name}>
                <div>
                  <strong>
                    <SkeletonText>{name}</SkeletonText>
                  </strong>
                  <span>
                    <SkeletonText>staff@example.test</SkeletonText>
                  </span>
                </div>
                <select className="staff-select" disabled aria-hidden="true">
                  <option>Manager</option>
                </select>
                <span className="staff-status">
                  <SkeletonText>Active</SkeletonText>
                </span>
                <div className="staff-actions">
                  {name === "Staff member" ? (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        className="secondary"
                      >
                        <SkeletonText>Send invite again</SkeletonText>
                      </Button>
                      <Button type="button" variant="outline">
                        <SkeletonText>Disable</SkeletonText>
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        }
      />
      {sorting.control}
      {staff ? (
        <ul className="staff-list">
          {sorting.rows.map((u) => {
            const self = u.id === me;
            return (
              <li key={u.id} className={u.disabled ? "is-disabled" : ""}>
                <div>
                  <strong>
                    {u.name}
                    {self ? " (you)" : ""}
                  </strong>
                  <span>{u.email}</span>
                </div>
                <FormLabel>
                  <span className="sr-only">Role for {u.name}</span>
                  <select
                    className="staff-select"
                    value={u.role}
                    disabled={busy || self}
                    onChange={(e) =>
                      void act({
                        action: "update",
                        id: u.id,
                        role: e.target.value,
                      })
                    }
                  >
                    {STAFF_ROLES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </FormLabel>
                <span className="staff-status">
                  {u.disabled ? "Disabled" : "Active"}
                </span>
                <div className="staff-actions">
                  {!self && !u.disabled ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        setInvite(null);
                        void act({ action: "invite", id: u.id }, u.email);
                      }}
                    >
                      Send invite again
                    </Button>
                  ) : null}
                  {!self ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          u.disabled ||
                          (await confirm({
                            title: "Disable staff account?",
                            description: `${u.name} will lose access to Staff and the till.`,
                            action: "Disable account",
                            destructive: true,
                          }))
                        )
                          void act({
                            action: "update",
                            id: u.id,
                            disabled: !u.disabled,
                          });
                      }}
                    >
                      {u.disabled ? "Enable" : "Disable"}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
