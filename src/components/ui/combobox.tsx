"use client";

import {
  Combobox as Root,
  ComboboxContent as Content,
  ComboboxInput as QueryInput,
  ComboboxItem as Item,
  ComboboxItemIndicator,
  ComboboxList as List,
  ComboboxStatus,
  ComboboxTrigger,
  type ListData,
} from "@ui-sdk/react/combobox";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  createContext,
  useContext,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input } from "./input";

export { ComboboxStatus };

type LookupProps<T> = {
  items: readonly T[];
  inputValue: string;
  open: boolean;
  disabled?: boolean;
  itemToStringLabel: (value: T) => string;
  isItemEqualToValue: (a: T, b: T) => boolean;
  onInputValueChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onValueChange: (value: T | null) => void;
  children: ReactNode;
};
const Collection = createContext<readonly unknown[]>([]);
const RecoverQuery = createContext<((value: string) => void) | undefined>(
  undefined,
);

export function Combobox<T>({
  items,
  inputValue,
  itemToStringLabel,
  onInputValueChange,
  onOpenChange,
  onValueChange,
  children,
  disabled,
  open,
  isItemEqualToValue,
}: LookupProps<T>) {
  const data: ListData<T> = items.map((value) => ({
    value,
    label: itemToStringLabel(value),
  }));
  return (
    <Collection.Provider value={items}>
      <RecoverQuery.Provider value={onInputValueChange}>
        <Root<T>
          value={null}
          disabled={disabled}
          open={open}
          isItemEqualToValue={isItemEqualToValue}
          items={data}
          filter={false}
          query={inputValue}
          itemToLabel={itemToStringLabel}
          onOpenChange={onOpenChange}
          onQueryChange={(query, details) => {
            if (details.reason === "input-change") onInputValueChange(query);
          }}
          onValueChange={onValueChange}
        >
          {children}
        </Root>
      </RecoverQuery.Provider>
    </Collection.Provider>
  );
}

type InputProps = Omit<ComponentProps<typeof QueryInput>, "render"> & {
  inputRef?: Ref<HTMLInputElement>;
  suggestionsDisabled?: boolean;
  suggestionsLabel?: string;
};

export function ComboboxInput({
  className,
  disabled,
  inputRef,
  suggestionsDisabled,
  suggestionsLabel = "Show customer suggestions",
  onKeyDown,
  ...props
}: InputProps) {
  const input = useRef<HTMLInputElement>(null);
  const setInput = useCallback(
    (node: HTMLInputElement | null) => {
      input.current = node;
      if (typeof inputRef === "function") return inputRef(node);
      if (inputRef) inputRef.current = node;
    },
    [inputRef],
  );
  const recover = useContext(RecoverQuery);
  const hydrated = useRef(false);
  useLayoutEffect(() => {
    // React leaves pre-hydration typing in the native field. Adopt it before
    // the controlled query can overwrite it on the next render.
    if (hydrated.current) return;
    hydrated.current = true;
    const field = input.current;
    if (field && field.value !== field.defaultValue) recover?.(field.value);
  }, [recover]);

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (
      event.key === "Enter" &&
      (event.nativeEvent.isComposing || event.keyCode === 229)
    ) {
      event.preventDefault();
      return;
    }
    onKeyDown?.(event);
  }

  return (
    <div className="relative mt-1.5">
      <Search
        size={18}
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground"
      />
      <QueryInput
        {...props}
        ref={setInput}
        render={(attrs) => (
          <Input {...attrs} aria-describedby={props["aria-describedby"]} />
        )}
        disabled={disabled}
        className={cn("m-0 h-12 pl-10 pr-12", className)}
        onKeyDown={keyDown}
      />
      <ComboboxTrigger
        render={<Button type="button" variant="ghost" size="icon" />}
        disabled={disabled || suggestionsDisabled}
        aria-label={suggestionsLabel}
        className="absolute right-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
      >
        <ChevronDown size={16} aria-hidden />
      </ComboboxTrigger>
    </div>
  );
}

export function ComboboxContent({
  className,
  ...props
}: Omit<ComponentProps<typeof Content>, "render">) {
  return (
    <Content
      {...props}
      sideOffset={6}
      align="start"
      collisionPadding={12}
      className={cn(
        "ui-sdk-combobox flex max-h-[min(24rem,var(--available-height))] w-[var(--anchor-width)] max-w-[var(--available-width)] flex-col overflow-hidden rounded-md bg-popover text-popover-foreground shadow-md outline-none",
        className,
      )}
    />
  );
}

export function ComboboxList<T>({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof List>, "render" | "children"> & {
  children: (item: T) => ReactNode;
}) {
  const rows = useContext(Collection);
  return (
    <List
      {...props}
      className={cn(
        "min-h-0 overflow-y-auto overscroll-contain p-1 scroll-py-1 outline-none",
        className,
      )}
    >
      {(rows as readonly T[]).map(children)}
    </List>
  );
}

export function ComboboxItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Item<unknown>>, "render">) {
  return (
    <Item<unknown>
      {...props}
      value={props.value}
      className={cn(
        "relative flex min-h-11 w-full cursor-default items-center gap-3 rounded-sm py-3 pl-3 pr-8 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
    >
      {children as ReactNode}
      <ComboboxItemIndicator className="pointer-events-none absolute right-2">
        <Check size={16} aria-hidden />
      </ComboboxItemIndicator>
    </Item>
  );
}
