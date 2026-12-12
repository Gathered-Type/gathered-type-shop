import { browserOrigin } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = {
  Origin: new URL(browserOrigin)
    .origin,
};
async function open(page: Page, section = "storefront") {
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  await page.route("**/shop-api/ghost", (r) =>
    r.fulfill({
      json: {
        settings: { enabled: false, version: 1 },
        configured: true,
        adminUrl: "https://marketing.example.test/ghost/",
        jobs: [],
        entries: [],
      },
    }),
  );
  await page.goto("/staff/settings#settings/" + section);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
}
async function select(page: Page, name: string) {
  const picker = page.getByRole("combobox", {
    name: "Settings section",
    exact: true,
  });
  if ((page.viewportSize()?.width ?? 1440) <= 760) {
    await expect(picker).toBeVisible();
    await picker.click();
    await page.getByRole("option", { name, exact: false }).click();
  } else
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name, exact: false })
      .click();
}
test("settings preserve drafts across sections and guard leaving, with no automatic integration changes", async ({
  page,
}) => {
  await open(page);
  let integrationWrites = 0;
  await page.route("**/shop-api/ghost/settings", (r) => {
    integrationWrites++;
    return r.fulfill({
      status: 409,
      json: { error: "Ghost settings changed. Refresh before saving." },
    });
  });
  await page.getByLabel("Low-stock threshold (available copies)").fill("457");
  await select(page, "POS & cash");
  await page.getByLabel("KHR per USD", { exact: true }).fill("4500");
  await select(page, "Email delivery");
  await page.getByRole("radio", { name: "Amazon SES", exact: true }).check();
  await expect(
    page.getByText("Server setup & advanced providers", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Enable Amazon SES", exact: true }),
  ).not.toBeVisible();
  await select(page, "Storefront");
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toHaveValue("457");
  await select(page, "POS & cash");
  await expect(page.getByLabel("KHR per USD", { exact: true })).toHaveValue(
    "4500",
  );
  await select(page, "Email delivery");
  await expect(
    page.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeChecked();
  await select(page, "Ghost newsletters");
  await expect(
    page.getByRole("link", { name: "Open Ghost", exact: true }),
  ).toHaveAttribute("href", "https://marketing.example.test/ghost/");
  expect(integrationWrites).toBe(0);
  await page.getByLabel("Sync shop contacts with Ghost").check();
  await page
    .locator("[data-settings-section=newsletters]")
    .getByLabel("Reason for this change", { exact: true })
    .fill("Synthetic settings draft");
  await page
    .getByRole("button", { name: "Save Ghost settings", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Ghost settings changed" }),
  ).toBeVisible();
  await select(page, "Store & receipts");
  await select(page, "Ghost newsletters");
  await expect(
    page
      .locator("[data-settings-section=newsletters]")
      .getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Synthetic settings draft");
  await expect(page.getByLabel("Sync shop contacts with Ghost")).toBeChecked();
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("link", { name: "Orders", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/settings#settings\/newsletters$/);
  await page
    .getByRole("navigation", { name: "Workspace sections" })
    .getByRole("link", { name: "Orders", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and switch", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/orders$/);
  expect(integrationWrites).toBe(1);
});
test("mobile section picker and direct links keep settings reachable at 390 and 320 pixels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await open(page, "newsletters");
  await expect(
    page.getByRole("heading", { name: "Ghost newsletters", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Ghost newsletters", exact: true }),
  ).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await select(page, "POS & cash");
    await expect(page.getByLabel("Enable till management")).toBeVisible();
    await select(page, "Email delivery");
    await expect(
      page.getByRole("radio", { name: "Amazon SES", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/staff\/settings#settings\/pos$/);
  await expect(page.getByLabel("Enable till management")).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/staff\/settings#settings\/email$/);
  await expect(
    page.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeVisible();
  await page.goto("/staff#settings/email");
  await expect(
    page.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeVisible();
  await page.goto("/staff/settings");
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toBeVisible();
  await select(page, "Email delivery");
  await page.goBack();
  await expect(page).toHaveURL(/\/staff\/settings$/);
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toBeVisible();
});
test("refresh and sign-out confirm before replacing a draft or ending the session", async ({
  page,
}) => {
  await open(page);
  await page.route("**/shop-api/marketing", (r) =>
    r.fulfill({
      json: {
        settings: { enabled: false, version: 1 },
        configured: true,
        webhookConfigured: true,
        counts: [],
        jobs: [],
      },
    }),
  );
  await page.route("**/shop-api/marketing/settings", (r) =>
    r.fulfill({ status: 503, json: { error: "Synthetic save failure" } }),
  );
  let staffReads = 0,
    marketingReads = 0,
    logouts = 0;
  page.on("request", (r) => {
    if (r.url().includes("/shop-api/staff")) staffReads++;
    if (r.url().endsWith("/shop-api/marketing")) marketingReads++;
    if (r.url().endsWith("/api/users/logout")) logouts++;
  });
  await page.getByLabel("Low-stock threshold (available copies)").fill("458");
  const before = staffReads;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(staffReads).toBe(before);
  await expect(
    page.getByLabel("Low-stock threshold (available copies)"),
  ).toHaveValue("458");
  await select(page, "Advanced");
  await page.getByText("Mautic (legacy)", { exact: true }).click();
  const legacy = page.locator(".marketing-settings");
  await legacy.getByLabel("Enable Mautic integration").check();
  await legacy
    .getByLabel("Reason for this change")
    .fill("Retained Mautic draft");
  const initial = marketingReads;
  await legacy
    .getByRole("button", { name: "Refresh marketing", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(marketingReads).toBe(initial);
  await legacy
    .getByRole("button", { name: "Save marketing settings", exact: true })
    .click();
  await expect(legacy.getByRole("alert")).toContainText(
    "Synthetic save failure",
  );
  await legacy
    .getByRole("button", { name: "Retry marketing status", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(legacy.getByLabel("Reason for this change")).toHaveValue(
    "Retained Mautic draft",
  );
  expect(marketingReads).toBe(initial);
  // Native keyboard activation also works when the Next dev badge overlaps the summary.
  await page.locator(".workspace-account > summary").press("Enter");
  await page
    .getByRole("button", { name: "Sign out", exact: true })
    .press("Enter");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(logouts).toBe(0);
  await page
    .getByRole("button", { name: "Sign out", exact: true })
    .press("Enter");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and sign out", exact: true })
    .click();
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  expect(logouts).toBe(1);
});
test("POS policy fields and global refresh are locked during a delayed save and the failed draft survives", async ({
  page,
}) => {
  await open(page, "pos");
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/shop-api/operations", async (r) => {
    await gate;
    await r.fulfill({
      status: 503,
      json: { error: "Synthetic policy save failed" },
    });
  });
  await page.getByLabel("KHR per USD", { exact: true }).fill("4501");
  await page.getByLabel("Reason", { exact: true }).fill("Retain policy draft");
  await page
    .getByRole("button", { name: "Save POS & cash settings", exact: true })
    .click();
  try {
    for (const label of [
      "KHR per USD",
      "Offline authorization hours",
      "Reason",
      "Enable till management",
    ])
      await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Refresh", exact: true }),
    ).toBeDisabled();
  } finally {
    release();
  }
  await expect(
    page.getByRole("alert").filter({ hasText: "Synthetic policy save failed" }),
  ).toBeVisible();
  await expect(page.getByLabel("KHR per USD", { exact: true })).toHaveValue(
    "4501",
  );
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue(
    "Retain policy draft",
  );
});
test("capture the grouped settings in the incumbent staff design", async ({
  page,
}) => {
  await open(page);
  const dir = ".impeccable/review/settings";
  await mkdir(dir, { recursive: true });
  for (const [id, label] of [
    ["storefront", "Storefront"],
    ["receipts", "Store & receipts"],
    ["pos", "POS & cash"],
    ["email", "Email delivery"],
    ["newsletters", "Ghost newsletters"],
    ["contests", "Landing pages & contests"],
    ["advanced", "Advanced"],
  ]) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await select(page, label);
      const pane = page.locator(".settings-pane:not([hidden])");
      if (id === "email")
        await expect(pane.locator(".email-summary")).toBeVisible();
      if (id === "newsletters")
        await expect(
          pane.getByLabel("Sync shop contacts with Ghost"),
        ).toBeVisible();
      if (id === "contests")
        await expect(
          pane.getByRole("button", { name: "Load contests", exact: true }),
        ).toBeVisible();
      if (id === "receipts")
        await expect(
          pane.getByLabel("Shop display name", { exact: true }),
        ).toBeVisible();
      if (id === "pos")
        await expect(pane.getByLabel("Enable till management")).toBeVisible();
      await expect(
        page.locator(".settings-pane:not([hidden]) [aria-busy=true]"),
      ).toHaveCount(0);
      await page.evaluate(async () => {
        await document.fonts.ready;
        document.documentElement.style.scrollBehavior = "auto";
        scrollTo(0, 0);
      });
      await page.addStyleTag({ content: "nextjs-portal{display:none}" });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: dir + "/" + id + "-" + width + ".png",
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await page.setViewportSize({ width: 1740, height: 1100 });
  await select(page, "Email delivery");
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: dir + "/email-1740.png",
    fullPage: true,
    animations: "disabled",
  });
});
