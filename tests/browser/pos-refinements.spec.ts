import { browserOrigin } from "./shop-fixture";
import { test, expect } from "@playwright/test";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = { Origin: browserOrigin };
const shots = ".impeccable/review/pos-refinement";
await mkdir(shots, { recursive: true });
test("POS circle-arrow mark, complete Remove target and open optional customer lookup work at operating widths and offline", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
    viewport: { width: 1440, height: 1000 },
  });
  const login = await context.request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const id = crypto.randomUUID(),
    name = "Returning customer " + id.slice(0, 8),
    email = "pos-refine-" + id + "@example.test";
  const data = {
    name,
    phone: "+12025550100",
    email,
    organization: "Example church",
    address: "",
    city: "",
    locale: "km",
    staffNotes: "Private staff note must not be sent to this till",
  };
  expect(
    (
      await context.request.post("/shop-api/customers", {
        headers,
        data: { id, version: 0, data, archived: false },
      })
    ).ok(),
  ).toBe(true);
  const page = await context.newPage();
  try {
    await page.goto("/pos/index.html");
    // Already signed in to the shop: the till is prepared without signing in again.
    await page.getByRole("button", { name: "Prepare this POS" }).click();
    await expect(page.getByLabel("Scan barcode or search books")).toBeEnabled();
    const { products } = await (
      await context.request.get("/shop-api/staff", { headers })
    ).json();
    const book = products.find(
      (p: any) =>
        p.active &&
        p.available > 20 &&
        !p.components.length &&
        (p.posChoices.length || p.choices.length),
    );
    expect(book).toBeTruthy();
    const scan = page.getByLabel("Scan barcode or search books");
    await scan.fill(book.sku);
    await scan.press("Enter");
    const details = page.locator(".pos-customer-details");
    await expect(details).toHaveAttribute("open", "");
    await expect(page.getByLabel("Name")).toBeVisible();
    for (const label of [
      "Name",
      "Phone",
      "Church / organization",
      "Email",
    ])
      expect(
        await page.getByLabel(label, { exact: true }).getAttribute("required"),
      ).toBeNull();
    // A shared till must not offer the signed-in staff member's saved details.
    for (const label of ["Name", "Phone", "Church / organization", "Email"])
      await expect(page.getByLabel(label, { exact: true })).toHaveAttribute(
        "autocomplete",
        "off",
      );
    const measurements: any[] = [];
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width <= 850)
        await page.getByRole("button", { name: /^Current sale \(/ }).click();
      await page.evaluate(async () => {
        await document.fonts.ready;
        document.documentElement.style.scrollBehavior = "auto";
        window.scrollTo(0, 0);
        document.querySelector(".sale-panel")?.scrollTo(0, 0);
      });
      const remove = page.getByRole("button", {
        name: "Remove " + book.sku,
        exact: true,
      });
      await expect(remove).toBeVisible();
      const m = await remove.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          box = el.closest(".sale-items")!.getBoundingClientRect();
        return {
          width: r.width,
          height: r.height,
          x: r.x,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          boxTop: box.top,
          boxBottom: box.bottom,
        };
      });
      expect(m.width).toBeGreaterThanOrEqual(44);
      expect(m.height).toBeGreaterThanOrEqual(44);
      expect(m.x).toBeGreaterThanOrEqual(0);
      expect(m.right).toBeLessThanOrEqual(width);
      expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
      expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);
      expect(
        await page.locator(".sale-items").evaluate((el) => ({
          overflow: getComputedStyle(el).overflowY,
          maxHeight: getComputedStyle(el).maxHeight,
        })),
      ).toEqual({ overflow: "visible", maxHeight: "none" });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (width > 700) {
        const mark = page.locator(".rail .brand img");
        await expect(mark).toHaveAttribute("src", "/brand/site-icon.png");
        expect(
          await mark.evaluate(
            (el: HTMLImageElement) => el.complete && el.naturalWidth === 512,
          ),
        ).toBe(true);
        const r = await mark.boundingBox();
        expect(r!.width).toBe(40);
      }
      await page.screenshot({
        path: `${shots}/sale-${width}-viewport.png`,
        animations: "disabled",
      });
      await page.screenshot({
        path: `${shots}/sale-${width}.png`,
        fullPage: true,
        animations: "disabled",
      });
      measurements.push({ viewport: width, remove: m });
    }
    await page.getByLabel("Name").fill("No match " + crypto.randomUUID());
    await expect(
      page.getByText("No matching customer. Keep this name for the sale.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("Name").fill(email);
    const result = page
      .locator(".customer-lookup-results")
      .getByRole("option", { name: new RegExp(name) });
    await expect(result).toBeVisible();
    await page.getByLabel("Name").press("ArrowDown");
    await expect(page.getByLabel("Name")).toHaveAttribute(
      "aria-activedescendant",
      /.+/,
    );
    await page.getByLabel("Name").press("Enter");
    await expect(result).toBeHidden();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(
      data.phone,
    );
    await expect(
      page.getByLabel("Email", { exact: true }),
    ).toHaveValue(email);
    await expect(
      page.getByLabel("Church / organization", { exact: true }),
    ).toHaveValue(data.organization);
    expect(await page.locator("body").innerText()).not.toContain(
      data.staffNotes,
    );
    await page.screenshot({
      path: `${shots}/customer-selected-mobile.png`,
      fullPage: true,
      animations: "disabled",
    });
    await context.setOffline(true);
    await page.reload();
    await page.getByRole("button", { name: /^Current sale \(/ }).click();
    await expect(details).toHaveAttribute("open", "");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(page.getByLabel("Name", { exact: true })).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Show customer suggestions" }),
    ).toBeDisabled();
    await expect(
      page.getByText(/Reconnect to see existing customers/),
    ).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 1000 });
    const mark = page.locator(".rail .brand img");
    expect(
      await mark.evaluate(async (el: HTMLImageElement) => {
        await el.decode();
        return el.naturalWidth === 512;
      }),
    ).toBe(true);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector(".sale-panel")?.scrollTo(0, 0);
    });
    await page.screenshot({
      path: `${shots}/offline-1024-viewport.png`,
      animations: "disabled",
    });
    await page.screenshot({
      path: `${shots}/offline-1024.png`,
      fullPage: true,
      animations: "disabled",
    });
    const clear = page
      .locator(".customer-attached")
      .getByRole("button", { name: "Clear", exact: true });
    await clear.click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
    await page
      .getByLabel("Name", { exact: true })
      .fill("Optional offline contact");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
      "Optional offline contact",
    );
    await page
      .getByRole("button", { name: "Remove " + book.sku, exact: true })
      .click();
    await expect(
      page.getByText("Scan a book to start a sale.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Scan a book to start a sale.", { exact: true }),
    ).toBeVisible();
    const basket = products
      .filter((p: any) => p.active && p.available > 20 && !p.components.length)
      .slice(0, 8);
    for (const p of basket) {
      await scan.fill(p.sku);
      await scan.press("Enter");
    }
    await expect(page.locator(".sale-items .sale-line")).toHaveCount(8);
    expect(
      await page
        .locator(".sale-items")
        .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    ).toBe(true);
    const lastRemove = page.getByRole("button", {
      name: "Remove " + basket[7].sku,
      exact: true,
    });
    await lastRemove.scrollIntoViewIfNeeded();
    const end = await lastRemove.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        p = el.closest(".sale-panel")!.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, pTop: p.top, pBottom: p.bottom };
    });
    expect(end.top).toBeGreaterThanOrEqual(end.pTop);
    expect(end.bottom).toBeLessThanOrEqual(end.pBottom);
    await page.screenshot({
      path: `${shots}/basket-end-1024-viewport.png`,
      animations: "disabled",
    });
    await lastRemove.click();
    await expect(page.locator(".sale-items .sale-line")).toHaveCount(7);
    await writeFile(
      `${shots}/measurements.json`,
      JSON.stringify(measurements, null, 2),
    );
  } finally {
    await context.setOffline(false);
    const c = (
      await (
        await context.request.get("/shop-api/customers/" + id, { headers })
      ).json()
    ).customer;
    if (c)
      await context.request.post("/shop-api/customers", {
        headers,
        data: { id, version: c.version, data: c.data, archived: true },
      });
    await context.close();
  }
});
