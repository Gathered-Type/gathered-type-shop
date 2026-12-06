"use client";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Undo2 } from "lucide-react";
import { InvokingControl } from "./staff-dialog";
import { Button } from "./ui/button";
import {
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverTrigger,
} from "./ui/popover";
import "./staff-feedback.css";

const COMPACT_SLOT = "staff-feedback-slot-compact";
const HEADER_SLOT = "staff-feedback-slot";

/** Where a minimized notification waits; the page heading scrolls away on small screens. */
export function StaffFeedbackSlot({ compact = false }: { compact?: boolean }) {
  return (
    <span
      id={compact ? COMPACT_SLOT : HEADER_SLOT}
      className="staff-feedback-slot"
    />
  );
}

/** Keep saved-action feedback out of the working layout without losing recovery. */
export function StaffFeedback({
  active,
  activity,
  tone = "success",
  recovery,
  children,
}: {
  active: boolean;
  activity: string;
  tone?: "success" | "progress";
  /** What a minimized notification still offers; without this it leaves entirely. */
  recovery?: "undo" | "view";
  children: ReactNode;
}) {
  const [minimized, setMinimized] = useState(false);
  const [open, setOpen] = useState(false);
  const [handoff, setHandoff] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreToggleFocus = useRef(false);
  const invokingControl = useContext(InvokingControl);
  function changeMinimized(next: boolean) {
    restoreToggleFocus.current = document.activeElement === toggle.current;
    setOpen(false);
    setMinimized(next);
  }
  useLayoutEffect(() => {
    const compact = window.matchMedia("(max-width: 1000px)");
    const update = () =>
      setSlot(
        document.getElementById(compact.matches ? COMPACT_SLOT : HEADER_SLOT),
      );
    update();
    compact.addEventListener("change", update);
    return () => compact.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    if (!restoreToggleFocus.current) return;
    restoreToggleFocus.current = false;
    (
      toggle.current ??
      document.querySelector<HTMLElement>(".workspace-head h1")
    )?.focus({ preventScroll: true });
  }, [minimized]);
  useEffect(() => changeMinimized(false), [activity]);
  if (!active) return null;
  if (!minimized)
    return (
      <div
        className="staff-feedback"
        data-tone={tone}
        role="region"
        aria-label="Recent shop action"
      >
        <div className="staff-feedback-panel status-surface" data-tone={tone}>
          <Button
            ref={toggle}
            className="staff-feedback-minimize"
            variant="ghost"
            size="icon"
            aria-label="Minimize notification"
            onClick={() => changeMinimized(true)}
          >
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
          {children}
        </div>
      </div>
    );
  if (!recovery) return null;
  const undoable = recovery === "undo";
  const label = undoable ? "Undo available" : "Recent action";
  const compact = slot?.id === COMPACT_SLOT;
  const control = (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setHandoff(false);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={toggle}
          className="staff-feedback-trigger"
          variant="outline"
          aria-label={label}
        >
          <Undo2 size={16} aria-hidden="true" />
          {compact ? (undoable ? "Undo" : "Recent") : label}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="staff-feedback-popover"
        sideOffset={0}
        collisionPadding={12}
        finalFocus={handoff ? "none" : "trigger"}
      >
        <PopoverArrow asChild width={20} height={10}>
          {/* The fill starts 1px early so it opens the popover border under the pointer. */}
          <svg className="staff-feedback-arrow" viewBox="0 0 20 10">
            <path d="M0-1 10 10 20-1" />
          </svg>
        </PopoverArrow>
        {/* Scrolling stays on this inner box so it cannot clip the pointer. */}
        <div
          className="staff-feedback-popover-body"
          onClickCapture={(event) => {
            // The clicked action leaves with the popover; dialogs return here.
            if (
              event.target instanceof Element &&
              event.target.closest("button") &&
              invokingControl
            ) {
              invokingControl.current = toggle.current;
              setHandoff(undoable);
            }
          }}
          onClick={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest("button")
            )
              setOpen(false);
          }}
        >
          <p className="staff-feedback-popover-title">Recent action</p>
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
  return slot ? (
    createPortal(control, slot)
  ) : (
    <div className="staff-feedback">{control}</div>
  );
}
