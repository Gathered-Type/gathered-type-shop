"use client";
// Adapted from shadcn/ui New York (MIT); provenance in README.md.
import * as React from "react";
import { FieldError, useFormField } from "./form";

import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea"> & { hint?: string }
>(({ className, hint, ...props }, ref) => {
  const field = useFormField(props.id, props["aria-describedby"]);
  return (
    <>
      <textarea
        className={cn(
          "ui-textarea flex min-h-[60px] w-full rounded-md border border-input aria-invalid:border-destructive user-invalid:border-destructive bg-transparent px-3 py-2 text-base shadow-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-base",
          className,
        )}
        ref={ref}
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
Textarea.displayName = "Textarea";

export { Textarea };
