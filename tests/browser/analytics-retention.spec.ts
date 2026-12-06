import { test, expect } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

test("first-party analytics reports indefinite retention in both shops and Staff", async ({
  page,
  baseURL,
}) => {
  for (const [locale, text] of [
    ["en", "retained indefinitely with no automatic expiry"],
    ["km", "ជាអចិន្ត្រៃយ៍"],
  ]) {
    await page.goto(`/${locale}/analytics-preferences`);
    await expect(page.locator(".content-page")).toContainText(text);
    await expect(page.locator(".content-page")).not.toContainText(/400[- ]day/);
    // Google's separate disclosure remains present and has no new retention promise.
    await expect(page.locator(".content-page")).toContainText(
      "Google Analytics",
    );
  }
  const headers = { Origin: new URL(baseURL!).origin };
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const response = await page.request.get("/shop-api/analytics", { headers });
  expect(response.ok(), await response.text()).toBe(true);
  expect((await response.json()).settings.retentionDays).toBeNull();
  await page.goto("/staff/analytics");
  const methodology = page.locator(".analytics-methodology");
  await expect(methodology).toContainText(
    "retained indefinitely with no automatic expiry",
  );
  await expect(methodology).not.toContainText(/400[- ]day/);
  await mkdir(".local/analytics-retention", { recursive: true });
  await methodology.screenshot({
    path: ".local/analytics-retention/indefinite.png",
  });
});
