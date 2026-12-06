"use client";

import { useId, useLayoutEffect, useRef, type PointerEvent } from "react";
import { RESELLER_IMAGE_MAX_EDGE } from "@/domain/resellers";
import { Button } from "./ui/button";
import { canvasFile } from "./resellers-documents";

type Point = [number, number];
export type ResellerSignatureStrokes = Point[][];

function renderSignature(
  canvas: HTMLCanvasElement,
  strokes: ResellerSignatureStrokes,
  active?: Point[],
) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.strokeStyle = "#202622";
  context.fillStyle = "#202622";
  context.lineWidth = Math.max(2, height / 90);
  context.lineCap = "round";
  context.lineJoin = "round";
  const draw = (stroke: Point[]) => {
    if (!stroke.length) return;
    const [x, y] = stroke[0];
    context.beginPath();
    if (stroke.length === 1) {
      context.arc(x * width, y * height, context.lineWidth / 2, 0, 2 * Math.PI);
      context.fill();
      return;
    }
    context.moveTo(x * width, y * height);
    for (let i = 1; i < stroke.length - 1; i++) {
      const [a, b] = stroke[i];
      const [c, d] = stroke[i + 1];
      context.quadraticCurveTo(
        a * width,
        b * height,
        ((a + c) / 2) * width,
        ((b + d) / 2) * height,
      );
    }
    const [endX, endY] = stroke[stroke.length - 1];
    context.lineTo(endX * width, endY * height);
    context.stroke();
  };
  strokes.forEach(draw);
  if (active) draw(active);
}

export function exportResellerSignature(strokes: ResellerSignatureStrokes) {
  if (!strokes.some((stroke) => stroke.length > 1))
    throw Error("Draw your signature before confirming receipt.");
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(1200, RESELLER_IMAGE_MAX_EDGE);
  canvas.height = 480;
  renderSignature(canvas, strokes);
  return canvasFile(canvas, "signature.png", "image/png");
}

export function ResellerSignaturePad({
  strokes,
  onChange,
  disabled,
}: {
  strokes: ResellerSignatureStrokes;
  onChange: (strokes: ResellerSignatureStrokes) => void;
  disabled?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<{ id: number; points: Point[] } | null>(null);
  const help = useId();

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const resize = () => {
      const { width, height } = element.getBoundingClientRect();
      const scale = Math.min(
        window.devicePixelRatio || 1,
        RESELLER_IMAGE_MAX_EDGE / Math.max(1, width, height),
      );
      element.width = Math.max(1, Math.round(width * scale));
      element.height = Math.max(1, Math.round(height * scale));
      renderSignature(element, strokes, active.current?.points);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener("resize", resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [strokes]);

  function point(
    element: HTMLCanvasElement,
    event: Pick<globalThis.PointerEvent, "clientX" | "clientY">,
  ): Point {
    const rect = element.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    ];
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    const current = active.current;
    if (!current || event.pointerId !== current.id) return;
    active.current = null;
    const next = point(event.currentTarget, event);
    const last = current.points[current.points.length - 1];
    if (
      event.type === "pointerup" &&
      (next[0] !== last[0] || next[1] !== last[1])
    )
      current.points.push(next);
    if (event.currentTarget.hasPointerCapture(current.id))
      event.currentTarget.releasePointerCapture(current.id);
    if (current.points.length > 1) onChange([...strokes, current.points]);
    else renderSignature(event.currentTarget, strokes);
  }

  return (
    <section className="resellers-pad">
      <h3>Signature</h3>
      <p id={help} className="muted">
        Sign with your finger, a stylus or a mouse.
      </p>
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          strokes.length
            ? "Signing pad with a drawn signature"
            : "Empty signing pad"
        }
        aria-describedby={help}
        onPointerDown={(event) => {
          if (disabled || active.current || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          active.current = {
            id: event.pointerId,
            points: [point(event.currentTarget, event)],
          };
          renderSignature(event.currentTarget, strokes, active.current.points);
        }}
        onPointerMove={(event) => {
          const current = active.current;
          if (disabled || !current || event.pointerId !== current.id) return;
          const events = event.nativeEvent.getCoalescedEvents?.();
          for (const sample of events?.length ? events : [event]) {
            const next = point(event.currentTarget, sample);
            const last = current.points[current.points.length - 1];
            if (next[0] !== last[0] || next[1] !== last[1])
              current.points.push(next);
          }
          renderSignature(event.currentTarget, strokes, current.points);
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      />
      <div className="resellers-actions">
        <Button
          variant="outline"
          type="button"
          disabled={disabled || !strokes.length}
          onClick={() => onChange(strokes.slice(0, -1))}
        >
          Undo
        </Button>
        <Button
          variant="ghost"
          type="button"
          disabled={disabled || !strokes.length}
          onClick={() => onChange([])}
        >
          Clear
        </Button>
      </div>
    </section>
  );
}
