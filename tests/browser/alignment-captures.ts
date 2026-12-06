import { expect, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { measureAlignment } from "./alignment-geometry";

export function localAlignmentOrigin(baseURL: string) {
  const origin = new URL(baseURL);
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(origin.hostname);
  return origin.origin;
}

export function captureAlignment(
  page: Page,
  surface: "storefront" | "till",
  size: string,
  locale: string,
  group: string,
) {
  const directory = process.env.SHOP_ALIGNMENT_CAPTURES;
  const reportOnly = process.env.SHOP_ALIGNMENT_BASELINE === "1";
  if (reportOnly && !directory)
    throw new Error("Recording a baseline requires SHOP_ALIGNMENT_CAPTURES.");
  const results: Record<string, string[]> = {};
  const prefix = [surface, locale, size, group].join("-");
  return {
    async screen(name: string, keepScroll = false) {
      if (!keepScroll) await page.evaluate(() => window.scrollTo(0, 0));
      const findings = await measureAlignment(page, surface);
      results[name] = findings;
      if (directory)
        await page.screenshot({
          path: join(directory, prefix, name + ".png"),
          fullPage: !keepScroll,
          animations: "disabled",
          caret: "hide",
        });
      if (!reportOnly)
        expect
          .soft(
            findings,
            `${surface} / ${locale} / ${size} / ${name}\n${findings.join("\n")}`,
          )
          .toEqual([]);
    },
    async save() {
      if (directory) {
        await mkdir(directory, { recursive: true });
        await writeFile(
          join(directory, prefix + ".json"),
          JSON.stringify(results, null, 2) + "\n",
        );
      }
    },
  };
}
