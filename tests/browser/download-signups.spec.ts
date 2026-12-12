import { browserOrigin, mailpitOrigin } from "./shop-fixture";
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
const base = new URL(browserOrigin).origin;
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
        return text.includes("newsletter-preferences#download.");
      },
      { timeout: 15000 },
    )
    .toBe(true);
  return text;
}

test("one emailed link confirms the selected newsletter and opens the requested file", async ({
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
    await expect(files.locator(".book-resources-note")).toContainText(
      "ជាវព័ត៌មានសៀវភៅ",
    );
    await expect(files.locator("a")).toHaveCount(1);
    await expect(files.locator("a")).toHaveAttribute("href", sample);
    expect(await km.content()).not.toContain(pdf);
    await files.getByRole("button", { name: /^ទាញយក \(PDF\) —/ }).click();
    const form = km.locator(".download-signup");
    await form.getByLabel("ឈ្មោះរបស់អ្នក").fill("Sample Reader");
    await form.getByLabel("លេខទូរស័ព្ទ").fill("+១ ២០២ ៥៥៥ ០១០០");
    await form.getByRole("button", { name: "ផ្ញើតំណតាមអ៊ីមែល" }).click();
    await expect(form.locator('[name="email"]')).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await capture(km, "km-form-mobile", ".ebook-access");
    const en = await second.newPage();
    await en.goto(`/en/product/${book.slug.en}`);
    await en
      .locator(".book-resources")
      .getByRole("button", { name: /^Listen —/ })
      .click();
    const enForm = en.locator(".download-signup");
    await enForm.getByLabel("Your name").fill("Download Email Reader");
    await enForm.getByLabel("Email").fill(email.toUpperCase());
    const submit = enForm.getByRole("button", { name: "Email me the link" });
    await expect(enForm.getByRole("checkbox")).not.toBeChecked();
    await submit.click();
    await expect(enForm.getByRole("alert")).toContainText("Tick the box");
    await enForm.getByRole("checkbox").check();
    await capture(en, "en-form-desktop", ".product-purchase");
    let pendingId = "";
    await en.route("**/shop-api/downloads/signup", async (route) => {
      pendingId = route.request().postDataJSON().id;
      await route.fulfill({
        contentType: "text/html",
        body: "unreadable acknowledgment",
      });
    });
    await submit.click();
    await expect(enForm.getByRole("alert")).not.toBeEmpty();
    await en.unroute("**/shop-api/downloads/signup");
    const retry = en.waitForRequest((r) =>
      r.url().endsWith("/shop-api/downloads/signup"),
    );
    await submit.click();
    expect((await retry).postDataJSON().id).toBe(pendingId);
    await expect(en.locator(".download-signup-ready")).toContainText(
      "Check your inbox",
    );
    await expect(en.locator(".book-resources a")).toHaveCount(1);
    await page.request.post("/shop-api/jobs", {
      headers: { ...headers, Authorization: "Bearer " + env.JOB_TOKEN },
      data: {},
    });
    const mail = await confirmationMail(email);
    expect(mail).toContain("Subscribe and download");
    const link = mail.match(/https?:\/\/[^\s]+#download\.[^\s]+/)![0];
    await page.goto("/staff/settings#settings/newsletters");
    const table = page.getByRole("region", { name: "Download signups" });
    await expect(table).toContainText(`${email} · awaiting confirmation`);
    await expect(table).toContainText("Download signup beta fixture");
    const exported = await page.request.get("/shop-api/ghost/downloads.csv", {
      headers,
    });
    expect(await exported.text()).toContain(email);
    // No additional confirmation page or second email.
    await en.route("https://example.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "audio" }),
    );
    await en.goto(link);
    await expect(en).toHaveURL(book.resources![1].url);
    await en.goto(`/km/product/${book.slug.km}`);
    await expect(en.locator(`.book-resources a[href="${pdf}"]`)).toHaveCount(1);
    await km.reload();
    await expect(files.locator("a")).toHaveCount(1);

    // Managers can turn the signup off; downloads then open directly.
    await page.goto("/staff/settings#settings/storefront");
    const toggle = page.getByRole("switch", {
      name: "Require a newsletter subscription for free eBook and audio downloads",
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
