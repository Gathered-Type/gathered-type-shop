import { uploadTestPdf } from "./synthetic-media";
import { browserOrigin, cartKey, mailpitOrigin, testBrand } from "./shop-fixture";
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { words } from "../../src/components/i18n";
import { formatMoney } from "../../src/domain/money";
import type { TaxPolicy } from "../../src/domain/tax";
import { rememberDownloadSignup } from "./download-access";
import { readFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const shots = ".impeccable/review/sponsorship";
await mkdir(shots, { recursive: true });
const origin = {
  Origin: new URL(browserOrigin)
    .origin,
};
async function login(request: APIRequestContext) {
  const r = await request.post("/api/users/login", {
    headers: origin,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(r.ok()).toBe(true);
}
const testWithDeliveryTax = test.extend<{ deliveryTotal: number }>({
  deliveryTotal: async ({ request }, use) => {
    await login(request);
    const staff = await request.get("/shop-api/staff", { headers: origin });
    expect(staff.ok(), await staff.text()).toBe(true);
    const { tax }: { tax: TaxPolicy } = await staff.json();
    async function setTax(mode: TaxPolicy["mode"], rateBps: number) {
      const result = await request.post("/shop-api/operations", {
        headers: origin,
        data: { op: "tax-policy", data: { mode, rateBps } },
      });
      expect(result.ok(), await result.text()).toBe(true);
    }
    try {
      await setTax("included", 700);
      await use(535); // The $5.00 light parcel fee plus the invented 7% tax.
    } finally {
      await setTax(tax.mode, tax.rateBps);
    }
  },
});

async function fixture(request: APIRequestContext, overrides: any = {}) {
  await login(request);
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const source = products.find(
    (p: any) => p.images.length && p.visible.includes("en"),
  );
  const id = crypto.randomUUID(),
    p = {
      id,
      sku: "BETA-SPONSOR-" + id,
      bookLanguage: "km",
      title: { en: "Sponsorship test book", km: "សៀវភៅសាកល្បង" },
      slug: { en: "sponsor-" + id, km: "sponsor-" + id },
      description: {
        en: "An isolated beta fixture for the sponsorship workflow.",
        km: "សៀវភៅសម្រាប់សាកល្បង។",
      },
      author: "",
      categories: ["Beta fixtures"],
      localeCategories: { en: ["Beta fixtures"], km: ["សៀវភៅសាកល្បង"] },
      images: source.images.filter((url: string) => !url.startsWith("/brand/")),
      visible: ["en", "km"],
      active: true,
      price: 500,
      posPrice: null,
      choices: [500, 300, 100, 0],
      posChoices: [],
      taxBps: 1000,
      posTaxBps: 0,
      weightGrams: 500,
      managed: false,
      backorder: false,
      components: [],
      barcodes: [],
      version: 1,
      publishedAt: { en: "2000-01-01T00:00:00Z", km: "2000-01-01T00:00:00Z" },
      ...overrides,
    };
  const r = await request.post("/shop-api/operations", {
    headers: origin,
    data: { op: "product", data: { product: p, create: true } },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return p;
}
async function archive(request: APIRequestContext, id: string) {
  await login(request);
  const d = await (
    await request.get("/shop-api/staff", { headers: origin })
  ).json();
  const p = d.products.find((p: any) => p.id === id);
  const r = await request.post("/shop-api/operations", {
    headers: origin,
    data: {
      op: "product",
      data: { product: { ...p, active: false, visible: [] } },
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
}
async function capture(page: Page, name: string) {
  await page.evaluate(async () => {
    document.documentElement.style.scrollBehavior = "auto";
    await document.fonts.ready;
    window.scrollTo(0, 0);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await page.screenshot({
    path: `${shots}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
  const frame = page.locator('iframe[title="Customer email preview"]');
  if (await frame.count()) {
    await frame.scrollIntoViewIfNeeded();
    // Sandboxed srcdoc uses a separate compositor; let its first paint settle.
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `${shots}/${name}-email-viewport.png`,
      animations: "disabled",
    });
  }
}
async function mailFor(
  request: APIRequestContext,
  reference: string,
  heading?: string,
) {
  for (let i = 0; i < 16; i++) {
    const jobs = await request.post("/shop-api/jobs", {
      headers: { ...origin, Authorization: `Bearer ${env.JOB_TOKEN}` },
      data: {},
    });
    expect(jobs.ok()).toBe(true);
    const box = await (
      await request.get(
        `${mailpitOrigin}/api/v1/search?query=${encodeURIComponent("subject:" + reference)}`,
      )
    ).json();
    const message = box.messages?.find((m: any) =>
      heading
        ? m.Subject.includes(heading)
        : m.Subject.includes("Sponsorship offer") ||
          m.Subject.includes("Sponsorship declined"),
    );
    if (message) {
      return (
        await request.get(`${mailpitOrigin}/api/v1/message/${message.ID}`)
      ).json();
    }
  }
  throw Error(
    "The sponsorship decision email did not reach the local mail sink",
  );
}
async function customerOrder(
  request: APIRequestContext,
  id: string,
  token: string,
) {
  return (
    await request.get("/shop-api/orders/" + id, {
      headers: { "x-order-token": token },
    })
  ).json();
}
test("source favicon, flags, localized categories, product background and download buttons", async ({
  page,
  request,
}) => {
  await rememberDownloadSignup(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const p = products.find((item: any) =>
    item.bookLanguage === "en" && item.visible.includes("en") &&
    item.images.length && item.categories.length && item.available > 0
  );
  expect(p).toBeTruthy();
  await page.goto("/en/product/" + encodeURIComponent(p.slug.en));
  await expect(page.locator('link[rel="icon"][sizes="32x32"]')).toHaveAttribute(
    "href",
    "/brand/favicon-32.png",
  );
  for (const url of [testBrand.logo, testBrand.inverseLogo, testBrand.icon, testBrand.favicon]) {
    const served = await request.get(url);
    expect(served.ok()).toBe(true);
    expect(createHash("sha256").update(await served.body()).digest("hex")).toBe(
      createHash("sha256").update(await readFile(`public${url}`)).digest("hex"),
    );
  }
  const flag = page.locator(".language-switch img");
  if (testBrand.site.flags.km) await expect(flag).toHaveAttribute("src", testBrand.site.flags.km);
  else await expect(flag).toHaveCount(0);
  await expect(page.getByText("Available", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Request sponsorship", exact: true }),
  ).toHaveCount(0);
  const colors = await page
    .locator(".product-gallery > div")
    .first()
    .evaluate(async (el) => {
      const img = el.querySelector("img")!;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const c = canvas.getContext("2d")!;
      c.drawImage(img, 0, 0);
      return {
        pixel: [...c.getImageData(2, 2, 1, 1).data],
        background: getComputedStyle(el)
          .backgroundColor.match(/\d+/g)!
          .map(Number),
      };
    });
  colors.background.forEach((v, i) =>
    expect(Math.abs(v - colors.pixel[i])).toBeLessThanOrEqual(3),
  );
  await expect(page.locator(".product-categories a").first()).toBeVisible();
  await capture(page, "product-en-desktop");
  const search = page.getByRole("search");
  const query = p.title.en.split(/\s+/)[0];
  await search.getByRole("searchbox").fill(query);
  await search.getByRole("button", { name: "Search", exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(query);
  await expect(page.locator(".book").first()).toBeVisible();
  await login(request);
  const file = await uploadTestPdf(request, browserOrigin);
  const f = await fixture(request, {
    content: {
      en: [
        {
          tag: "p",
          children: [
            {
              tag: "a",
              href: file,
              children: [
                { tag: "text", text: "Internal_filename_for_free_book.pdf" },
              ],
            },
          ],
        },
      ],
    },
  });
  try {
    await page.goto("/en/product/" + f.slug.en);
    const download = page
      .locator(".book-resources a")
      .filter({ hasText: "Download PDF" });
    await expect(download).toHaveCount(1);
    await expect(download).toHaveAttribute("href", file);
    await expect(download).toHaveCSS("background-color", "rgb(207, 76, 40)");
    await expect(
      page.getByText("Internal_filename_for_free_book.pdf"),
    ).toHaveCount(0);
    await capture(page, "download-desktop");
  } finally {
    await archive(request, f.id);
  }
  await page.goto("/en/product/" + encodeURIComponent(p.slug.en));
  await page.getByRole("button", { name: "Buy now", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Checkout", exact: true }),
  ).toBeVisible();
  const mark = page.locator(".payment-brand");
  if (testBrand.site.paymentImage) await expect(mark).toBeVisible();
  else await expect(mark).toHaveCount(0);
  await capture(page, "checkout-standard-desktop");
  await page.setViewportSize({ width: 768, height: 1000 });
  await capture(page, "checkout-standard-tablet");
  await page.setViewportSize({ width: 390, height: 1000 });
  await capture(page, "checkout-standard-mobile");
  const kh = await fixture(request, {
    resources: [{ id: "khmer-pdf", url: `${file}?type=ebook`,
      format: "pdf", kind: "full", language: "km", shops: ["km"] }],
  });
  try {
    await page.goto("/km/product/" + encodeURIComponent(kh.slug.km));
    await expect(page.locator(".book-resources a").first()).toHaveAttribute("href", /type=ebook/);
    await capture(page, "product-km-mobile");
    await page.getByRole("button", { name: "ទិញឥឡូវនេះ", exact: true }).click();
    if (testBrand.site.paymentImage) await expect(mark).toBeVisible();
    else await expect(mark).toHaveCount(0);
  } finally {
    await archive(request, kh.id);
  }
  await capture(page, "checkout-km-mobile");
  await page.goto("/km");
  await page.setViewportSize({ width: 768, height: 1000 });
  await capture(page, "header-km-tablet");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "header-km-mobile");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("sponsorship waits for staff review, sends a real local email and requires customer confirmation before ABA", async ({
  page,
  request,
  context,
}) => {
  const p = await fixture(request);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en/product/" + p.slug.en);
  await page.getByLabel("Quantity", { exact: true }).fill("3");
  await expect(
    page.getByRole("button", { name: "Free", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Request sponsorship", exact: true })
    .click();
  const form = page.locator(".sponsorship-form");
  await form
    .getByLabel("Your contribution per copy (USD)", { exact: true })
    .fill("1.00");
  await form
    .getByLabel("Why are you requesting sponsorship?", { exact: true })
    .fill("Our church needs help obtaining these books.");
  await form.getByRole("radio", { name: "No", exact: true }).check();
  await capture(page, "request-product-desktop");
  await form
    .getByRole("button", {
      name: "Save request details",
      exact: true,
    })
    .click();
  await page
    .getByLabel("Your name", { exact: true })
    .fill("Sponsorship beta customer");
  await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
  await page
    .getByLabel("Email for your sponsorship decision", { exact: true })
    .fill("sponsorship-beta@example.test");
  await expect(
    page.getByLabel("Email for your sponsorship decision", { exact: true }),
  ).toHaveAttribute("required", "");
  await capture(page, "checkout-request-desktop");
  await page.setViewportSize({ width: 390, height: 1000 });
  await capture(page, "checkout-request-mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole("button", { name: "Submit sponsorship request", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Your request is awaiting review",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Pay now", exact: true }),
  ).toHaveCount(0);
  const id = new URL(page.url()).pathname.split("/").pop()!,
    token = new URL(page.url()).hash.slice(1);
  const pending = await customerOrder(request, id, token);
  expect(pending.payment).toBe("unpaid");
  const early = await request.post("/shop-api/payments/start", {
    headers: origin,
    data: { orderId: id, token },
  });
  expect(early.ok()).toBe(false);
  await login(context.request);
  const staff = await context.newPage();
  await staff.goto("/staff");
  await staff.getByRole("button", { name: "Sponsorship", exact: true }).click();
  await staff
    .locator(".guided-order-card")
    .filter({ hasText: pending.reference })
    .getByRole("button", { name: "Review sponsorship", exact: true })
    .click();
  await staff
    .getByRole("button", { name: "Offer a different amount", exact: true })
    .click();
  const review = staff.locator(".sponsorship-review").filter({
    has: staff.getByRole("heading", {
      name: "Review sponsorship · " + pending.reference,
      exact: true,
    }),
  });
  await review
    .getByLabel("Price we can offer per copy (USD)", { exact: true })
    .fill("2.00");
  await review
    .getByRole("button", { name: "Edit message", exact: true })
    .click();
  await review
    .getByLabel("Message to the customer", { exact: true })
    .fill("We can provide part of the sponsorship; the price is $2 per copy.");
  await review.getByText("Request details", { exact: true }).click();
  await expect(review.getByRole("heading", { name: /^3 ×/ })).toBeVisible();
  await expect(
    review.getByRole("region", { name: "Decision summary" }),
  ).toContainText("$6.00");

  await capture(staff, "staff-review-desktop");
  await review
    .getByRole("button", { name: "Send revised offer", exact: true })
    .click();
  await expect
    .poll(
      async () => (await customerOrder(request, id, token)).sponsorship.status,
    )
    .toBe("offered");
  await staff
    .locator(".guided-order-card")
    .filter({ hasText: pending.reference })
    .getByRole("button", { name: "Review sponsorship", exact: true })
    .click();
  await expect(
    review.getByText("Awaiting customer confirmation", { exact: false }),
  ).toBeVisible();
  await expect(
    review.getByText("Current offer total:", { exact: false }),
  ).toContainText("$6.00");
  await capture(staff, "staff-offer-desktop");
  const email = await mailFor(request, pending.reference);
  expect(email.Text).toContain("confirm or cancel");
  expect(email.Text).toContain("$2.00");
  const url = email.Text.match(/https?:\/\/\S+\/en\/orders\/[^\s]+/)![0];
  const u = new URL(url);
  // Opening the email focuses the customer tab; same-document hash navigation alone does not.
  await page.bringToFront();
  await page.goto(u.pathname + u.search + u.hash);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("button", { name: "Pay now", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Confirm this price and continue",
      exact: true,
    }),
  ).toBeVisible();
  await capture(page, "offer-desktop");
  await page.setViewportSize({ width: 390, height: 1000 });
  await capture(page, "offer-mobile");
  await page
    .getByRole("button", {
      name: "Confirm this price and continue",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "Pay now", exact: true }),
  ).toBeVisible();
  expect((await customerOrder(request, id, token)).quote.total).toBe(600);
  await page.getByRole("button", { name: "Pay now", exact: true }).click();
  await page
    .getByRole("button", { name: "Simulate approved payment", exact: true })
    .click();
  await expect(
    page.getByText("Payment confirmed", { exact: true }),
  ).toBeVisible();
  await archive(request, p.id);
  await staff.close();
});
test("a declined sponsorship sends the regular-price offer and the customer can cancel", async ({
  page,
  request,
  context,
}) => {
  const p = await fixture(request);
  const r = await request.post("/shop-api/orders", {
    headers: origin,
    data: {
      items: [
        {
          productId: p.id,
          quantity: 1,
          chosenPrice: 0,
          sponsorship: {
            reason: "Please help our church get this book.",
            soughtElsewhere: true,
          },
        },
      ],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: {
        name: "Declined beta customer",
        phone: "+12025550100",
        email: "decline-beta@example.test",
      },
      key: crypto.randomUUID(),
    },
  });
  expect(r.ok()).toBe(true);
  const { order, token } = await r.json();
  await login(context.request);
  const staff = await context.newPage();
  await staff.goto("/staff");
  await staff.getByRole("button", { name: "Sponsorship", exact: true }).click();
  await staff
    .locator(".guided-order-card")
    .filter({ hasText: order.reference })
    .getByRole("button", { name: "Review sponsorship", exact: true })
    .click();
  await staff
    .getByRole("button", { name: "Decline sponsorship", exact: true })
    .click();
  const review = staff.locator(".sponsorship-review").filter({
    has: staff.getByRole("heading", {
      name: "Review sponsorship · " + order.reference,
      exact: true,
    }),
  });
  await review
    .getByRole("button", { name: "Edit message", exact: true })
    .click();
  await review
    .getByLabel("Message to the customer", { exact: true })
    .fill(
      "We cannot provide sponsorship for this request. The regular price remains available.",
    );
  await review
    .getByRole("button", { name: "Send decline", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await customerOrder(request, order.id, token)).sponsorship.status,
    )
    .toBe("offered");
  const mail = await mailFor(request, order.reference);
  expect(mail.Text).toContain("regular-price offer");
  expect(mail.Text).toContain("$5.00");
  await page.goto("/en/orders/" + order.id + "#" + token);
  await expect(
    page.getByText(
      "We could not approve sponsorship. You can confirm the order at the regular price or cancel it.",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel this request", exact: true })
    .click();
  await expect(
    page.getByText("This request was cancelled. No payment is due.", {
      exact: true,
    }),
  ).toBeVisible();
  expect((await customerOrder(request, order.id, token)).state).toBe(
    "cancelled",
  );
  await archive(request, p.id);
  await staff.close();
});
test("English-only books reject lower prices and a genuinely free book still completes normally", async ({
  page,
  request,
}) => {
  const en = await fixture(request, {
    bookLanguage: "en",
    visible: ["en"],
    price: 1500,
    choices: [1500, 0],
  });
  await page.goto("/en/product/" + en.slug.en);
  await expect(
    page.getByRole("button", { name: "Request sponsorship", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Free", exact: true }),
  ).toHaveCount(0);
  const bad = await request.post("/shop-api/orders", {
    headers: origin,
    data: {
      items: [
        {
          productId: en.id,
          quantity: 1,
          chosenPrice: 0,
          sponsorship: {
            reason: "Please sponsor this English book.",
            soughtElsewhere: false,
          },
        },
      ],
      locale: "en",
      method: "pickup",
      payment: "payway",
      customer: {
        name: "Test",
        phone: "+12025550100",
        email: "test@example.test",
      },
      key: crypto.randomUUID(),
    },
  });
  expect(bad.status()).toBe(400);
  await archive(request, en.id);
  const free = await fixture(request, { price: 0, choices: [] });
  await page.goto("/en/product/" + free.slug.en);
  await page.getByRole("button", { name: "Buy now", exact: true }).click();
  await page
    .getByLabel("Your name", { exact: true })
    .fill("Free fixture customer");
  await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
  await page
    .getByRole("button", { name: "Confirm free order", exact: true })
    .click();
  await expect(
    page.getByText("Payment confirmed", { exact: true }),
  ).toBeVisible();
  await archive(request, free.id);
});

for (const locale of ["en", "km"] as const) {
  test(`checkout exposes sponsorship for Khmer books without suggestions in ${locale}`, async ({
    page,
    request,
  }) => {
    const p = await fixture(request, { choices: [] });
    const w = words[locale];
    try {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`/${locale}/product/${p.slug[locale]}`);
      await expect(
        page.getByRole("button", { name: w.choose, exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: w.buy, exact: true }).click();
      await page
        .getByLabel(w.name, { exact: true })
        .fill("Checkout sponsorship customer");
      await page.getByLabel(w.phone, { exact: true }).fill("+12025550100");
      const entry = page.locator(".checkout-sponsorship");
      await expect(
        entry.getByRole("button", { name: w.choose, exact: true }),
      ).toBeVisible();
      await capture(page, `checkout-entry-${locale}-desktop`);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator(".order-summary-content")).toBeHidden();
      await capture(page, `checkout-entry-${locale}-mobile`);
      await entry.getByRole("button", { name: w.choose, exact: true }).click();
      const form = entry.locator(".sponsorship-form");
      await expect(form.locator('input[name="contribution"]')).toBeFocused();
      await expect(page.locator(".checkout-submit")).toBeDisabled();
      await form.locator('input[name="contribution"]').fill("0.00");
      await form
        .locator('textarea[name="reason"]')
        .fill("Our church needs help obtaining these books.");
      await form.locator('input[value="no"]').check();
      await capture(page, `checkout-entry-${locale}-form-mobile`);
      await form
        .getByRole("button", {
          name: locale === "en" ? "Save request details" : "រក្សាទុកសំណើ",
          exact: true,
        })
        .click();
      await expect(page.locator(".checkout-submit")).toHaveText(
        locale === "en" ? "Submit sponsorship request" : "ផ្ញើសំណើឧបត្ថម្ភ",
      );
      await expect(page.getByLabel(w.name, { exact: true })).toHaveValue(
        "Checkout sponsorship customer",
      );
      await expect(page.getByLabel(w.phone, { exact: true })).toHaveValue(
        "+12025550100",
      );
      const email = page.locator('input[name="email"]');
      await expect(email).toHaveAttribute("required", "");
      await email.fill("checkout-sponsorship@example.test");
      await expect(page.locator(".checkout-submit")).toBeEnabled();
      await page.reload();
      await expect(page.locator(".checkout-submit")).toHaveText(
        locale === "en" ? "Submit sponsorship request" : "ផ្ញើសំណើឧបត្ថម្ភ",
      );
      await page
        .getByLabel(w.name, { exact: true })
        .fill("Checkout sponsorship customer");
      await page.getByLabel(w.phone, { exact: true }).fill("+12025550100");
      await page
        .locator('input[name="email"]')
        .fill("checkout-sponsorship@example.test");
      await page.locator(".checkout-submit").click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/orders/`));
      const url = new URL(page.url());
      const order = await customerOrder(
        request,
        url.pathname.split("/").pop()!,
        url.hash.slice(1),
      );
      expect(order.state).toBe("awaiting-review");
      expect(order.payment).toBe("unpaid");
      expect(order.sponsorship.status).toBe("pending");
      expect(order.sponsorship.lines[0].requestedUnit).toBe(0);
      expect(
        await page.getByRole("button", { name: w.payNow, exact: true }).count(),
      ).toBe(0);
    } finally {
      await archive(request, p.id);
    }
  });
}

test("checkout keeps English books at regular price in a mixed order and can remove a saved request", async ({
  page,
  request,
}) => {
  const khmer = await fixture(request, { choices: [] });
  const english = await fixture(request, {
    bookLanguage: "en",
    visible: ["en"],
    title: { en: "English sponsorship exclusion" },
    choices: [500, 0],
  });
  try {
    await page.goto("/en");
    await page.evaluate(
      ({ khmer, english, cartKey }) => {
        localStorage.setItem(
          cartKey,
          JSON.stringify([
            { productId: khmer, quantity: 2 },
            { productId: english, quantity: 1 },
          ]),
        );
      },
      { khmer: khmer.id, english: english.id, cartKey },
    );
    await page.goto("/en/checkout");
    const entry = page.locator(".checkout-sponsorship");
    await entry
      .getByRole("button", { name: "Request sponsorship", exact: true })
      .click();
    await expect(
      entry.getByText("English sponsorship exclusion", { exact: true }),
    ).toHaveCount(0);
    const form = entry.locator(".sponsorship-form");
    await form.locator('input[name="contribution"]').fill("1.00");
    await form
      .locator('textarea[name="reason"]')
      .fill("Please help our church obtain this Khmer book.");
    await form.locator('input[value="yes"]').check();
    await form
      .getByRole("button", { name: "Save request details", exact: true })
      .click();
    await expect(page.locator(".grand-total dd")).toHaveText("$7.00");
    await expect(page.getByLabel("Coupon code", { exact: true })).toHaveCount(
      0,
    );
    await page.reload();
    await expect(page.locator(".checkout-submit")).toHaveText(
      "Submit sponsorship request",
    );
    await page
      .locator(".selected-price")
      .getByRole("button", { name: "Use regular price", exact: false })
      .click();
    await expect(page.locator(".grand-total dd")).toHaveText("$15.00");
    await expect(page.getByLabel("Coupon code", { exact: true })).toHaveCount(
      0,
    );
    await page.evaluate(({ value: id, cartKey }) => {
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      );
    }, { value: english.id, cartKey });
    await page.reload();
    await expect(
      page.getByText(
        "Sponsorship is available for Khmer-language books only.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Request sponsorship", exact: true }),
    ).toHaveCount(0);
  } finally {
    await archive(request, khmer.id);
    await archive(request, english.id);
  }
});

test("a free Khmer book can request review, with keyboard close and amount validation at 320px", async ({
  page,
  request,
}) => {
  const p = await fixture(request, { price: 0, choices: [] });
  try {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(`/en/product/${p.slug.en}`);
    await page.getByRole("button", { name: "Buy now", exact: true }).click();
    const entry = page.locator(".checkout-sponsorship");
    const open = entry.getByRole("button", {
      name: "Request sponsorship",
      exact: true,
    });
    await open.focus();
    await page.keyboard.press("Space");
    await expect(entry.locator('input[name="contribution"]')).toBeFocused();
    await entry
      .getByRole("button", { name: "Close request details", exact: true })
      .click();
    await expect(open).toBeFocused();
    await expect(page.locator(".checkout-submit")).toHaveText(
      "Confirm free order",
    );
    await open.click();
    const form = entry.locator(".sponsorship-form");
    await form.locator('input[name="contribution"]').fill("1.00");
    await form
      .locator('textarea[name="reason"]')
      .fill("Our church is requesting these free books.");
    await form.locator('input[value="no"]').check();
    await form
      .getByRole("button", { name: "Save request details", exact: true })
      .click();
    await expect(form.getByRole("alert")).toHaveText(
      "This book is already free. Enter 0.00.",
    );
    await expect(page.locator(".checkout-submit")).toBeDisabled();
    await form.locator('input[name="contribution"]').fill("0.00");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await form
      .getByRole("button", { name: "Save request details", exact: true })
      .click();
    await page
      .getByLabel("Your name", { exact: true })
      .fill("Free Khmer request customer");
    await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
    await page
      .locator('input[name="email"]')
      .fill("free-khmer-request@example.test");
    await expect(page.locator(".checkout-submit")).toHaveText(
      "Submit sponsorship request",
    );
    await page.locator(".checkout-submit").click();
    await expect(page).toHaveURL(/\/en\/orders\//);
    const url = new URL(page.url());
    const order = await customerOrder(
      request,
      url.pathname.split("/").pop()!,
      url.hash.slice(1),
    );
    expect(order.state).toBe("awaiting-review");
    expect(order.payment).toBe("unpaid");
  } finally {
    await archive(request, p.id);
  }
});

test("staff add private request notes without sending a decision and safely retry a lost acknowledgement", async ({
  page,
  request,
  context,
}) => {
  const p = await fixture(request, { choices: [] });
  try {
    const created = await request.post("/shop-api/orders", {
      headers: origin,
      data: {
        items: [
          {
            productId: p.id,
            quantity: 1,
            chosenPrice: 0,
            sponsorship: {
              reason: "Our church needs help obtaining these books.",
              soughtElsewhere: false,
            },
          },
        ],
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: {
          name: "Private notes beta customer",
          phone: "+12025550100",
          email: "private-notes@example.test",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { order, token } = await created.json();
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/staff#sponsorship/${order.reference}`);
    await page
      .getByText("Private staff notes", { exact: true })
      .first()
      .click();
    const notes = page.locator(".sponsorship-staff-notes");
    const first =
      "PRIVATE: Confirmed the ministry by phone.\nសូមរក្សាទុកជាកំណត់ចំណាំផ្ទៃក្នុង។";
    await notes
      .getByRole("textbox", { name: "Add a private staff note", exact: true })
      .fill(first);
    await notes
      .getByRole("button", { name: "Save staff note", exact: true })
      .click();
    await expect(notes.getByRole("listitem")).toHaveCount(1);
    await expect(
      notes.getByRole("textbox", {
        name: "Add a private staff note",
        exact: true,
      }),
    ).toHaveValue("");
    await expect(
      page.getByRole("button", {
        name: "Offer a different amount",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (await customerOrder(request, order.id, token)).sponsorship,
    ).toMatchObject({ status: "pending", version: 1 });
    await capture(page, "staff-private-notes-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "staff-private-notes-mobile");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Offer a different amount", exact: true })
      .click();
    await page
      .getByLabel("Price we can offer per copy (USD)", { exact: true })
      .fill("1.75");
    await page
      .getByRole("button", { name: "Edit message", exact: true })
      .click();
    await page
      .getByLabel("Message to the customer", { exact: true })
      .fill("PUBLIC: We can offer the book for $1.75.");
    let lose = true;
    const keys: string[] = [];
    await page.route("**/shop-api/operations", async (route) => {
      const input = route.request().postDataJSON();
      if (input.op !== "sponsorship-note") return route.continue();
      keys.push(input.data.key);
      if (!lose) return route.continue();
      lose = false;
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort("failed");
    });
    const second = "PRIVATE: Follow up after the offer. " + "ក".repeat(160);
    await notes
      .getByRole("textbox", { name: "Add a private staff note", exact: true })
      .fill(second);
    await expect(
      page.getByRole("button", { name: "Send revised offer", exact: true }),
    ).toBeDisabled();
    await notes
      .getByRole("button", { name: "Save staff note", exact: true })
      .click();
    await expect(notes.getByRole("alert")).toContainText("Retry saving");
    await expect(
      notes.getByRole("textbox", {
        name: "Add a private staff note",
        exact: true,
      }),
    ).toHaveValue(second);
    await expect(
      notes.getByRole("textbox", {
        name: "Add a private staff note",
        exact: true,
      }),
    ).toHaveAttribute("readonly", "");
    await notes
      .getByRole("button", { name: "Retry saving note", exact: true })
      .click();
    await expect(notes.getByRole("listitem")).toHaveCount(2);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    await expect(
      page.getByLabel("Price we can offer per copy (USD)", { exact: true }),
    ).toHaveValue("1.75");
    await expect(
      page.getByLabel("Message to the customer", { exact: true }),
    ).toHaveValue("PUBLIC: We can offer the book for $1.75.");
    await expect(
      page.getByRole("button", { name: "Send revised offer", exact: true }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "staff-private-notes-decision-desktop");
    await page.setViewportSize({ width: 320, height: 1000 });
    await capture(page, "staff-private-notes-decision-mobile");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const current = await customerOrder(request, order.id, token);
    expect(JSON.stringify(current)).not.toContain("PRIVATE:");
    expect(current.sponsorship).toMatchObject({
      status: "pending",
      version: 1,
    });
    await page
      .getByRole("button", { name: "Send revised offer", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await customerOrder(request, order.id, token)).sponsorship.status,
      )
      .toBe("offered");
    const mail = await mailFor(request, order.reference);
    expect(mail.Text).toContain("PUBLIC: We can offer the book for $1.75.");
    expect(mail.Text).not.toContain("PRIVATE:");
    await page.reload();
    await page
      .locator("summary")
      .filter({ hasText: "Private staff notes" })
      .click();
    await expect(notes.getByRole("listitem")).toHaveCount(2);
    await expect(notes.getByText(first, { exact: true })).toBeVisible();
    expect(
      await notes.locator("time").first().getAttribute("datetime"),
    ).toBeTruthy();
    expect(
      await notes.locator(".staff-note-meta strong").first().innerText(),
    ).toBeTruthy();
  } finally {
    await archive(request, p.id);
  }
});

test("managers edit every bilingual sponsorship email stage, preview safely and recover stale defaults", async ({
  page,
  request,
  context,
}) => {
  await login(request);
  const original = (
    await (
      await request.get("/shop-api/sponsorship/emails", { headers: origin })
    ).json()
  ).settings;
  const other = await context.newPage();
  try {
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff#settings/sponsorship-emails");
    await expect(
      page.getByRole("heading", { name: "Sponsorship emails", exact: true }),
    ).toBeVisible();
    await other.goto("/staff#settings/sponsorship-emails");
    await expect(
      other.getByLabel("Email heading", { exact: true }),
    ).toHaveValue(original.templates.requested.en.heading);
    const labels = [
      "Request received",
      "Sponsorship approved / another price offered",
      "Sponsorship declined / regular prices offered",
      "Customer confirms the offer",
      "Request cancelled",
      "Payment confirmed / free order receipt",
    ];
    for (const label of labels) {
      await page
        .getByRole("combobox", { name: "Email stage", exact: true })
        .click();
      await page.getByRole("option", { name: label, exact: true }).click();
      await page
        .getByRole("button", { name: "Preview this email", exact: true })
        .click();
      await expect(
        page
          .frameLocator('iframe[title="Customer email preview"]')
          .locator("html"),
      ).toHaveAttribute("lang", "en");
    }
    await page
      .getByRole("combobox", { name: "Email stage", exact: true })
      .click();
    await page.getByRole("option", { name: labels[1], exact: true }).click();
    await page
      .getByLabel("Email heading", { exact: true })
      .fill("Help with your book request");
    await page
      .getByLabel("Default message", { exact: true })
      .fill(
        "We are glad to help. Please read our offer below. <b>Plain text</b>",
      );
    await page
      .getByRole("combobox", { name: "Email language", exact: true })
      .click();
    await page.getByRole("option", { name: "Khmer", exact: true }).click();
    await page
      .getByLabel("Email heading", { exact: true })
      .fill("សារឧបត្ថម្ភសម្រាប់អ្នក");
    await page
      .getByLabel("Default message", { exact: true })
      .fill("សូមពិនិត្យតម្លៃដែលយើងផ្តល់ជូនខាងក្រោម។");
    await page
      .getByRole("button", { name: "Preview this email", exact: true })
      .click();
    await expect(
      page
        .frameLocator('iframe[title="Customer email preview"]')
        .getByRole("heading", { name: "សារឧបត្ថម្ភសម្រាប់អ្នក", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .frameLocator('iframe[title="Customer email preview"]')
        .locator("html"),
    ).toHaveAttribute("lang", "km");
    await expect(
      page.locator('iframe[title="Customer email preview"]'),
    ).toHaveAttribute("sandbox", "");
    await capture(page, "sponsorship-email-settings-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "sponsorship-email-settings-mobile");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByLabel("Reason for changing defaults", { exact: true })
      .fill("Beta bilingual email customization");
    await page
      .getByRole("button", { name: "Save email defaults", exact: true })
      .click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Email defaults saved for future messages" }),
    ).toBeVisible();
    const saved = (
      await (
        await request.get("/shop-api/sponsorship/emails", { headers: origin })
      ).json()
    ).settings;
    expect(saved.templates.approved.en.heading).toBe(
      "Help with your book request",
    );
    expect(saved.templates.approved.km.heading).toBe("សារឧបត្ថម្ភសម្រាប់អ្នក");
    await other
      .getByLabel("Email heading", { exact: true })
      .fill("Stale draft must survive");
    await other
      .getByLabel("Reason for changing defaults", { exact: true })
      .fill("Stale tab test");
    await other
      .getByRole("button", { name: "Save email defaults", exact: true })
      .click();
    await expect(
      other.getByRole("alert").filter({ hasText: "Email defaults changed" }),
    ).toBeVisible();
    await expect(
      other.getByLabel("Email heading", { exact: true }),
    ).toHaveValue("Stale draft must survive");
    await other
      .getByRole("button", {
        name: "Reload saved templates (discard draft)",
        exact: true,
      })
      .click();
    await expect(
      other.getByLabel("Email heading", { exact: true }),
    ).toHaveValue(original.templates.requested.en.heading);
  } finally {
    const current = (
      await (
        await request.get("/shop-api/sponsorship/emails", { headers: origin })
      ).json()
    ).settings;
    const restored = await request.post(
      "/shop-api/sponsorship/emails/settings",
      {
        headers: origin,
        data: {
          version: current.version,
          templates: original.templates,
          reason: "Restore defaults after isolated beta test",
        },
      },
    );
    expect(restored.ok(), await restored.text()).toBe(true);
    await other.close();
  }
});

test("staff see recipient, custom outgoing email and truthful status while defaults changes and retries stay safe", async ({
  page,
  request,
  context,
}) => {
  const p = await fixture(request, { choices: [] });
  const original = (
    await (
      await request.get("/shop-api/sponsorship/emails", { headers: origin })
    ).json()
  ).settings;
  async function update(heading: string, message: string) {
    const current = (
      await (
        await request.get("/shop-api/sponsorship/emails", { headers: origin })
      ).json()
    ).settings;
    current.templates.approved.en = { heading, message };
    const saved = await request.post("/shop-api/sponsorship/emails/settings", {
      headers: origin,
      data: { ...current, reason: "Isolated beta preview parity test" },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  try {
    await update(
      "Your first customized offer",
      "FIRST DEFAULT: Please review our offer below.",
    );
    const created = await request.post("/shop-api/orders", {
      headers: origin,
      data: {
        items: [
          {
            productId: p.id,
            quantity: 2,
            chosenPrice: 100,
            sponsorship: {
              reason: "Please help our church obtain these books.",
              soughtElsewhere: false,
            },
          },
        ],
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: {
          name: "Communication beta requester",
          phone: "+12025550100",
          email: "communication-beta@example.test",
        },
        key: crypto.randomUUID(),
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { order, token } = await created.json();
    await request.post("/shop-api/operations", {
      headers: origin,
      data: {
        op: "sponsorship-note",
        data: {
          orderId: order.id,
          key: crypto.randomUUID(),
          text: "PRIVATE: This must not appear in email preview or delivery.",
        },
      },
    });
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/staff#sponsorship/${order.reference}`);
    await page
      .getByRole("button", { name: "Offer a different amount", exact: true })
      .click();
    await page.getByText("Email delivery details", { exact: true }).click();
    const communications = page.locator(".sponsorship-communication");
    await expect(communications).toContainText(
      "communication-beta@example.test",
    );
    await expect(communications).toContainText("Queued for email");
    await communications
      .getByText("What they receive at each stage", { exact: true })
      .click();
    await expect(communications).toContainText(
      "Offer expiry alone sends no email",
    );

    await page
      .getByLabel("Price we can offer per copy (USD)", { exact: true })
      .fill("2.00");
    await page
      .getByRole("button", { name: "Preview email", exact: true })
      .click();
    const frame = page.frameLocator('iframe[title="Customer email preview"]');
    await expect(
      frame.getByRole("heading", {
        name: "Your first customized offer",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Message to the customer", { exact: true }),
    ).toHaveCount(0);
    expect(
      await page
        .locator('iframe[title="Customer email preview"]')
        .getAttribute("srcdoc"),
    ).not.toContain("PRIVATE:");
    expect(
      await page
        .locator('iframe[title="Customer email preview"]')
        .getAttribute("srcdoc"),
    ).not.toContain(token);
    await update(
      "Your reviewed customized offer",
      "FROZEN DEFAULT: Thank you for your request.",
    );
    await page
      .getByRole("button", { name: "Send revised offer", exact: true })
      .click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Email defaults changed" }),
    ).toBeVisible();
    expect(
      (await customerOrder(request, order.id, token)).sponsorship.status,
    ).toBe("pending");
    await expect(
      page.getByLabel("Price we can offer per copy (USD)", { exact: true }),
    ).toHaveValue("2.00");
    await page
      .getByRole("button", { name: "Refresh email preview", exact: true })
      .click();
    await expect(
      frame.getByRole("heading", {
        name: "Your reviewed customized offer",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: "Email defaults changed" }),
    ).toHaveCount(0);
    await capture(page, "sponsorship-decision-email-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "sponsorship-decision-email-mobile");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    let lose = true;
    await page.route("**/shop-api/operations", async (route) => {
      const input = route.request().postDataJSON();
      if (!lose || input.op !== "sponsorship-review") return route.continue();
      lose = false;
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Send revised offer", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Your change could not be confirmed" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Send revised offer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Choose a sponsorship request",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (await customerOrder(request, order.id, token)).sponsorship.version,
    ).toBe(2);
    await update(
      "Later defaults must not rewrite queued mail",
      "LATER DEFAULT: This must not be in the queued message.",
    );
    const mail = await mailFor(
      request,
      order.reference,
      "Your reviewed customized offer",
    );
    expect(mail.Text).toContain("FROZEN DEFAULT: Thank you for your request.");

    expect(mail.Text).not.toContain("LATER DEFAULT:");
    expect(mail.Text).not.toContain("PRIVATE:");
    await page.reload();
    await page
      .getByRole("button", { name: "Offer a different amount", exact: true })
      .click();
    await page.getByText("Email delivery details", { exact: true }).click();
    await expect(communications).toContainText("Accepted by local test inbox");
    await expect(communications).toContainText(
      "Not sent — request moved to a later stage",
    );
  } finally {
    const current = (
      await (
        await request.get("/shop-api/sponsorship/emails", { headers: origin })
      ).json()
    ).settings;
    const restored = await request.post(
      "/shop-api/sponsorship/emails/settings",
      {
        headers: origin,
        data: {
          version: current.version,
          templates: original.templates,
          reason: "Restore defaults after isolated beta communication test",
        },
      },
    );
    expect(restored.ok(), await restored.text()).toBe(true);
    await archive(request, p.id);
  }
});

testWithDeliveryTax("evaluation leads with request evidence and separates a 25-cent book from delivery; default email needs no editing", async ({
  page,
  request,
  context,
  deliveryTotal,
}) => {
  const p = await fixture(request, {
    price: 25,
    choices: [],
    weightGrams: 100,
  });
  try {
    const r = await request.post("/shop-api/orders", {
      headers: origin,
      data: {
        key: crypto.randomUUID(),
        locale: "en",
        method: "delivery",
        payment: "payway",
        customer: {
          name: "Decision clarity beta customer",
          phone: "+12025550100",
          email: "clarity@example.test",
          address: "Beta street",
          city: "Example Borough",
        },
        items: [
          {
            productId: p.id,
            quantity: 1,
            chosenPrice: 0,
            sponsorship: {
              reason:
                "Please help our church distribute this booklet. សូមជួយឧបត្ថម្ភសៀវភៅ។",
              soughtElsewhere: true,
            },
          },
        ],
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const { order, token } = await r.json();
    expect(order.quote.shipping).toBe(deliveryTotal);
    const deliveryLabel = formatMoney(deliveryTotal);
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff#Sponsorship");
    // Use the same queue card as the screenshot, then its focused review.
    await page
      .getByRole("button", { name: "Sponsorship", exact: true })
      .click();
    const card = page
      .locator(".guided-order-card")
      .filter({ hasText: order.reference });
    await expect(card).toContainText("Sponsorship for books");
    await expect(card).toContainText("$0.25");
    await expect(card).toContainText(`Books $0.00 · Delivery ${deliveryLabel}`);
    await expect(card).toContainText(`Customer would pay ${deliveryLabel}`);
    await card
      .getByRole("button", { name: "Review sponsorship", exact: true })
      .click();
    await expect(
      page.getByText(
        "Please help our church distribute this booklet. សូមជួយឧបត្ថម្ភសៀវភៅ។",
        { exact: true },
      ),
    ).toBeVisible();
    const summary = page.getByRole("region", {
      name: "What the customer is requesting",
    });
    const contact = page.locator(".sponsorship-requester");
    await expect(
      contact.getByRole("link", { name: "Call +12025550100", exact: true }),
    ).toHaveAttribute("href", "tel:+12025550100");
    await expect(
      contact.getByRole("link", {
        name: "Email clarity@example.test",
        exact: true,
      }),
    ).toHaveAttribute("href", "mailto:clarity@example.test");
    await expect(summary).toContainText("Books $0.00");
    await expect(summary).toContainText(`Customer would pay${deliveryLabel}`);
    await expect(summary).toContainText("Total requested sponsorship$0.25");
    await expect(page.locator(".sponsorship-communication")).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(
      page.getByLabel("Message to the customer", { exact: true }),
    ).toHaveCount(0);
    await capture(page, "decision-clarity-evaluate-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "decision-clarity-evaluate-mobile");
    await page.setViewportSize({ width: 320, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Approve requested amount", exact: true })
      .click();
    await expect(
      page.getByText("Using the default email.", { exact: true }),
    ).toBeVisible();
    await expect(
      contact.getByRole("link", { name: "Call +12025550100", exact: true }),
    ).toBeVisible();
    await expect(
      contact.getByRole("link", {
        name: "Email clarity@example.test",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Send approval", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Preview email", exact: true })
      .click();
    const frame = page.frameLocator('iframe[title="Customer email preview"]');
    await expect(
      frame.getByRole("heading", {
        name: "Sponsorship offer — confirm your price",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Edit message", exact: true })
      .click();
    await page
      .getByLabel("Message to the customer", { exact: true })
      .fill(
        "PERSONAL: We can provide the booklet free; delivery still applies.",
      );
    await expect(frame.locator("body")).toContainText("PERSONAL:");
    await expect(frame.locator("a").first()).toHaveAttribute("tabindex", "-1");
    await page
      .getByLabel("Message to the customer", { exact: true })
      .fill("   ");
    await expect(
      page.getByRole("alert").filter({ hasText: "Enter a message or choose" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Send approval", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Use default email", exact: true })
      .click();
    await expect(
      page.getByLabel("Message to the customer", { exact: true }),
    ).toHaveCount(0);
    await expect(frame.locator("body")).not.toContainText("PERSONAL:");
    await page
      .getByRole("button", { name: "Hide preview", exact: true })
      .click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "decision-clarity-confirm-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "decision-clarity-confirm-mobile");
    await page
      .getByRole("button", { name: "Send approval", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await customerOrder(request, order.id, token)).sponsorship.status,
      )
      .toBe("offered");
    const saved = await customerOrder(request, order.id, token);
    expect(saved.sponsorship).toMatchObject({ status: "offered", note: "" });
    expect(saved.quote.total).toBe(deliveryTotal);
    expect(saved.payment).toBe("unpaid");
    const mail = await mailFor(request, order.reference);
    expect(mail.Text).toContain("We reviewed your request.");
    expect(mail.Text).not.toContain("PERSONAL:");
  } finally {
    await archive(request, p.id);
  }
});

test("compact review keeps multiple requests, long Khmer titles and regular-price books readable", async ({
  page,
  request,
  context,
}) => {
  const title =
    "សៀវភៅសម្រាប់ក្រុមសិក្សាព្រះគម្ពីរ និងគ្រួសារ សៀវភៅសម្រាប់ក្រុមសិក្សាព្រះគម្ពីរ";
  const books = [];
  try {
    books.push(
      await fixture(request, {
        price: 25,
        choices: [],
        title: { en: title, km: title },
      }),
    );
    books.push(
      await fixture(request, {
        price: 500,
        choices: [],
        title: { en: "Family study book", km: "សៀវភៅសិក្សាសម្រាប់គ្រួសារ" },
      }),
    );
    books.push(
      await fixture(request, {
        price: 100,
        choices: [],
        bookLanguage: "en",
        visible: ["en"],
        title: { en: "English book at regular price", km: "" },
      }),
    );
    const created = await request.post("/shop-api/orders", {
      headers: origin,
      data: {
        key: crypto.randomUUID(),
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: {
          name: "Multiple-book beta requester",
          phone: "+12025550100",
          email: "multiple-book@example.test",
          notes: "Our church will collect the books together.",
        },
        items: [
          {
            productId: books[0].id,
            quantity: 5,
            chosenPrice: 0,
            sponsorship: {
              reason:
                "សូមជួយឧបត្ថម្ភសៀវភៅសម្រាប់ក្រុមសិក្សា។ These copies are for a weekly study group with limited resources. We will share the books with families who cannot afford to buy their own copies.",
              soughtElsewhere: false,
            },
          },
          {
            productId: books[1].id,
            quantity: 2,
            chosenPrice: 200,
            sponsorship: {
              reason:
                "We can contribute two dollars per copy for the family group.",
              soughtElsewhere: true,
            },
          },
          { productId: books[2].id, quantity: 3 },
        ],
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { order } = await created.json();
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/staff#sponsorship/${order.reference}`);
    const lines = page.locator(".request-line");
    await expect(lines).toHaveCount(2);
    await expect(
      lines.first().getByRole("heading", { name: `5 × ${title}`, exact: true }),
    ).toBeVisible();
    await expect(
      lines
        .nth(1)
        .getByRole("heading", { name: "2 × Family study book", exact: true }),
    ).toBeVisible();
    await expect(lines.first().locator(".sponsorship-elsewhere")).toContainText(
      "No",
    );
    await expect(lines.nth(1).locator(".sponsorship-elsewhere")).toContainText(
      "Yes",
    );
    await expect(page.locator(".sponsorship-other-books")).toContainText(
      "3 × English book at regular price",
    );
    await expect(
      page.getByRole("region", { name: "Customer message" }),
    ).toContainText("Our church will collect");
    const summary = page.getByRole("region", {
      name: "What the customer is requesting",
    });
    await expect(summary.locator(".sponsorship-cost-total dd")).toHaveText(
      "$7.00",
    );
    await expect(summary).toContainText("Books $7.00");
    await expect(summary).toContainText("Pickup $0.00");
    await expect(summary).toContainText("Total requested sponsorship$7.25");
    await capture(page, "compact-multiple-desktop");
    await page.setViewportSize({ width: 320, height: 900 });
    await capture(page, "compact-multiple-mobile");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      lines.first().locator(".sponsorship-request-reason"),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Approve requested amount", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Send approval", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("region", { name: "Decision summary" }),
    ).toContainText("$7.25");
  } finally {
    for (const book of books) await archive(request, book.id);
  }
});

testWithDeliveryTax("staff can evaluate the requested discount and offer a percentage with exact per-copy rounding", async ({
  page,
  request,
  context,
  deliveryTotal,
}) => {
  const offeredTotal = deliveryTotal + 65;
  const p = await fixture(request, {
    price: 25,
    choices: [],
    weightGrams: 100,
  });
  try {
    const created = await request.post("/shop-api/orders", {
      headers: origin,
      data: {
        key: crypto.randomUUID(),
        locale: "en",
        method: "delivery",
        payment: "person",
        customer: {
          name: "Percentage beta requester",
          phone: "+12025550100",
          email: "percentage-beta@example.test",
          address: "Example club, Example Borough",
          city: "Example Borough",
        },
        items: [
          {
            productId: p.id,
            quantity: 5,
            chosenPrice: 0,
            sponsorship: {
              reason: "Please help us obtain five copies for our church.",
              soughtElsewhere: false,
            },
          },
        ],
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { order, token } = await created.json();
    await login(context.request);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/staff#sponsorship/${order.reference}`);
    const requestedDiscount = page
      .locator(".sponsorship-line-prices > div")
      .filter({ hasText: "Discount" });
    await expect(requestedDiscount.locator("dd")).toHaveText("100%");
    await capture(page, "discount-evaluation-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "discount-evaluation-mobile");
    await page
      .getByRole("button", { name: "Offer a different amount", exact: true })
      .click();
    const discount = page.getByLabel("Discount to offer (%)", { exact: true });
    const price = page.getByLabel("Price we can offer per copy (USD)", {
      exact: true,
    });
    const send = page.getByRole("button", {
      name: "Send revised offer",
      exact: true,
    });
    const summary = page.getByRole("region", {
      name: "Decision summary",
      exact: true,
    });
    await expect(discount).toHaveValue("100");
    await discount.fill("40");
    await expect(price).toHaveValue("0.15");
    await price.fill("0.10");
    await expect(discount).toHaveValue("60");
    for (const invalid of ["101", ""]) {
      await discount.fill(invalid);
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Enter a discount from 0 to 100%" }),
      ).toBeVisible();
      await expect(send).toBeDisabled();
      await expect(summary).toHaveCount(0);
    }
    await discount.fill("50");
    await expect(price).toHaveValue("0.13");
    await discount.blur();
    await expect(discount).toHaveValue("48");
    await expect(summary.locator(".sponsorship-discount")).toContainText(
      "48% off books",
    );
    await expect(summary).toContainText("Total sponsorship offered$0.60");
    await expect(summary.locator(".sponsorship-cost-total dd")).toHaveText(
      formatMoney(offeredTotal),
    );
    await expect(send).toBeEnabled();
    await capture(page, "discount-offer-mobile");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "discount-offer-desktop");
    await page
      .getByRole("button", { name: "Preview email", exact: true })
      .click();
    const frame = page.frameLocator('iframe[title="Customer email preview"]');
    await expect(frame.locator("body")).toContainText(formatMoney(offeredTotal));
    await send.click();
    await expect
      .poll(
        async () =>
          (await customerOrder(request, order.id, token)).sponsorship.status,
      )
      .toBe("offered");
    const saved = await customerOrder(request, order.id, token);
    expect(saved.quote.lines[0]).toMatchObject({
      unit: 13,
      quantity: 5,
      gross: 65,
    });
    expect(saved.quote.shipping).toBe(deliveryTotal);
    expect(saved.quote.total).toBe(offeredTotal);
    expect(saved.sponsorship.decision).toBe("approved");
  } finally {
    await archive(request, p.id);
  }
});

test("five-copy requests show real quantities and unavailable stock cannot be submitted or approved", async ({
  page,
  request,
  context,
}) => {
  const p = await fixture(request, {
    managed: true,
    backorder: false,
    choices: [],
  });
  const adjust = async (quantity: number) => {
    const r = await request.post("/shop-api/operations", {
      headers: origin,
      data: {
        op: "stock",
        data: {
          productId: p.id,
          quantity,
          key: crypto.randomUUID(),
          reason: "Isolated beta stock eligibility rehearsal",
        },
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
  };
  try {
    await adjust(5);
    const body = {
      key: crypto.randomUUID(),
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: {
        name: "Five-copy stock beta customer",
        phone: "+12025550100",
        email: "five-copy@example.test",
      },
      items: [
        {
          productId: p.id,
          quantity: 5,
          chosenPrice: 100,
          sponsorship: {
            reason: "Please help our church obtain five copies.",
            soughtElsewhere: false,
          },
        },
      ],
    };
    const placed = await request.post("/shop-api/orders", {
      headers: origin,
      data: body,
    });
    expect(placed.ok(), await placed.text()).toBe(true);
    const { order, token } = await placed.json();
    const staff = await (
      await request.get("/shop-api/staff", { headers: origin })
    ).json();
    expect(staff.stock.find((s: any) => s.product_id === p.id).reserved).toBe(
      0,
    );
    await login(context.request);
    await page.goto("/staff");
    await page
      .getByRole("button", { name: "Sponsorship", exact: true })
      .click();
    const card = page
      .locator(".guided-order-card")
      .filter({ hasText: order.reference });
    await expect(card.locator(".order-books-label")).toHaveText(
      "Books in this order · 5 copies",
    );
    await expect(card.locator(".order-books-preview li > strong")).toHaveText(
      "5 ×",
    );
    await expect(card.locator(".stock-flag-out")).toHaveCount(0);
    await card
      .getByRole("button", { name: "Review sponsorship", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "5 × Sponsorship test book",
        exact: true,
      }),
    ).toBeVisible();
    await adjust(-5);
    await page.goto("/staff");
    await page.reload();
    await page
      .getByRole("button", { name: "Sponsorship", exact: true })
      .click();
    await page
      .getByLabel("Find a customer", { exact: true })
      .fill(order.reference);
    await expect(card.locator(".stock-flag-out")).toHaveText("Out of stock");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "sponsorship-queue-stock-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "sponsorship-queue-stock-mobile");
    await card
      .getByRole("button", { name: "Review sponsorship", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Not enough stock for:" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Approve requested amount",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Offer a different amount",
        exact: true,
      }),
    ).toBeDisabled();
    for (const path of ["/shop-api/quote", "/shop-api/orders"]) {
      const r = await request.post(path, {
        headers: origin,
        data: { ...body, key: crypto.randomUUID() },
      });
      expect(r.status()).toBe(409);
      expect((await r.json()).code).toBe("stock");
    }
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "decision-clarity-stock-mobile");
    await page
      .getByRole("button", { name: "Decline sponsorship", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Send decline", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await customerOrder(request, order.id, token)).sponsorship.decision,
      )
      .toBe("declined");
    await adjust(5);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff");
    await page.reload();
    await page
      .getByRole("button", { name: "Sponsorship", exact: true })
      .click();
    await expect(card).toBeVisible();
    await expect(card.locator(".stock-flag-out")).toHaveCount(0);
  } finally {
    await archive(request, p.id);
  }
});

for (const mode of ["favorites", "cart"] as const)
  test(`${mode} sponsorship opens full checkout, preserves all selected books and accepts the requested copy count`, async ({
    page,
    request,
  }) => {
    const p = await fixture(request, { choices: [] });
    const en = await fixture(request, {
      bookLanguage: "en",
      visible: ["en"],
      title: { en: "Regular English book" },
      choices: [],
    });
    const state = await (
      await request.get("/shop-api/staff", { headers: origin })
    ).json();
    const original = state.storefront;
    const setting = await request.post("/shop-api/operations", {
      headers: origin,
      data: { op: "storefront-settings", data: { selectionMode: mode } },
    });
    expect(setting.ok(), await setting.text()).toBe(true);
    try {
      await page.goto("/en");
      await page.evaluate(
        ({ p, en, cartKey }) =>
          localStorage.setItem(
            cartKey,
            JSON.stringify([
              { productId: p, quantity: 2 },
              { productId: en, quantity: 1 },
            ]),
          ),
        { p: p.id, en: en.id, cartKey },
      );
      await page.goto(`/en/${mode}`);
      await page
        .getByRole("link", {
          name: "Request sponsorship for these books",
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(/\/en\/checkout/);
      const form = page.locator(".sponsorship-form");
      await form
        .getByRole("spinbutton", { name: "Quantity", exact: true })
        .fill("5");
      await form.locator('input[name="contribution"]').fill("0.00");
      await form
        .locator('textarea[name="reason"]')
        .fill("Our church requests help obtaining five copies.");
      await form.locator('input[value="no"]').check();
      await expect(page.locator(".checkout-submit")).toBeDisabled();
      await page
        .getByLabel("Your name", { exact: true })
        .fill("Selection checkout beta customer");
      await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
      await form
        .getByRole("button", { name: "Save request details", exact: true })
        .click();
      await expect(page.getByLabel("Your name", { exact: true })).toHaveValue(
        "Selection checkout beta customer",
      );
      await page
        .locator('input[name="email"]')
        .fill("selection-checkout@example.test");
      await page.reload();
      // The selection, sponsorship and quantities survive; personal details are re-entered after reload.
      await expect(page.locator(".checkout-submit")).toHaveText(
        "Submit sponsorship request",
      );
      await page
        .getByLabel("Your name", { exact: true })
        .fill("Selection checkout beta customer");
      await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
      await page
        .locator('input[name="email"]')
        .fill("selection-checkout@example.test");
      await page.locator(".checkout-submit").click();
      await expect(page).toHaveURL(/\/en\/orders\//);
      const u = new URL(page.url());
      const saved = await customerOrder(
        request,
        u.pathname.split("/").pop()!,
        u.hash.slice(1),
      );
      expect(
        saved.quote.lines.find((l: any) => l.productId === p.id).quantity,
      ).toBe(5);
      expect(
        saved.quote.lines.find((l: any) => l.productId === en.id),
      ).toMatchObject({ quantity: 1, unit: 500 });
      expect(saved.sponsorship.lines).toHaveLength(1);
      expect(saved.state).toBe("awaiting-review");
      expect(saved.payment).toBe("unpaid");
    } finally {
      const restored = await request.post("/shop-api/operations", {
        headers: origin,
        data: { op: "storefront-settings", data: original },
      });
      expect(restored.ok(), await restored.text()).toBe(true);
      await archive(request, p.id);
      await archive(request, en.id);
    }
  });

test("Khmer product sponsorship uses a secondary button and full checkout with quantity and delivery details", async ({
  page,
  request,
}) => {
  const p = await fixture(request, { choices: [] });
  try {
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.goto(`/km/product/${p.slug.km}`);
    const button = page.getByRole("button", {
      name: "ស្នើសុំការឧបត្ថម្ភ",
      exact: true,
    });
    await expect(button).toHaveClass(/bg-secondary/);
    await button.click();
    await expect(page).toHaveURL(/\/km\/checkout/);
    const form = page.locator(".sponsorship-form");
    await form
      .getByRole("spinbutton", { name: "ចំនួន", exact: true })
      .fill("5");
    await form.locator('input[name="contribution"]').fill("1.00");
    await form
      .locator('textarea[name="reason"]')
      .fill("សូមជួយឧបត្ថម្ភសៀវភៅប្រាំក្បាលសម្រាប់ពួកជំនុំ។");
    await form.locator('input[value="yes"]').check();
    await capture(page, "customer-request-checkout-km-mobile");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "customer-request-checkout-km-desktop");
    await form
      .getByRole("button", { name: "រក្សាទុកសំណើ", exact: true })
      .click();
    const w = words.km;
    await page.getByLabel(w.name, { exact: true }).fill("អ្នកស្នើសុំសាកល្បង");
    await page.getByLabel(w.phone, { exact: true }).fill("+12025550100");
    await page
      .locator('input[name="email"]')
      .fill("khmer-checkout@example.test");
    await page.getByRole("radio", { name: w.delivery, exact: true }).check();
    await page.locator('textarea[name="address"]').fill("អាសយដ្ឋានសាកល្បង");
    await page.locator('input[name="city"]').fill("ក្រុងគំរូ");
    await page.locator(".checkout-submit").click();
    await expect(page).toHaveURL(/\/km\/orders\//);
    const u = new URL(page.url());
    const saved = await customerOrder(
      request,
      u.pathname.split("/").pop()!,
      u.hash.slice(1),
    );
    expect(saved.quote.lines[0].quantity).toBe(5);
    expect(saved.customer).toMatchObject({
      name: "អ្នកស្នើសុំសាកល្បង",
      phone: "+12025550100",
      email: "khmer-checkout@example.test",
      address: "អាសយដ្ឋានសាកល្បង",
      city: "ក្រុងគំរូ",
    });
    expect(saved.quote.method).toBe("delivery");
  } finally {
    await archive(request, p.id);
  }
});
