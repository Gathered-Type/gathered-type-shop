import { cartKey, orderKey } from "./shop-fixture";
import { chromium, expect, test, webkit, type Page } from "@playwright/test";
import type { CartItem, Locale, Product } from "../../src/domain/types";

const key = "10000000-0000-4000-8000-000000000005";
const customer = {
  name: "Checkout parity",
  phone: "+12025550100",
  email: "checkout-parity@example.test",
  organization: "Synthetic Test",
  address: "123 Test Avenue",
  city: "Example Borough",
  notes: "Synthetic checkout request",
};
const pathIs = (url: string, path: string) => new URL(url).pathname === path;

async function seed(page: Page, locale: Locale, sponsor = false) {
  const response = await page.request.get("/shop-api/catalog");
  expect(response.ok()).toBe(true);
  const { products }: { products: Product[] } = await response.json();
  const book = products.find(
    (p) =>
      p.active &&
      p.visible.includes(locale) &&
      p.bookLanguage === "km" &&
      (p.available ?? 0) > 0 &&
      p.price > 0 &&
      !p.virtual &&
      !p.ebookOnly &&
      !p.components.length,
  );
  expect(book).toBeTruthy();
  const item: CartItem = { productId: book!.id, quantity: 1 };
  if (sponsor) {
    item.chosenPrice = 0;
    item.sponsorship = {
      reason: "A synthetic fixture for checkout submission.",
      soughtElsewhere: false,
    };
  }
  await page.addInitScript(
    ({ item, key, cartKey, orderKey }) => {
      localStorage.setItem(cartKey, JSON.stringify([item]));
      sessionStorage.setItem(orderKey, key);
    },
    { item, key, cartKey, orderKey },
  );
  return item;
}

function checkout(page: Page) {
  const form = page.locator("#checkout-form");
  return { form, submit: form.locator(".checkout-submit") };
}

for (const engine of [chromium, webkit]) {
  for (const { locale, width, sponsor } of [
    { locale: "en", width: 1440, sponsor: false },
    { locale: "km", width: 390, sponsor: true },
  ] as const) {
    test(`${engine.name()} ${locale} checkout submits one unchanged request per attempt`, async ({
      baseURL,
    }) => {
      const browser = await engine.launch();
      const responses = Array.from({ length: 3 }, () =>
        Promise.withResolvers<void>(),
      );
      try {
        const page = await browser.newPage({
          baseURL,
          viewport: { width, height: 900 },
        });
        const item = await seed(page, locale, sponsor);
        const requests: string[] = [];
        const quoteBodies: string[] = [];
        page.on("request", (request) => {
          if (
            request.method() === "POST" &&
            pathIs(request.url(), "/shop-api/quote")
          )
            quoteBodies.push(request.postData()!);
        });
        await page.route("**/shop-api/orders", async (route) => {
          requests.push(route.request().postData()!);
          await responses[requests.length - 1]?.promise;
          await route.fulfill({
            status: 503,
            json: { error: "Synthetic lost response" },
          });
        });
        await page.goto(`/${locale}/checkout`);
        const { form, submit } = checkout(page);
        const optIn = form.locator('[name="newsletterOptIn"]');
        await expect(optIn).not.toBeChecked();
        await optIn.check();
        await expect(form.locator('[name="email"]')).toHaveAttribute(
          "required",
          "",
        );
        await optIn.uncheck();
        await form.locator('[name="method"]').last().check();
        await form.locator('[name="payment"]').last().check();
        for (const [name, value] of Object.entries(customer))
          await form.locator(`[name="${name}"]`).fill(value);
        await expect(submit).toBeEnabled();
        expect(
          await submit.evaluate((node: HTMLButtonElement) => node.type),
        ).toBe("submit");

        const payload = {
          items: [item],
          locale,
          method: "delivery",
          payment: "person",
          customer,
          key,
        };
        const entries = await form.evaluate((node: HTMLFormElement) => [
          ...new FormData(node).entries(),
        ]);
        const names = entries.map(([name]) => name);
        expect(new Set(names).size).toBe(names.length);
        expect(Object.fromEntries(entries)).toEqual({
          ...customer,
          method: "on",
          payment: "on",
        });
        expect(quoteBodies.at(-1)).toBe(
          JSON.stringify({ items: [item], locale, method: "delivery" }),
        );

        await form.locator('[name="phone"]').press("Enter");
        await expect.poll(() => requests.length).toBe(1);
        await expect(submit).toBeDisabled();
        await form.evaluate((node: HTMLFormElement) => node.requestSubmit());
        responses[0].resolve();
        await expect(form.getByText("Synthetic lost response")).toBeVisible();
        await expect(submit).toBeEnabled();
        for (const [name, value] of Object.entries(customer))
          await expect(form.locator(`[name="${name}"]`)).toHaveValue(value);
        expect(requests).toEqual([JSON.stringify(payload)]);

        await submit.dblclick();
        await expect.poll(() => requests.length).toBe(2);
        await expect(submit).toBeDisabled();
        responses[1].resolve();
        await expect(form.getByText("Synthetic lost response")).toBeVisible();
        await expect(submit).toBeEnabled();
        expect(requests).toEqual([
          JSON.stringify(payload),
          JSON.stringify(payload),
        ]);

        await form.evaluate((node: HTMLFormElement) => {
          node.requestSubmit();
          node.requestSubmit();
        });
        await expect.poll(() => requests.length).toBe(3);
        await expect(submit).toBeDisabled();
        responses[2].resolve();
        await expect(form.getByText("Synthetic lost response")).toBeVisible();
        await expect(submit).toBeEnabled();
        expect(requests).toEqual(Array(3).fill(JSON.stringify(payload)));
        await optIn.check();
        await submit.click();
        await expect.poll(() => requests.length).toBe(4);
        expect(JSON.parse(requests[3])).toMatchObject({
          newsletterOptIn: true,
          customer,
        });
      } finally {
        for (const response of responses) response.resolve();
        await browser.close();
      }
    });
  }
}

test("Chromium saved-address autofill submits native values in the delivery form", async ({
  baseURL,
}) => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    await seed(page, "en");
    await page.route("**/shop-api/orders", (route) =>
      route.fulfill({
        status: 503,
        json: { error: "Synthetic address capture" },
      }),
    );
    await page.goto("/en/checkout");
    const { form, submit } = checkout(page);
    await form.locator('[name="method"]').last().check();
    await form.locator('[name="address"]').focus();

    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: '#checkout-form [name="address"]',
    });
    const { node } = await cdp.send("DOM.describeNode", { nodeId });
    const address = {
      fields: Object.entries({
        NAME_FULL: customer.name,
        EMAIL_ADDRESS: customer.email,
        PHONE_HOME_WHOLE_NUMBER: customer.phone,
        COMPANY_NAME: customer.organization,
        ADDRESS_HOME_LINE1: customer.address,
        ADDRESS_HOME_CITY: customer.city,
        ADDRESS_HOME_COUNTRY: "KH",
      }).map(([name, value]) => ({ name, value })),
    };
    await cdp.send("Autofill.setAddresses", { addresses: [address] });
    await cdp.send("Autofill.trigger", {
      fieldId: node.backendNodeId,
      address,
    });
    await expect(form.locator('[name="city"]')).toHaveValue(customer.city);
    await expect(form.locator('[name="address"]')).toHaveValue(
      customer.address,
    );

    const placed = page.waitForRequest(
      (r) => r.method() === "POST" && pathIs(r.url(), "/shop-api/orders"),
    );
    await submit.click();
    expect((await placed).postDataJSON()).toMatchObject({
      key,
      method: "delivery",
      customer: { ...customer, phone: "+12025550100", notes: "" },
    });
    await expect(form.getByText("Synthetic address capture")).toBeVisible();
  } finally {
    await browser.close();
  }
});

for (const [engine, width, locale] of [
  [chromium, 320, "en"],
  [webkit, 390, "km"],
] as const) {
  test(`${engine.name()} ${locale} checkout ignores a superseded delivery quote and retains native fields at a short viewport`, async ({
    baseURL,
  }) => {
    const browser = await engine.launch();
    const delivery = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    try {
      const page = await browser.newPage({
        baseURL,
        viewport: { width, height: 800 },
      });
      await seed(page, locale);
      let orderRequests = 0;
      await page.route("**/shop-api/orders", async (route) => {
        orderRequests++;
        await route.fulfill({
          status: 503,
          json: { error: "Unexpected order during quote refresh" },
        });
      });
      await page.route("**/shop-api/quote", async (route) => {
        if (route.request().postDataJSON().method === "delivery") {
          delivery.resolve();
          await release.promise;
        }
        await route.continue();
      });
      await page.goto(`/${locale}/checkout`);
      const { form, submit } = checkout(page);
      const total = page.locator(".totals .grand-total dd");
      await expect(submit).toBeEnabled();
      const pickupTotal = await total.innerText();
      await form.locator('[name="name"]').fill(customer.name);
      await form.locator('[name="phone"]').fill(customer.phone);
      await form.locator('[name="method"]').last().check();
      await delivery.promise;
      await expect(submit).toBeDisabled();

      const address = form.locator('[name="address"]');
      const city = form.locator('[name="city"]');
      await address.fill(customer.address);
      await city.fill(customer.city);
      await city.press("Enter");
      expect(orderRequests).toBe(0);
      await page.setViewportSize({ width, height: 480 });
      await address.focus();
      await expect(address).toBeInViewport({ ratio: 0.99 });

      await form.locator('[name="method"]').first().check();
      await expect(submit).toBeEnabled();
      release.resolve();
      await expect(total).toHaveText(pickupTotal);
      await expect(address).toBeHidden();
      await expect(form.locator('[name="name"]')).toHaveValue(customer.name);
      await expect(form.locator('[name="phone"]')).toHaveValue(customer.phone);
      expect(orderRequests).toBe(0);

      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      await expect(form.locator('[name="name"]')).toHaveCSS(
        "font-size",
        "32px",
      );
      await expect(submit).toBeEnabled();
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeInViewport();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    } finally {
      release.resolve();
      await browser.close();
    }
  });
}
