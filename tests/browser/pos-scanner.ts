import type { Page } from "@playwright/test";

export const scannerNotice =
  "Barcode scanned outside the scan box. Check the field you were in and correct it if needed. Then tap the scan box and scan again.";
export const scannerBarcode = "9789999999991";
export const humanKeyDelay = 65;

type Scan = {
  code?: string;
  splitAfter?: number;
  enterDelay?: number;
  enter?: boolean;
  suffix?: "Enter" | "Space";
};

export const displacedScans: Scan[] = [
  {},
  ...Array.from({ length: scannerBarcode.length - 1 }, (_, index) => ({
    splitAfter: index + 1,
  })),
  { enterDelay: 400 },
  { code: `]C1${scannerBarcode}+` },
];

// Install the clock once per page before using this helper. Freezing it makes
// a burst independent of the time Playwright needs to deliver individual keys.
export async function sendPosScan(
  page: Page,
  {
    code = scannerBarcode,
    splitAfter,
    enterDelay,
    enter = true,
    suffix = "Enter",
  }: Scan = {},
) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 1_000));
  try {
    for (const [index, key] of [...code].entries()) {
      if (index) await page.clock.runFor(index === splitAfter ? 110 : 8);
      await page.keyboard.type(key);
    }
    if (enter) {
      await page.clock.runFor(enterDelay ?? 8);
      await page.keyboard.press(suffix);
    }
    await page.clock.runFor(501);
  } finally {
    await page.clock.resume();
  }
}
