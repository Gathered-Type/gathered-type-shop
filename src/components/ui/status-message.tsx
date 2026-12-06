import { CircleX, Clock3, Info, TriangleAlert } from "lucide-react";
import { CircleCheck } from "./preserved-icons";
import type { ReactNode } from "react";

const icons = {
  success: CircleCheck,
  info: Info,
  progress: Clock3,
  warning: TriangleAlert,
  error: CircleX,
};

export type StatusTone = keyof typeof icons;

export function StatusIcon({ tone }: { tone: StatusTone }) {
  const Icon = icons[tone];
  return <Icon className="status-icon" size={18} aria-hidden="true" />;
}

export function StatusMessage({
  children,
  tone = "success",
  inPanel = false,
  className = "",
}: {
  children: ReactNode;
  tone?: StatusTone;
  inPanel?: boolean;
  className?: string;
}) {
  return (
    <p
      className={`status-message${inPanel ? "" : " status-surface"}${className ? ` ${className}` : ""}`}
      data-tone={tone}
      role={tone === "error" ? "alert" : "status"}
    >
      {children ? (
        <>
          <StatusIcon tone={tone} />
          <span>{children}</span>
        </>
      ) : null}
    </p>
  );
}
