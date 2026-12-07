"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { observeLoadingRegion } from "./loading-motion";
import { TableRegion } from "./table-region";

export function LoadingRegion({
  label,
  indicator,
  busy = true,
  announce = true,
  children,
  className,
  as: Root = "div",
}: {
  label: string;
  indicator?: ReactNode;
  busy?: boolean;
  announce?: boolean;
  children?: ReactNode;
  className?: string;
  as?: "div" | "span";
}) {
  const visual = useRef<HTMLElement | null>(null);
  const showsIndicator = busy && Boolean(indicator);
  useEffect(() => {
    if (showsIndicator && visual.current)
      return observeLoadingRegion(visual.current);
  }, [showsIndicator]);
  return (
    <Root className={className}>
      <span className="sr-only" role={announce ? "status" : undefined}>
        {busy ? label : ""}
      </span>
      <Root aria-busy={busy}>
        {children}
        {showsIndicator ? (
          <Root
            ref={(element) => {
              visual.current = element;
            }}
            className="ui-loading-reveal"
            aria-hidden="true"
            inert
          >
            {indicator}
          </Root>
        ) : null}
      </Root>
    </Root>
  );
}

export function DotRing({
  size = "small",
  label,
  tone = "default",
  align = "inline",
}: {
  size?: "small" | "large";
  label?: string;
  tone?: "default" | "inverse";
  align?: "inline" | "center";
}) {
  const count = size === "large" ? 8 : 6;
  const ring = (
    <span
      className="ui-dot-ring"
      data-size={size}
      data-tone={tone}
      aria-hidden="true"
    >
      <span className="ui-dot-core" />
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className="ui-dot-ray"
          style={{ transform: `rotate(${(index * 360) / count}deg)` }}
        >
          <span
            className="ui-dot"
            style={{ animationDelay: `${(-index * 1.5) / count}s` }}
          />
        </span>
      ))}
    </span>
  );
  if (!label) return ring;
  return (
    <span className="ui-dot-label" data-align={align}>
      {ring}
      <span>{label}</span>
    </span>
  );
}

export function LoadingWait({
  label,
  size,
  align,
  className,
  announce,
}: {
  label: string;
  size?: "small" | "large";
  align?: "inline" | "center";
  className?: string;
  announce?: boolean;
}) {
  return (
    <LoadingRegion
      label={label}
      announce={announce}
      className={className}
      indicator={<DotRing label={label} size={size} align={align} />}
    />
  );
}

export function Skeleton({
  kind = "line",
  width,
  height,
}: {
  kind?: "line" | "title" | "block" | "button" | "cover";
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
}) {
  return (
    <span
      aria-hidden="true"
      className="ui-skeleton"
      data-kind={kind}
      style={{ width, height }}
    />
  );
}

export function SkeletonText({ children }: { children: string }) {
  return (
    <span
      className="ui-skeleton-text"
      data-example={children}
      aria-hidden="true"
    >
      <Skeleton />
    </span>
  );
}

export function SkeletonDataTable({
  label,
  className,
  columns,
  rows = 2,
  rowHeading = false,
  renderHeader,
}: {
  label: string;
  className?: string;
  columns: readonly (readonly [
    heading: string,
    example: string,
    ...notes: string[],
  ])[];
  rows?: number;
  rowHeading?: boolean;
  renderHeader?: (heading: string) => ReactNode;
}) {
  return (
    <TableRegion label={label}>
      <table className={className}>
        <thead>
          <tr>
            {columns.map(([heading]) =>
              renderHeader ? (
                renderHeader(heading)
              ) : (
                <th key={heading}>
                  <SkeletonText>{heading}</SkeletonText>
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row}>
              {columns.map(([heading, first, ...notes], index) => {
                const Cell = rowHeading && index === 0 ? "th" : "td";
                return (
                  <Cell key={heading} scope={Cell === "th" ? "row" : undefined}>
                    <SkeletonText>{first}</SkeletonText>
                    {notes.map((line) => (
                      <small key={line}>
                        <SkeletonText>{line}</SkeletonText>
                      </small>
                    ))}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </TableRegion>
  );
}

export function SkeletonForm({
  fields = 3,
  columns = 1,
  button = true,
}: {
  fields?: number;
  columns?: 1 | 2;
  button?: boolean;
}) {
  return (
    <div className="ui-skeleton-form" aria-hidden="true">
      <div className="ui-skeleton-fields" data-columns={columns}>
        {Array.from({ length: fields }, (_, i) => (
          <div className="ui-skeleton-stack" key={i}>
            <Skeleton width="min(35%, 110px)" />
            <Skeleton kind="button" />
          </div>
        ))}
      </div>
      {button ? <Skeleton kind="button" width={128} /> : null}
    </div>
  );
}
