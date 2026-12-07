"use client";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  sortList,
  sortOptions,
  type ListSortField,
  type SortValue,
} from "@/domain/list-sorting";
import { SelectField } from "./ui/select-field";
import { Button } from "./ui/button";
import { SkeletonText } from "./ui/loading";

const sortHeadingButton =
  "staff-sort-button min-h-12 w-full justify-start gap-1.5 rounded-none px-4 py-2.5 text-xs font-semibold leading-normal focus-visible:ring-2 focus-visible:ring-inset [&_svg]:size-3.5";

export function StaffSortHeaderSkeleton({ label }: { label: string }) {
  return (
    <th scope="col" className="staff-sort-heading">
      <Button
        variant="ghost"
        size="inline"
        className={sortHeadingButton}
        disabled
      >
        <span>
          <SkeletonText>{label}</SkeletonText>
        </span>
        <ArrowUpDown className="invisible" aria-hidden="true" />
      </Button>
    </th>
  );
}

function StaffSortHeader({
  field,
  label,
  sort,
  onChange,
  focus,
}: {
  field: string;
  label: string;
  sort: string;
  onChange: (sort: string) => void;
  focus: RefObject<string | null>;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [activeField, direction] = sort.split(":");
  const active = activeField === field;
  const next = active && direction === "asc" ? "desc" : "asc";
  const Icon = active
    ? direction === "asc"
      ? ArrowUp
      : ArrowDown
    : ArrowUpDown;
  useLayoutEffect(() => {
    if (focus.current !== field) return;
    if (document.activeElement === document.body)
      ref.current?.focus({ preventScroll: true });
    focus.current = null;
  }, [field, sort, focus]);
  return (
    <th
      scope="col"
      className="staff-sort-heading"
      aria-sort={
        active ? (direction === "asc" ? "ascending" : "descending") : undefined
      }
    >
      <Button
        ref={ref}
        type="button"
        variant="ghost"
        size="inline"
        className={sortHeadingButton}
        aria-label={`${label}: sort ${next === "asc" ? "ascending" : "descending"}`}
        onClick={() => {
          focus.current = field;
          onChange(`${field}:${next}`);
        }}
      >
        <span>{label}</span>
        <Icon aria-hidden="true" />
      </Button>
    </th>
  );
}

export function useStaffSortHeaders(
  sort: string,
  onChange: (sort: string) => void,
) {
  const focus = useRef<string | null>(null);
  return (field: string, label: string) => (
    <StaffSortHeader
      key={field}
      field={field}
      label={label}
      sort={sort}
      onChange={onChange}
      focus={focus}
    />
  );
}

export function StaffSort({
  label,
  value,
  onChange,
  fields,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  fields: readonly ListSortField[];
}) {
  return (
    <div className="staff-list-sort">
      <span>Sort by</span>
      <SelectField
        aria-label={`Sort ${label} by`}
        value={value}
        onValueChange={onChange}
      >
        {sortOptions(fields).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
    </div>
  );
}

export function useStaffListSort<T>(
  label: string,
  rows: readonly T[],
  fields: readonly (ListSortField & { value: (row: T) => SortValue })[],
  initial: string,
) {
  const [sort, setSort] = useState(initial);
  const header = useStaffSortHeaders(sort, setSort);
  return {
    header,
    rows: sortList(
      rows,
      sort,
      Object.fromEntries(fields.map((field) => [field.key, field.value])),
    ),
    control: (
      <StaffSort
        label={label}
        value={sort}
        onChange={setSort}
        fields={fields}
      />
    ),
  };
}
