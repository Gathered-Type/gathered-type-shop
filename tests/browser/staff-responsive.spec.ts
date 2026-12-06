import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
);

async function prepare(page: Page, baseURL: string) {
  expect(env.APP_ENV).not.toBe("production");
  expect(["localhost", "127.0.0.1"]).toContain(new URL(baseURL).hostname);
  const headers = { Origin: new URL(baseURL).origin };
  const login = await page.request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const response = await page.request.get("/shop-api/staff", { headers });
  expect(response.ok()).toBe(true);
  const base = await response.json();
  const sample = {
    ...base,
    products: base.products.slice(0, 12),
    orders: base.orders.slice(0, 6),
    sessions: base.sessions.slice(0, 2),
    policy: { ...base.policy, tillManagementEnabled: true },
  };
  const writes: string[] = [];
  await page.route("**/shop-api/**", async (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      writes.push(request.url());
      await route.fulfill({
        status: 409,
        json: { error: "Read-only responsive inspection: no records changed" },
      });
    } else if (new URL(request.url()).pathname === "/shop-api/staff") {
      await route.fulfill({ json: sample });
    } else await route.continue();
  });
  page.on("dialog", (dialog) => dialog.accept());
  return writes;
}

async function openSection(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (
    (await menu.isVisible()) &&
    (await menu.getAttribute("aria-expanded")) === "false"
  )
    await menu.click();
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(page.locator(".workspace-head h1")).toHaveText(name);
  await loaded(page);
  if (name === "Sales reports")
    await expect(page.locator(".sales-report-summary")).toBeVisible();
  if (name === "Analytics") {
    await expect(page.locator(".analytics-metrics")).toBeVisible();
    const heights = await page
      .locator(".analytics-filters :is(.ui-select-trigger,.ui-date-trigger)")
      .evaluateAll((controls) =>
        controls.map((control) => control.getBoundingClientRect().height),
      );
    for (const height of heights) expect(Math.abs(height - 44)).toBeLessThan(1);
  }
}

async function loaded(page: Page) {
  await expect(page.locator(".staff > main [aria-busy=true]")).toHaveCount(0);
}

async function contained(page: Page) {
  const result = await page.evaluate(() => {
    const main = document.querySelector(".staff > main")!;
    const escaped = [...main.querySelectorAll("input,textarea,button,fieldset")]
      .filter((element) => {
        // Horizontal task navigation and data tables have named scrolling regions.
        if (
          element.closest(
            ".table-wrap,.book-steps ol,.book-section-nav,.staff-modal,[hidden]",
          )
        )
          return false;
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          (rect.left < -1 || rect.right > innerWidth + 1)
        );
      })
      .map((element) => element.getAttribute("aria-label") || element.tagName);
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      escaped,
    };
  });
  expect(result).toEqual({ overflow: false, escaped: [] });
}

for (const width of [320, 390, 512, 768, 1024, 1440, 2000, 2560]) {
  test(`all staff destinations share the dashboard frame and keep controls reachable at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    const writes = await prepare(page, baseURL!);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/staff");
    const dashboard = page.locator(".staff-home");
    await expect(dashboard).toBeVisible();
    const frame = (await dashboard.boundingBox())!;
    const names = await page
      .locator(".workspace-nav .ui-button")
      .allTextContents();
    expect(names.length).toBeGreaterThan(10);
    for (const name of names.map((name) => name.trim())) {
      await openSection(page, name);
      await contained(page);
      const edges = await page.locator(".staff > main").evaluate((main) =>
        [...main.children]
          .filter(
            (element) =>
              element.tagName !== "HEADER" &&
              element.getBoundingClientRect().height > 20 &&
              getComputedStyle(element).position !== "fixed",
          )
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return { x: rect.x, width: rect.width };
          }),
      );
      expect(edges.length).toBeGreaterThan(0);
      for (const edge of edges) {
        expect(Math.abs(edge.x - frame.x), name).toBeLessThanOrEqual(1);
        expect(Math.abs(edge.width - frame.width), name).toBeLessThanOrEqual(1);
      }
      if (name === "Add Book") {
        await page.getByRole("button", { name: "Use regular editor" }).click();
        const form = (await page.locator(".book-editor-layout").boundingBox())!;
        expect(Math.abs(form.width - frame.width)).toBeLessThanOrEqual(1);
        await contained(page);
      }
    }
    await page.goto("/staff#reconciliation");
    await page.reload();
    await expect(page.locator(".workspace-head h1")).toHaveText(
      "Sync & exceptions",
    );
    await contained(page);
    expect(writes).toEqual([]);
  });
}

for (const width of [320, 768, 1440, 2560]) {
  test(`every settings pane contains its fields and preview at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    const writes = await prepare(page, baseURL!);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/staff#settings/storefront");
    await expect(page.locator(".settings-workspace")).toBeVisible();
    const navigation = page.locator(".settings-navigation");
    const names = await navigation.locator("button").allTextContents();
    expect(names.length).toBeGreaterThan(8);
    for (const name of names.map((name) => name.trim())) {
      if (await navigation.isVisible())
        await navigation.getByRole("button", { name, exact: true }).click();
      else {
        await page.getByRole("combobox", { name: "Settings section" }).click();
        await page.getByRole("option", { name, exact: true }).click();
      }
      await expect(page.locator(".settings-content")).toHaveAttribute(
        "aria-label",
        name,
      );
      await loaded(page);
      await contained(page);
    }
    expect(writes).toEqual([]);
  });
}
