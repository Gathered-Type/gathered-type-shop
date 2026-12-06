"use client";
import {
  Children,
  cloneElement,
  isValidElement,
  type ComponentProps,
  type ReactElement,
} from "react";
import { Input } from "./input";
import { Textarea } from "./textarea";
import { formLabelControl, useFormField } from "./form";

const controlTypes = new Set<unknown>([
  Input,
  Textarea,
  "input",
  "textarea",
  "select",
]);
const isControl = (
  part: unknown,
): part is ReactElement<ComponentProps<"input">> =>
  isValidElement(part) &&
  (controlTypes.has(part.type) ||
    (typeof part.type === "function" && formLabelControl in part.type));
const isHelp = (part: unknown) =>
  isValidElement(part) &&
  ["small", "p", "img", "svg"].includes(part.type as string);

/** Keeps the field's name separate from its hint, required marker and errors. */
export function FormLabel({ children, ...props }: ComponentProps<"label">) {
  const field = useFormField();
  const parts = Children.toArray(children);
  const controls = parts.filter(isControl);
  if (!controls.length) return <label {...props}>{children}</label>;
  const caption = parts.filter((part) => !isControl(part) && !isHelp(part));
  const captionIndex = parts.findIndex(
    (part) => !isControl(part) && !isHelp(part),
  );
  const required = controls.some((control) => control.props.required);
  return (
    <label {...props}>
      {parts.map((part, index) => {
        if (isHelp(part)) return part;
        if (isControl(part))
          return cloneElement(part, {
            "aria-labelledby":
              part.props["aria-labelledby"] ||
              (part.props["aria-label"] ? undefined : field.id),
          });
        return index === captionIndex ? (
          <span key="caption" className="ui-field-heading">
            <span id={field.id}>{caption}</span>
            {required && field.inForm ? (
              <span className="ui-required" aria-hidden="true">
                *
              </span>
            ) : null}
          </span>
        ) : null;
      })}
    </label>
  );
}
