"use client";
// Adapted from shadcn/ui New York (MIT); provenance in README.md.
import * as React from "react";
import { FieldError, useFormField } from "./form";

import { cn } from "@/lib/utils";

const Input = React.forwardRef<
  HTMLInputElement,
  React.ComponentProps<"input"> & { hint?: string }
>(({ className, type, hint, ...props }, ref) => {
  const field = useFormField(props.id, props["aria-describedby"]);
  return (
    <>
      <input
        type={type}
        className={cn(
          type === "checkbox" || type === "radio" || type === "hidden"
            ? "ui-input"
            : "ui-input flex h-11 w-full rounded-md border border-input aria-invalid:border-destructive user-invalid:border-destructive bg-background px-3 py-1 text-base shadow-none transition-colors file:border-0 file:bg-background file:text-base file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-base",
          className,
        )}
        ref={ref}
        spellCheck={
          type === "email" || type === "url" || type === "password"
            ? false
            : undefined
        }
        {...props}
        id={field.id}
        aria-invalid={props["aria-invalid"] || !!field.error || undefined}
        aria-describedby={
          [field.describedBy, hint && `${field.id}-hint`]
            .filter(Boolean)
            .join(" ") || undefined
        }
      />
      {hint ? (
        <span className="ui-field-hint" id={`${field.id}-hint`}>
          {hint}
        </span>
      ) : null}
      <FieldError id={field.id} error={field.error} />
    </>
  );
});
Input.displayName = "Input";

export { Input };
