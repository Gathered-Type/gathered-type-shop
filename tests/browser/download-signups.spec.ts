import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import { uploadTestPdf } from "./synthetic-media";
import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);
const base = new URL(browserOrigin)
  .origin;
const headers = { Origin: base };
const shots = ".local/download-signups";
async function login(page: Page) {
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function capture(page: Page, name: string, section?: string) {
  await page.evaluate(() => document.fonts.ready);
  // Mid-page states capture their section; a full page would stitch the
  // scroll-revealed header over the content.
  if (section)
    await page.locator(section).screenshot({
      path: `${shots}/${name}.png`,
      style: ".header, .skip { visibility: hidden !important; }",
    });
  else await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}
async function confirmationMail(email: string) {
  let text = "";
  await expect
    .poll(
      async () => {
        const found = await (
          await fetch(
            `${mailpitOrigin}/api/v1/search?query=` +
              encodeURIComponent("to:" + email),
          )
        ).json();
        if (!found.messages?.length) return false;
        text = (
          await (
            await fetch(
              `${mailpitOrigin}/api/v1/message/` + found.messages[0].ID,
            )
          ).json()
        ).Text;
        return text.includes("newsletter-preferences#confirm.");
      },
      { timeout: 15000 },
    )
    .toBe(true);
  return text;
}

test("free downloads ask once for a name and phone or email, then open directly", async ({
  page,
  browser,
}) => {
  await mkdir(shots, { recursive: true });
  await login(page);
  const pdf = await uploadTestPdf(page.request, base);
  const sample = await uploadTestPdf(page.request, base);
  const staff = async () =>
    await (await page.request.get("/shop-api/staff", { headers })).json();
  const before = await staff();
  const original = before.storefront;
  const id = crypto.randomUUID(),
    sku = "BETA-DOWNLOAD-" + id;
  const book = product({
    id,
    sku,
    barcodes: [],
    bookLanguage: "km",
    ebookOnly: true,
    managed: false,
    price: 0,
    title: {
      en: "Download signup beta fixture",
      km: "សៀវភៅសាកល្បងការចុះឈ្មោះទាញយក",
    },
    description: {
      en: "A free digital book for reading and listening.",
      km: "សៀវភៅឥតគិតថ្លៃសម្រាប់អាន និងស្តាប់។",
    },
    slug: { en: "download-" + id, km: "download-" + id },
    images: before.products.find((p: any) => p.images.length).images,
    resources: [
      {
        id: "pdf",
        url: pdf,
        format: "pdf",
        kind: "full",
        language: "km",
        shops: ["en", "km"],
      },
      {
        id: "audio",
        url: "https://example.test/listen?type=audio&book=" + id,
        format: "audio",
        kind: "full",
        language: "km",
        shops: ["en", "km"],
      },
      {
        id: "sample",
        url: sample,
        format: "pdf",
        kind: "sample",
        language: "km",
        shops: ["en", "km"],
      },
    ],
  });
  const phoneName = "Download Phone " + id.slice(0, 8);
  const email = `download-${id}@example.test`;
  const reader = await browser.newContext({ baseURL: base });
  const second = await browser.newContext({ baseURL: base });
  try {
    expect(
      (
        await page.request.post("/shop-api/operations", {
          headers,
          data: { op: "storefront-settings", data: { downloadSignup: true } },
        })
      ).ok(),
    ).toBe(true);
    const created = await page.request.post("/shop-api/operations", {
      headers,
      data: { op: "product", data: { product: book } },
    });
    expect(created.ok(), await created.text()).toBe(true);

    // A Khmer reader on a phone: full book and audio ask first; the sample stays open.
    const km = await reader.newPage();
    await km.setViewportSize({ width: 390, height: 900 });
    await km.goto(`/km/product/${book.slug.km}`);
    const files = km.locator(".book-resources");
    await expect(files.locator(".book-resources-note")).toHaveText(
      "ឥតគិតថ្លៃ។ ចុះឈ្មោះម្តងដោយប្រើលេខទូរស័ព្ទ ឬអ៊ីមែល ដើម្បីទាញយក។",
    );
    await expect(files.locator("a")).toHaveCount(1);
    await expect(
      files.getByRole("link", { name: /អានសាកល្បង \(PDF\)/ }),
    ).toHaveAttribute("href", sample);
    // No gated destination is linked before signup.
    await expect(files.locator(`a[href="${pdf}"]`)).toHaveCount(0);
    await expect(files.locator('a[href*="type=audio"]')).toHaveCount(0);
    await capture(km, "km-locked-mobile");
    const unlockPdf = files.getByRole("button", { name: /^ទាញយក \(PDF\) —/ });
    await unlockPdf.click();
    await expect(unlockPdf).toHaveAttribute("aria-expanded", "true");
    const form = km.locator(".download-signup");
    await expect(
      form.getByRole("heading", { name: "ចុះឈ្មោះដើម្បីទាញយក" }),
    ).toBeVisible();
    await capture(km, "km-form-mobile", ".ebook-access");
    const submit = form.getByRole("button", { name: "បន្តទៅការទាញយក" });
    await submit.click();
    await expect(form.getByRole("alert")).toHaveText("សូមបញ្ចូលឈ្មោះរបស់អ្នក។");
    await expect(form.getByLabel("ឈ្មោះរបស់អ្នក")).toBeFocused();
    await form.getByLabel("ឈ្មោះរបស់អ្នក").fill(phoneName);
    await submit.click();
    await expect(form.getByRole("alert")).toHaveText(
      "សូមបញ្ចូលលេខទូរស័ព្ទ ឬអ៊ីមែល។",
    );
    await form.getByLabel("លេខទូរស័ព្ទ").fill("12345678");
    await submit.click();
    await expect(form.getByRole("alert")).toHaveText(
      testBrand.site.copy.signupPhone.km,
    );
    await expect(form.getByLabel("លេខទូរស័ព្ទ")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    // Khmer numerals normalize to the same number Ghost's companion stores.
    await form.getByLabel("លេខទូរស័ព្ទ").fill("+១ ២០២ ៥៥៥ ០១០០");
    await submit.click();
    // Consent is still required; the corrected phone error is replaced.
    await expect(form.getByRole("alert")).toHaveText(
      "សូមធីកប្រអប់ ដើម្បីចុះឈ្មោះទទួលព័ត៌មានសៀវភៅ។",
    );
    await expect(form.getByRole("checkbox")).toBeFocused();
    await form
      .getByLabel(
        `ផ្ញើព័ត៌មានអំពីសៀវភៅ ${testBrand.shortName} មកខ្ញុំ។ ខ្ញុំអាចឈប់ទទួលបានពេលក្រោយ។`,
      )
      .check();
    await expect(form.locator(".error")).toBeEmpty();
    await capture(km, "km-form-filled-mobile", ".ebook-access");
    let unconfirmedId = "";
    await km.route("**/shop-api/downloads/signup", (route) => {
      unconfirmedId = route.request().postDataJSON().id;
      return route.fulfill({
        contentType: "text/html",
        body: "<html>unreadable acknowledgment</html>",
      });
    });
    await submit.click();
    await expect(form).toBeVisible();
    await expect(form.getByRole("alert")).not.toBeEmpty();
    await expect(km.locator(".download-signup-ready")).toHaveCount(0);
    await expect(files.locator(`a[href="${pdf}"]`)).toHaveCount(0);
    await km.unroute("**/shop-api/downloads/signup");
    const retry = km.waitForRequest(
      (r) =>
        r.method() === "POST" && r.url().endsWith("/shop-api/downloads/signup"),
    );
    await submit.click();
    expect((await retry).postDataJSON().id).toBe(unconfirmedId);
    await expect(form).toHaveCount(0);
    await expect(km.locator(".download-signup-ready")).toContainText(
      "សូមអរគុណ! ការទាញយករបស់អ្នករួចរាល់ហើយ។",
    );
    // Phone-only: no email confirmation message.
    await expect(km.locator(".download-signup-ready p")).toHaveCount(1);
    const opened = files.getByRole("link", { name: /^ទាញយក \(PDF\) —/ });
    await expect(opened).toHaveAttribute("href", pdf);
    await expect(opened).toBeFocused();
    await expect(files.locator('a[href*="type=audio"]')).toHaveCount(1);
    await expect(files.locator(".book-resources-note")).toHaveCount(0);
    await capture(km, "km-unlocked-mobile", ".ebook-access");
    const popup = km.waitForEvent("popup");
    await opened.click();
    await (await popup).close();
    // The device remembers the signup, including in the other language.
    await km.goto(`/en/product/${book.slug.en}`);
    await expect(
      km.locator(".book-resources").getByRole("link", { name: /^Listen —/ }),
    ).toHaveAttribute("href", /type=audio/);
    await expect(km.locator(".download-signup")).toHaveCount(0);

    // A second device in English signs up with email only.
    const en = await second.newPage();
    await en.setViewportSize({ width: 1440, height: 1000 });
    await en.goto(`/en/product/${book.slug.en}`);
    await en
      .locator(".book-resources")
      .getByRole("button", { name: /^Listen —/ })
      .click();
    const enForm = en.locator(".download-signup");
    await enForm.getByLabel("Your name").fill("Download Email Reader");
    await enForm.getByLabel("Email").fill("not-an-email");
    await enForm.getByRole("button", { name: "Continue to download" }).click();
    await expect(enForm.getByRole("alert")).toHaveText(
      "Enter a valid email address, or leave it blank.",
    );
    await enForm.getByLabel("Email").fill(email.toUpperCase());
    await enForm
      .getByLabel(`Send me news about ${testBrand.shortName} books. I can unsubscribe later.`)
      .check();
    await capture(en, "en-form-desktop", ".product-purchase");
    await enForm.getByRole("button", { name: "Continue to download" }).click();
    await expect(en.locator(".download-signup-ready")).toContainText(
      "Check your email and confirm your subscription",
    );
    await expect(
      en.locator(".book-resources").getByRole("link", { name: /^Listen —/ }),
    ).toBeFocused();
    await capture(en, "en-unlocked-desktop", ".product-purchase");

    // The email gets the normal confirmation link; it is not subscribed yet.
    await page.request.post("/shop-api/jobs", {
      headers: { ...headers, Authorization: "Bearer " + env.JOB_TOKEN },
      data: {},
    });
    expect(await confirmationMail(email)).toContain("Languages: English");

    // Staff see both signups; phone is unverified and email awaits confirmation.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff/settings#settings/newsletters");
    const table = page.getByRole("region", { name: "Download signups" });
    await expect(table).toContainText(phoneName);
    await expect(table).toContainText("+12025550100 · unverified");
    await expect(table).toContainText(`${email} · awaiting confirmation`);
    await expect(table).toContainText("Download signup beta fixture");
    await capture(page, "staff-signups-desktop");
    const exported = await page.request.get("/shop-api/ghost/downloads.csv", {
      headers,
    });
    expect(exported.ok()).toBe(true);
    const file = await exported.text();
    expect(file).toContain(phoneName);
    expect(file).toContain(email);

    // Managers can turn the signup off; downloads then open directly.
    await page.goto("/staff/settings#settings/storefront");
    const toggle = page.getByRole("switch", {
      name: "Ask for a signup before eBook and audio downloads",
    });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await page
      .getByRole("button", { name: "Save storefront settings", exact: true })
      .click();
    await expect(
      page.getByText("Storefront settings saved.", { exact: true }),
    ).toBeVisible();
    const fresh = await browser.newContext({ baseURL: base });
    try {
      const open = await fresh.newPage();
      await open.goto(`/km/product/${book.slug.km}`);
      await expect(open.locator(".book-resources a")).toHaveCount(3);
      await expect(open.locator(".book-resources button")).toHaveCount(0);
      await expect(open.locator(".book-resources-note")).toHaveCount(0);
    } finally {
      await fresh.close();
    }
  } finally {
    await reader.close();
    await second.close();
    await page.request.post("/shop-api/operations", {
      headers,
      data: { op: "storefront-settings", data: original },
    });
    const current = (await staff()).products.find((p: any) => p.id === id);
    if (current)
      expect(
        (
          await page.request.post("/shop-api/operations", {
            headers,
            data: {
              op: "product",
              data: { product: { ...current, active: false, visible: [] } },
            },
          })
        ).ok(),
      ).toBe(true);
  }
});
