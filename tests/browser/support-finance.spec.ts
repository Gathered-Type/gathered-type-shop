import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
import { businessDay } from "../../src/domain/analytics";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    }),
);
const headers = {
  Origin: new URL(browserOrigin)
    .origin,
};
async function login(request: APIRequestContext) {
  const r = await request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(r.ok()).toBe(true);
}
async function post(request: APIRequestContext, path: string, data: unknown) {
  const r = await request.post("/shop-api/" + path, { headers, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
test("finance report records recipients, survives a lost save acknowledgment, exports a snapshot and configures monthly delivery", async ({
  page,
}) => {
  await login(page.request);
  const settingsPath = "/shop-api/support-finance/settings";
  const settingsResponse = await page.request.get(settingsPath, { headers });
  expect(settingsResponse.ok()).toBe(true);
  const originalSettings = await settingsResponse.json();
  const financeEmail = "finance@example.test";
  await post(page.request, "support-finance/settings", {
    version: originalSettings.version,
    enabled: true,
    recipient: financeEmail,
    reason: "Configure synthetic finance delivery for this test",
  });
  const id = crypto.randomUUID(),
    sku = "BETA-FINANCE-" + id.slice(0, 8),
    recipient = "Synthetic finance ministry " + id.slice(0, 8);
  const p = product({
    id,
    sku,
    bookLanguage: "km",
    barcodes: [sku],
    title: { en: "Finance reporting fixture", km: "សៀវភៅសម្រាប់ចែកជូន" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    price: 500,
    choices: [500, 100, 0],
  });
  await post(page.request, "operations", {
    op: "product",
    data: {
      product: p,
      create: true,
      initialStock: 30,
      stockReason: "Synthetic finance fixture",
    },
  });
  await post(page.request, "book-share", {
    key: crypto.randomUUID(),
    givenOn: businessDay(),
    recipient,
    reference: "Synthetic conference",
    notes: "Finance browser fixture",
    items: [{ productId: id, quantity: 2 }],
  });
  await page.goto("/staff#support-reports");
  await expect(
    page.getByRole("heading", { name: "Sponsorship & discounts", exact: true }),
  ).toBeVisible();
  const report = page.getByRole("region", {
    name: "Sponsorship and discount reports",
  });
  await expect(report.getByText(recipient, { exact: true })).toBeVisible();
  const initialResponse = await page.request.get(
    `/shop-api/support-finance?month=${businessDay().slice(0, 7)}`,
    { headers },
  );
  const initialData = await initialResponse.json();
  expect(initialResponse.ok(), JSON.stringify(initialData)).toBe(true);
  const initialReports = initialData.reports.length;
  let reportId = "";
  let requestKey = "";
  let lose = true;
  await page.route("**/shop-api/support-finance/generate", async (route) => {
    const d = route.request().postDataJSON();
    if (requestKey) expect(d.key).toBe(requestKey);
    else requestKey = d.key;
    const r = await route.fetch();
    reportId = (await r.json()).id;
    if (lose) {
      lose = false;
      return route.fulfill({
        status: 503,
        json: { error: "Synthetic lost report acknowledgment" },
      });
    }
    return route.fulfill({ response: r });
  });
  await page
    .getByRole("button", { name: "Save & email finance", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Synthetic lost report acknowledgment" }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: "Retry report save", exact: true })
    .click();
  await expect(
    page.getByText(
      `Report saved. Email queued for ${financeEmail}.`,
      { exact: true },
    ),
  ).toBeVisible();
  const history = page.getByRole("region", {
    name: "Saved support reports table",
  });
  await expect(
    history.getByRole("button", { name: "Download CSV", exact: true }),
  ).toHaveCount(initialReports + 1);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    history
      .getByRole("button", { name: "Download CSV", exact: true })
      .first()
      .click(),
  ]);
  const content = await readFile((await download.path())!, "utf8");
  expect(content).toContain(recipient);
  expect(content).toContain("Book Share");
  expect(content).toContain("1000");
  // The worker processes 25 jobs per run. Earlier browser journeys may have
  // queued mail ahead of this report; delivery must not assume an empty queue.
  await expect
    .poll(
      async () => {
        const jobs = await page.request.post("/shop-api/jobs", {
          headers: { ...headers, Authorization: `Bearer ${env.JOB_TOKEN}` },
          data: {},
        });
        expect(jobs.ok()).toBe(true);
        const delivered = await (
          await page.request.get(
            `/shop-api/support-finance/report?id=${reportId}`,
            { headers },
          )
        ).json();
        return Boolean(delivered.sentAt);
      },
      { timeout: 30000 },
    )
    .toBe(true);
  const delivered = await (
    await page.request.get(`/shop-api/support-finance/report?id=${reportId}`, {
      headers,
    })
  ).json();
  const mailbox = await (
    await page.request.get(
      `${mailpitOrigin}/api/v1/search?query=${encodeURIComponent(`subject:${testBrand.shortName} support report`)}`,
    )
  ).json();
  expect(
    mailbox.messages.some(
      (m: any) =>
        m.Subject.includes(delivered.month) &&
        m.Subject.includes(`revision ${delivered.revision}`),
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Close snapshot", exact: true })
    .click();
  await mkdir(".impeccable/review/support-finance", { recursive: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const opener = history
      .getByRole("button", { name: "View snapshot", exact: true })
      .last();
    await opener.click();
    const heading = page.getByRole("heading", { name: /Saved snapshot/ });
    await expect(heading).toBeFocused();
    await expect
      .poll(() =>
        heading.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const bottom =
            document.querySelector(".workspace-head")?.getBoundingClientRect()
              .bottom ?? 0;
          return r.top >= bottom && r.top < innerHeight;
        }),
      )
      .toBe(true);
    await page.screenshot({
      path: `.impeccable/review/support-finance/snapshot-${width === 1440 ? "desktop" : "mobile"}.png`,
    });
    await page
      .getByRole("button", { name: "Close snapshot", exact: true })
      .click();
    await expect(opener).toBeFocused();
  }
  await mkdir(".impeccable/review/support-finance", { recursive: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: `.impeccable/review/support-finance/${width === 1440 ? "desktop" : "mobile"}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("button", { name: "Finance reports", exact: true })
    .click();
  const settings = page.locator('[data-settings-section="finance"]');
  await expect(settings.getByLabel("Finance office email")).toHaveValue(
    financeEmail,
  );
  await settings
    .getByLabel("Finance office email")
    .fill("finance-browser@example.test");
  await settings
    .getByLabel("Reason for change")
    .fill("Synthetic monthly finance configuration");
  await settings
    .getByRole("button", { name: "Save finance settings", exact: true })
    .click();
  await expect(
    settings.getByText("Finance report settings saved.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page
      .locator('[data-settings-section="finance"]')
      .getByLabel("Finance office email"),
  ).toHaveValue("finance-browser@example.test");
  const saved = await (
    await page.request.get(settingsPath, { headers })
  ).json();
  await post(page.request, "support-finance/settings", {
    version: saved.version,
    enabled: originalSettings.enabled,
    recipient: originalSettings.recipient || financeEmail,
    reason: "Restore default after synthetic test",
  });
  await post(page.request, "operations", {
    op: "product",
    data: {
      product: { ...p, active: false, version: 1 },
      reason: "Archive synthetic finance fixture",
    },
  });
});
test("sponsorship rejects missing or invalid phone numbers at the public API", async ({
  page,
}) => {
  await login(page.request);
  const id = crypto.randomUUID(),
    sku = "BETA-PHONE-" + id.slice(0, 8);
  const p = product({
    id,
    sku,
    bookLanguage: "km",
    barcodes: [sku],
    title: { en: "Sponsorship phone fixture", km: "សៀវភៅ" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    price: 500,
    choices: [500, 100, 0],
  });
  await post(page.request, "operations", {
    op: "product",
    data: {
      product: p,
      create: true,
      initialStock: 10,
      stockReason: "Synthetic phone fixture",
    },
  });
  const data = {
    locale: "en",
    method: "pickup",
    payment: "person",
    items: [
      {
        productId: id,
        quantity: 1,
        chosenPrice: 100,
        sponsorship: {
          reason: "Our ministry needs help with books.",
          soughtElsewhere: false,
        },
      },
    ],
    customer: {
      name: "Synthetic applicant",
      phone: "",
      email: "applicant@example.test",
    },
  };
  for (const phone of ["", "abcde", "12345"]) {
    const r = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        ...data,
        key: crypto.randomUUID(),
        customer: { ...data.customer, phone },
      },
    });
    expect(r.status()).toBe(400);
  }
  const result = await post(page.request, "orders", {
    ...data,
    key: crypto.randomUUID(),
    customer: { ...data.customer, phone: "+១២០២៥៥៥០១០០" },
  });
  expect(result.order.state).toBe("awaiting-review");
  await post(page.request, "operations", {
    op: "cancel",
    data: {
      orderId: result.order.id,
      reason: "Synthetic phone test completed",
    },
  });
  await post(page.request, "operations", {
    op: "product",
    data: {
      product: { ...p, active: false, version: 1 },
      reason: "Archive synthetic phone fixture",
    },
  });
});
