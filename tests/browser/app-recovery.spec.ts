import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
test.setTimeout(30000);
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => [s.slice(0, s.indexOf("=")), s.slice(s.indexOf("=") + 1)]),
);
async function open(page: Page, baseURL: string) {
  expect(
    (
      await page.request.post("/api/users/login", {
        headers: { Origin: new URL(baseURL).origin },
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/staff");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}
async function select(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("link", { name, exact: true })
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
for (const item of [
  {
    name: "Analytics",
    retry: "Retry analytics",
    content: ".analytics-dashboard",
  },
  {
    name: "Support reports",
    retry: "Refresh report",
    content: ".support-reports",
  },
]) {
  test(`${item.name} recovers an expired initial read within the workspace`, async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!);
    await page.context().clearCookies();
    await select(page, item.name);
    await recover(page);
    const content = page.locator(item.content);
    await expect(content.getByRole("alert")).toContainText(
      "Your sign-in has ended",
    );
    await content
      .getByRole("button", { name: item.retry, exact: true })
      .click();
    await expect(content.getByRole("alert")).toHaveCount(0);
    await select(page, "Dashboard");
    await expect(
      page.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
  });
}
for (const item of [
  {
    name: "Analytics",
    marker: "Shop performance",
    content: ".analytics-dashboard",
  },
  {
    name: "Book Share",
    marker: "Export Book Share CSV",
    content: ".book-share",
  },
  {
    name: "Support reports",
    marker: "Monthly finance records for reviewed sponsorship",
    content: ".support-reports",
  },
  {
    name: "Sales reports",
    marker: "The complete filtered set, across every order page.",
    content: ".sales-report-summary",
  },
]) {
  test(`${item.name} contains a failed screen download and can explicitly retry`, async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!);
    let failing = true,
      blocked = 0;
    await page.route("**/_next/static/**/*.js", async (route) => {
      const response = await route.fetch(),
        body = await response.text();
      if (failing && body.includes(item.marker)) {
        blocked++;
        await route.abort();
      } else await route.fulfill({ response, body });
    });
    await select(page, item.name);
    const error = page
      .getByRole("alert")
      .filter({ hasText: "This section could not open" });
    await expect(error).toBeVisible();
    expect(blocked).toBeGreaterThan(0);
    await expect(
      page.getByRole("navigation", { name: "Workspace sections" }),
    ).toBeVisible();
    failing = false;
    await error
      .getByRole("button", { name: "Try opening again", exact: true })
      .click();
    await expect(page.locator(item.content)).toBeVisible();
    await expect(error).toBeHidden();
    await page.unrouteAll({ behavior: "wait" });
  });
}
for (const item of [
  { name: "Analytics", button: "Export analytics" },
  { name: "Analytics", button: "Export monthly sales" },
  { name: "Sales reports", button: "Export sales CSV" },
  { name: "Book Share", button: "Export Book Share CSV" },
]) {
  test(`${item.button} asks for sign-in without navigating or downloading an error response`, async ({
    page,
    baseURL,
  }) => {
    await open(page, baseURL!);
    await select(page, item.name);
    if (item.name === "Book Share")
      await page
        .getByRole("button", { name: "Book Share report", exact: true })
        .click();
    const button = page.getByRole("button", { name: item.button, exact: true });
    await expect(button).toBeEnabled();
    await page.context().clearCookies();
    let downloads = 0;
    page.on("download", () => downloads++);
    await button.click();
    await recover(page);
    expect(downloads).toBe(0);
    if (item.name === "Book Share")
      await page
        .getByRole("button", { name: "Refresh report", exact: true })
        .click();
    await expect(
      page.getByRole("heading", { name: item.name, exact: true }).first(),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await button.click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
    expect(downloads).toBe(1);
  });
}
test("an expired book upload preserves the wizard draft and does not replay the upload", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await select(page, "Catalog");
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByLabel("ISBN", { exact: true }).fill("BETA-RECOVERY-DRAFT");
  await editor
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Retained upload draft");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.context().clearCookies();
  let uploads = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/media?")) uploads++;
  });
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "BETA-recovery.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYz8AAAAASUVORK5CYII=",
        "base64",
      ),
    });
  await recover(page);
  await expect(editor).toBeVisible();
  expect(uploads).toBe(1);
  await expect(
    editor.getByLabel("Upload cover images", { exact: true }),
  ).toBeEnabled();
  await editor.getByRole("button", { name: "Back", exact: true }).click();
  await expect(editor.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    "Retained upload draft",
  );
});
test("failed sign-out keeps the session and Settings draft available", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await select(page, "Settings");
  const field = page.getByLabel("Low-stock threshold (available copies)");
  await field.fill("457");
  await page.route("**/api/users/logout", (r) => r.abort());
  await page.locator(".workspace-account > summary").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and sign out", exact: true })
    .click();
  await expect(page.locator("p.error[role=alert]")).toContainText(
    "Sign out could not be confirmed",
  );
  await expect(field).toHaveValue("457");
  expect(
    (await page.context().cookies()).some((c) => c.name === "payload-token"),
  ).toBe(true);
});
test("password recovery reports network and gateway failures and permits an explicit retry", async ({
  page,
}) => {
  await page.goto("/staff");
  await page
    .getByRole("button", { name: "Forgot password?", exact: true })
    .click();
  await page
    .getByLabel("Your staff email", { exact: true })
    .fill("recovery@example.test");
  const send = page.getByRole("button", {
    name: "Email me a reset link",
    exact: true,
  });
  await page.route("**/api/users/forgot-password", (r) => r.abort());
  await send.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "could not be confirmed" }),
  ).toBeVisible();
  await expect(send).toBeEnabled();
  await expect(
    page.getByText("If that email has a staff account", { exact: false }),
  ).toHaveCount(0);
  await page.unroute("**/api/users/forgot-password");
  await page.route("**/api/users/forgot-password", (r) =>
    r.fulfill({
      status: 502,
      contentType: "text/html",
      body: "<html>private gateway details</html>",
    }),
  );
  await send.click();
  await expect(send).toBeEnabled();
  await expect(page.locator("body")).not.toContainText(
    "private gateway details",
  );
  await page.unroute("**/api/users/forgot-password");
  await page.route("**/api/users/forgot-password", (r) =>
    r.fulfill({ json: { message: "Accepted" } }),
  );
  await send.click();
  await expect(
    page.getByText("If that email has a staff account", { exact: false }),
  ).toBeVisible();
});

test("successful sign-out needs only the deliberate discard confirmation", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await select(page, "Settings");
  await page.getByLabel("Low-stock threshold (available copies)").fill("457");
  let unloads = 0;
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "beforeunload") {
      unloads++;
      await dialog.dismiss();
    }
  });
  await page.locator(".workspace-account > summary").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and sign out", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Staff sign in", exact: true }),
  ).toBeVisible();
  expect(unloads).toBe(0);
});

test("an expired analytics settings save keeps its reason and never replays after sign-in", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await select(page, "Analytics");
  await page.getByText("Manage visit collection", { exact: true }).click();
  const dashboard = page.locator(".analytics-dashboard");
  await dashboard
    .getByLabel("Reason for this change", { exact: true })
    .fill("Retained analytics draft");
  await page.context().clearCookies();
  let writes = 0;
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      r.url().includes("/shop-api/analytics/settings")
    )
      writes++;
  });
  await dashboard
    .getByRole("button", { name: "Save collection settings", exact: true })
    .click();
  await recover(page);
  await expect(
    dashboard.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Retained analytics draft");
  expect(writes).toBe(1);
});

test("Ghost CSV session recovery retains the settings draft and the current page", async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!);
  await page.route("**/shop-api/ghost", (r) =>
    r.fulfill({
      json: {
        settings: { enabled: false, version: 1 },
        configured: true,
        jobs: [],
        entries: [],
        downloads: { total: 1, recent: [] },
      },
    }),
  );
  await select(page, "Settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Ghost newsletters", exact: true })
    .click();
  const pane = page.locator("[data-settings-section=newsletters]");
  await pane
    .getByLabel("Reason for this change", { exact: true })
    .fill("Retained Ghost draft");
  await page.context().clearCookies();
  await pane
    .getByRole("link", { name: "Download signups CSV", exact: true })
    .click();
  await recover(page);
  await expect(
    pane.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Retained Ghost draft");
  await expect(page).toHaveURL(/\/staff\/settings#settings\/newsletters$/);
});
