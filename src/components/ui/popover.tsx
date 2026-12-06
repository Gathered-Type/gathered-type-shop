"use client";

import {
  Popover as Root,
  PopoverTrigger as Trigger,
  PopoverContent as Content,
  PopoverArrow as Arrow,
  type PopoverProps,
} from "@ui-sdk/react/popover";
import {
  createContext,
  type SVGProps,
  isValidElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { renderElement as compose } from "@ui-sdk/react/primitive";
import { cn } from "@/lib/utils";

const Placement = createContext<{
  arrowHeight: number;
  setArrowHeight: (height: number) => void;
} | null>(null);

export function Popover({ children, ...props }: PopoverProps) {
  const [arrowHeight, setArrowHeight] = useState(0);
  return (
    <Placement.Provider value={{ arrowHeight, setArrowHeight }}>
      <Root {...props}>{children}</Root>
    </Placement.Provider>
  );
}

export function PopoverTrigger({
  asChild,
  children,
  ...props
}: Omit<ComponentProps<typeof Trigger>, "render" | "children"> & {
  asChild?: boolean;
  children?: ReactNode;
}) {
  return (
    <Trigger
      {...props}
      render={(attrs, state) => {
        const data = { ...attrs, "data-state": state.open ? "open" : "closed" };
        return asChild && isValidElement(children) ? (
          compose("button", data, children)
        ) : (
          <button {...data}>{children}</button>
        );
      }}
    />
  );
}

export function PopoverArrow({
  asChild,
  width = 10,
  height = 5,
  children,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { asChild?: boolean }) {
  const arrow = useRef<HTMLDivElement>(null);
  const setArrowHeight = useContext(Placement)?.setArrowHeight;
  useLayoutEffect(() => {
    const panel = arrow.current?.parentElement;
    // The SVG overlaps the panel border, so only its exposed height adds a gap.
    const border = panel
      ? parseFloat(getComputedStyle(panel).borderTopWidth)
      : 0;
    setArrowHeight?.(Math.max(0, Number(height) - border));
    return () => setArrowHeight?.(0);
  }, [height, setArrowHeight]);
  return (
    <Arrow
      ref={arrow}
      className={cn("ui-sdk-popover-arrow", className)}
      style={{ width, height }}
      render={(attrs) => (
        <div {...attrs}>
          {asChild && isValidElement(children) ? (
            compose("svg", { ...props, width, height }, children)
          ) : (
            <svg
              {...props}
              width={width}
              height={height}
              viewBox="0 0 30 10"
              preserveAspectRatio="none"
            >
              <polygon points="0,0 30,0 15,10" />
            </svg>
          )}
        </div>
      )}
    />
  );
}

type ContentProps = Omit<
  ComponentProps<typeof Content>,
  "render" | "container"
>;

export function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  collisionPadding,
  ...props
}: ContentProps) {
  const placement = useContext(Placement);
  return (
    <Content
      {...props}
      container={typeof document === "undefined" ? null : document.body}
      align={align}
      sideOffset={sideOffset + (placement?.arrowHeight ?? 0)}
      collisionPadding={
        typeof collisionPadding === "number" ? collisionPadding : undefined
      }
      className={cn(
        "ui-sdk-popover z-[100] max-w-[calc(100vw-24px)] w-72 rounded-md border-0 bg-popover p-4 text-popover-foreground shadow-md outline-none motion-reduce:animate-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-[var(--transform-origin)]",
        className,
      )}
      render={(attrs, state) => {
        // A panel that is animating out is inert. Drop its dialog role too, so
        // it is never announced or found beside the dialog that replaces it.
        const data = {
          ...attrs,
          "data-state": state.open ? "open" : "closed",
          ...(state.open ? null : { role: undefined }),
        };
        return <div {...data} />;
      }}
    />
  );
}
