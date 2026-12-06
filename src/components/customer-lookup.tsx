import { LoadingWait } from "./ui/loading";
import { api } from "../lib/shop-api";
import { UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from "./ui/combobox";
import type { CustomerContact } from "../domain/customers";

export function CustomerLookup({
  online,
  disabled,
  value: query,
  onChange,
  onChoose,
}: {
  online: boolean;
  disabled: boolean;
  value: string;
  onChange: (name: string) => Promise<void>;
  onChoose: (customer: CustomerContact) => Promise<void>;
}) {
  const id = useId();
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<CustomerContact[]>([]),
    [loading, setLoading] = useState(false),
    [choosing, setChoosing] = useState(false),
    [open, setOpen] = useState(false),
    [error, setError] = useState(""),
    [chooseError, setChooseError] = useState("");
  const request = useRef(0);
  const blocked = disabled || choosing;
  const canSearch = online && !blocked;
  useEffect(() => {
    if (!canSearch) setOpen(false);
  }, [canSearch]);
  useEffect(() => {
    if (!input) return;
    const observer = new ResizeObserver(() => {
      const bounds = input.getBoundingClientRect();
      if (!bounds.width || !bounds.height) setOpen(false);
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [input]);
  useEffect(() => {
    const n = ++request.current;
    setRows([]);
    setError("");
    setLoading(false);
    if (!open || !canSearch || query.trim().length < 2) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api("customers/lookup?q=" + encodeURIComponent(query), undefined, {
        signal: controller.signal,
      })
        .then((d) => {
          if (request.current === n) setRows(d.customers);
        })
        .catch((e) => {
          if (request.current === n && !controller.signal.aborted)
            setError(e.message);
        })
        .finally(() => {
          if (request.current === n) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
      request.current++;
    };
  }, [query, canSearch, open]);

  const status =
    query.trim().length < 2
      ? "Type at least 2 characters to find a customer."
      : loading
        ? "Searching customers…"
        : error
          ? "Suggestions unavailable. You can keep this name."
          : !rows.length
            ? "No matching customer. Keep this name for the sale."
            : "";

  return (
    <div className="customer-lookup">
      <label htmlFor={id}>Name</label>
      <Combobox<CustomerContact>
        items={rows}
        inputValue={query}
        open={open && canSearch}
        disabled={blocked}
        itemToStringLabel={(customer) => customer.name}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onOpenChange={(next) => setOpen(next && canSearch)}
        onInputValueChange={(value) => {
          // This is also the sale's free-form name. Dismissing suggestions
          // must never replace or clear what the cashier typed.
          if (blocked) return;
          setRows([]);
          setError("");
          setChooseError("");
          void onChange(value);
        }}
        onValueChange={async (customer) => {
          if (!customer || blocked) return;
          setChooseError("");
          setChoosing(true);
          try {
            await onChoose(customer);
            setRows([]);
            setOpen(false);
          } catch (e) {
            setChooseError((e as Error).message);
          } finally {
            setChoosing(false);
          }
        }}
      >
        <ComboboxInput
          inputRef={setInput}
          id={id}
          aria-describedby={`${id}-help`}
          aria-busy={loading || choosing}
          onFocus={() => canSearch && setOpen(true)}
          disabled={blocked}
          suggestionsDisabled={!online}
          placeholder="Customer name"
          maxLength={200}
          autoComplete="off"
        />
        {/* Keep the part registered so externally opening it wires Escape dismissal. */}
        <ComboboxContent className="customer-lookup-popup">
          {status ? (
            <ComboboxStatus className="customer-lookup-status">
              {loading ? (
                <LoadingWait label={status} announce={false} />
              ) : (
                status
              )}
            </ComboboxStatus>
          ) : null}
          <ComboboxList className="customer-lookup-results">
            {(customer: CustomerContact) => (
              <ComboboxItem key={customer.id} value={customer}>
                <UserRound
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground"
                />
                <span className="min-w-0">
                  <strong>{customer.name}</strong>
                  <small>
                    {[customer.phone, customer.email, customer.organization]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <p id={`${id}-help`} className="customer-lookup-hint">
        {online
          ? "Choose an existing customer, or keep the name for this sale."
          : "Enter the name for this sale. Reconnect to see existing customers."}
      </p>
      {choosing ? <LoadingWait label="Filling customer details…" /> : null}
      {error || chooseError ? (
        <p role="alert">
          {chooseError || error}. You can keep typing the name.
        </p>
      ) : null}
    </div>
  );
}
