import { cartKey } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const shots = ".impeccable/review/form-guidance";

async function capture(page: Page, name: string) {
  const key = page
    .locator("#checkout-form > fieldset")
    .first()
    .locator(".ui-form-required-key");
  await expect(key).toBeVisible();
  await expect(key).toHaveCSS("text-align", "right");
  await expect(
    page.locator("#checkout-form > .ui-form-instructions"),
  ).toHaveCount(0);
  const [fields, bounds] = await Promise.all([
    page.locator(".contact-fields").boundingBox(),
    key.boundingBox(),
  ]);
  expect(bounds!.y).toBeGreaterThanOrEqual(fields!.y + fields!.height);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(
    fields!.x + fields!.width + 1,
  );
  await mkdir(shots, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".checkout-grid").screenshot({
    path: `${shots}/${name}.png`,
    style: ".header, .skip { visibility: hidden !important; }",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

for (const locale of ["en", "km"] as const) {
  test(`${locale} checkout explains required fields and links errors without losing answers`, async ({
    page,
    request,
  }) => {
    const { products } = await (await request.get("/shop-api/catalog")).json();
    const product = products.find(
      (p: any) =>
        p.active &&
        p.visible.includes(locale) &&
        p.available > 0 &&
        p.price > 0 &&
        !p.ebookOnly &&
        !p.components.length,
    );
    expect(product).toBeTruthy();
    await page.addInitScript(({ value: id, cartKey }) => {
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      );
    }, { value: product.id, cartKey });
    let submitted = 0;
    const quoteInputs: Record<string, unknown>[] = [];
    page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        new URL(r.url()).pathname === "/shop-api/quote"
      )
        quoteInputs.push(r.postDataJSON());
      if (
        r.method() === "POST" &&
        new URL(r.url()).pathname === "/shop-api/orders"
      )
        submitted++;
    });
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.goto(`/${locale}/checkout`);
    const form = page.locator("#checkout-form");
    const submit = form.locator(".checkout-submit");
    await expect(submit).toBeEnabled();
    await expect(form.locator(".ui-form-instructions")).toBeVisible();
    await expect(form.getByLabel(/coupon|លេខកូដបញ្ចុះតម្លៃ/i)).toHaveCount(0);
    await expect(
      form.locator("label").filter({ hasText: /optional|មិនចាំបាច់/i }),
    ).toHaveCount(0);
    await expect(form.locator('[name="name"] + .ui-field-error')).toHaveCount(
      0,
    );
    await expect(form.locator(".contact-fields .ui-required")).toHaveCount(2);
    const phone = form.locator('[name="phone"]');
    await expect(phone).not.toHaveAttribute("aria-describedby");
    await expect(form.locator(".contact-fields .ui-field-hint")).toHaveCount(0);
    await expect(form.locator(".ui-form-instructions")).toHaveText(
      locale === "en" ? "* Required" : "* ចាំបាច់",
    );
    await expect(form.locator(".contact-fields .ui-required")).toHaveText([
      "*",
      "*",
    ]);
    await expect(
      form.getByRole("textbox", {
        name: locale === "en" ? "Your name" : "ឈ្មោះរបស់អ្នក",
        exact: true,
      }),
    ).toHaveAttribute("required", "");
    await capture(page, `${locale}-desktop`);
    await submit.click();
    await expect(form.locator(".ui-form-errors li")).toHaveCount(2);
    await expect(form.locator('[name="name"]')).toBeFocused();
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(phone).toHaveAccessibleDescription(
      locale === "en" ? /Enter a value/ : /សូមបំពេញ/,
    );
    await form.locator(".ui-form-errors a").nth(1).click();
    await expect(phone).toBeFocused();
    await form.locator('[name="name"]').fill("Form guidance test");
    await phone.fill("+1 202 555 0100");
    await expect(form.locator(".ui-form-errors")).toHaveCount(0);
    await form.locator('[name="email"]').fill("invalid-email");
    await submit.click();
    await expect(form.locator('[name="email"]')).toBeFocused();
    await expect(form.locator('[name="email"]')).toHaveAccessibleDescription(
      /name@example.com/,
    );
    await form.locator('[name="email"]').fill("");
    await form.locator('[name="method"]').nth(1).check();
    await expect(submit).toBeEnabled({ timeout: 15000 });
    await submit.click();
    await expect(form.locator('[name="address"]')).toBeFocused();
    await expect(form.locator(".ui-form-errors li")).toHaveCount(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, `${locale}-phone-errors`);
    await form.locator('[name="method"]').first().check();
    await expect(form.locator(".ui-form-errors")).toHaveCount(0);
    await expect(form.locator('[name="name"]')).toHaveValue(
      "Form guidance test",
    );
    expect(submitted).toBe(0);
    expect(quoteInputs.length).toBeGreaterThan(0);
    for (const input of quoteInputs) expect(input).not.toHaveProperty("coupon");
    await capture(page, `${locale}-phone`);
  });
}

test("staff sign-in has persistent labels, linked errors and preserves typed values", async ({
  page,
}) => {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const email = page.getByLabel("Email", { exact: true });
  await expect(email).toBeFocused();
  await expect(page.locator(".ui-form-errors li")).toHaveCount(2);
  await email.fill("staff@example.test");
  await expect(page.locator(".ui-form-errors li")).toHaveCount(1);
  await expect(email).toHaveValue("staff@example.test");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.screenshot({
    path: `${shots}/staff-phone-errors.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("sponsorship identifies the required email and validates phone format at the field", async ({
  page,
  request,
}) => {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const product = products.find(
    (p: any) =>
      p.active &&
      p.bookLanguage === "km" &&
      p.visible.includes("en") &&
      p.available > 0 &&
      p.price > 0 &&
      !p.ebookOnly &&
      !p.components.length,
  );
  expect(product).toBeTruthy();
  await page.addInitScript(({ value: id, cartKey }) => {
    localStorage.setItem(
      cartKey,
      JSON.stringify([
        {
          productId: id,
          quantity: 1,
          chosenPrice: 0,
          sponsorship: {
            reason: "Please help with books for our church.",
            soughtElsewhere: false,
          },
        },
      ]),
    );
  }, { value: product.id, cartKey });
  await page.goto("/en/checkout");
  const form = page.locator("#checkout-form");
  await expect(form.locator(".checkout-submit")).toBeEnabled();
  await expect(form.locator(".contact-fields .ui-required")).toHaveCount(3);
  const email = form.getByLabel("Email for your sponsorship decision", {
    exact: true,
  });
  await expect(email).toHaveAttribute("required", "");
  await expect(email).not.toHaveAttribute("aria-describedby");
  await form
    .getByLabel("Your name", { exact: true })
    .fill("Form guidance test");
  const phone = form.getByLabel("Phone number", { exact: true });
  await phone.fill("123");
  await email.fill("forms@example.test");
  await form.locator(".checkout-submit").click();
  await expect(phone).toBeFocused();
  await expect(phone).toHaveAccessibleDescription(/country code/i);
  await phone.fill("+1 202 555 0100");
  await expect(form.locator(".ui-form-errors")).toHaveCount(0);
});
