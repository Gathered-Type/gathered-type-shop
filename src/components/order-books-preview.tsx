"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { QuoteLine } from "@/domain/types";
import { Button } from "./ui/button";
import "./order-books-preview.css";

/** The complete title remains in the DOM; only the compact visual label is clamped. */
export function OrderBooksPreview({
  lines = [],
  limit = 3,
  label = "Books in this order",
}: {
  lines?: Pick<QuoteLine, "productId" | "title" | "quantity">[];
  label?: string;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element || expanded) return;
    const measure = () =>
      setClipped(
        [...element.querySelectorAll<HTMLElement>("li > span")].some(
          (el) => el.scrollHeight > el.clientHeight + 1,
        ),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [lines, limit, expanded]);
  const visible = expanded ? lines : lines.slice(0, limit);
  const copies = lines.reduce((sum, line) => sum + line.quantity, 0);
  const canExpand = lines.length > limit || clipped;
  return (
    <div
      ref={root}
      className={`order-books-preview ${expanded ? "is-expanded" : ""}`}
    >
      <span className="order-books-label">
        {label} · {copies} {copies === 1 ? "copy" : "copies"}
      </span>
      <ul>
        {visible.map((l) => (
          <li key={l.productId}>
            <strong
              aria-label={`${l.quantity} ${l.quantity === 1 ? "copy" : "copies"}`}
            >
              {l.quantity} ×{" "}
            </strong>
            <span title={l.title}>{l.title}</span>
          </li>
        ))}
      </ul>
      {canExpand ? (
        <Button
          variant="ghost"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          {expanded
            ? "Show fewer books"
            : lines.length > limit
              ? `View all ${lines.length} titles`
              : "Show full titles"}
        </Button>
      ) : null}
    </div>
  );
}
