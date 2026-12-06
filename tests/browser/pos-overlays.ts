import type { BrowserContext, Locator } from "@playwright/test";
import { expect } from "@playwright/test";

export async function disableNativePosOverlays(context: BrowserContext) {
  await context.addInitScript(() => {
    for (const name of [
      "popover",
      "showPopover",
      "hidePopover",
      "togglePopover",
    ])
      Reflect.deleteProperty(HTMLElement.prototype, name);
    for (const name of ["popoverTargetElement", "popoverTargetAction"]) {
      Reflect.deleteProperty(HTMLButtonElement.prototype, name);
      Reflect.deleteProperty(HTMLInputElement.prototype, name);
    }
    // The modern engine still hides [popover] through its UA stylesheet.
    // Strip the attribute at write time to emulate an engine that ignores it.
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (name.toLowerCase() !== "popover")
        setAttribute.call(this, name, value);
    };
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (feature: string, value?: string) => {
      if (
        /anchor-name|position-anchor|position-area|:popover-open/.test(feature)
      )
        return false;
      return value === undefined ? supports(feature) : supports(feature, value);
    };
  });
}

export async function expectPosPopupInViewport(option: Locator) {
  await expect(option).toBeInViewport();
  await expect
    .poll(() =>
      option.evaluate((row) => {
        const box = row.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return hit !== null && row.contains(hit);
      }),
    )
    .toBe(true);
}
