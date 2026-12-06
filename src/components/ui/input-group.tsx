// Local composition of the shared shadcn Input; official Input Group pattern:
// https://ui.shadcn.com/docs/components/base/input-group (MIT; see README.md).
import * as React from "react";
import { cn } from "@/lib/utils";
import { Input } from "./input";

function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "flex min-h-11 w-full items-center gap-2 rounded-md bg-background text-foreground ring-1 ring-inset ring-input transition-colors has-[:focus-visible]:ring-ring",
        className,
      )}
      {...props}
    />
  );
}
function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"span"> & { align?: "inline-start" | "inline-end" }) {
  return (
    <span
      data-slot="input-group-addon"
      className={cn(
        "flex shrink-0 items-center text-muted-foreground",
        align === "inline-start" ? "order-first pl-3" : "pr-1",
        className,
      )}
      {...props}
    />
  );
}
const InputGroupInput = React.forwardRef<
  HTMLInputElement,
  React.ComponentProps<typeof Input>
>(({ className, ...props }, ref) => (
  <Input
    ref={ref}
    data-slot="input-group-control"
    className={cn(
      "min-w-0 flex-1 rounded-none border-0 bg-transparent ps-0 pe-3 shadow-none focus-visible:ring-0",
      className,
    )}
    {...props}
  />
));
InputGroupInput.displayName = "InputGroupInput";
export { InputGroup, InputGroupAddon, InputGroupInput };
