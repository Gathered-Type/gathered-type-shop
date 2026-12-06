import { browserOrigin, testBrand } from "./shop-fixture";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);
const headers = { Origin: browserOrigin };
const widgetUrl = `https://newsletter.example.test${testBrand.site.connectorPath}/widget.js`;
test("Ghost staff saved state, conflict recovery and contest card", async ({
  page,
  request,
}) => {
  expect((await request.get("/shop-api/ghost", { headers })).status()).toBe(
    401,
  );
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: {
          email: env.BOOTSTRAP_EMAIL,
          password: env.BOOTSTRAP_PASSWORD,
        },
      })
    ).ok(),
  ).toBe(true);
  const statusResponse = await page.request.get("/shop-api/ghost", { headers });
  expect(statusResponse.ok()).toBe(true);
  const status = await statusResponse.json();
  expect(status.widgetUrl).toBe(
    testBrand.site.ghostWidgetUrl ||
      (status.configured
        ? new URL(`${testBrand.site.connectorPath}/widget.js`, status.adminUrl).href
        : null),
  );
  await page.route("**/shop-api/ghost", (r) =>
    r.fulfill({
      json: {
        settings: { enabled: false, version: 1 },
        configured: true,
        widgetUrl,
        jobs: [],
        entries: [],
      },
    }),
  );
  await page.route("**/shop-api/ghost/settings", (r) =>
    r.fulfill({
      status: 409,
      json: { error: "Ghost settings changed. Refresh before saving." },
    }),
  );
  await page.route("**/shop-api/ghost/contests", (r) =>
    r.fulfill({
      json: {
        contests: [
          {
            slug: "synthetic-contest",
            title: "Synthetic contest",
            rulesUrl: "https://example.test/rules",
            startsAt: 1700000000,
            endsAt: 1900000000,
            enabled: false,
            version: 1,
          },
        ],
      },
    }),
  );
  await page.goto("/staff");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Ghost newsletters", exact: true })
    .click();
  const section = page.locator("section.ghost-settings").filter({
    has: page.getByRole("heading", {
      name: "Ghost newsletters",
    }),
  });
  await expect(section.getByText("Disabled", { exact: true })).toBeVisible();
  await section
    .getByLabel("Sync shop contacts with Ghost", { exact: true })
    .check();
  await section
    .getByLabel("Reason for this change")
    .fill("Synthetic test only");
  await section.getByRole("button", { name: "Save Ghost settings" }).click();
  await expect(section.getByRole("alert")).toContainText("changed");
  await expect(
    section.getByLabel("Sync shop contacts with Ghost", { exact: true }),
  ).toBeChecked();
  await expect(section.getByText("Disabled", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Landing pages & contests", exact: true })
    .click();
  const contests = page.locator("[data-settings-section=contests]");
  await contests.getByRole("button", { name: "Load contests" }).click();
  await contests
    .getByRole("button", { name: "Edit synthetic-contest" })
    .click();
  await expect(contests.locator("pre")).toContainText(
    `data-${testBrand.site.namespace}-contest="synthetic-contest"`,
  );
  await expect(contests.locator("pre")).toContainText(widgetUrl);
  await expect(
    contests.getByRole("link", { name: "Download contest entries CSV" }),
  ).toHaveAttribute("href", /contest=synthetic-contest/);
});
