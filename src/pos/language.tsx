import brand from "@/domain/brand.json";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import es from "./languages/es.json";
import km from "./languages/km.json";

type Language = {
  label: string;
  direction: "ltr" | "rtl";
  messages: Readonly<Record<string, string>>;
  catalog: "en" | "km";
};

const languages = {
  en: { label: "English", direction: "ltr", messages: {}, catalog: "en" },
  km: { label: "ខ្មែរ", direction: "ltr", messages: km, catalog: "km" },
  es: { label: "Español", direction: "ltr", messages: es, catalog: "en" },
} satisfies Record<string, Language>;

type Code = keyof typeof languages;
const preferenceKey = `${brand.site.namespace}-pos-language`;

function initialLanguage(): Code {
  if (!brand.site.workspaceLanguages) return "en";
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(preferenceKey);
  } catch {
    // The current tab can still change its display language.
  }
  return saved && Object.hasOwn(languages, saved) ? (saved as Code) : "en";
}

const PosLanguage = createContext({
  code: "en" as Code,
  choose: (_: Code) => {},
});

export function PosLanguageProvider({ children }: { children: ReactNode }) {
  const [code, setCode] = useState(initialLanguage);
  useEffect(() => {
    document.documentElement.lang = code;
    document.documentElement.dir = languages[code].direction;
  }, [code]);

  function choose(next: Code) {
    setCode(next);
    try {
      localStorage.setItem(preferenceKey, next);
    } catch {
      // The browser may block persistence in this context.
    }
  }

  return <PosLanguage.Provider value={{ code, choose }}>{children}</PosLanguage.Provider>;
}

export function usePosCopy() {
  const { code } = useContext(PosLanguage);
  const { messages }: Language = languages[code];
  return (
    message: string,
    values?: Readonly<Record<string, string | number>>,
  ) => {
    const translated = Object.hasOwn(messages, message) ? messages[message] : message;
    return values
      ? translated.replace(/\{(\w+)\}/g, (match, name) =>
          Object.hasOwn(values, name) ? String(values[name]) : match,
        )
      : translated;
  };
}

export function usePosCatalogLanguage() {
  return languages[useContext(PosLanguage).code].catalog;
}

export function PosLanguageSelect() {
  const { code, choose } = useContext(PosLanguage);
  const t = usePosCopy();
  if (!brand.site.workspaceLanguages) return null;
  return (
    <label>
      {t("Interface language")}
      <select value={code} onChange={(event) => choose(event.target.value as Code)}>
        {Object.entries(languages).map(([id, language]) => (
          <option key={id} value={id} lang={id}>
            {language.label}
          </option>
        ))}
      </select>
    </label>
  );
}
