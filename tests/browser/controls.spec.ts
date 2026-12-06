import { browserOrigin } from "./shop-fixture";
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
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
const shots = ".impeccable/review/controls";
await mkdir(shots, { recursive: true });
const origin = {
  Origin: new URL(browserOrigin)
    .origin,
};
async function login(r: APIRequestContext) {
  const res = await r.post("/api/users/login", {
    headers: origin,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(res.ok()).toBe(true);
}
async function capture(page: Page, name: string) {
  const floating =
    (await page
      .locator('[role="listbox"], [role="menu"], [role="grid"]')
      .count()) > 0;
  await page.evaluate(async (floating) => {
    document.documentElement.style.scrollBehavior = "auto";
    if (!floating) window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  }, floating);
  await page.screenshot({
    path: `${shots}/${name}.png`,
    fullPage: !floating,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
test("quantity steppers preserve typed and saved selections in both languages", async ({
  page,
  request,
}) => {
  await login(request);
  const { products } = await (
    await request.get("/shop-api/staff", { headers: origin })
  ).json();
  const p = products.find(
    (p: any) =>
      p.active &&
      p.visible.includes("en") &&
      p.visible.includes("km") &&
      p.available > 10 &&
      p.price > 0 &&
      !p.components.length,
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en/product/" + p.slug.en);
  const n = page.getByRole("spinbutton", { name: "Quantity", exact: true });
  await expect(
    page.getByRole("button", { name: "Decrease Quantity", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Increase Quantity", exact: true })
    .click();
  await expect(n).toHaveValue("2");
  await n.press("ArrowUp");
  await expect(n).toHaveValue("3");
  await n.press("ArrowDown");
  await expect(n).toHaveValue("2");
  await n.fill("");
  await n.press("Tab");
  await expect(n).toHaveValue("2");
  await n.fill("1001");
  await n.press("Tab");
  await expect(n).toHaveValue("1000");
  await expect(
    page.getByRole("button", { name: "Increase Quantity", exact: true }),
  ).toBeDisabled();
  await n.fill("2");
  await page
    .getByRole("button", { name: "Add to favorites", exact: true })
    .click();
  await capture(page, "product-en-desktop");
  await page.goto("/en/favorites");
  await expect(
    page.getByRole("spinbutton", { name: "Quantity", exact: true }),
  ).toHaveValue("2");
  await page
    .getByRole("button", { name: "Increase Quantity", exact: true })
    .click();
  await page.reload();
  await expect(
    page.getByRole("spinbutton", { name: "Quantity", exact: true }),
  ).toHaveValue("3");
  await capture(page, "favorites-en-desktop");
  await page.setViewportSize({ width: 390, height: 1000 });
  await capture(page, "favorites-en-mobile");
  await page.goto("/km/favorites");
  await expect(page.getByRole("spinbutton")).toHaveValue("3");
  await capture(page, "favorites-km-mobile");
  await page.goto("/km/checkout");
  await page.locator(".order-summary-toggle").click();
  await expect(page.getByRole("spinbutton")).toHaveValue("3");
  await capture(page, "checkout-km-mobile");
  const sizes = await page
    .locator(".quantity-control button")
    .evaluateAll((els) =>
      els.map((e) => ({
        w: e.getBoundingClientRect().width,
        h: e.getBoundingClientRect().height,
      })),
    );
  for (const size of sizes) {
    expect(size.w).toBeGreaterThanOrEqual(44);
    expect(size.h).toBeGreaterThanOrEqual(44);
  }
});
test("custom dropdowns support keyboard selection, Escape, focus return and mobile Khmer options", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en");
  const category = page.getByRole("combobox", {
    name: "Category",
    exact: true,
  });
  await category.focus();
  await category.press("Space");
  await expect(page.getByRole("listbox")).toBeVisible();
  await capture(page, "catalog-select-desktop");
  const choice = await page.getByRole("option").nth(1).innerText();
  await page.getByRole("option").nth(1).click();
  await expect(category).toContainText(choice);
  await expect(category).toBeFocused();
  await category.press("Space");
  await page.keyboard.press("Escape");
  await expect(category).toBeFocused();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  const menu = page.getByRole("button", {
    name: "Browse categories",
    exact: true,
  });
  await menu.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await capture(page, "header-menu-desktop");
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.click();
  await page.getByRole("menuitem", { name: /^All books/ }).click();
  await expect(
    page.getByRole("combobox", { name: "Category", exact: true }),
  ).toContainText("All books");
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.getByRole("combobox", { name: "Sort", exact: true }).click();
  await capture(page, "catalog-select-tablet");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto("/km");
  await page
    .getByRole("combobox", { name: "ប្រភេទសៀវភៅ", exact: true })
    .click();
  await expect(page.getByRole("listbox")).toHaveAttribute("lang", "km");
  await capture(page, "catalog-select-km-mobile");
  await page.keyboard.press("Escape");
});
test("staff controls retain named form values, required validation and a custom calendar", async ({
  page,
}) => {
  await login(page.request);
  const staff = await (
    await page.request.get("/shop-api/staff", { headers: origin })
  ).json();
  const p = staff.products.find(
    (p: any) =>
      p.active &&
      p.visible.includes("en") &&
      p.available > 10 &&
      p.price > 0 &&
      !p.components.length,
  );
  const r = await page.request.post("/shop-api/orders", {
    headers: origin,
    data: {
      items: [{ productId: p.id, quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      customer: { name: "Controls validation fixture", phone: "+12025550100" },
      key: crypto.randomUUID(),
    },
  });
  expect(r.ok()).toBe(true);
  const { order } = await r.json();
  const enrolled = await page.request.post("/shop-api/pos/enroll", {
    headers: origin,
    data: { name: "Synthetic managed controls" },
  });
  expect(enrolled.ok()).toBe(true);
  const sessionId = crypto.randomUUID();
  const opened = await page.request.post("/shop-api/operations", {
    headers: origin,
    data: {
      op: "session-open",
      data: {
        id: sessionId,
        deviceId: (await enrolled.json()).deviceId,
        opening: { USD: 0, KHR: 0 },
      },
    },
  });
  expect(opened.ok()).toBe(true);
  try {
    const policy = await page.request.post("/shop-api/operations", {
      headers: origin,
      data: {
        op: "cash-policy",
        data: {
          ...staff.policy,
          tillManagementEnabled: true,
          reason: "Test managed session controls",
        },
      },
    });
    expect(policy.ok()).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff#orders");
    await page
      .getByRole("textbox", { name: "Search orders", exact: true })
      .fill(order.reference);
    await page
      .getByRole("button", { name: order.reference, exact: true })
      .click();
    const form = page.locator(".staff-modal form").filter({
      has: page.getByRole("heading", {
        name: "Collect pay-in-person cash",
        exact: true,
      }),
    });
    await expect(
      form.getByRole("button", { name: "Record payment only", exact: true }),
    ).toBeDisabled();
    await form.getByLabel("USD received", { exact: true }).fill("5.00");
    const session = form.getByRole("combobox", {
      name: "Cash session",
      exact: true,
    });
    await session.click();
    const open = { id: sessionId };
    await page
      .getByRole("option", { name: open.id.slice(0, 8), exact: true })
      .click();
    await form
      .getByRole("combobox", { name: "Change currency", exact: true })
      .click();
    await page.getByRole("option", { name: "KHR", exact: true }).click();
    expect(
      await form.evaluate((el) =>
        Object.fromEntries(new FormData(el as HTMLFormElement)),
      ),
    ).toMatchObject({ sessionId: open.id, changeCurrency: "KHR" });
    await page
      .locator(".staff-modal")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await page.getByRole("button", { name: "From", exact: true }).click();
    await expect(page.getByRole("grid")).toBeVisible();
    await capture(page, "staff-calendar-desktop");
    const calendarFont = await page
      .getByRole("grid")
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(calendarFont).toBe(
      await page
        .getByRole("button", { name: "From", exact: true })
        .evaluate((el) => getComputedStyle(el).fontFamily),
    );
    const calendarDays = page.getByRole("grid").getByRole("button");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(async () =>
          calendarDays.evaluateAll(
            (els, width) =>
              els.every((el) => {
                const r = el.getBoundingClientRect();
                return r.left >= 0 && r.right <= width;
              }),
            width,
          ),
        )
        .toBe(true);
      const days = await calendarDays.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            width: r.width,
            height: r.height,
            left: r.left,
            right: r.right,
          };
        }),
      );
      expect(days.length).toBeGreaterThan(27);
      for (const day of days) {
        expect(day.width).toBeGreaterThanOrEqual(44);
        expect(day.height).toBeGreaterThanOrEqual(44);
        expect(day.left).toBeGreaterThanOrEqual(0);
        expect(day.right).toBeLessThanOrEqual(width);
      }
      await capture(page, `staff-calendar-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Clear date", exact: true }).click();
    await page.getByRole("button", { name: "Catalog", exact: true }).click();
    await page.getByRole("button", { name: "New book", exact: true }).click();
    await capture(page, "staff-book-desktop");
    await page.setViewportSize({ width: 390, height: 1000 });
    await capture(page, "staff-book-mobile");
  } finally {
    const closed = await page.request.post("/shop-api/operations", {
      headers: origin,
      data: {
        op: "session-close",
        data: { id: sessionId, counted: { USD: 0, KHR: 0 } },
      },
    });
    expect(closed.ok()).toBe(true);
    const restored = await page.request.post("/shop-api/operations", {
      headers: origin,
      data: {
        op: "cash-policy",
        data: { ...staff.policy, reason: "Restore control test policy" },
      },
    });
    expect(restored.ok()).toBe(true);
    const cancelled = await page.request.post("/shop-api/operations", {
      headers: origin,
      data: { op: "cancel", data: { orderId: order.id } },
    });
    expect(cancelled.ok()).toBe(true);
  }
});
test("the shared POS stepper and price menu work after offline reload", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await page.goto("/pos/index.html");
  await page.getByLabel("Staff email").fill(env.BOOTSTRAP_EMAIL);
  await page
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  await page
    .getByRole("button", { name: "Sign in & prepare offline", exact: true })
    .click();
  await expect(page.getByLabel("Scan barcode or search books")).toBeEnabled();
  const { products } = await (
    await context.request.get("/shop-api/staff", { headers: origin })
  ).json();
  const p = products.find(
    (p: any) =>
      p.active &&
      p.available > 20 &&
      !p.components.length &&
      (p.posChoices.length || p.choices.length) > 1,
  );
  expect(p).toBeTruthy();
  await page.getByLabel("Scan barcode or search books").fill(p.sku);
  await page.getByLabel("Scan barcode or search books").press("Enter");
  const q = page.getByRole("spinbutton", {
    name: `Quantity for ${p.sku}`,
    exact: true,
  });
  await expect(q).toHaveValue("1");
  await context.setOffline(true);
  await page.reload();
  await expect(q).toHaveValue("1");
  await page
    .getByRole("button", {
      name: `Increase Quantity for ${p.sku}`,
      exact: true,
    })
    .click();
  await expect(q).toHaveValue("2");
  const price = page.getByRole("combobox", {
    name: `Price for ${p.sku}`,
    exact: true,
  });
  const priceFont = await price.evaluate(
    (el) => getComputedStyle(el).fontFamily,
  );
  await price.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  expect(
    await page
      .getByRole("listbox")
      .evaluate((el) => getComputedStyle(el).fontFamily),
  ).toBe(priceFont);
  await capture(page, "pos-menu-desktop");
  const first = await page.getByRole("option").first().innerText();
  await page.getByRole("option").first().click();
  await expect(price).toContainText(first);
  await page.reload();
  await expect(q).toHaveValue("2");
  await expect(price).toContainText(first);
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.getByRole("button", { name: /^Current sale \(/ }).click();
  await expect(q).toHaveValue("2");
  await expect(page.getByLabel("USD received", { exact: true })).toBeVisible();
  await capture(page, "pos-mobile");
  await context.setOffline(false);
  await context.close();
});
