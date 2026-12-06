let visibility: IntersectionObserver | undefined;

/** Observe only placeholders. Changing the rest of the page needs no work. */
export function observeLoadingRegion(element: Element) {
  visibility ??= new IntersectionObserver((entries) => {
    for (const entry of entries)
      entry.target.toggleAttribute(
        "data-loading-offscreen",
        !entry.isIntersecting,
      );
  });
  const observer = visibility;
  observer.observe(element);
  return () => observer.unobserve(element);
}

/** Pause looping decoration when the document is backgrounded. */
export function watchLoadingMotion() {
  const root = document.documentElement;
  const updateVisibility = () =>
    root.toggleAttribute("data-loading-paused", document.hidden);
  updateVisibility();
  document.addEventListener("visibilitychange", updateVisibility);
  return () => {
    document.removeEventListener("visibilitychange", updateVisibility);
    root.removeAttribute("data-loading-paused");
  };
}
