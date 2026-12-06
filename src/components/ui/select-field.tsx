"use client";
import brand from "@/domain/brand.json";
import {
  Children,
  isValidElement,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "./select";
import { cn } from "@/lib/utils";
import { FieldError, formLabelControl, useFormField } from "./form";
const empty = brand.site.selectEmptyValue;
type Option = { value: string; label: ReactNode; disabled?: boolean };
export function SelectField({
  children,
  value,
  defaultValue,
  onValueChange,
  name,
  required,
  disabled,
  className,
  id,
  "aria-label": label,
  "aria-describedby": description,
  "aria-labelledby": labelledBy,
  form,
}: {
  children: ReactNode;
  value?: string | number;
  defaultValue?: string | number;
  onValueChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-labelledby"?: string;
  form?: string;
}) {
  const options: Option[] = Children.toArray(children)
    .filter(isValidElement)
    .map((child) => {
      const p = child.props as {
        value?: string | number;
        children: ReactNode;
        disabled?: boolean;
      };
      return {
        value: String(p.value ?? p.children),
        label: p.children,
        disabled: p.disabled,
      };
    });
  const selectable = options.filter(
    (option) => !required || option.value !== "",
  );
  const [saved, setSaved] = useState(
    String(defaultValue ?? options.find((o) => !o.disabled)?.value ?? ""),
  );
  const selected = value === undefined ? saved : String(value);
  const [invalid, setInvalid] = useState(false);
  const [language, setLanguage] = useState("en");
  const [fontFamily, setFontFamily] = useState<string>();
  const ref = useRef<HTMLButtonElement>(null),
    generated = useId();
  const field = useFormField(id, description);
  return (
    <div
      className={cn("ui-select-field ui-sdk-select-field", className)}
      onInvalidCapture={(e) => {
        e.preventDefault();
        setInvalid(true);
        ref.current?.focus();
      }}
    >
      <Select
        value={selected === "" && required ? "" : selected || empty}
        items={selectable.map((option) => ({
          value: option.value || empty,
          label: Children.toArray(option.label)
            .filter(
              (part) => typeof part === "string" || typeof part === "number",
            )
            .join(" "),
          disabled: option.disabled,
        }))}
        disabled={disabled}
        onOpenChange={() => {
          if (ref.current)
            setFontFamily(getComputedStyle(ref.current).fontFamily);
          setLanguage(
            ref.current?.closest("[lang]")?.getAttribute("lang") ||
              document.documentElement.lang ||
              "en",
          );
        }}
        onValueChange={(v) => {
          const next = v === empty ? "" : v;
          setSaved(next);
          setInvalid(false);
          onValueChange?.(next);
        }}
      >
        <SelectTrigger
          ref={ref}
          id={field.id}
          aria-label={label}
          aria-labelledby={labelledBy}
          aria-describedby={
            [field.describedBy, invalid && `${generated}-error`]
              .filter(Boolean)
              .join(" ") || undefined
          }
          aria-invalid={invalid || !!field.error || undefined}
          aria-required={required || undefined}
        >
          <SelectValue
            placeholder={
              options.find((o) => o.value === "")?.label || "Choose an option"
            }
          >
            {options.find((option) => option.value === selected)?.label}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          lang={language}
          style={{ fontFamily }}
          sideOffset={5}
          collisionPadding={12}
        >
          {selectable.map((o) => (
            <SelectItem
              key={o.value}
              value={o.value || empty}
              disabled={o.disabled}
            >
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {required ? (
        <select
          aria-hidden
          tabIndex={-1}
          className="sr-only"
          required
          disabled={disabled}
          form={form}
          value={selected}
          onChange={() => {}}
        >
          <option value="" />
          {selected ? <option value={selected} /> : null}
        </select>
      ) : null}
      {name ? (
        <input
          type="hidden"
          name={name}
          value={selected}
          disabled={disabled}
          form={form}
        />
      ) : null}
      {invalid ? (
        <p id={`${generated}-error`} className="ui-select-error" role="alert">
          {label || "Selection"}:{" "}
          {language === "km" ? "សូមជ្រើសរើស។" : "choose an option."}
        </p>
      ) : null}
      <FieldError id={field.id} error={field.error} />
    </div>
  );
}

SelectField[formLabelControl] = true;
