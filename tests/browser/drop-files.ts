import type { Locator, Page } from "@playwright/test";

export type DroppedFile = { name: string; mimeType: string; buffer: Buffer };

const encode = (files: DroppedFile[]) =>
  files.map((f) => ({
    name: f.name,
    mimeType: f.mimeType,
    base64: f.buffer.toString("base64"),
  }));

/** Drags real files onto an element and drops them, as the browser does. */
export async function dropFiles(target: Locator, files: DroppedFile[]) {
  const dataTransfer = await target.page().evaluateHandle((items) => {
    const transfer = new DataTransfer();
    for (const item of items)
      transfer.items.add(
        new File(
          [Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0))],
          item.name,
          { type: item.mimeType },
        ),
      );
    return transfer;
  }, encode(files));
  for (const type of ["dragenter", "dragover", "drop"])
    await target.dispatchEvent(type, { dataTransfer });
}

/**
 * Drops a file on the page itself, outside any drop zone. Returns whether the
 * page cancelled the browser's default (opening the file and leaving).
 */
export function dropOutside(page: Page, file: DroppedFile) {
  return page.evaluate(
    (item) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(
          [Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0))],
          item.name,
          { type: item.mimeType },
        ),
      );
      const fire = (type: string) => {
        const event = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return { dragover: fire("dragover"), drop: fire("drop") };
    },
    encode([file])[0],
  );
}
