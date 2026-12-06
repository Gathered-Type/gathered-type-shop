"use client";
import { useMemo, useRef, useState } from "react";
import { CalendarDays } from "./preserved-icons";
import { Calendar } from "./calendar";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "@/lib/utils";
export function DateField({
  label,
  value,
  onChange,
  className,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  min?: string;
  max?: string;
}) {
  const [open, setOpen] = useState(false);
  const [fontFamily, setFontFamily] = useState<string>();
  const [language, setLanguage] = useState("en-US");
  const trigger = useRef<HTMLButtonElement>(null);
  const lastVisibleAnchor = useRef<DOMRect | null>(null);
  const anchor = useMemo(
    () => ({
      getBoundingClientRect() {
        const rect = trigger.current?.getBoundingClientRect();
        if (rect?.width && rect.height) {
          lastVisibleAnchor.current = rect;
          return rect;
        }
        const visible = lastVisibleAnchor.current;
        if (!visible) return new DOMRect();
        // The Orders filter strip hides its trigger when the workspace narrows.
        const width = Math.min(visible.width, window.innerWidth);
        return new DOMRect(
          Math.max(0, Math.min(visible.x, window.innerWidth - width)),
          Math.max(0, Math.min(visible.y, window.innerHeight - visible.height)),
          width,
          visible.height,
        );
      },
    }),
    [],
  );
  const date = value ? new Date(`${value}T12:00:00`) : undefined;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (trigger.current)
          setFontFamily(getComputedStyle(trigger.current).fontFamily);
        setLanguage(
          trigger.current?.closest("[lang]")?.getAttribute("lang") || "en-US",
        );
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          type="button"
          aria-label={label}
          ref={trigger}
          className={cn(
            "w-full justify-between text-left font-normal",
            className,
          )}
        >
          <span>{value || "Pick a date"}</span>
          <CalendarDays size={18} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        anchor={anchor}
        align="start"
        initialFocus='[data-iso-day][tabindex="0"]'
        collisionPadding={4}
        style={{ fontFamily }}
        className="w-auto max-w-[calc(100vw-8px)] max-h-[var(--available-height)] overflow-y-auto overscroll-contain p-0"
      >
        <Calendar
          selected={date}
          defaultMonth={date}
          min={min}
          max={max}
          language={language}
          autoFocus
          onSelect={(day) => {
            onChange(
              day
                ? `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
                : "",
            );
            setOpen(false);
          }}
        />
        <div className="border-t border-border p-2">
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            Clear date
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
