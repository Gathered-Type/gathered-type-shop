import { brandFilename } from "../../src/domain/brand-filename";
import { browserOrigin } from "./shop-fixture";
import { test, expect } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { defaultAnalyticsFilters } from "../../src/domain/analytics";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    }),
);
const headers = { Origin: browserOrigin };
const shots = ".impeccable/review/staff-reporting";

test("staff date defaults, aligned filters and full-set payment charts work across screen sizes", async ({
  page,
}) => {
  await mkdir(shots, { recursive: true });
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const base = await (
    await page.request.get("/shop-api/staff", { headers })
  ).json();
  const dates = defaultAnalyticsFilters();
  const queries: URLSearchParams[] = [];
  let fail = false;
  let mode: "paid" | "empty" | "free" | "cents" = "paid";
  await page.route((url) => url.pathname === "/shop-api/staff", async (r) => {
    const params = new URL(r.request().url()).searchParams;
    queries.push(params);
    if (fail)
      return r.fulfill({
        status: 503,
        json: { error: "Synthetic reporting outage" },
      });
    if (!params.has("from") && !params.has("to") && !params.has("channel")) {
      return r.fulfill({
        json: {
          ...base,
          orders: [],
          orderSummary: { count: 1010, net: 200000, tax: 0, exceptions: 0 },
          paymentTotals: [],
          tenderTotals: { USD: 0, KHR: 0 },
          refunds: [],
        },
      });
    }
    const net = mode === "cents" ? 25 : mode === "paid" ? 123456 : 0;
    return r.fulfill({
      json: {
        ...base,
        orders: [],
        orderSummary: { count: 78, net, tax: 1234, exceptions: 0 },
        orderOffset: Number(params.get("offset") || 0),
        paymentTotals:
          mode === "empty"
            ? []
            : mode === "free"
              ? [{ method: "free", count: 2, net: 0 }]
              : [
                  {
                    method: "payway",
                    count: 50,
                    net: mode === "cents" ? 25 : 100000,
                  },
                  {
                    method: "person",
                    count: 20,
                    net: mode === "cents" ? 0 : 23456,
                  },
                  { method: "free", count: 2, net: 0 },
                ],
        tenderTotals: { USD: 8000, KHR: -14350 },
        refunds: [],
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/staff/orders");
  await expect(
    page.getByRole("button", { name: "Past 30 days", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(queries[0].get("from")).toBe(dates.from);
  expect(queries[0].get("to")).toBe(dates.to);
  await expect(page.locator(".staff-summary")).toContainText("78");
  for (const width of [1440, 1024, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width <= 700) {
      const toggle = page.getByRole("button", { name: /Filters/ }).first();
      if ((await toggle.getAttribute("aria-expanded")) === "false")
        await toggle.click();
    }
    const controls = await page
      .locator(".staff-filter-controls button:not([aria-hidden=true])")
      .evaluateAll((els) =>
        els
          .map((e) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, height: r.height, width: r.width };
          })
          .filter((r) => r.width > 0),
      );
    expect(controls).toHaveLength(8);
    for (const c of controls) expect(c.height).toBeGreaterThanOrEqual(44);
    if (width > 700) for (const c of controls) expect(c.height).toBe(44);
    const columns = width > 1100 ? 4 : width <= 480 ? 1 : 2;
    for (let i = 0; i < controls.length; i += columns) {
      const row = controls.slice(i, i + columns);
      expect(
        Math.max(...row.map((r) => r.y)) - Math.min(...row.map((r) => r.y)),
      ).toBeLessThan(1);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if ([1440, 1024, 390].includes(width))
      await page.locator(".staff-filters").screenshot({
        path: `${shots}/filters-${width}.png`,
        style:
          ".workspace-head, .staff > aside { visibility: hidden !important; }",
      });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .locator(".workspace-nav")
    .getByRole("link", { name: "Sales reports", exact: true })
    .click();
  await expect(page).toHaveURL(/\/staff\/reports$/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "How orders were paid" }),
  ).toBeVisible();
  expect(queries.at(-1)?.has("scope")).toBe(false);
  await expect(page.locator(".sales-report-totals")).toContainText("$1234.56");
  await expect(page.locator(".sales-report-totals")).toContainText("78");
  await expect(
    page.getByRole("link", { name: "Explore shop analytics" }),
  ).toHaveAttribute("href", "/staff/analytics");
  const chart = page.getByTestId("sales-payment-chart");
  await expect(chart.locator("svg").first()).toBeVisible();
  await chart.locator("svg[tabindex]").focus();
  await chart.locator("svg[tabindex]").press("ArrowRight");
  await expect(page.locator(".sales-report-tooltip")).toBeVisible();
  await expect(page.locator(".sales-report-tooltip")).toContainText("$1000.00");
  await page.getByRole("button", { name: "Paid orders", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Paid orders", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    const badge = document.createElement("p");
    badge.textContent =
      "Synthetic reporting fixture · layout and interaction proof";
    badge.style.cssText = "background:#fff1db;color:#704914;padding:12px";
    document.querySelector(".sales-report-summary")!.prepend(badge);
  });
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.locator(".sales-report-summary").screenshot({
      path: `${shots}/summary-${width}.png`,
      animations: "disabled",
      style:
        ".workspace-head, .staff > aside { visibility: hidden !important; }",
    });
    await page.evaluate(async () => {
      document.documentElement.style.scrollBehavior = "auto";
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollTo(0, 0);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await page.screenshot({
      path: `${shots}/reports-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const download = page.waitForEvent("download");
  let exportParams: URLSearchParams | undefined;
  await page.route("**/shop-api/sales-export?*", (r) => {
    exportParams = new URL(r.request().url()).searchParams;
    return r.fulfill({
      contentType: "text/csv",
      body: "synthetic,aggregate\n",
    });
  });
  await page
    .getByRole("button", { name: "Export sales CSV", exact: true })
    .click();
  expect((await download).suggestedFilename()).toBe(brandFilename("sales.csv"));
  expect(exportParams?.get("from")).toBe(dates.from);
  expect(exportParams?.get("to")).toBe(dates.to);
  // A failed filter request must not display the prior chart as the new scope.
  fail = true;
  await page.getByRole("combobox", { name: "Channel", exact: true }).click();
  await page.getByRole("option", { name: "POS", exact: true }).click();
  await expect(
    page.getByText("Synthetic reporting outage", { exact: true }),
  ).toBeVisible();
  await expect(chart).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export sales CSV", exact: true }),
  ).toBeDisabled();
  fail = false;
  mode = "empty";
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No paid sales in this view" }),
  ).toBeVisible();
  mode = "free";
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Paid orders", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Net sales", exact: true }).click();
  await expect(page.locator(".sales-report-zero")).toBeVisible();
  await page.getByRole("button", { name: "Paid orders", exact: true }).click();
  await expect(chart).toBeVisible();
  mode = "cents";
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("button", { name: "Net sales", exact: true }).click();
  await expect(page.locator(".sales-report-totals")).toContainText("$0.25");
  await expect(page.locator(".sales-report-payment-chart")).toContainText(
    /\$0\.\d*[1-9]/,
  );
  await page.getByRole("button", { name: "All dates", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.has("from")).toBe(false);
  expect(queries.at(-1)?.get("channel")).toBe("pos");
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(page.locator(".sales-report-totals")).toContainText("1,010");
  expect(queries.at(-1)?.has("from")).toBe(false);
  expect(queries.at(-1)?.has("to")).toBe(false);
  expect(queries.at(-1)?.has("channel")).toBe(false);
  await page.getByRole("button", { name: "Past 30 days", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.get("from")).toBe(dates.from);
  await expect(page.locator(".sales-report-totals")).toContainText("78");
});
