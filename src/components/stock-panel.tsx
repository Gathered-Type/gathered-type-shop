"use client";
import { SkeletonDataTable } from "./ui/loading";
import { StaffReadStatus, useStaffRead } from "./staff-read";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useState } from "react";
import { resellerHoldings } from "@/lib/resellers-client";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SelectField } from "./ui/select-field";
import { TableRegion } from "./ui/table-region";
import type { Product } from "@/domain/types";
import { titleOf } from "@/domain/types";

const movementColumns = [
  ["When", "11/19/2026, 12:00:00 PM"],
  ["Quantity", "+10"],
  ["Reason", "Books received"],
  ["Actor / operation", "Staff member", "00000000-0000-0000-0000-000000000000"],
] as const;

export function StockPanel({
  product,
  stock,
  editable,
  busy,
  onSave,
}: {
  product: Product;
  stock: { on_hand: number; reserved: number; version: number };
  editable: boolean;
  busy: boolean;
  onSave: (data: unknown) => Promise<boolean>;
}) {
  // Keep the count's starting version even if another workspace refresh completes.
  const [baseline] = useState(stock);
  const [atResellers, setAtResellers] = useState<number>();
  type MovementPage = { movements: any[]; next: string | null };
  const history = useStaffRead<MovementPage>(
    `productId=${encodeURIComponent(product.id)}`,
    (key, signal) => api(`stock-movements?${key}`, undefined, { signal }),
  );
  const [older, setOlder] = useState<{
    cursor: string;
    base: MovementPage;
  } | null>(null);
  const append = useStaffRead<MovementPage>(
    older?.base === history.data && older
      ? `productId=${encodeURIComponent(product.id)}&before=${encodeURIComponent(older.cursor)}`
      : null,
    (key, signal) => api(`stock-movements?${key}`, undefined, { signal }),
    { observeManual: false },
  );
  useEffect(() => {
    if (!append.data || !older || older.base !== history.data) return;
    const page = append.data;
    history.update((base) => ({
      movements: [...base.movements, ...page.movements],
      next: page.next,
    }));
    setOlder(null);
  }, [append.data, history.data, history.update, older]);
  const rows = history.data?.movements ?? [];
  const next = history.data?.next;
  const [mode, setMode] = useState("receive");
  const [quantity, setQuantity] = useState("");
  const tracked =
    !product.ebookOnly && product.managed && !product.components.length;
  useEffect(() => {
    const controller = new AbortController();
    void resellerHoldings(product.id, controller.signal).then(
      ({ products }) => setAtResellers(products[0]?.held),
      () => {},
    );
    return () => controller.abort();
  }, [product.id]);
  const adjustment =
    mode === "count" ? Number(quantity) - baseline.on_hand : Number(quantity);
  return (
    <>
      <p>
        <strong>{titleOf(product, "en")}</strong> · {product.sku}
      </p>
      {tracked ? (
        <p>
          On hand: {baseline.on_hand} · Reserved: {baseline.reserved} ·
          Available: {product.available ?? baseline.on_hand - baseline.reserved}
          {atResellers !== undefined ? ` · ${atResellers} at resellers` : null}
        </p>
      ) : null}
      {!tracked ? (
        <p>
          {product.ebookOnly
            ? "eBook only. Downloads do not use physical stock."
            : product.components.length
              ? "Bundle availability comes from its component books. Receive and count those books individually."
              : "This book has no tracked stock balance. Its past stock changes appear below."}
        </p>
      ) : null}
      {!tracked && product.components.length && atResellers !== undefined ? (
        <p>{atResellers} at resellers</p>
      ) : null}
      {editable && tracked ? (
        <Form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            await onSave({
              productId: product.id,
              quantity: adjustment,
              key: crypto.randomUUID(),
              reason: f.get("reason"),
              expectedVersion: baseline.version,
            });
          }}
        >
          <fieldset disabled={busy}>
            <FormLabel>
              Operation
              <SelectField
                aria-label="Operation"
                name="mode"
                value={mode}
                onValueChange={setMode}
              >
                <option value="receive">Add or remove copies</option>
                <option value="count">Record a physical count</option>
              </SelectField>
            </FormLabel>
            <FormLabel>
              Quantity
              <Input
                name="quantity"
                type="number"
                min={mode === "count" ? 0 : -100000}
                max="100000"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
                hint={
                  mode === "count"
                    ? "Enter the total copies physically counted, including copies reserved for orders. Use a whole number, 0 or more."
                    : "Enter a whole number of copies to add. Use a negative number to remove copies."
                }
              />
            </FormLabel>
            {quantity !== "" ? (
              <p role="status">
                Movement: {adjustment > 0 ? "+" : ""}
                {adjustment} · Resulting on hand:{" "}
                {baseline.on_hand + adjustment}
              </p>
            ) : null}
            <FormLabel>
              Reason / delivery reference
              <Input
                name="reason"
                required
                maxLength={1000}
                hint="For example, a supplier delivery reference or the reason for correcting the count."
              />
            </FormLabel>
            <p className="muted">
              If stock changes while you count, close this view and review the
              latest balance before trying again.
            </p>
            <Button type="submit" disabled={busy}>
              Save stock update
            </Button>
          </fieldset>
        </Form>
      ) : null}
      <h3>Stock movement history</h3>
      <p className="muted">
        Receiving, sales and explicit returns share this ledger. Imported
        opening balances may predate the ledger.
      </p>
      <StaffReadStatus
        {...history}
        retryLabel="Retry history"
        label="Loading movements…"
        indicator={
          <SkeletonDataTable
            label="Stock movements"
            columns={movementColumns}
          />
        }
      />
      {rows.length ? (
        <TableRegion label="Stock movements">
          <table>
            <thead>
              <tr>
                {movementColumns.map(([column]) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.created_at).toLocaleString()}</td>
                  <td>
                    {r.quantity > 0 ? "+" : ""}
                    {r.quantity}
                  </td>
                  <td>{r.reason}</td>
                  <td>
                    {r.actor}
                    <small>{r.operation_id}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      ) : history.data ? (
        <p>No stock movements recorded yet.</p>
      ) : null}
      <StaffReadStatus
        {...append}
        label="Loading older movements…"
        indicator={
          <SkeletonDataTable
            label="Older stock movements"
            columns={movementColumns}
          />
        }
      />
      {next && history.data ? (
        <Button
          variant="outline"
          pending={append.loading}
          pendingLabel="Loading older movements…"
          onClick={() => {
            if (append.error) void append.reload();
            else setOlder({ cursor: next, base: history.data! });
          }}
        >
          Load older movements
        </Button>
      ) : null}
    </>
  );
}
