import { shopImageAlt, testBrand } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
const dir = ".impeccable/review/sunrise-hero";
await mkdir(dir, { recursive: true });
function luminance(rgb: number[]) {
  const c = rgb.map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: number[], b: number[]) {
  const l = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (l[0] + 0.05) / (l[1] + 0.05);
}
const rgb = (v: string) =>
  v
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number);
const headerBar = (page: Page) =>
  page.locator(".header").evaluate((el) => {
    const bar = getComputedStyle(el, "::before");
    return {
      opacity: bar.opacity,
      background: bar.backgroundImage,
      ink: getComputedStyle(el.querySelector(".cart-link")!).color,
    };
  });
test("sunrise hero stays readable with the header over it in both storefronts", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const checks = [];
  for (const locale of ["en", "km"]) {
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/${locale}`);
      const hero = page.locator(".hero");
      await expect(hero).toBeVisible();
      await expect(hero.locator(".swiper-initialized")).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [
            ...document.querySelectorAll<HTMLImageElement>(
              ".hero img,.header img",
            ),
          ].map((i) => i.decode().catch(() => {})),
        );
        document.activeElement instanceof HTMLElement &&
          document.activeElement.blur();
        document.documentElement.style.scrollBehavior = "auto";
        window.scrollTo(0, 0);
      });
      const styles = await hero.evaluate((el) => {
        const header = document.querySelector(".header")!;
        return {
          background: getComputedStyle(el).backgroundImage,
          headline: getComputedStyle(el.querySelector(".sunrise-copy h1")!)
            .color,
          copy: getComputedStyle(el.querySelector(".sunrise-copy > p")!).color,
          title: getComputedStyle(el.querySelector(".sunrise-title")!).color,
          ctaBackground: getComputedStyle(
            el.querySelector(".sunrise-button.is-primary")!,
          ).backgroundColor,
          ctaInk: getComputedStyle(
            el.querySelector(".sunrise-button.is-primary")!,
          ).color,
          header: getComputedStyle(header).backgroundColor,
          headerInk: getComputedStyle(header.querySelector(".cart-link")!)
            .color,
          heroTop: Math.round(el.getBoundingClientRect().top),
          headerTop: Math.round(header.getBoundingClientRect().top),
        };
      });
      // The header sits over the hero, transparent, with white text and the white logo.
      expect(styles.background).toContain("rgb(20, 24, 51)");
      expect(styles.header).toBe("rgba(0, 0, 0, 0)");
      expect(styles.headerInk).toBe("rgb(255, 255, 255)");
      expect(styles.heroTop).toBe(styles.headerTop);
      await expect(
        page.locator(`.header img[alt=${JSON.stringify(shopImageAlt(locale))}]:visible`),
      ).toHaveAttribute("src", testBrand.inverseLogo);
      expect(styles.headline).toBe("rgb(255, 255, 255)");
      expect(styles.title).toBe("rgb(255, 255, 255)");
      // Five featured books, rendered twice so the coverflow can loop.
      await expect(hero.locator(".sunrise-slide")).toHaveCount(10);
      // Details overlap the fading floor reflection, clearing the actual cover.
      const alignment = await hero.evaluate((el) => {
        const cover = el
          .querySelector(".swiper-slide-active .sunrise-cover")!
          .getBoundingClientRect();
        const stage = el
          .querySelector(".sunrise-stage")!
          .getBoundingClientRect();
        const title = el
          .querySelector(".sunrise-title")!
          .getBoundingClientRect();
        return {
          clearance: title.top - cover.bottom,
          overlap: stage.bottom - title.top,
        };
      });
      expect(alignment.clearance).toBeGreaterThan(8);
      expect(alignment.overlap).toBeGreaterThan(30);
      await expect(
        hero.getByRole("button", { name: /^\d (?:of|នៃ) 5: / }),
      ).toHaveCount(5);
      // Each cover stands on its contact line over a faint reflection of the same photo.
      const floor = await hero
        .locator(".swiper-slide-active")
        .evaluate((slide) => {
          const cover = slide.querySelector(".sunrise-cover")!;
          const reflection = slide.querySelector<HTMLElement>(
            ".sunrise-reflection",
          )!;
          const photo = reflection.querySelector("span")!;
          return {
            gap:
              reflection.getBoundingClientRect().top -
              cover.getBoundingClientRect().bottom,
            same: getComputedStyle(photo).backgroundImage.includes(
              cover.querySelector("img")!.getAttribute("src")!,
            ),
            mask: getComputedStyle(reflection).maskImage,
            contact: getComputedStyle(slide, "::before").content,
          };
        });
      expect(floor.same).toBe(true);
      expect(floor.gap).toBeGreaterThanOrEqual(0);
      expect(floor.gap).toBeLessThanOrEqual(2);
      expect(floor.mask).toContain("linear-gradient");
      expect(floor.contact).not.toBe("none");
      const box = (await page.locator(".sunrise-copy").boundingBox())!;
      const backdrop = await page.screenshot({
        clip: box,
        style: ".sunrise-copy {visibility:hidden!important}",
        animations: "disabled",
      });
      const { data, info } = await sharp(backdrop)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let headline = Infinity,
        body = Infinity;
      for (let y = 4; y < info.height - 4; y += 12)
        for (let x = 4; x < info.width - 4; x += 12) {
          const i = (y * info.width + x) * info.channels,
            b = [data[i], data[i + 1], data[i + 2]];
          headline = Math.min(headline, contrast(rgb(styles.headline), b));
          body = Math.min(body, contrast(rgb(styles.copy), b));
        }
      // Nothing in the hero (the sun or floor glows) may paint over the details: the title's
      // brightest rendered pixels must be white, not tinted.
      const titleShot = await page.screenshot({
        clip: (await page.locator(".sunrise-title").boundingBox())!,
        animations: "disabled",
      });
      const titlePixels = await sharp(titleShot)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let whitest = 0;
      for (let i = 0; i < titlePixels.data.length; i += 3)
        whitest = Math.max(
          whitest,
          Math.min(
            titlePixels.data[i],
            titlePixels.data[i + 1],
            titlePixels.data[i + 2],
          ),
        );
      expect(whitest).toBeGreaterThanOrEqual(235);
      const cta = contrast(rgb(styles.ctaInk), rgb(styles.ctaBackground));
      expect(headline).toBeGreaterThanOrEqual(4.5);
      expect(body).toBeGreaterThanOrEqual(4.5);
      expect(cta).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({
        path: `${dir}/${locale}-${width}-viewport.png`,
        animations: "disabled",
      });
      await page.screenshot({
        path: `${dir}/${locale}-${width}.png`,
        fullPage: true,
        animations: "disabled",
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      checks.push({
        locale,
        width,
        minimumHeadlineContrast: headline,
        minimumCopyContrast: body,
        ctaContrast: cta,
        titleWhitest: whitest,
        styles,
      });
    }
  }
  // Reduced motion: no automatic rotation, and the pause control says so.
  await expect(
    page.getByRole("button", {
      name: "បិទចលនាដោយស្វ័យប្រវត្តិ",
      exact: true,
    }),
  ).toBeDisabled();
  // Once the page scrolls, the header shows its sunrise bar, here and past the hero.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en");
  await expect.poll(async () => (await headerBar(page)).opacity).toBe("0");
  await page.evaluate(() =>
    window.scrollTo(
      0,
      document.querySelector(".hero")!.getBoundingClientRect().bottom + 40,
    ),
  );
  await expect(page.locator(".header")).toHaveAttribute("data-scrolled", "");
  await expect.poll(async () => (await headerBar(page)).opacity).toBe("1");
  const scrolled = await headerBar(page);
  expect(scrolled.background).toContain("rgb(20, 24, 51)");
  expect(scrolled.ink).toBe("rgb(255, 255, 255)");
  await expect(
    page.locator(`.header img[alt=${JSON.stringify(shopImageAlt("en"))}]:visible`),
  ).toHaveAttribute("src", testBrand.inverseLogo);
  await writeFile(`${dir}/checks.json`, JSON.stringify(checks, null, 2) + "\n");
});
test("coverflow controls, swipes and keyboard all change the featured book", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en");
  const hero = page.locator(".hero"),
    title = hero.locator(".sunrise-title");
  await expect(hero.locator(".swiper-initialized")).toBeVisible();
  const first = await title.innerText();
  await page.getByRole("link", { name: "Browse books", exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(
    await page
      .locator(".sunrise-copy .sunrise-button.is-primary")
      .evaluate((el) => getComputedStyle(el).outlineColor),
  ).toBe("rgb(255, 255, 255)");
  // Pause holds the rotation; the controls still move it.
  await hero
    .getByRole("button", { name: "Pause featured books", exact: true })
    .click();
  await hero
    .getByRole("button", { name: "Next featured book", exact: true })
    .click();
  await expect(title).not.toHaveText(first);
  const second = await title.innerText();
  await expect(hero.locator(".swiper-slide-active img")).toHaveAttribute(
    "src",
    /./,
  );
  await hero
    .getByRole("button", { name: "Previous featured book", exact: true })
    .click();
  await expect(title).toHaveText(first);
  // The last book wraps round to the first.
  await hero.getByRole("button", { name: /^5 of 5: / }).click();
  await expect(hero.locator(".sunrise-count")).toHaveText("5 of 5");
  await hero
    .getByRole("button", { name: "Next featured book", exact: true })
    .click();
  await expect(hero.locator(".sunrise-count")).toHaveText("1 of 5");
  await expect(title).toHaveText(first);
  // Arrow keys turn the carousel while focus is inside it.
  await hero
    .getByRole("button", { name: "Next featured book", exact: true })
    .focus();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText(second);
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText(first);
  // Rapid presses mid-turn still land on the book chosen last.
  const next = hero.getByRole("button", {
    name: "Next featured book",
    exact: true,
  });
  await next.click();
  await next.click();
  await next.click();
  await expect(hero.locator(".sunrise-count")).toHaveText("4 of 5");
  await page.waitForTimeout(1200);
  await expect(hero.locator(".sunrise-count")).toHaveText("4 of 5");
  await hero.getByRole("button", { name: /^1 of 5: / }).click();
  await expect(title).toHaveText(first);
  await page.waitForTimeout(1200);
  await expect(title).toHaveText(first);
  // Dragging the covers turns the carousel and updates the details.
  const stage = (await hero.locator(".sunrise-stage").boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2 + 120, stage.y + 160);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++)
    await page.mouse.move(
      stage.x + stage.width / 2 + 120 - step * 22,
      stage.y + 160,
    );
  await page.mouse.up();
  await expect(title).toHaveText(second);
  await expect(hero.locator(".sunrise-count")).toHaveText("2 of 5");
  // The details link to the book in front.
  await title.locator("a").click();
  await expect(page).toHaveURL(/\/en\/product\//);
  await expect(page.locator(".hero")).toHaveCount(0);
  // Other storefront pages show the same sunrise bar, footer and white mark.
  await expect(page.locator(".header")).not.toHaveAttribute("data-scrolled");
  const bar = await headerBar(page);
  expect(bar.opacity).toBe("1");
  expect(bar.background).toContain("rgb(20, 24, 51)");
  expect(bar.ink).toBe("rgb(255, 255, 255)");
  expect(
    await page
      .locator("footer")
      .evaluate((el) => getComputedStyle(el).backgroundImage),
  ).toContain("rgb(20, 24, 51)");
});
test("autoplay keeps turning after a click, and the details hold still between books", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en");
  const hero = page.locator(".hero"),
    count = hero.locator(".sunrise-count");
  await expect(hero.locator(".swiper-initialized")).toBeVisible();
  // A mouse click leaves the pointer over the carousel and focus on Next; rotation carries on.
  await hero
    .getByRole("button", { name: "Next featured book", exact: true })
    .click();
  await expect(count).toHaveText("2 of 5");
  await expect(count).toHaveText("3 of 5", { timeout: 9000 });
  // Keyboard focus inside the carousel holds it until focus leaves.
  await page
    .getByRole("link", { name: "Browse categories", exact: true })
    .focus();
  await page.keyboard.press("Tab");
  await expect(hero.locator(".sunrise-title a")).toBeFocused();
  const held = await count.innerText();
  await page.waitForTimeout(8000);
  await expect(count).toHaveText(held);
  // One- and two-line titles leave the price, actions and controls in the same place.
  for (const [locale, width] of [
    ["en", 1440],
    ["km", 1440],
    ["km", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${locale}`);
    await expect(hero.locator(".swiper-initialized")).toBeVisible();
    await hero
      .getByRole("button", {
        name:
          locale === "en"
            ? "Pause featured books"
            : "ផ្អាកសៀវភៅដោយស្វ័យប្រវត្តិ",
        exact: true,
      })
      .click();
    const places = new Set<string>();
    const lines = new Set<number>();
    for (let i = 1; i <= 5; i++) {
      await hero
        .getByRole("button", {
          name: new RegExp(`^${i} (?:of|នៃ) 5: `),
        })
        .click();
      await expect(count).toHaveText(`${i} ${locale === "en" ? "of" : "នៃ"} 5`);
      // Measure once the details' short fade-in has finished.
      await hero
        .locator(".sunrise-book")
        .evaluate((el) =>
          Promise.all(el.getAnimations().map((a) => a.finished)),
        );
      const box = await hero.evaluate((el) => {
        const top = (selector: string) =>
          Math.round(
            el.querySelector(selector)!.getBoundingClientRect().top -
              el.getBoundingClientRect().top,
          );
        const link = el.querySelector(".sunrise-title a")!;
        return {
          place: [
            top(".sunrise-meta"),
            top(".sunrise-book-actions"),
            top(".sunrise-controls"),
          ].join(","),
          lines: Math.round(
            link.getBoundingClientRect().height /
              parseFloat(getComputedStyle(link).lineHeight),
          ),
        };
      });
      places.add(box.place);
      lines.add(box.lines);
    }
    expect([...places]).toHaveLength(1);
    expect(Math.max(...lines)).toBeLessThanOrEqual(2);
  }
});
