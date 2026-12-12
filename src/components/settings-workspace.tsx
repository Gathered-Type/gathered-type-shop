"use client";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { SelectField } from "./ui/select-field";
import { ChevronDown } from "lucide-react";
import { StaffManualRefresh } from "./staff-read";
import { staffSectionFromLocation } from "@/domain/staff-navigation";
import { writeStaffHistory } from "@/lib/staff-history";

export function SettingsSummary({ children }: { children: ReactNode }) {
  return (
    <summary>
      {children}
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
  );
}

export type SettingsState = { dirty: boolean; busy: boolean };
type Section = {
  id: string;
  label: string;
  group: string;
  content: ReactNode;
  status?: ReactNode;
  ready?: boolean;
};
export function SettingsWorkspace({
  sections,
  states,
  busy,
}: {
  sections: Section[];
  states: Record<string, SettingsState>;
  busy: boolean;
}) {
  const manual = useContext(StaffManualRefresh);
  const [sectionRefresh, setSectionRefresh] = useState(() => ({
    manual,
    revisions: {} as Record<string, number>,
  }));
  const [active, setActive] = useState("storefront");
  if (sectionRefresh.manual !== manual) {
    setSectionRefresh({
      manual,
      revisions: { ...sectionRefresh.revisions, [active]: manual },
    });
  }
  const [visited, setVisited] = useState(() => new Set(["storefront"]));
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const read = () => {
      const { pathname, hash } = window.location;
      if (staffSectionFromLocation(pathname, hash) !== "Settings") return;
      const id = hash.startsWith("#settings/")
        ? hash.slice("#settings/".length)
        : "storefront";
      const next = sections.some((s) => s.id === id) ? id : "storefront";
      setActive(next);
      setVisited((old) => (old.has(next) ? old : new Set([...old, next])));
    };
    read();
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("hashchange", read);
    };
  }, []);
  function select(id: string) {
    if (busy || id === active) return;
    setActive(id);
    setVisited((old) => new Set([...old, id]));
    writeStaffHistory("#settings/" + id);
    requestAnimationFrame(() =>
      heading.current?.focus({ preventScroll: true }),
    );
  }
  return (
    <div className="settings-workspace">
      <nav className="settings-navigation" aria-label="Settings sections">
        {[...new Set(sections.map((s) => s.group))].map((group) => (
          <div className="settings-nav-group" key={group}>
            <p>{group}</p>
            {sections
              .filter((s) => s.group === group)
              .map((s) => (
                <Button
                  key={s.id}
                  variant="ghost"
                  aria-current={s.id === active ? "page" : undefined}
                  disabled={busy}
                  onClick={() => select(s.id)}
                >
                  <span>{s.label}</span>
                  {states[s.id]?.dirty ? (
                    <span
                      className="settings-unsaved"
                      aria-label="Unsaved changes"
                    >
                      Edited
                    </span>
                  ) : null}
                </Button>
              ))}
          </div>
        ))}
      </nav>
      <label className="settings-mobile-navigation">
        Settings section
        <SelectField
          value={active}
          disabled={busy}
          onValueChange={select}
          aria-label="Settings section"
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
              {states[s.id]?.dirty ? " · edited" : ""}
            </option>
          ))}
        </SelectField>
      </label>
      <section
        className="settings-content"
        tabIndex={-1}
        ref={heading}
        aria-label={sections.find((s) => s.id === active)?.label}
      >
        {sections.map((s) =>
          visited.has(s.id) ? (
            <div
              key={s.id}
              className="settings-pane"
              data-settings-section={s.id}
              hidden={active !== s.id}
            >
              <StaffManualRefresh.Provider
                value={sectionRefresh.revisions[s.id] ?? 0}
              >
                {active === s.id ? s.status : null}
                {s.ready === undefined ? (
                  s.content
                ) : (
                  <div
                    className="settings-read-body contents"
                    hidden={s.ready === false && active === s.id}
                  >
                    {s.content}
                  </div>
                )}
              </StaffManualRefresh.Provider>
            </div>
          ) : null,
        )}
      </section>
    </div>
  );
}
