import { analyticsOptOutKey } from "./shop-fixture";
import { test, expect, type BrowserContext } from "@playwright/test";
const production = process.env.GOOGLE_TAG_TEST_BASE_URL;
const userAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36";
const id = "G-EXAMPLETEST";
async function isolate(context: BrowserContext) {
  const scripts: string[] = [];
  await context.route(
    /https:\/\/[^/]*(?:googletagmanager\.com|google-analytics\.com|analytics\.google\.com)\//,
    async (route) => {
      if (
        route
          .request()
          .url()
          .startsWith("https://www.googletagmanager.com/gtag/js?")
      ) {
        scripts.push(route.request().url());
        // Exercise Next's real script loader without sending traffic to the live property.
        await route.fulfill({
          contentType: "text/javascript",
          body: "window.__googleTagFixtureLoaded = true;",
        });
      } else await route.abort();
    },
  );
  await context.route("**/analytics-api/events", (route) =>
    route.fulfill({ json: { accepted: [] } }),
  );
  return scripts;
}
test("the local beta never loads the production Google tag", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, userAgent });
  const scripts = await isolate(context);
  try {
    const page = await context.newPage();
    await page.goto("/en");
    await expect(page.locator(".book").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(
      page.locator('script[src*="googletagmanager.com"]'),
    ).toHaveCount(0);
    expect(scripts).toEqual([]);
  } finally {
    await context.close();
  }
});
test("the production-only public tag loads once and respects private routes and preferences", async ({
  browser,
}) => {
  test.skip(
    !production,
    "Set GOOGLE_TAG_TEST_BASE_URL to the isolated local production-mode fixture.",
  );
  const context = await browser.newContext({ baseURL: production, userAgent });
  const scripts = await isolate(context);
  try {
    const page = await context.newPage();
    await page.goto("/en");
    await expect
      .poll(() => page.evaluate(() => (window as any).__googleTagFixtureLoaded))
      .toBe(true);
    await expect(page.locator("#shop-google-tag")).toHaveAttribute(
      "data-nscript",
      "afterInteractive",
    );
    expect(scripts).toEqual([
      `https://www.googletagmanager.com/gtag/js?id=${id}`,
    ]);
    const config = () =>
      page.evaluate(() =>
        (window as any).dataLayer
          .map((a: any) => Array.from(a))
          .filter((a: any) => a[0] === "config"),
      );
    await expect.poll(config).toEqual([
      [
        "config",
        id,
        {
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
        },
      ],
    ]);
    await page.locator(".book h3 a").first().click();
    await expect(page).toHaveURL(/\/en\/product\//);
    expect(scripts).toHaveLength(1);
    await expect.poll(config).toHaveLength(1);
    const disabled = () =>
      page.evaluate((id) => (window as any)[`ga-disable-${id}`], id);
    await page.evaluate(({ analyticsOptOutKey }) => {
      localStorage.setItem(analyticsOptOutKey, "true");
      window.dispatchEvent(new Event("shop-analytics-preference"));
    }, { analyticsOptOutKey });
    await expect.poll(disabled).toBe(true);
    await page.evaluate(({ analyticsOptOutKey }) => {
      localStorage.setItem(analyticsOptOutKey, "false");
      window.dispatchEvent(new Event("shop-analytics-preference"));
    }, { analyticsOptOutKey });
    await expect.poll(disabled).toBe(false);
    // Next's native history integration changes scope without reloading the document.
    await page.evaluate(() =>
      history.pushState(null, "", "/en/orders/private-test#private-token"),
    );
    await expect.poll(disabled).toBe(true);
    expect(scripts).toHaveLength(1);
    for (const path of [
      "/staff",
      "/admin",
      "/pos/index.html",
      "/en/orders/private-test#private-token",
      "/en/analytics-preferences",
    ]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(
        page.locator('script[src*="googletagmanager.com"]'),
      ).toHaveCount(0);
    }
    expect(scripts).toHaveLength(1);
  } finally {
    await context.close();
  }
});
for (const signal of ["dnt", "gpc", "opt-out"] as const)
  test(`Google tag is absent with ${signal} before a public production visit`, async ({
    browser,
  }) => {
    test.skip(
      !production,
      "Requires the isolated local production-mode fixture.",
    );
    const context = await browser.newContext({
      baseURL: production,
      userAgent,
      extraHTTPHeaders: signal === "dnt" ? { DNT: "1" } : {},
    });
    const scripts = await isolate(context);
    await context.addInitScript(({ value: signal, analyticsOptOutKey }) => {
      if (signal === "gpc")
        Object.defineProperty(navigator, "globalPrivacyControl", {
          value: true,
        });
      if (signal === "opt-out")
        localStorage.setItem(analyticsOptOutKey, "true");
    }, { value: signal, analyticsOptOutKey });
    try {
      const page = await context.newPage();
      await page.goto("/km");
      await expect(page.locator(".book").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(
        page.locator('script[src*="googletagmanager.com"]'),
      ).toHaveCount(0);
      expect(scripts).toEqual([]);
    } finally {
      await context.close();
    }
  });
