import es from "./es";

type StaffLanguagePack = {
  label: string;
  direction: "ltr" | "rtl";
  messages: Readonly<Record<string, string>>;
};

export const staffLanguages = {
  en: { label: "English", direction: "ltr", messages: {} },
  es: { label: "Español", direction: "ltr", messages: es },
} satisfies Record<string, StaffLanguagePack>;

export type StaffLocale = keyof typeof staffLanguages;
export const staffLanguageCookie = "shop-staff-language";

export function resolveStaffLocale(value: string | undefined): StaffLocale {
  return value && Object.hasOwn(staffLanguages, value) ? (value as StaffLocale) : "en";
}

export function staffMessage(
  locale: StaffLocale,
  source: string,
  values: Record<string, string | number> = {},
) {
  const { messages }: StaffLanguagePack = staffLanguages[locale];
  const message = Object.hasOwn(messages, source) ? messages[source] : source;
  return message.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}
