"use client";
import brand from "@/domain/brand.json";
import {
  StaffSort,
  StaffSortHeaderSkeleton,
  useStaffSortHeaders,
} from "./staff-sort";
import { customerSortFields } from "@/domain/list-sorting";
import { SkeletonText } from "./ui/loading";
import { useStaffConfirmation } from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { OrderQueueCard, OrderQueueSkeleton } from "./order-queue";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { searchDebounce, StaffReadStatus, useStaffRead } from "./staff-read";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Plus,
  Save,
  Search,
  UserRound,
} from "lucide-react";
import { TableRegion } from "./ui/table-region";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/input-group";
import { Textarea } from "./ui/textarea";
import { SelectField } from "./ui/select-field";
import { api } from "./shop";
import { formatMoney } from "@/domain/money";
import {
  customerProfileSchema,
  type CustomerProfile,
  type CustomerProfileData,
} from "@/domain/customers";
import type { Order } from "@/domain/types";
const fields = [
  ["name", "Customer name"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["organization", "Church / organization"],
  ["city", "City / province"],
  ["address", "Address"],
] as const;
const customerColumns = [
  "Customer",
  "Contact",
  "Orders",
  "Paid after refunds",
  "Action",
];

function CustomerTableHead({
  loading = false,
  header,
}: {
  loading?: boolean;
  header?: ReturnType<typeof useStaffSortHeaders>;
}) {
  return (
    <>
      <colgroup>
        {customerColumns.map((column) => (
          <col key={column} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {customerColumns.map((column) => {
            const key = (
              {
                Customer: "name",
                Contact: "contact",
                Orders: "orders",
                "Paid after refunds": "paid",
              } as Record<string, string>
            )[column];
            if (key && header) return header(key, column);
            if (key && loading)
              return <StaffSortHeaderSkeleton key={column} label={column} />;
            return (
              <th key={column}>
                {loading ? <SkeletonText>{column}</SkeletonText> : column}
              </th>
            );
          })}
        </tr>
      </thead>
    </>
  );
}

function CustomerTableSkeleton() {
  return (
    <TableRegion label="Customers">
      <table className="customer-table">
        <CustomerTableHead loading />
        <tbody>
          {Array.from({ length: 12 }, (_, row) => (
            <tr key={row}>
              <td>
                <Button variant="link" size="inline" className="customer-name">
                  <SkeletonText>Shop customer</SkeletonText>
                </Button>
              </td>
              <td>
                <SkeletonText>{brand.site.copy.examplePhone}</SkeletonText>
              </td>
              <td>
                <SkeletonText>2</SkeletonText>
              </td>
              <td>
                <SkeletonText>$20.00</SkeletonText>
              </td>
              <td>
                <Button variant="link" size="inline">
                  <SkeletonText>View profile</SkeletonText>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableRegion>
  );
}

export function CustomerDirectory({
  manager,
  onOpenOrder,
  onDirtyChange,
  refreshToken,
}: {
  manager: boolean;
  onOpenOrder: (order: Order) => void;
  onDirtyChange: (dirty: boolean) => void;
  refreshToken: unknown;
}) {
  const confirm = useStaffConfirmation();
  const [query, setQuery] = useState(""),
    [archived, setArchived] = useState(false),
    [offset, setOffset] = useState(0);
  const [sort, setSort] = useState("activity:desc");
  function changeSort(value: string) {
    setSort(value);
    setOffset(0);
  }
  const header = useStaffSortHeaders(sort, changeSort);
  const [error, setError] = useState("");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [selected, setSelected] = useState<CustomerProfile | null>(null),
    [form, setForm] = useState<CustomerProfileData | null>(null),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]),
    [hasMore, setHasMore] = useState(false),
    [historyBusy, setHistoryBusy] = useState(false),
    [notice, setNotice] = useState("");
  const profileRequest = useRef(0);
  const [historyError, setHistoryError] = useState("");
  const results = useStaffRead<{ customers: CustomerProfile[]; total: number }>(
    `q=${encodeURIComponent(query)}&offset=${offset}&archived=${archived}&sort=${encodeURIComponent(sort)}`,
    (key, signal) => api(`customers?${key}`, undefined, { signal }),
    { debounce: searchDebounce, background: refreshToken },
  );
  const rows = results.data?.customers ?? [];
  const total = results.data?.total ?? 0;
  type ProfileAnswer = {
    customer: CustomerProfile;
    orders: Order[];
    hasMore: boolean;
  };
  const [confirmedProfile, setConfirmedProfile] = useState<
    { key: string; data: ProfileAnswer } | undefined
  >();
  const appended = useRef(false);
  const profile = useStaffRead<ProfileAnswer>(
    profileId,
    (id, signal) => api(`customers/${id}`, undefined, { signal }),
    { background: refreshToken, seed: confirmedProfile },
  );
  useLayoutEffect(() => {
    if (!profile.data) {
      appended.current = false;
      return;
    }
    const { customer, orders, hasMore } = profile.data;
    profileRequest.current++;
    setHistoryBusy(false);
    setHistoryError("");
    if (!dirty || selected?.id !== customer.id) {
      setSelected(customer);
      setForm(customer.data);
    }
    const keepOlder = appended.current && hasMore;
    const recentIds = new Set(orders.map((order) => order.id));
    setOrders((previous) =>
      keepOlder
        ? [...orders, ...previous.filter((order) => !recentIds.has(order.id))]
        : orders,
    );
    if (!keepOlder) setHasMore(hasMore);
  }, [profile.data]);
  useEffect(() => {
    onDirtyChange(dirty);
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    if (dirty) window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(
    () => () => {
      profileRequest.current++;
    },
    [],
  );
  function open(id: string) {
    profileRequest.current++;
    setHistoryBusy(false);
    setError("");
    setDirty(false);
    setConfirmedProfile(undefined);
    setProfileId(id);
  }
  async function back() {
    if (
      dirty &&
      !(await confirm({
        title: "Discard unsaved customer details?",
        description:
          "Your edits will be lost when you return to the customer list.",
        action: "Discard and return",
        destructive: true,
      }))
    )
      return;
    profileRequest.current++;
    setHistoryBusy(false);
    setConfirmedProfile(undefined);
    setProfileId(null);
    setSelected(null);
    setForm(null);
    setDirty(false);
    setError("");
  }
  async function save(nextArchived = selected?.archived || false) {
    if (!selected || !form) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { customer }: { customer: CustomerProfile } = await api(
        "customers",
        {
          id: selected.id,
          version: selected.version,
          data: form,
          archived: nextArchived,
        },
      );
      setDirty(false);
      void results.revalidate();
      setNotice(
        nextArchived
          ? "Customer archived."
          : selected.archived
            ? "Customer restored."
            : "Customer saved.",
      );
      setSelected(customer);
      setForm(customer.data);
      if (profileId) void profile.revalidate();
      else {
        setConfirmedProfile({
          key: customer.id,
          data: { customer, orders: [], hasMore: false },
        });
        setProfileId(customer.id);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function more() {
    if (!selected || historyBusy) return;
    const generation = profileRequest.current;
    const id = selected.id;
    setHistoryError("");
    setHistoryBusy(true);
    try {
      const d = await api(`customers/${id}?offset=${orders.length}`);
      if (generation !== profileRequest.current) return;
      appended.current = true;
      setOrders((old) => [...old, ...d.orders]);
      setHasMore(d.hasMore);
    } catch (e) {
      if (generation === profileRequest.current)
        setHistoryError((e as Error).message);
    } finally {
      if (generation === profileRequest.current) setHistoryBusy(false);
    }
  }
  return (
    <section
      className="customer-directory"
      aria-label="Customer directory"
      aria-busy={busy}
    >
      <StatusMessage>{notice}</StatusMessage>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {profileId && !profile.data ? (
        <>
          <div className="customer-heading">
            <Button variant="link" type="button" onClick={back}>
              <ArrowLeft size={17} />
              Back to customers
            </Button>
            <span>Customer profile</span>
          </div>
          <StaffReadStatus
            {...profile}
            label="Loading customer profile…"
            indicator={
              <div className="customer-profile-grid">
                <div className="staff-card">
                  <h2>
                    <SkeletonText>Customer name</SkeletonText>
                  </h2>
                  {fields.map(([name, label]) => (
                    <p key={name}>
                      <SkeletonText>{`${label} —————————`}</SkeletonText>
                    </p>
                  ))}
                </div>
                <OrderQueueSkeleton stacked />
              </div>
            }
          />
        </>
      ) : selected && form ? (
        <>
          <div className="customer-heading">
            <Button variant="link" type="button" onClick={back} disabled={busy}>
              <ArrowLeft size={17} />
              Back to customers
            </Button>
            <span>
              {selected.archived
                ? "Archived customer"
                : selected.version === 0
                  ? "New customer"
                  : "Customer profile"}
            </span>
          </div>
          <StaffReadStatus
            {...profile}
            label="Loading customer profile…"
            indicator={null}
          />
          <div className="customer-profile-grid">
            <Form
              className="staff-card"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <h2>
                {selected.version === 0 ? "Add a customer" : selected.data.name}
              </h2>
              <p>
                Contact details for future use. Past orders keep their original
                details.
              </p>
              <fieldset disabled={!manager || busy} className="customer-fields">
                <div className="book-field-pair">
                  {fields.map(([name, label]) => (
                    <FormLabel key={name}>
                      {label}
                      {name === "address" ? (
                        <Textarea
                          name={name}
                          value={form[name]}
                          maxLength={2000}
                          onChange={(e) => {
                            setForm({ ...form, [name]: e.target.value });
                            setDirty(true);
                          }}
                        />
                      ) : (
                        <Input
                          name={name}
                          required={name === "name"}
                          type={
                            name === "email"
                              ? "email"
                              : name === "phone"
                                ? "tel"
                                : "text"
                          }
                          maxLength={
                            name === "name" ? 200 : name === "phone" ? 50 : 300
                          }
                          value={form[name]}
                          onChange={(e) => {
                            setForm({ ...form, [name]: e.target.value });
                            setDirty(true);
                          }}
                        />
                      )}
                    </FormLabel>
                  ))}
                </div>
                <FormLabel>
                  Preferred language
                  <SelectField
                    aria-label="Preferred language"
                    value={form.locale}
                    onValueChange={(locale) => {
                      setForm({ ...form, locale: locale as "en" | "km" });
                      setDirty(true);
                    }}
                  >
                    <option value="km">Khmer</option>
                    <option value="en">English</option>
                  </SelectField>
                </FormLabel>
                <FormLabel>
                  Staff notes
                  <Textarea
                    value={form.staffNotes}
                    maxLength={3000}
                    onChange={(e) => {
                      setForm({ ...form, staffNotes: e.target.value });
                      setDirty(true);
                    }}
                  />
                  <small>
                    Internal notes are never included in customer emails or POS
                    lookup.
                  </small>
                </FormLabel>
              </fieldset>
              {manager ? (
                <div className="customer-form-actions">
                  <Button
                    pending={busy}
                    pendingLabel="Saving…"
                    variant="default"
                    type="submit"
                    disabled={busy}
                  >
                    <Save size={17} />
                    Save customer
                  </Button>
                  {selected.version > 0 ? (
                    <Button
                      variant="outline"
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const action = selected.archived
                          ? "Restore customer"
                          : "Archive customer";
                        if (
                          await confirm({
                            title: `${action}?`,
                            action,
                            description: selected.archived
                              ? "This customer will appear in the active directory again."
                              : "This customer will move out of the active directory. Their order history will be kept.",
                            destructive: !selected.archived,
                          })
                        )
                          void save(!selected.archived);
                      }}
                    >
                      {selected.archived
                        ? "Restore customer"
                        : "Archive customer"}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p>Contact a manager to edit this profile.</p>
              )}
            </Form>
            <section className="customer-history">
              <div className="staff-card">
                <h2>Order history</h2>
                <p>
                  <strong>{selected.orderCount || 0}</strong> orders ·{" "}
                  <strong>{formatMoney(selected.paidTotal || 0)}</strong> paid
                  after refunds
                </p>
                <p className="muted">
                  Both shops and the POS. Editing a contact does not change a
                  receipt.
                </p>
              </div>
              {!orders.length ? (
                <div className="customer-empty">
                  <UserRound size={28} />
                  <p>No linked orders yet.</p>
                </div>
              ) : (
                <div className="customer-order-list">
                  {orders.map((o) => (
                    <div className="customer-order-entry" key={o.id}>
                      <OrderQueueCard
                        order={o}
                        stacked
                        disabled={busy}
                        onView={onOpenOrder}
                      />
                    </div>
                  ))}
                  <StaffReadStatus
                    loading={historyBusy}
                    error={historyError}
                    reload={more}
                    label="Loading older orders…"
                    indicator={<OrderQueueSkeleton stacked />}
                  />
                  {hasMore ? (
                    <Button
                      variant="outline"
                      onClick={more}
                      pending={historyBusy}
                      pendingLabel="Loading older orders…"
                    >
                      Load older orders
                    </Button>
                  ) : null}
                </div>
              )}
            </section>
          </div>
        </>
      ) : (
        <>
          <div className="customer-toolbar">
            <InputGroup className="customer-search">
              <InputGroupAddon aria-hidden="true">
                <Search size={18} />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search customers"
                placeholder="Name, phone, email or organization"
                value={query}
                maxLength={200}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOffset(0);
                }}
              />
            </InputGroup>
            <SelectField
              aria-label="Customer status"
              value={archived ? "archived" : "active"}
              onValueChange={(value) => {
                setArchived(value === "archived");
                setOffset(0);
              }}
            >
              <option value="active">Active customers</option>
              <option value="archived">Archived customers</option>
            </SelectField>
            <StaffSort
              label="customers"
              fields={customerSortFields}
              value={sort}
              onChange={(value) => {
                setSort(value);
                setOffset(0);
              }}
            />
            {manager ? (
              <Button
                variant="default"
                disabled={busy}
                onClick={() => {
                  profileRequest.current++;
                  setHistoryBusy(false);
                  setHasMore(false);
                  const data = {
                    ...customerProfileSchema.parse({
                      name: "New customer",
                      locale: "km",
                    }),
                    name: "",
                  };
                  setSelected({
                    id: crypto.randomUUID(),
                    data,
                    version: 0,
                    archived: false,
                    created_at: "",
                    updated_at: "",
                  });
                  setForm(data);
                  setDirty(false);
                  setOrders([]);
                  setError("");
                  setNotice("");
                }}
              >
                <Plus size={18} />
                Add customer
              </Button>
            ) : null}
          </div>
          <div className="customer-results-count">
            {results.data ? (
              <p className="muted" role="status">
                {`${total} ${archived ? "archived" : "active"} customers`}
              </p>
            ) : null}
          </div>
          <StaffReadStatus
            {...results}
            label="Loading customers…"
            indicator={<CustomerTableSkeleton />}
          />
          {results.data && !rows.length ? (
            <div className="customer-empty">
              <UserRound size={30} />
              <h2>{query ? "No matching customers" : "No customers yet"}</h2>
              <p>
                {query
                  ? "Try a name, phone number, email or organization."
                  : "Customers with contact details are saved when orders are placed. You can also add a customer."}
              </p>
            </div>
          ) : results.data ? (
            <TableRegion label="Customers">
              <table className="customer-table">
                <CustomerTableHead header={header} />
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Button
                          type="button"
                          variant="link"
                          size="inline"
                          className="customer-name"
                          disabled={busy}
                          onClick={() => open(c.id)}
                        >
                          {c.data.name}
                        </Button>
                        <small>{c.data.organization}</small>
                      </td>
                      <td>
                        {c.data.phone || "—"}
                        <small>{c.data.email}</small>
                      </td>
                      <td>{c.orderCount}</td>
                      <td>{formatMoney(c.paidTotal || 0)}</td>
                      <td>
                        <Button
                          variant="link"
                          size="inline"
                          onClick={() => open(c.id)}
                          disabled={busy}
                        >
                          View profile
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          ) : null}
          {results.data ? (
            <div className="customer-pagination">
              <Button
                variant="outline"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 30))}
              >
                <ChevronLeft size={17} />
                Previous
              </Button>
              <span>
                {total
                  ? `${offset + 1}–${Math.min(offset + 30, total)} of ${total}`
                  : "0 customers"}
              </span>
              <Button
                variant="outline"
                disabled={offset + 30 >= total}
                onClick={() => setOffset(offset + 30)}
              >
                Next
                <ChevronRight size={17} />
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
