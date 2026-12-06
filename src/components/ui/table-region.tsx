"use client";
import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MoveHorizontal } from "lucide-react";
export function TableRegion({
  label,
  empty = false,
  children,
}: {
  label: string;
  empty?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null),
    hint = useId();
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    update();
    return () => observer.disconnect();
  }, [empty]);
  return (
    <div className="table-region">
      {overflow ? (
        <p id={hint} className="table-overflow-hint">
          <MoveHorizontal size={16} aria-hidden="true" />
          Scroll to see all columns. Use arrow keys when the table is focused.
        </p>
      ) : null}
      <div
        ref={ref}
        className="table-wrap"
        data-empty={empty || undefined}
        role="region"
        aria-label={`${label} table`}
        aria-describedby={overflow ? hint : undefined}
        tabIndex={overflow ? 0 : undefined}
      >
        {children}
      </div>
    </div>
  );
}
