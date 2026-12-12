import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
async function open(page: Page, baseURL: string) {
  const login = await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL).origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/staff/settings#settings/storefront");
  await page.getByLabel("Low-stock threshold (available copies)").fill("457");
}
async function select(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name, exact: false })
    .click();
}
async function recover(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await dialog
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toBeHidden();
}

for (const section of [
  {
    name: "Sponsorship emails",
    pane: "sponsorship-emails",
    retry: "Reload saved templates (discard draft)",
  },
  { name: "Email delivery", pane: "email", retry: "Reload saved settings" },
  {
    name: "Ghost newsletters",
    pane: "newsletters",
    retry: "Refresh Ghost status",
  },
  { name: "Advanced", pane: "advanced", retry: "Retry marketing status" },
  {
    name: "Finance reports",
    pane: "finance",
    retry: "Retry loading finance settings",
  },
]) {
  test(`opening ${section.name} after sign-in ends preserves the workspace`, async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!);
    await page.context().clearCookies();
    await select(page, section.name);
    await recover(page);
    if (section.pane === "advanced")
      await page.getByText("Mautic (legacy)", { exact: true }).click();
    const pane = page.locator(`[data-settings-section=${section.pane}]`);
    await expect(pane.getByRole("alert")).toContainText(
      "Your sign-in has ended",
    );
    await pane
      .getByRole("button", { name: section.retry, exact: true })
      .click();
    await expect(pane.getByRole("alert")).toHaveCount(0);
    await select(page, "Storefront");
    await expect(
      page.getByLabel("Low-stock threshold (available copies)"),
    ).toHaveValue("457");
  });
}

test("an expired email save retains its draft and sign-in never repeats the write", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await select(page, "Email delivery");
  const pane = page.locator("[data-settings-section=email]");
  await pane.getByRole("radio", { name: "Amazon SES", exact: true }).check();
  await pane
    .getByLabel("Reason for this change", { exact: true })
    .fill("Retained email draft");
  await page.context().clearCookies();
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/shop-api/")) writes++;
  });
  await pane
    .getByRole("button", { name: "Save shop email settings", exact: true })
    .click();
  await recover(page);
  await expect(
    pane.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Retained email draft");
  await expect(
    pane.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeChecked();
  expect(writes).toBe(1);
  // Do not submit the draft: this test changes no saved email setting.
});

test("email gateway and network failures stay in Settings and can be retried", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await page.route("**/shop-api/email-delivery", (r) =>
    r.fulfill({
      status: 502,
      contentType: "text/html",
      body: "<html>Private gateway details</html>",
    }),
  );
  await select(page, "Email delivery");
  const pane = page.locator("[data-settings-section=email]");
  await expect(pane.getByRole("alert")).toContainText(
    "Check your connection and try again",
  );
  await expect(pane).not.toContainText("Private gateway details");
  await expect(pane).not.toContainText("Your draft is retained below");
  await page.unroute("**/shop-api/email-delivery");
  await page.route("**/shop-api/email-delivery", (r) => r.abort());
  await pane
    .getByRole("button", { name: "Reload saved settings", exact: true })
    .click();
  await expect(pane.getByRole("alert")).toContainText(
    "Check your connection and try again",
  );
  await page.unroute("**/shop-api/email-delivery");
  await pane
    .getByRole("button", { name: "Reload saved settings", exact: true })
    .click();
  await expect(pane.locator(".email-summary")).toBeVisible();
  await expect(pane.getByRole("alert")).toHaveCount(0);
  await select(page, "Storefront");
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toHaveValue("457");
});

test("a failed email screen download can be retried without reloading or losing other drafts", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  let blocked = 0;
  let failing = true;
  await page.route("**/_next/static/**/*.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes("Loading email delivery settings") && failing) {
      blocked++;
      await route.abort();
    } else await route.fulfill({ response, body });
  });
  await select(page, "Email delivery");
  const pane = page.locator("[data-settings-section=email]");
  await expect(pane.getByRole("alert")).toContainText(
    "This section could not open",
  );
  expect(blocked).toBeGreaterThan(0);
  await select(page, "Storefront");
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toHaveValue("457");
  await select(page, "Email delivery");
  failing = false;
  await pane
    .getByRole("button", { name: "Try opening again", exact: true })
    .click();
  await expect(pane.locator(".email-summary")).toBeVisible();
  await expect(pane.getByRole("alert")).toHaveCount(0);
});
