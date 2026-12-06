import { expect, test, chromium, webkit, type Locator } from "@playwright/test";

const font = (element: Locator) =>
  element.evaluate((node) => getComputedStyle(node).fontFamily);

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} storefront filters retain Khmer typography, selection and focus at shop widths`, async ({
    baseURL,
  }) => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ baseURL, reducedMotion: "reduce" });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        // WebKit reports the existing Chromium keyboard viewport hint as an error.
        if (
          message.type() === "error" &&
          message.text() !==
            'Viewport argument key "interactive-widget" not recognized and ignored.'
        )
          errors.push(message.text());
      });
      await page.goto("/km/category/children");
      const sort = page
        .locator(".catalog-controls")
        .getByRole("combobox")
        .last();
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await sort.scrollIntoViewIfNeeded();
        const before = await sort.boundingBox();
        await sort.press("Space");
        const list = page.getByRole("listbox");
        await expect(list).toBeVisible();
        await expect(list).toHaveAttribute("lang", "km");
        expect(await font(list)).toBe(await font(sort));
        expect(await font(list)).toContain("Khmer");
        await expect(list).toHaveCSS("animation-name", "none");
        await expect(list.getByRole("option", { selected: true })).toHaveCount(
          1,
        );
        const popup = await list.boundingBox();
        expect(popup!.x).toBeGreaterThanOrEqual(0);
        expect(popup!.x + popup!.width).toBeLessThanOrEqual(width);
        const after = await sort.boundingBox();
        expect(after!.x).toBeCloseTo(before!.x, 0);
        expect(after!.width).toBeCloseTo(before!.width, 0);
        await page.keyboard.press("Escape");
        await expect(list).toBeHidden();
        await expect(sort).toBeFocused();
      }
      await page.goto("/en/category/children");
      await sort.press("Space");
      await page.keyboard.press("p");
      await expect(
        page.getByRole("option", { name: "Price: low to high" }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/sort=price/);
      await expect(sort).toHaveText("Price: low to high");
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test(`${engine.name()} browse menu preserves link navigation, current state and keyboard typeahead`, async ({
    baseURL,
  }) => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({
        baseURL,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      await page.goto("/en/category/children");
      const trigger = page.getByRole("button", { name: "Browse categories" });
      const header = page.locator(".header");
      const headerBefore = await header.boundingBox();
      await trigger.press("ArrowDown");
      const menu = page.getByRole("menu");
      const all = menu.getByRole("menuitem", { name: /^All books/ });
      const children = menu.getByRole("menuitem", { name: /^Children/ });
      await expect(all).toBeFocused();
      expect(await header.boundingBox()).toEqual(headerBefore);
      await expect(menu).toHaveCSS("animation-name", "none");
      await expect(children).toHaveAttribute("aria-current", "page");
      await page.keyboard.press("c");
      await expect(children).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      if (engine === chromium) {
        await trigger.click();
        const opened = page.context().waitForEvent("page", { timeout: 5000 });
        await children.click({ modifiers: ["ControlOrMeta"] });
        const tab = await opened;
        await expect(tab).toHaveURL(/\/en\/category\/children/);
        await tab.close();
        await expect(page).toHaveURL(/\/en\/category\/children/);
        if (await menu.isVisible()) await page.keyboard.press("Escape");
      }
      await trigger.click();
      await all.click();
      await expect(page).toHaveURL(/view=all/, { timeout: 15000 });

      await page.goto("/km/category/children");
      await page.locator(".browse-trigger").click();
      await expect(menu).toHaveAttribute("lang", "km");
      expect(await font(menu)).toBe(
        await font(page.locator(".browse-trigger")),
      );
      const current = menu.locator('[role="menuitem"][aria-current="page"]');
      await expect(current).toHaveAttribute("href", /\/km\/category\/children/);
    } finally {
      await browser.close();
    }
  });

  test(`${engine.name()} public links and search still work without JavaScript`, async ({
    baseURL,
  }) => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
      await page.goto("/en/category/children");
      await expect(
        page.getByRole("heading", { name: "Children’s books", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".book-cover").first()).toBeVisible();
      await page.getByRole("link", { name: "Switch to Khmer / ខ្មែរ" }).click();
      await expect(page).toHaveURL(/\/km\/category\/children/);
      await page.getByRole("searchbox").fill("Sample");
      await page.getByRole("searchbox").press("Enter");
      await expect(page).toHaveURL(/\/km\?q=Sample/);
    } finally {
      await browser.close();
    }
  });

  test(`${engine.name()} checkout header keeps a search typed before hydration`, async ({
    baseURL,
  }) => {
    const browser = await engine.launch();
    try {
      for (const [locale, width, query] of [
        ["km", 390, "សៀវភៅ"],
        ["en", 1440, "Sample"],
      ] as const) {
        const page = await browser.newPage({
          baseURL,
          viewport: { width, height: 844 },
        });
        const scripts = Promise.withResolvers<void>();
        try {
          await page.route("**/_next/static/**", async (route) => {
            if (route.request().resourceType() === "script")
              await scripts.promise;
            await route.continue();
          });
          await page.goto(`/${locale}/checkout`, { waitUntil: "commit" });
          const search = page.getByRole("searchbox");
          await expect(
            page.locator(".checkout-page").getByRole("status"),
          ).toHaveText(locale === "en" ? "Loading…" : "កំពុងផ្ទុក…");
          await search.fill(query);
          scripts.resolve();
          await expect(page.locator(".checkout-page .empty")).toBeVisible();
          await expect(search).toHaveValue(query);
          await search.press("Enter");
          await expect
            .poll(() => new URL(page.url()).searchParams.get("q"))
            .toBe(query);
        } finally {
          scripts.resolve();
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  });
}
