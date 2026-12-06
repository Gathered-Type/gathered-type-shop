"use client";
import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "./button";
import { Input } from "./input";
export function QuantityStepper({
  value,
  onChange,
  label = "Quantity",
  locale = "en",
  controls,
  min = 1,
  max = 1000,
  disabled = false,
}: {
  value: number;
  onChange: (n: number) => void;
  label?: string;
  locale?: "en" | "km";
  controls?: { group: string; decrease: string; increase: string };
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function change(n: number) {
    if (!disabled && Number.isSafeInteger(n) && n >= min && n <= max) {
      setDraft(String(n));
      onChange(n);
    }
  }
  function commit() {
    const n = Number(draft);
    if (draft.trim() && Number.isSafeInteger(n)) {
      change(Math.min(max, Math.max(min, n)));
    } else setDraft(String(value));
  }
  return (
    <div
      className="quantity-control"
      role="group"
      aria-label={controls?.group || (locale === "km" ? `ការកំណត់ ${label}` : `${label} controls`)}
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-[44px] min-w-[44px] rounded-none border-0 p-0"
        type="button"
        disabled={disabled || value <= min}
        aria-label={controls?.decrease || (locale === "km" ? `បន្ថយ ${label}` : `Decrease ${label}`)}
        onClick={() => change(value - 1)}
      >
        <Minus size={18} />
      </Button>
      <Input
        className="quantity-value h-11 w-14 rounded-none border-0 border-x px-1 text-center focus-visible:ring-0"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        role="spinbutton"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        disabled={disabled}
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          if (!/^\d*$/.test(next)) return;
          setDraft(next);
          const n = Number(next);
          if (next && n >= min && n <= max && Number.isSafeInteger(n)) onChange(n);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            change(value + (e.key === "ArrowUp" ? 1 : -1));
          }
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      <Button
        variant="ghost"
        size="icon"
        className="size-[44px] min-w-[44px] rounded-none border-0 p-0"
        type="button"
        disabled={disabled || value >= max}
        aria-label={controls?.increase || (locale === "km" ? `បង្កើន ${label}` : `Increase ${label}`)}
        onClick={() => change(value + 1)}
      >
        <Plus size={18} />
      </Button>
    </div>
  );
}
