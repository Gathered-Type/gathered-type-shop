const SCAN_EPISODE_GAP_MS = 150;
const FAST_KEY_GAP_MS = 35;
const MIN_FAST_KEYS = 6;
const SCAN_SUFFIX_WINDOW_MS = 500;
const SCAN_FIELD = "[data-pos-scan-input]";
const TEXT_FIELD =
  'textarea, input:not([type]), input:is([type=text], [type=search], [type=tel], [type=email], [type=url], [type=password], [type=number]), [contenteditable]:not([contenteditable="false"])';

export function protectTillKeyboard(onScan: () => void) {
  let lastKeyAt = -Infinity;
  let fastKeys = 0;
  let scanned = false;
  let blockedUntil = -Infinity;
  let blockSpaceRelease = false;

  function block(event: KeyboardEvent) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function keydown(event: KeyboardEvent) {
    blockSpaceRelease = false;
    const { key, target } = event;
    if (
      !(target instanceof Element) ||
      target.closest(SCAN_FIELD) ||
      event.isComposing ||
      event.keyCode === 229
    )
      return;

    const now = performance.now();
    if (
      !event.repeat &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      Array.from(key).length === 1
    ) {
      const gap = now - lastKeyAt;
      const fast = gap <= FAST_KEY_GAP_MS;
      lastKeyAt = now;
      if (gap > SCAN_EPISODE_GAP_MS) scanned = false;
      fastKeys = fast ? fastKeys + 1 : 1;
      if (!scanned && fastKeys >= MIN_FAST_KEYS) {
        scanned = true;
        onScan();
      }
      if (scanned && fast) blockedUntil = now + SCAN_SUFFIX_WINDOW_MS;
    }

    if (
      now <= blockedUntil &&
      (key === "Enter" ||
        key === "Tab" ||
        (key === " " && !target.closest(TEXT_FIELD)))
    ) {
      blockSpaceRelease = key === " ";
      lastKeyAt = -Infinity;
      scanned = false;
      block(event);
    }
  }

  function keyup(event: KeyboardEvent) {
    if (event.key !== " ") return;
    const blockedPress = blockSpaceRelease;
    blockSpaceRelease = false;
    if (performance.now() > blockedUntil) return;

    const target = event.target;
    if (
      blockedPress ||
      (target instanceof Element &&
        !target.closest(SCAN_FIELD) &&
        !target.closest(TEXT_FIELD))
    )
      block(event);
  }

  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", keyup, true);
  return () => {
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", keyup, true);
  };
}
