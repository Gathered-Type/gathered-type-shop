import { browserOrigin, mailpitOrigin } from "./shop-fixture";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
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
await mkdir(".impeccable/review/email", { recursive: true });
async function admin(r: APIRequestContext) {
  expect(
    (
      await r.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function fixtureUser(r: APIRequestContext, role: "manager" | "reader") {
  const email = `email-${role}-${crypto.randomUUID()}@example.test`,
    password = "Email-test-" + crypto.randomUUID();
  const response = await r.post("/api/users", {
    headers,
    data: { name: "Local email test", email, password, role },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const id = (await response.json()).doc.id;
  return { id, email, password };
}
async function emailCount(email: string) {
  const response = await fetch(
    `${mailpitOrigin}/api/v1/search?query=` +
      encodeURIComponent("to:" + email),
  );
  const data = await response.json();
  return data.messages?.length || 0;
}
async function open(page: Page) {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Email delivery", exact: true })
    .click();
  await expect(
    page
      .locator(".email-settings")
      .getByText("Saved delivery route", { exact: true }),
  ).toBeVisible();
}
async function capture(page: Page, name: string, width: number) {
  const section = page.locator(".email-settings");
  await page.setViewportSize({ width, height: 1100 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: `.impeccable/review/email/${name}-page-${width}.png`,
    fullPage: true,
    animations: "disabled",
  });
  const height = await section.evaluate((el) =>
    Math.ceil(el.getBoundingClientRect().height),
  );
  await page.setViewportSize({ width, height: height + 400 });
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() =>
    scrollBy({
      top:
        document.querySelector(".email-settings")!.getBoundingClientRect().top -
        220,
      behavior: "instant",
    }),
  );
  await section.screenshot({
    path: `.impeccable/review/email/${name}-${width}.png`,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
test("manager switches modules, sends only to self and safely pauses/resumes queued confirmations and resets", async ({
  page,
  request,
}) => {
  await admin(request);
  const user = await fixtureUser(request, "manager");
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: user.email, password: user.password },
      })
    ).ok(),
  ).toBe(true);
  const original = await (
    await page.request.get("/shop-api/email-delivery", { headers })
  ).json();
  const subscriber = `queued-email-${crypto.randomUUID()}@example.test`;
  try {
    await open(page);
    const section = page.locator(".email-settings");
    await expect(
      section.getByText("Local testing only", { exact: false }),
    ).toBeVisible();
    await section
      .getByText("Server setup & advanced providers", { exact: true })
      .click();
    await section
      .getByRole("checkbox", { name: "Enable Amazon SES", exact: true })
      .check();
    await section
      .getByRole("radio", { name: "Amazon SES", exact: true })
      .check();
    await section
      .getByRole("checkbox", { name: "Enable Purelymail", exact: true })
      .uncheck();
    await section
      .getByLabel("Reason for this change", { exact: true })
      .fill("Synthetic SES module rehearsal");
    await section
      .getByRole("button", { name: "Save shop email settings", exact: true })
      .click();
    await expect(
      section.getByRole("status").filter({ hasText: "settings saved" }),
    ).toHaveAttribute("data-tone", "success");
    await expect(section.locator(".email-summary")).toContainText("Amazon SES");
    await section.getByText("Test email delivery", { exact: true }).click();
    await expect(
      section.getByRole("button", {
        name: "Send Purelymail test to me",
        exact: true,
      }),
    ).toBeDisabled();
    await section
      .getByLabel("Reason for this test", { exact: true })
      .fill("Check local sink for SES selection");
    await section
      .getByRole("button", { name: "Check Amazon SES connection", exact: true })
      .click();
    await expect(
      section
        .getByRole("status")
        .filter({ hasText: "authentication succeeded" }),
    ).toBeVisible();
    const before = await emailCount(user.email);
    await section
      .getByRole("button", { name: "Send Amazon SES test to me", exact: true })
      .click();
    await expect(
      section
        .getByRole("status")
        .filter({ hasText: "accepted a test message" }),
    ).toBeVisible();
    await expect.poll(() => emailCount(user.email)).toBe(before + 1);
    await page.evaluate(() => {
      const p = document.createElement("p");
      p.textContent =
        "Synthetic manager and local Mailpit rehearsal · no live providers";
      document.querySelector(".email-settings")!.prepend(p);
    });
    await capture(page, "ses", 1440);
    await capture(page, "ses", 390);
    await section
      .getByRole("radio", { name: "Pause email delivery", exact: true })
      .check();
    await section
      .getByText("Server setup & advanced providers", { exact: true })
      .click();
    await section
      .getByRole("checkbox", { name: "Enable Amazon SES", exact: true })
      .uncheck();
    await section
      .getByRole("checkbox", {
        name: "I understand that order emails, confirmations and staff recovery emails will pause.",
        exact: true,
      })
      .check();
    await section
      .getByLabel("Reason for this change", { exact: true })
      .fill("Synthetic pause rehearsal");
    await section
      .getByRole("button", { name: "Save shop email settings", exact: true })
      .click();
    await expect(section.locator(".email-summary")).toContainText("Paused");
    expect(
      (
        await request.post("/shop-api/newsletter", {
          headers,
          data: { email: subscriber, locale: "en", consent: true },
        })
      ).ok(),
    ).toBe(true);
    const jobs = () =>
      request.post("/shop-api/jobs", {
        headers: { ...headers, Authorization: "Bearer " + env.JOB_TOKEN },
        data: {},
      });
    expect((await jobs()).ok()).toBe(true);
    expect(await emailCount(subscriber)).toBe(0);
    for (const email of [
      user.email,
      `unknown-${crypto.randomUUID()}@example.test`,
    ])
      expect(
        (
          await request.post("/api/users/forgot-password", {
            headers,
            data: { email },
          })
        ).status(),
      ).toBe(200);
    await section
      .getByRole("button", { name: "Reload saved settings", exact: true })
      .click();
    await expect(
      section.getByRole("status").filter({ hasText: "Shop email is paused" }),
    ).toBeVisible();
    await capture(page, "paused", 390);
    const current = await (
      await page.request.get("/shop-api/email-delivery", { headers })
    ).json();
    expect(
      (
        await page.request.post("/shop-api/email-delivery/settings", {
          headers,
          data: {
            ...original.settings,
            version: current.settings.version,
            confirmPause: original.settings.activeProvider === "none",
            reason: "Restore local fixture settings",
          },
        })
      ).ok(),
    ).toBe(true);
    expect((await jobs()).ok()).toBe(true);
    await expect.poll(() => emailCount(subscriber)).toBe(1);
  } finally {
    const current = await (
      await page.request.get("/shop-api/email-delivery", { headers })
    ).json();
    await page.request.post("/shop-api/email-delivery/settings", {
      headers,
      data: {
        ...original.settings,
        version: current.settings.version,
        confirmPause: original.settings.activeProvider === "none",
        reason: "Restore after local email rehearsal",
      },
    });
    await request.delete(`/api/users/${user.id}`, { headers });
  }
});
test("email controls retain drafts on errors, lock busy writes and clearly reload conflicting saved settings", async ({
  page,
  request,
}) => {
  await admin(page.request);
  const response = await page.request.get("/shop-api/email-delivery", {
    headers,
  });
  expect(response.ok()).toBe(true);
  const actual = await response.json();
  const data = {
    ...actual,
    settings: { ...actual.settings, sesEnabled: true },
    providers: actual.providers.map((p: any) => ({
      ...p,
      enabled: true,
      configured: true,
      health: {
        last_accepted_at: "2026-10-25T00:00:00Z",
        last_failure_at: "2026-10-26T00:00:00Z",
        error_code: "delivery_failed",
      },
    })),
  };
  await page.route("**/shop-api/email-delivery", (route) =>
    route.fulfill({ json: data }),
  );
  await page.route("**/shop-api/email-delivery/settings", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await route.fulfill({
      status: 409,
      json: {
        error: "Email settings changed. Refresh and review before saving.",
      },
    });
  });
  await page.route("**/shop-api/email-delivery/check", (route) =>
    route.fulfill({
      status: 503,
      json: {
        error:
          "The email provider connection failed. Review its configuration and try again.",
      },
    }),
  );
  await open(page);
  const section = page.locator(".email-settings");
  await section.getByRole("radio", { name: "Amazon SES", exact: true }).check();
  await section.getByText("Test email delivery", { exact: true }).click();
  await section
    .getByLabel("Reason for this test", { exact: true })
    .fill("Synthetic failed connection check");
  await section
    .getByRole("button", { name: "Check Amazon SES connection", exact: true })
    .click();
  await expect(section.getByRole("alert")).toContainText("connection failed");
  await expect(
    section.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeChecked();
  await section
    .getByLabel("Reason for this change", { exact: true })
    .fill("Synthetic stale email settings");
  await section
    .getByRole("button", { name: "Save shop email settings", exact: true })
    .click();
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toBeDisabled();
  await expect(section.getByRole("alert")).toContainText("settings changed");
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Synthetic stale email settings");
  await expect(
    section.getByRole("radio", { name: "Amazon SES", exact: true }),
  ).toBeChecked();
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent =
      "Synthetic delivery failure and conflict fixture · no messages sent";
    document.querySelector(".email-settings")!.prepend(p);
  });
  await capture(page, "conflict", 390);
  await section
    .getByRole("button", { name: "Reload saved settings", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Reload settings", exact: true })
    .click();
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toBeEnabled();
  await expect(
    section.getByRole("radio", { name: "Purelymail", exact: true }),
  ).toBeChecked();
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("");
});
test("anonymous and read-only staff cannot inspect, configure or test shop email providers", async ({
  page,
  request,
}) => {
  expect(
    (await page.request.get("/shop-api/email-delivery", { headers })).status(),
  ).toBe(401);
  await admin(request);
  const user = await fixtureUser(request, "reader");
  try {
    expect(
      (
        await page.request.post("/api/users/login", {
          headers,
          data: { email: user.email, password: user.password },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await page.request.get("/shop-api/email-delivery", { headers })
      ).status(),
    ).toBe(403);
    for (const path of ["settings", "check", "test"])
      expect(
        (
          await page.request.post(`/shop-api/email-delivery/${path}`, {
            headers,
            data: {},
          })
        ).status(),
      ).toBe(403);
  } finally {
    await request.delete(`/api/users/${user.id}`, { headers });
  }
});
