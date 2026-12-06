"use client";

import {
  Select as Root,
  SelectTrigger as Trigger,
  SelectValue as Value,
  SelectContent as Content,
  SelectItem as Item,
  SelectItemIndicator,
  type SelectProps,
} from "@ui-sdk/react/select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { renderElement } from "@ui-sdk/react/primitive";
import { cn } from "@/lib/utils";

export function Select({
  value,
  defaultValue,
  onValueChange,
  children,
  dir,
  ...props
}: Omit<
  SelectProps<string>,
  "value" | "defaultValue" | "onValueChange" | "modal" | "multiple"
> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  dir?: "ltr" | "rtl";
}) {
  return (
    <Root
      {...props}
      value={value === "" ? null : value}
      defaultValue={
        value === undefined && defaultValue !== undefined
          ? defaultValue || null
          : undefined
      }
      onValueChange={(value) => onValueChange?.(value ?? "")}
      modal
    >
      {dir ? <div dir={dir}>{children}</div> : children}
    </Root>
  );
}

export function SelectTrigger({
  asChild,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof Trigger>, "render" | "children"> & {
  asChild?: boolean;
  children?: ReactNode;
}) {
  return (
    <Trigger
      {...props}
      className={cn(
        "ui-select-trigger flex min-h-11 h-auto w-full items-center justify-between gap-2 whitespace-normal text-left rounded-md border border-input aria-invalid:border-destructive user-invalid:border-destructive bg-background px-3 py-2 text-base shadow-none ring-offset-background data-[placeholder]:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 [&>span]:min-w-0 [&>span]:text-left [&>span]:break-words",
        className,
      )}
      render={(attrs, state) => {
        const data = { ...attrs, "data-state": state.open ? "open" : "closed" };
        return asChild && isValidElement(children) ? (
          renderElement("button", data, children)
        ) : (
          <button {...data}>
            {children}
            <ChevronDown aria-hidden className="h-4 w-4 opacity-50" />
          </button>
        );
      }}
    />
  );
}

export function SelectValue(
  props: Omit<
    ComponentProps<typeof Value>,
    "render" | "children" | "placeholder"
  > & { asChild?: boolean; children?: ReactNode; placeholder?: ReactNode },
) {
  const { asChild, children, placeholder, ...attrs } = props;
  return (
    <Value
      {...attrs}
      render={asChild && isValidElement(children) ? children : undefined}
    >
      {asChild
        ? undefined
        : (state) =>
            state.placeholder ? placeholder : (children ?? state.label)}
    </Value>
  );
}

export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 0,
  collisionPadding,
  asChild,
  ...props
}: Omit<ComponentProps<typeof Content>, "render"> & {
  asChild?: boolean;
  position?: "popper" | "item-aligned";
}) {
  return (
    <Content
      {...props}
      sideOffset={sideOffset + (position === "popper" ? 4 : 0)}
      collisionPadding={
        typeof collisionPadding === "number" ? collisionPadding : undefined
      }
      alignItemWithTrigger={position === "item-aligned"}
      className={cn(
        "ui-select-content ui-sdk-select relative z-[100] max-w-[calc(100vw-24px)] max-h-[min(24rem,var(--available-height))] min-w-[max(8rem,var(--anchor-width))] overflow-y-auto overflow-x-hidden rounded-md border-0 bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-[var(--transform-origin)] motion-reduce:animate-none",
        className,
      )}
      render={(attrs, state) => {
        const data = { ...attrs, "data-state": state.open ? "open" : "closed" };
        return asChild && isValidElement(children) ? (
          renderElement("div", data, children)
        ) : (
          <div {...data}>
            <SelectViewport>{attrs.children}</SelectViewport>
          </div>
        );
      }}
    >
      {children}
    </Content>
  );
}

function SelectViewport({ children }: { children: ReactNode }) {
  const options = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ up: false, down: false });

  useLayoutEffect(() => {
    const list = options.current;
    const panel = list?.parentElement;
    if (!list || !panel) return;

    const measure = () => {
      const up = panel.scrollTop > 1;
      const down =
        list.offsetHeight > panel.clientHeight &&
        panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1;
      setOverflow((current) =>
        current.up === up && current.down === down ? current : { up, down },
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(panel);
    panel.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", measure);
    };
  }, []);

  return (
    <>
      {overflow.up ? <SelectScrollUpButton /> : null}
      <div
        className="p-1"
        ref={options}
        onFocusCapture={(event) => {
          const option = event.target;
          if (option.getAttribute("role") !== "option") return;
          // Keep the focused row clear of the scroll arrows on browsers that scroll the top layer late.
          requestAnimationFrame(() => {
            const panel = options.current?.parentElement;
            if (!panel || panel.ownerDocument.activeElement !== option) return;
            const bounds = panel.getBoundingClientRect();
            const row = option.getBoundingClientRect();
            const upperArrow =
              options.current?.previousElementSibling?.getBoundingClientRect()
                .height ?? 0;
            const lowerArrow =
              options.current?.nextElementSibling?.getBoundingClientRect()
                .height ?? 0;
            const above = row.top - (bounds.top + upperArrow);
            const below = row.bottom - (bounds.bottom - lowerArrow);
            if (above < 0) panel.scrollBy(0, above);
            else if (below > 0) panel.scrollBy(0, below);
          });
        }}
        onClick={(event) => {
          // An in-place list may sit inside a label that would reopen its trigger.
          event.preventDefault();
        }}
      >
        {children}
      </div>
      {overflow.down ? <SelectScrollDownButton /> : null}
    </>
  );
}

export function SelectItem({
  className,
  children,
  textValue,
  asChild,
  ...props
}: Omit<
  ComponentProps<typeof Item<string>>,
  "render" | "children" | "label"
> & { asChild?: boolean; children?: ReactNode; textValue?: string }) {
  return (
    <Item
      {...props}
      label={textValue}
      className={cn(
        "relative flex min-h-11 w-full cursor-pointer select-none items-center rounded-sm py-1.5 pl-2 pr-8 text-base outline-none focus:bg-secondary focus:text-secondary-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      render={(attrs, state) => {
        const data = {
          ...attrs,
          "data-state": state.selected ? "checked" : "unchecked",
        };
        return asChild && isValidElement(children) ? (
          renderElement("div", data, children)
        ) : (
          <div {...data} />
        );
      }}
    >
      <span className="absolute right-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectItemIndicator>
          <Check aria-hidden className="h-4 w-4" />
        </SelectItemIndicator>
      </span>
      <span>{children}</span>
    </Item>
  );
}

function SelectScrollUpButton(props: ComponentProps<"div">) {
  return <ScrollButton {...props} direction={-1} />;
}

function SelectScrollDownButton(props: ComponentProps<"div">) {
  return <ScrollButton {...props} direction={1} />;
}

function ScrollButton({
  direction,
  className,
  onPointerEnter,
  onPointerLeave,
  onClick,
  ...props
}: ComponentProps<"div"> & { direction: -1 | 1 }) {
  const Icon = direction === -1 ? ChevronUp : ChevronDown;
  const control = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  function scroll(amount: number) {
    control.current
      ?.closest('[role="listbox"]')
      ?.scrollBy(0, direction * amount);
  }

  useEffect(() => {
    if (!hovered) return;
    const interval = window.setInterval(() => scroll(8), 32);
    return () => window.clearInterval(interval);
  }, [hovered, direction]);

  return (
    <div
      {...props}
      ref={control}
      aria-hidden
      className={cn(
        "ui-sdk-select-scroll flex cursor-default items-center justify-center py-1",
        className,
      )}
      data-direction={direction === -1 ? "up" : "down"}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (event.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        setHovered(false);
      }}
      onMouseDown={(event) => {
        props.onMouseDown?.(event);
        event.preventDefault();
      }}
      onClick={(event) => {
        onClick?.(event);
        scroll(44);
      }}
    >
      <Icon className="h-4 w-4" />
    </div>
  );
}
