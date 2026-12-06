"use client";

import {
  createContext,
  Children,
  isValidElement,
  useContext,
  useId,
  useRef,
  useState,
  type ComponentProps,
} from "react";

export const formLabelControl = Symbol("formLabelControl");

type Issue = { id: string; label: string; message: string };
type FieldProblem = { name: string; message: string };
const FormContext = createContext<{ language: string; issues: Issue[] } | null>(null);

function fieldLabel(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const label =
    field.getAttribute("aria-label") ||
    [...(field.labels || [])]
      .map((label) => {
        const copy = label.cloneNode(true) as HTMLElement;
        copy
          .querySelectorAll(
            "input, textarea, select, button, small, [aria-hidden], .ui-field-error, .ui-field-hint",
          )
          .forEach((node) => node.remove());
        return copy.textContent?.trim();
      })
      .join(" ");
  return label || field.name;
}

function message(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, km: boolean) {
  const v = field.validity;
  if (v.valueMissing)
    return field.type === "checkbox"
      ? km
        ? "សូមធីកប្រអប់នេះដើម្បីបន្ត។"
        : "Select this checkbox to continue."
      : field.type === "radio" || field.tagName === "SELECT"
        ? km
          ? "សូមជ្រើសរើសជម្រើសមួយ។"
          : "Choose an option."
        : km
          ? "សូមបំពេញព័ត៌មាននេះ។"
          : "Enter a value for this field.";
  if (v.typeMismatch && field.type === "email")
    return km ? "សូមបញ្ចូលអ៊ីមែលត្រឹមត្រូវ ដូចជា name@example.com។" : "Enter an email address, like name@example.com.";
  if (v.typeMismatch && field.type === "url")
    return km ? "សូមបញ្ចូលតំណពេញលេញ ដោយចាប់ផ្តើមពី https://។" : "Enter a full web address starting with https://.";
  if (v.tooShort && !(field instanceof HTMLSelectElement))
    return km ? `សូមបញ្ចូលយ៉ាងតិច ${field.minLength} តួអក្សរ។` : `Use at least ${field.minLength} characters.`;
  if (v.tooLong && !(field instanceof HTMLSelectElement))
    return km ? `សូមប្រើមិនលើស ${field.maxLength} តួអក្សរ។` : `Use no more than ${field.maxLength} characters.`;
  if (field instanceof HTMLInputElement) {
    if (v.rangeUnderflow) return km ? `សូមបញ្ចូលតម្លៃចាប់ពី ${field.min} ឡើងទៅ។` : `Enter ${field.min} or more.`;
    if (v.rangeOverflow) return km ? `សូមបញ្ចូលតម្លៃមិនលើស ${field.max}។` : `Enter ${field.max} or less.`;
    if (v.stepMismatch && (!field.step || field.step === "1"))
      return km ? "សូមបញ្ចូលចំនួនគត់។" : "Enter a whole number.";
    if (v.stepMismatch) return km ? `សូមបញ្ចូលលេខជាចន្លោះ ${field.step}។` : `Use increments of ${field.step}.`;
    if (v.badInput) return km ? "សូមបញ្ចូលលេខត្រឹមត្រូវ។" : "Enter a valid number.";
  }
  return km ? "សូមពិនិត្យព័ត៌មាននេះតាមការណែនាំ។" : "Check this value against the instructions for this field.";
}

/** Keeps HTML constraints; replaces browser-language tooltips with linked errors. */
export function Form({
  children,
  onSubmit,
  onChangeCapture,
  onReset,
  noValidate,
  validate: validateValues,
  lang = "en",
  instructions,
  translateCopy,
  ...props
}: ComponentProps<"form"> & {
  instructions?: string | false;
  translateCopy?: (english: string, khmer: string) => string;
  validate?: (form: HTMLFormElement) => FieldProblem[];
}) {
  const [issues, setIssues] = useState<Issue[]>([]);
  const attempted = useRef(false);
  const prefix = useId();
  const km = lang === "km";
  const parts = Children.toArray(children);
  const first = parts[0];
  const headingFirst = isValidElement(first) && typeof first.type === "string" && /^h[1-6]$/.test(first.type);
  function validate(form: HTMLFormElement) {
    const next: Issue[] = [];
    for (const [index, field] of [...form.elements].entries()) {
      if (!(
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLSelectElement
      ))
        continue;
      if (!field.willValidate || field.validity.valid) continue;
      if (
        field.type === "radio" &&
        next.some(
          (issue) =>
            issue.id ===
            form.querySelector<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(field.name)}"]`)?.id,
        )
      )
        continue;
      // Radix's hidden native select is represented by its visible trigger.
      const trigger = field.closest(".ui-select-field")?.querySelector<HTMLButtonElement>("[role=combobox]");
      const target = trigger || field;
      if (!target.id) target.id = `${prefix}-field-${index}`;
      next.push({
        id: target.id,
        label: trigger?.getAttribute("aria-label") || fieldLabel(field),
        message: translateCopy
          ? translateCopy(message(field, false), message(field, true))
          : message(field, km),
      });
    }
    for (const problem of validateValues?.(form) || []) {
      const field = form.elements.namedItem(problem.name);
      if (!(field instanceof HTMLElement) || next.some((issue) => issue.id === field.id)) continue;
      if (!field.id) field.id = `${prefix}-custom-${next.length}`;
      next.push({
        id: field.id,
        label: field instanceof HTMLInputElement ? fieldLabel(field) : problem.name,
        message: problem.message,
      });
    }
    setIssues(next);
    return next;
  }
  return (
    <FormContext.Provider value={{ language: lang, issues }}>
      <form
        {...props}
        lang={lang}
        noValidate
        onSubmit={(event) => {
          if (!noValidate) {
            attempted.current = true;
            const next = validate(event.currentTarget);
            if (next.length) {
              event.preventDefault();
              document.getElementById(next[0].id)?.focus();
              return;
            }
          }
          onSubmit?.(event);
        }}
        onChangeCapture={(event) => {
          if (attempted.current && !noValidate) {
            const form = event.currentTarget;
            queueMicrotask(() => {
              if (form.isConnected) validate(form);
            });
          }
          onChangeCapture?.(event);
        }}
        onReset={(event) => {
          attempted.current = false;
          setIssues([]);
          onReset?.(event);
        }}
      >
        {headingFirst ? first : null}
        {instructions !== false && props.role !== "search" ? (
          <p className={`ui-form-instructions${instructions ? " ui-form-instructions-custom" : ""}`}>
            {instructions || (
              <>
                <span className="ui-required-symbol" aria-hidden="true">
                  *
                </span>{" "}
                {km ? "ចាំបាច់" : "Required"}
              </>
            )}
          </p>
        ) : null}
        {issues.length ? (
          <div className="ui-form-errors" role="alert">
            <p>
              <strong>
                {translateCopy?.("Check the following details:", "សូមពិនិត្យព័ត៌មានខាងក្រោម៖") ||
                  (km ? "សូមពិនិត្យព័ត៌មានខាងក្រោម៖" : "Check the following details:")}
              </strong>
            </p>
            <ul>
              {issues.map((issue) => (
                <li key={issue.id}>
                  <a
                    href={`#${issue.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document.getElementById(issue.id)?.focus();
                    }}
                  >
                    {issue.label ? `${issue.label}: ` : ""}
                    {issue.message}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {headingFirst ? parts.slice(1) : children}
      </form>
    </FormContext.Provider>
  );
}

export function useFormField(id?: string, description?: string) {
  const generated = useId();
  const form = useContext(FormContext);
  const fieldId = id || generated;
  const error = form?.issues.find((issue) => issue.id === fieldId)?.message;
  return {
    id: fieldId,
    error,
    describedBy: [description, error && `${fieldId}-error`].filter(Boolean).join(" ") || undefined,
    inForm: !!form,
  };
}

export function FieldError({ id, error }: { id: string; error?: string }) {
  return error ? (
    <span id={`${id}-error`} className="ui-field-error">
      {error}
    </span>
  ) : null;
}

export function RequiredKey({ lang = "en", label }: { lang?: string; label?: string }) {
  return (
    <p className="ui-form-instructions ui-form-required-key">
      <span className="ui-required-symbol" aria-hidden="true">
        *
      </span>{" "}
      {label || (lang === "km" ? "ចាំបាច់" : "Required")}
    </p>
  );
}
