"use client";

import { Menu, MenuTrigger, MenuContent, MenuItem } from "@ui-sdk/react/menu";
import { renderElement } from "@ui-sdk/react/primitive";
import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const DropdownMenu = Menu;

export function DropdownMenuTrigger({
  asChild,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuTrigger>, "render" | "children"> & {
  asChild?: boolean;
  children?: ReactNode;
}) {
  return (
    <MenuTrigger
      {...props}
      render={(attrs, state) => {
        const data = { ...attrs, "data-state": state.open ? "open" : "closed" };
        return asChild && isValidElement(children) ? (
          renderElement("button", data, children)
        ) : (
          <button {...data}>{children}</button>
        );
      }}
    />
  );
}

const panel =
  "ui-sdk-menu z-[100] max-w-[calc(100vw-24px)] max-h-[var(--available-height)] min-w-[8rem] overflow-y-auto overflow-x-hidden rounded-md border-0 bg-popover p-1 text-popover-foreground shadow-md";
const animation =
  "motion-reduce:animate-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-[var(--transform-origin)]";
const item =
  "relative flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base outline-none transition-colors focus:bg-secondary focus:text-secondary-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0";

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: Omit<ComponentProps<typeof MenuContent>, "render">) {
  return (
    <MenuContent
      {...props}
      className={cn(panel, animation, className)}
      sideOffset={sideOffset}
      render={(attrs, state) => (
        <div {...attrs} data-state={state.open ? "open" : "closed"} />
      )}
    />
  );
}

export function DropdownMenuItem({
  className,
  asChild,
  children,
  textValue,
  ...props
}: Omit<ComponentProps<typeof MenuItem>, "render" | "label"> & {
  asChild?: boolean;
  textValue?: string;
}) {
  return (
    <MenuItem
      {...props}
      label={textValue}
      className={cn(item, className)}
      render={asChild && isValidElement(children) ? children : undefined}
    >
      {asChild ? undefined : children}
    </MenuItem>
  );
}
