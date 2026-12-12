import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

test("expired sign-in preserves a staff draft and requires an explicit retry", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const login = await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL!).origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/staff/settings#settings/storefront");
  const reason = page.getByLabel("Low-stock threshold (available copies)", {
    exact: true,
  });
  await reason.fill("457");
  await page.context().clearCookies();
  // This rejected save must keep its draft and must not replay after sign-in.
  await page
    .getByRole("button", { name: "Save storefront settings", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    "No action will be repeated automatically",
  );
  await dialog.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await dialog
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/shop-api/")) writes++;
  });
  await page.route("**/api/users/login", (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        user: { id: "different-staff-account", role: "admin" },
      }),
    }),
  );
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Use the same staff account",
  );
  await expect(reason).toHaveValue("457");
  await page.unroute("**/api/users/login");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("p.error[role=alert]")).not.toContainText(
    "Your sign-in has ended",
  );
  await expect(reason).toHaveValue("457");
  await expect(
    page.getByText(
      "You are signed in again. Review your work, then retry your last action.",
    ),
  ).toBeVisible();
  expect(writes).toBe(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.screenshot({
    path: ".local/readiness-session-mobile.png",
    fullPage: true,
  });
});

test("an HTML server failure gives staff a useful recovery message", async ({
  page,
  baseURL,
}) => {
  await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL!).origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  await page.goto("/staff");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  await page.route("**/shop-api/staff?*", (r) =>
    r.fulfill({
      status: 502,
      contentType: "text/html",
      body: "<html>Internal gateway details</html>",
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const readError = page
    .locator(".staff-home .staff-read-error")
    .getByRole("alert");
  await expect(readError).toContainText("Check your connection and try again");
  await expect(page.locator(".home-count").first()).toBeEmpty();
  await expect(page.locator("body")).not.toContainText(
    "Internal gateway details",
  );
  await page.unroute("**/shop-api/staff?*");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(readError).toHaveCount(0);
  await expect(page.locator(".home-count").first()).toHaveText(/\d/);
});
