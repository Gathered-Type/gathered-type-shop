"use client";
import {
  Component,
  Suspense,
  lazy,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { LoadingRegion } from "./ui/loading";
import { Button } from "./ui/button";

class SectionBoundary extends Component<
  { label: string; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert">
        <h2>{this.props.label}</h2>
        <p>This section could not open. Check your connection and try again.</p>
        <p>You can still use the rest of the workspace.</p>
        <Button onClick={this.props.onRetry}>Try opening again</Button>
      </div>
    );
  }
}

// Each screen stays lazy; its parent owns when to keep it mounted. A rejected lazy import is
// cached by React, so only an explicit retry creates a fresh lazy component and
// boundary. Never reload the workspace or replay a settings operation here.
export function lazyStaffSection<Props extends object>(
  label: string,
  load: () => Promise<{ default: ComponentType<Props> }>,
  indicator: ReactNode | ((props: Props) => ReactNode),
) {
  return function LazyStaffSection(props: Props) {
    const [attempt, setAttempt] = useState(() => ({
      Content: lazy(load),
      id: 0,
    }));
    const { Content, id } = attempt;
    return (
      <SectionBoundary
        key={id}
        label={label}
        onRetry={() =>
          setAttempt((old) => ({ Content: lazy(load), id: old.id + 1 }))
        }
      >
        <Suspense
          fallback={
            <LoadingRegion
              className="staff-lazy-section"
              label={`Loading ${label}…`}
              indicator={
                typeof indicator === "function" ? indicator(props) : indicator
              }
            />
          }
        >
          <Content {...props} />
        </Suspense>
      </SectionBoundary>
    );
  };
}
