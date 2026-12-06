import type { BrowserContext, Page } from "@playwright/test";
import { DOWNLOAD_ACCESS_KEY } from "../../src/domain/download-signups";
/** A browser that already signed up for downloads, as returning readers are. */
export async function rememberDownloadSignup(target: Page | BrowserContext) {
  await target.addInitScript(
    ([key, at]) => localStorage.setItem(key, JSON.stringify({ at })),
    [DOWNLOAD_ACCESS_KEY, Date.now()] as const,
  );
}
