"use client";

import brand from "@/domain/brand.json";

import {
  Calendar as Root,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import { toISODate } from "@ui-sdk/core/date";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "./button";

export const BUSINESS_TIME_ZONE = brand.operations.timeZone;
const toDate = (iso: string) => new Date(`${iso}T12:00:00`);
const monthOf = (date?: Date) => date && toISODate(date)?.slice(0, 7);
const englishWeekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const englishDay = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  year: "numeric",
});

function englishDayLabel(date: Date, today: boolean, selected: boolean) {
  const day = date.getDate();
  const suffix =
    day >= 11 && day <= 13
      ? "th"
      : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  const parts = englishDay.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value;
  return `${today ? "Today, " : ""}${part("weekday")}, ${part("month")} ${day}${suffix}, ${part("year")}${selected ? ", selected" : ""}`;
}

type CalendarProps = {
  selected?: Date;
  defaultMonth?: Date;
  min?: string;
  max?: string;
  language?: string;
  autoFocus?: boolean;
  onSelect: (day: Date | undefined) => void;
};

export function Calendar(props: CalendarProps) {
  const { defaultMonth, autoFocus, min, max, language, selected, onSelect } =
    props;
  const english = !language || /^en(?:-|$)/i.test(language);
  const grid = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    if (!autoFocus) return;
    const day = grid.current?.querySelector<HTMLElement>('[tabindex="0"]');
    day?.focus({ preventScroll: true });
  }, [autoFocus]);

  const value = selected ? (toISODate(selected) ?? null) : null;

  const nav = cn(
    buttonVariants({ variant: "ghost" }),
    "h-[var(--cell-size)] w-[var(--cell-size)] select-none p-0 aria-disabled:opacity-50",
  );
  return (
    <Root
      mode="single"
      value={value}
      defaultMonth={monthOf(defaultMonth)}
      timeZone={BUSINESS_TIME_ZONE}
      locale={english ? "en-US-u-ca-gregory-nu-latn" : language}
      weekStartsOn={brand.operations.weekStartsOn as 0 | 1 | 2 | 3 | 4 | 5 | 6}
      weekdayFormat="short"
      showOutsideDays
      min={min}
      max={max}
      onValueChange={(next) =>
        onSelect(typeof next === "string" ? toDate(next) : undefined)
      }
      className={cn(
        "bg-background group/calendar px-0.5 py-3 sm:px-3 [--cell-size:2.75rem] w-fit rdp-root",
      )}
    >
      <div
        className={cn("relative flex flex-col gap-4 md:flex-row rdp-months")}
      >
        <div className={cn("flex w-full flex-col gap-4 rdp-month")}>
          <nav
            aria-label="Navigation bar"
            className={cn(
              "absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1 rdp-nav",
            )}
          >
            <CalendarPrevious
              aria-label={
                language?.startsWith("km")
                  ? "ខែមុន"
                  : "Go to the Previous Month"
              }
              className={cn(nav, "rdp-button_previous")}
            >
              <ChevronLeft aria-hidden className="size-4" />
            </CalendarPrevious>
            <CalendarNext
              aria-label={
                language?.startsWith("km")
                  ? "ខែបន្ទាប់"
                  : "Go to the Next Month"
              }
              className={cn(nav, "rdp-button_next")}
            >
              <ChevronRight aria-hidden className="size-4" />
            </CalendarNext>
          </nav>
          <CalendarHeading
            render={<div />}
            className={cn(
              "flex h-[var(--cell-size)] w-full items-center justify-center px-[var(--cell-size)] rdp-month_caption",
            )}
          />
          <CalendarGrid
            ref={grid}
            className={cn(
              "w-full border-separate border-spacing-0 rdp-month_grid",
            )}
          >
            <CalendarWeekdays>
              {(index) => (
                <CalendarWeekday
                  index={index}
                  className={cn(
                    "text-muted-foreground rounded-md flex-1 font-normal text-sm select-none rdp-weekday",
                  )}
                >
                  {english
                    ? (state) => englishWeekdays[state.weekday]
                    : undefined}
                </CalendarWeekday>
              )}
            </CalendarWeekdays>
            <CalendarWeeks className="ui-sdk-calendar-weeks">
              {(cell) => (
                <CalendarDay
                  value={cell.date}
                  className={cn(
                    "group/day relative aspect-square h-full w-full select-none p-0 text-center rdp-day",
                  )}
                  render={(attrs, state) => {
                    const {
                      children,
                      role,
                      "aria-selected": selected,
                      ...button
                    } = attrs;
                    return (
                      <td
                        role={role}
                        aria-selected={selected}
                        className={cn(
                          "w-[var(--cell-size)]",
                          state.outside && "text-muted-foreground",
                          state.today &&
                            !state.selected &&
                            "bg-accent text-accent-foreground rounded-md",
                          state.disabled && "text-muted-foreground opacity-50",
                        )}
                      >
                        <button
                          {...button}
                          type="button"
                          role={undefined}
                          data-iso-day={cell.date}
                          data-day={toDate(cell.date).toLocaleDateString()}
                          data-selected-single={state.selected}
                          aria-label={
                            english
                              ? englishDayLabel(
                                  toDate(cell.date),
                                  state.today,
                                  state.selected,
                                )
                              : button["aria-label"]
                          }
                          className={cn(
                            buttonVariants({ variant: "ghost", size: "icon" }),
                            "flex aspect-square h-auto w-full min-w-[var(--cell-size)] flex-col gap-1 font-normal leading-none data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground",
                          )}
                        >
                          {children}
                        </button>
                      </td>
                    );
                  }}
                />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </div>
      </div>
    </Root>
  );
}
