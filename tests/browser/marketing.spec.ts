import { browserOrigin, mailpitOrigin } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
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
await mkdir(".impeccable/review/marketing", { recursive: true });
async function login(r: APIRequestContext) {
  expect(
    (
      await r.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function confirmation(r: APIRequestContext, email: string) {
  await r.post("/shop-api/jobs", {
    headers: { ...headers, Authorization: "Bearer " + env.JOB_TOKEN },
    data: {},
  });
  let text = "";
  await expect
    .poll(
      async () => {
        const messages = await (
          await fetch(
            `${mailpitOrigin}/api/v1/search?query=` +
              encodeURIComponent("to:" + email),
          )
        ).json();
        if (!messages.messages?.length) return false;
        const message = await (
          await fetch(
            `${mailpitOrigin}/api/v1/message/` + messages.messages[0].ID,
          )
        ).json();
        text = message.Text;
        return text.includes("newsletter-preferences#confirm.");
      },
      { timeout: 15000 },
    )
    .toBe(true);
  return {
    confirm: text.match(/https?:\/\/[^\s]+#confirm\.[^\s]+/)![0],
    manage: text.match(/https?:\/\/[^\s]+#manage\.[^\s]+/)![0],
  };
}
test("newsletter signup retains errors, confirms only on action and saves bilingual private preferences", async ({
  page,
  request,
}) => {
  const email = `newsletter-${crypto.randomUUID()}@example.test`;
  await page.goto("/en");
  const form = page.locator("form.newsletter");
  await form.locator('input[type="email"]').fill(email);
  await form.locator('input[type="checkbox"]').check();
  let reject = true;
  await page.route("**/shop-api/newsletter", async (r) => {
    if (reject) {
      reject = false;
      await r.fulfill({
        status: 503,
        json: { error: "Subscription temporarily unavailable" },
      });
    } else await r.continue();
  });
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText(
    "temporarily unavailable",
  );
  await expect(form.locator('input[type="email"]')).toHaveValue(email);
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();
  await expect(form.getByRole("status")).toContainText("Check your email");
  await expect(form.getByRole("status")).toHaveAttribute("data-tone", "info");
  const mail = await confirmation(request, email),
    manageToken = mail.manage.split("#")[1];
  await page.goto(mail.confirm);
  await expect(
    page.getByRole("button", { name: "Confirm subscription", exact: true }),
  ).toBeVisible();
  const pending = await (
    await request.post("/shop-api/newsletter/preferences", {
      headers,
      data: { token: manageToken },
    })
  ).json();
  expect(pending.status).toBe("pending");
  await page
    .getByRole("button", { name: "Confirm subscription", exact: true })
    .click();
  await expect(
    page.getByText("Your email is confirmed.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("You are subscribed to shop book news.", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("ខ្មែរ · Khmer", { exact: true }).check();
  await page
    .getByRole("button", { name: "Save preferences", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "preferences are saved" }),
  ).toHaveAttribute("data-tone", "success");
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "Local test subscription · Mailpit only";
    document.querySelector(".newsletter-preferences")!.prepend(p);
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: `.impeccable/review/marketing/preferences-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page
    .getByRole("button", { name: "Unsubscribe from shop news", exact: true })
    .click();
  await expect(
    page.getByText("You are unsubscribed from shop book news.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.goto(mail.manage.replace("/en/", "/km/"));
  await expect(
    page.getByRole("heading", {
      name: "ជម្រើសព័ត៌មានសៀវភៅតាមអ៊ីមែល",
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: ".impeccable/review/marketing/preferences-km-390.png",
    fullPage: true,
    animations: "disabled",
  });
  const status = await (
    await request.post("/shop-api/newsletter/preferences", {
      headers,
      data: { token: manageToken },
    })
  ).json();
  expect(status.status).toBe("unsubscribed");
  expect(status.languages.sort()).toEqual(["en", "km"]);
});
test("invalid newsletter links and anonymous marketing access fail without revealing contacts", async ({
  page,
  request,
}) => {
  await page.goto("/en/newsletter-preferences#invalid");
  await expect(
    page.locator(".newsletter-preferences").getByRole("alert"),
  ).toContainText("invalid");
  const invalid = await request.post("/shop-api/newsletter/preferences", {
    headers,
    data: {
      token:
        "manage." + crypto.randomUUID() + "." + crypto.randomUUID() + ".bad",
    },
  });
  expect(invalid.status()).toBe(404);
  expect(await invalid.text()).not.toContain("@");
  expect((await request.get("/shop-api/marketing")).status()).toBe(401);
  expect(
    (
      await request.post("/marketing-api/mautic", {
        data: { "mautic.lead_channel_subscription_changed": [] },
      })
    ).status(),
  ).toBeGreaterThanOrEqual(400);
});
test("preference conflicts localize recovery and lock mutations throughout a delayed reload", async ({
  page,
}) => {
  for (const locale of ["en", "km"] as const) {
    await page.setViewportSize({
      width: locale === "en" ? 1440 : 390,
      height: 1100,
    });
    let loads = 0,
      saves = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/shop-api/newsletter/preferences", async (route) => {
      loads++;
      if (loads === 2) {
        await gate;
        return route.fulfill({
          status: 503,
          json: { error: "Email preferences are temporarily unavailable" },
        });
      }
      await route.fulfill({
        json: {
          email: "recovery@example.test",
          status: "subscribed",
          languages: ["en"],
          suppression: "none",
          version: loads,
        },
      });
    });
    await page.route("**/shop-api/newsletter/save", async (route) => {
      saves++;
      await route.fulfill({
        status: 409,
        json: { error: "Preferences changed. Reload before saving." },
      });
    });
    await page.goto(
      `/${locale}/newsletter-preferences#manage.synthetic-recovery`,
    );
    const section = page.locator(".newsletter-preferences");
    await expect(
      section.getByText("recovery@example.test", { exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      const p = document.createElement("p");
      p.textContent = "Synthetic preference recovery · no contact changes";
      document.querySelector(".newsletter-preferences")!.prepend(p);
    });
    await section
      .getByRole("checkbox", { name: "ខ្មែរ · Khmer", exact: true })
      .check();
    await section
      .getByRole("button", {
        name: locale === "en" ? "Save preferences" : "រក្សាទុកជម្រើស",
        exact: true,
      })
      .click();
    await expect(section.getByRole("alert")).toContainText(
      locale === "en" ? "Preferences changed" : "ជម្រើសត្រូវបានផ្លាស់ប្តូរ",
    );
    if (locale === "km")
      await expect(section.getByRole("alert")).not.toContainText(
        "Preferences changed",
      );
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: `.impeccable/review/marketing/conflict-${locale}.png`,
      fullPage: true,
      animations: "disabled",
    });
    const reload = section.getByRole("button", {
      name: locale === "en" ? "Reload preferences" : "ផ្ទុកជម្រើសឡើងវិញ",
      exact: true,
    });
    await reload.click();
    await expect(
      section.getByRole("checkbox", { name: "ខ្មែរ · Khmer", exact: true }),
    ).toBeDisabled();
    await expect(
      section.getByRole("button", {
        name:
          locale === "en"
            ? "Unsubscribe from shop news"
            : "ឈប់ទទួលព័ត៌មានសៀវភៅ",
        exact: true,
      }),
    ).toBeDisabled();
    await section
      .locator("form")
      .evaluate((form) =>
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
      );
    expect(saves).toBe(1);
    await page.setViewportSize({
      width: locale === "en" ? 1440 : 390,
      height: 1100,
    });
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: `.impeccable/review/marketing/reload-${locale}.png`,
      fullPage: true,
      animations: "disabled",
    });
    release();
    await expect(section.getByRole("alert")).toContainText(
      locale === "en"
        ? "temporarily unavailable"
        : "ជម្រើសអ៊ីមែលមិនទាន់អាចប្រើបានទេ",
    );
    await expect(
      section.getByRole("checkbox", { name: "ខ្មែរ · Khmer", exact: true }),
    ).toBeChecked();
    await page.screenshot({
      path: `.impeccable/review/marketing/recovery-${locale}.png`,
      fullPage: true,
      animations: "disabled",
    });
    await reload.click();
    await expect(
      section.getByRole("checkbox", { name: "ខ្មែរ · Khmer", exact: true }),
    ).not.toBeChecked();
    expect(saves).toBe(1);
    await page.unroute("**/shop-api/newsletter/preferences");
    await page.unroute("**/shop-api/newsletter/save");
  }
});
test("staff marketing health, busy locks and stale settings preserve review on desktop and phone", async ({
  page,
}) => {
  await login(page.request);
  const loaded = await page.request.get("/shop-api/marketing", { headers });
  expect(loaded.ok(), await loaded.text()).toBe(true);
  const actual = await loaded.json();
  const fixture = {
    ...actual,
    configured: true,
    webhookConfigured: true,
    counts: [
      { status: "subscribed", suppression: "none", count: 42 },
      { status: "unsubscribed", suppression: "unsubscribed", count: 5 },
      { status: "pending", suppression: "none", count: 3 },
    ],
    jobs: [
      {
        id: crypto.randomUUID(),
        kind: "sync",
        state: "failed",
        tries: 10,
        error: "connection_failed",
        created_at: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        kind: "confirmation",
        state: "pending",
        tries: 1,
        error: null,
        created_at: new Date().toISOString(),
      },
    ],
  };
  await page.goto("/staff");
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Advanced", exact: true })
    .click();
  await page.getByText("Mautic (legacy)", { exact: true }).click();
  await expect(
    page
      .locator(".marketing-settings")
      .getByText("Needs setup", { exact: true }),
  ).toBeVisible();
  let fail = true;
  await page.route("**/shop-api/marketing", (r) =>
    fail
      ? ((fail = false),
        r.fulfill({
          status: 503,
          json: { error: "Marketing status unavailable" },
        }))
      : r.fulfill({ json: fixture }),
  );
  await page.route("**/shop-api/marketing/check", (r) =>
    r.fulfill({ json: { missingFields: [], missingSegments: [] } }),
  );
  await page.route("**/shop-api/marketing/settings", async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await r.fulfill({
      status: 409,
      json: { error: "Marketing settings changed. Refresh before saving." },
    });
  });
  await page.goto("/staff");
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Advanced", exact: true })
    .click();
  await page.getByText("Mautic (legacy)", { exact: true }).click();
  const section = page.locator(".marketing-settings");
  await expect(section.getByRole("alert")).toContainText("unavailable");
  await section
    .getByRole("button", { name: "Retry marketing status", exact: true })
    .click();
  await expect(section.getByText("42", { exact: true })).toBeVisible();
  await section
    .getByRole("button", { name: "Check Mautic connection", exact: true })
    .click();
  await expect(section.getByRole("status")).toContainText("are ready");
  await section
    .getByLabel("Enable Mautic integration", { exact: true })
    .check();
  await section
    .getByLabel("Reason for this change", { exact: true })
    .fill("Synthetic concurrent settings review");
  await section
    .getByRole("button", { name: "Save marketing settings", exact: true })
    .click();
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toBeDisabled();
  await expect(section.getByRole("alert")).toContainText("changed");
  await expect(
    section.getByLabel("Reason for this change", { exact: true }),
  ).toHaveValue("Synthetic concurrent settings review");
  await expect(
    section.getByLabel("Enable Mautic integration", { exact: true }),
  ).toBeChecked();
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "Synthetic integration queue · layout and state fixture";
    document.querySelector(".marketing-settings")!.prepend(p);
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 2000 });
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: `.impeccable/review/marketing/settings-page-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
    await page.setViewportSize({
      width,
      height: Math.max(
        2000,
        (await section.evaluate((element) =>
          Math.ceil(element.getBoundingClientRect().height),
        )) + 400,
      ),
    });
    await section.scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const section = document.querySelector(".marketing-settings")!;
      scrollBy({
        top: section.getBoundingClientRect().top - 220,
        behavior: "instant",
      });
    });
    await section.screenshot({
      path: `.impeccable/review/marketing/settings-${width}.png`,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
test("read-only reporters cannot read or change marketing contacts and settings", async ({
  browser,
  request,
}) => {
  await login(request);
  const email = `marketing-reader-${crypto.randomUUID()}@example.test`,
    password = crypto.randomUUID() + crypto.randomUUID();
  const user = await (
    await request.post("/api/users", {
      headers,
      data: {
        name: "Synthetic marketing reader",
        email,
        password,
        role: "reader",
      },
    })
  ).json();
  const context = await browser.newContext({
    baseURL: browserOrigin,
  });
  try {
    expect(
      (
        await context.request.post("/api/users/login", {
          headers,
          data: { email, password },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (await context.request.get("/shop-api/marketing", { headers })).status(),
    ).toBe(403);
    expect(
      (
        await context.request.post("/shop-api/marketing/settings", {
          headers,
          data: { enabled: false, version: 1, reason: "No permission" },
        })
      ).status(),
    ).toBe(403);
  } finally {
    await context.close();
    await request.delete("/api/users/" + user.doc.id, { headers });
  }
});
