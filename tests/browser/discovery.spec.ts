import { cartKey } from "./shop-fixture";
import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

test("canonical categories, one global search, history, and incremental catalog", async ({
  page,
}) => {
  await mkdir(".local/featured-catalog", { recursive: true });
  for (const locale of ["en", "km"]) {
    await page.goto(`/${locale}?limit=1000`);
    const featured = [
      ...new Set(
        await page
          .locator(".sunrise-cover")
          .evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
      ),
    ];
    expect(featured.length).toBeGreaterThan(0);
    const catalogLinks = await page
      .locator(".book h3 a")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    for (const href of featured)
      expect(catalogLinks.filter((link) => link === href)).toHaveLength(1);
    await expect(page.locator(".catalog h2")).toHaveText(
      locale === "en" ? "All books" : "សៀវភៅទាំងអស់",
    );
    await expect(page.locator(".catalog-heading p")).not.toContainText(
      /beyond the featured selection|បន្ថែមពីសៀវភៅពិសេសខាងលើ/,
    );
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator(".catalog-heading").screenshot({
        path: `.local/featured-catalog/${locale}-${width}.png`,
        animations: "disabled",
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en");
  const heroIds = await page
    .locator(".hero-feature")
    .getAttribute("aria-label");
  expect(heroIds).toBeTruthy();
  await expect(page.getByRole("searchbox")).toHaveCount(1);
  await expect(page.locator(".book")).toHaveCount(24);
  await page.locator(".catalog-loading").scrollIntoViewIfNeeded();
  await expect(page.locator(".book")).toHaveCount(48);
  await expect(page).toHaveURL(/limit=48/);
  await page.goto("/en/category/children");
  await expect(page.locator(".catalog h1")).toHaveText("Children’s books");
  const children = await page.locator(".book").count();
  expect(children).toBeGreaterThan(0);
  await page
    .getByRole("navigation", { name: "Browse collections" })
    .getByRole("button", { name: "All books", exact: true })
    .click();
  await expect(page.locator(".catalog h1")).toHaveText("All books");
  await expect(page.locator(".book")).toHaveCount(24);
  await page.goBack();
  await expect(page.locator(".catalog h1")).toHaveText("Children’s books");
  // Exercise the home route's explicit full catalog, where dropping view=all
  // would otherwise restore the hero and explicit homepage visibility rules.
  await page.goto("/en?view=all#books");
  const completeCount = await page.locator(".catalog-heading p").innerText();
  await page.getByRole("combobox", { name: "Sort", exact: true }).click();
  await page
    .getByRole("option", { name: "Price: low to high", exact: true })
    .click();
  await expect(page).toHaveURL(/view=all/);
  await expect(page).toHaveURL(/sort=price/);
  await expect(page.locator(".catalog-heading p")).toHaveText(completeCount);
  await expect(page.locator(".hero")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(".catalog h1")).toHaveText("All books");
  await page.goto("/en/category/children");
  const title = (await page.locator(".book h3").first().innerText()).trim();
  await page.getByRole("searchbox").fill(title);
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === title);
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: title, exact: true }).first()).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveValue(title);
  await page.goto("/en?q=zzqxnomatch");
  await expect(page.locator(".catalog-empty")).toBeVisible();
  await page
    .locator(".catalog-empty")
    .getByRole("button", { name: "All books", exact: true })
    .click();
  await expect(page.locator(".book")).toHaveCount(24);
});

test("mobile checkout keeps delivery details and provides an editable summary", async ({
  page,
  request,
}) => {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const p = products.find(
    (p: any) =>
      p.active &&
      p.visible.includes("en") &&
      p.available > 0 &&
      p.price > 0 &&
      !p.components.length,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/en");
  await page.evaluate(
    ({ value: id, cartKey }) =>
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      ),
    { value: p.id, cartKey },
  );
  await page.goto("/en/checkout");
  await expect(page.getByRole("spinbutton")).toBeHidden();
  await page.locator(".order-summary-toggle").click();
  await expect(page.getByRole("spinbutton")).toHaveValue("1");
  await page.getByLabel("Bus / tuk-tuk delivery", { exact: true }).check();
  const address = page.getByLabel("Delivery address", { exact: true });
  await address.fill("Beta address retained across delivery methods");
  await page.getByLabel("Pick up at our office", { exact: true }).check();
  await expect(address).toBeHidden();
  await page.getByLabel("Bus / tuk-tuk delivery", { exact: true }).check();
  await expect(address).toHaveValue(
    "Beta address retained across delivery methods",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
