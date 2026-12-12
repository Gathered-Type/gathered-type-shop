// Entry positions let a canceled Back/Forward restore the prior entry
// without adding a duplicate or throwing away the browser's Forward stack.
const positionKey = "staffWorkspacePosition";
let observedPosition: number | undefined;
let observedUrl = "";
let restoring = false;

export function writeStaffHistory(
  url: string,
  mode: "push" | "replace" = "push",
) {
  const position = window.history.state?.[positionKey] ?? observedPosition ?? 0;
  const nextPosition = mode === "push" ? position + 1 : position;
  const state = { [positionKey]: nextPosition };
  if (mode === "push") window.history.pushState(state, "", url);
  else window.history.replaceState(state, "", url);
  observedPosition = nextPosition;
  observedUrl = window.location.href;
}

export function observeStaffHistory() {
  const state = window.history.state;
  const position = state?.[positionKey];
  if (typeof position === "number") {
    observedPosition = position;
  } else {
    observedPosition ??= 0;
    window.history.replaceState(
      { ...state, [positionKey]: observedPosition },
      "",
    );
  }
  observedUrl = window.location.href;
}

export function staffHistoryIsRestoring() {
  if (window.location.href === observedUrl) restoring = false;
  return restoring;
}

export function restoreStaffHistory() {
  const destination = window.history.state?.[positionKey];
  if (
    typeof destination === "number" &&
    observedPosition !== undefined &&
    destination !== observedPosition
  ) {
    restoring = true;
    window.history.go(observedPosition - destination);
  } else if (observedUrl) {
    // Some older links create unmarked fragment entries.
    writeStaffHistory(observedUrl, "replace");
  }
}
