import { browserOrigin, testBrand } from "./shop-fixture";
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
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
  expect(r.ok(), await r.text()).toBe(true);
}
async function operation(
  request: APIRequestContext,
  op: string,
  data: unknown,
) {
  const r = await request.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
async function staff(request: APIRequestContext, reference = "") {
  return (
    await request.get("/shop-api/staff?q=" + encodeURIComponent(reference), {
      headers,
    })
  ).json();
}
async function capture(page: Page, name: string) {
  await mkdir(".impeccable/review/external-payments", { recursive: true });
  await page.evaluate(async () => {
    (document.activeElement as HTMLElement)?.blur();
    await document.fonts.ready;
    document.documentElement.style.scrollBehavior = "auto";
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await page.screenshot({
    path: `.impeccable/review/external-payments/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("a confirmed external transfer pays an order once, retains the reference and appears on the receipt without cash", async ({
  page,
}) => {
  await login(page.request);
  const initialOptions = (await staff(page.request)).paymentOptions;
  const enableFixture = !initialOptions.methods.find(
    (method: { id: string; enabled: boolean }) => method.id === testBrand.site.externalPayment.id,
  )?.enabled;
  const id = crypto.randomUUID();
  const book = product({
    id,
    bookLanguage: "km",
    sku: "BETA-EXT-" + id,
    barcodes: ["BETA-EXT-" + id],
    slug: { en: "external-" + id, km: "external-" + id },
    title: { en: "Donation payment test book", km: "សៀវភៅសាកល្បង" },
  });
  await operation(page.request, "product", {
    product: book,
    create: true,
    initialStock: 20,
    stockReason: "Synthetic external payment test",
  });
  try {
    if (enableFixture)
      await operation(page.request, "payment-options", {
        ...initialOptions,
        methods: initialOptions.methods.map((method: { id: string; enabled: boolean }) =>
          method.id === testBrand.site.externalPayment.id ? { ...method, enabled: true } : method,
        ),
        reason: "Enable the test payment option",
      });
    const response = await page.request.post("/shop-api/orders", {
      headers,
      data: {
        items: [{ productId: id, quantity: 1 }],
        locale: "en",
        method: "pickup",
        payment: "person",
        customer: { name: "Synthetic transfer order", phone: "+12025550100" },
        key: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const placed = await response.json();
    await page.goto("/staff");
    await page.getByRole("button", { name: /Process existing orders/ }).click();
    await page.getByLabel("Find a customer").fill(placed.order.reference);
    await page
      .locator(".guided-order-card")
      .filter({ hasText: placed.order.reference })
      .getByRole("button", { name: "Collect payment", exact: true })
      .click();
    await page.getByRole("button", { name: "Continue to next action" }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "order-collapsed-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "order-collapsed-mobile");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .getByText("Other payment · donation or external funding", {
        exact: true,
      })
      .click();
    const form = page.locator(".order-external-payment");
    await expect(
      form.getByRole("combobox", { name: "Payment received through" }),
    ).toContainText(testBrand.site.externalPayment.label);
    const save = form.getByRole("button", { name: /Record .* as paid/ });
    await expect(save).toBeDisabled();
    await form
      .getByLabel("Donation or payment reference")
      .fill("Synthetic transfer receipt 001");
    await expect(save).toBeDisabled();
    await form.getByRole("checkbox", { name: /I have verified/ }).check();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "order-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "order-mobile");
    let lose = true;
    await page.route("**/shop-api/operations", async (route) => {
      if (lose && route.request().postDataJSON().op === "external-paid") {
        lose = false;
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort("failed");
      } else await route.continue();
    });
    await save.click();
    await expect(form.getByLabel("Donation or payment reference")).toHaveValue(
      "Synthetic transfer receipt 001",
    );
    await expect(save).toBeEnabled();
    await save.click();
    await expect(
      page.getByRole("button", { name: "Continue to next action" }),
    ).toHaveCount(0);
    const current = await staff(page.request, placed.order.reference);
    expect(current.orders[0]).toMatchObject({
      payment: "confirmed",
      method: "external",
      cash: null,
      external_payment: {
        label: testBrand.site.externalPayment.label,
        reference: "Synthetic transfer receipt 001",
      },
    });
    expect(current.tenderTotals).toEqual({ USD: 0, KHR: 0 });
    await expect(page.locator(".guided-order-card")).toContainText(
      testBrand.site.externalPayment.label,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "paid-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "paid-mobile");
    const receipt = await page.context().newPage();
    await receipt.goto("/staff/receipt/" + placed.order.id);
    await expect(receipt.locator(".sales-receipt-payment")).toContainText(
      testBrand.site.externalPayment.label,
    );
    await expect(receipt.locator(".sales-receipt-payment")).not.toContainText(
      "Synthetic transfer receipt 001",
    );
    await receipt.close();
  } finally {
    await login(page.request);
    const current = await staff(page.request);
    if (enableFixture)
      await operation(page.request, "payment-options", {
        version: current.paymentOptions.version,
        methods: initialOptions.methods,
        reason: "Restore payment options after the test",
      });
    const p = current.products.find((p: any) => p.id === id);
    await operation(page.request, "product", {
      product: { ...p, active: false, visible: [] },
    });
  }
});

test("settings add and disable occasional payment options, retaining drafts and guarding stale saves", async ({
  page,
}) => {
  await login(page.request);
  const original = (await staff(page.request)).paymentOptions;
  const existingIndex = original.methods.findIndex((m: any) =>
    m.label.startsWith("Other ministry payment"),
  );
  const index =
    existingIndex >= 0 ? existingIndex + 1 : original.methods.length + 1;
  const label = "Other ministry payment " + crypto.randomUUID().slice(0, 8);
  try {
    await page.goto("/staff/settings#settings/payments");
    await expect(
      page.getByRole("heading", { name: "Payment options", exact: true }),
    ).toBeVisible();
    if (existingIndex < 0)
      await page
        .getByRole("button", { name: "Add payment method", exact: true })
        .click();
    await page
      .getByLabel(`Payment method ${index} name`, { exact: true })
      .fill(label);
    await page
      .getByLabel(`Enable payment method ${index}`, { exact: true })
      .uncheck();
    const section = page.locator("[data-settings-section=payments]");
    await section
      .getByLabel("Reason for this change", { exact: true })
      .fill("Synthetic payment option setup");
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "POS & cash", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: /Payment options/ })
      .click();
    await expect(
      page.getByLabel(`Payment method ${index} name`, { exact: true }),
    ).toHaveValue(label);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capture(page, "settings-desktop");
    await page.setViewportSize({ width: 390, height: 900 });
    await capture(page, "settings-mobile");
    await page.route("**/shop-api/operations", async (route) => {
      if (route.request().postDataJSON().op === "payment-options")
        await route.fulfill({
          status: 409,
          json: {
            error:
              "Payment options changed. Refresh and review the saved options before saving.",
          },
        });
      else await route.continue();
    });
    await section.getByRole("button", { name: "Save payment options" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Payment options changed" }),
    ).toBeVisible();
    await expect(
      page.getByLabel(`Payment method ${index} name`, { exact: true }),
    ).toHaveValue(label);
    await page.unroute("**/shop-api/operations");
    await section.getByRole("button", { name: "Save payment options" }).click();
    await expect(
      page.getByText("Payment options saved.", { exact: true }).first(),
    ).toBeVisible();
    expect(
      (await staff(page.request)).paymentOptions.methods[index - 1],
    ).toMatchObject({ label, enabled: false });
  } finally {
    await login(page.request);
    const saved = (await staff(page.request)).paymentOptions;
    await operation(page.request, "payment-options", {
      ...saved,
      methods: saved.methods.map(
        (m: any) =>
          original.methods.find((old: any) => old.id === m.id) || {
            ...m,
            enabled: false,
          },
      ),
      reason: "Restore synthetic test payment options",
    });
  }
});
