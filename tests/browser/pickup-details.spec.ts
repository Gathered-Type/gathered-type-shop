import { browserOrigin } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { receiptOrder } from "../app/receipt-fixture";
import { product } from "../app/fixtures";
import { quoteCart } from "../../src/domain/quote";
import { pickupDirections } from "../../src/domain/pickup";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
);
const origin = browserOrigin;
const headers = { Origin: new URL(origin).origin };
let original: Record<string, any>;
const phone = "+1 202 555 0102";
const hours = {
  en: "Tuesday–Saturday, 9 am–3 pm",
  km: "ថ្ងៃអង្គារ ដល់ថ្ងៃសៅរ៍ ម៉ោង ៩ ព្រឹក ដល់ ៣ រសៀល",
};
async function settings(request: APIRequestContext) {
  const response = await request.get("/shop-api/staff", { headers });
  expect(response.ok()).toBe(true);
  return (await response.json()).receipts;
}
async function save(request: APIRequestContext, value: unknown) {
  const response = await request.post("/shop-api/operations", {
    headers,
    data: { op: "receipt-settings", data: value },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
test.beforeAll(async ({ request }) => {
  expect(env.APP_ENV).not.toBe("production");
  expect(["localhost", "127.0.0.1"]).toContain(new URL(origin).hostname);
  expect(
    (
      await request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  original = await settings(request);
  await save(request, {
    ...original,
    address: "Synthetic pickup office",
    phone,
    officeHoursEn: hours.en,
    officeHoursKm: hours.km,
  });
});
test.afterAll(async ({ request }) => {
  if (original) {
    await request.post("/api/users/login", {
      headers,
      data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
    });
    await save(request, {
      ...original,
      version: (await settings(request)).version,
    });
  }
});

for (const locale of ["en", "km"] as const) {
  test(`${locale} pickup instructions show current contact details and a directions link on old orders`, async ({
    page,
  }) => {
    const order = receiptOrder(1, locale);
    const book = product();
    order.quote = quoteCart(
      [book],
      [{ productId: book.id, quantity: 1 }],
      locale,
      "pickup",
      "web",
    );
    order.channel = "web";
    order.payment = "unpaid";
    order.method = "person";
    order.fulfillment = "unfulfilled";
    delete order.cash;
    await page.route(`**/shop-api/orders/${order.id}*`, (route) =>
      route.fulfill({ json: order }),
    );
    await page.route("https://maps.google.com/**", (route) => route.abort());
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/${locale}/orders/${order.id}#synthetic-token`);
      const info = page.locator(".order-acknowledgement .pickup-info");
      await expect(info).toBeVisible();
      await expect(info).toContainText(hours[locale]);
      await expect(info).toContainText("Synthetic pickup office");
      await expect(
        info.getByRole("link", { name: phone, exact: true }),
      ).toHaveAttribute("href", "tel:+12025550102");
      await expect(info.locator(".pickup-directions")).toHaveAttribute(
        "href",
        pickupDirections("Synthetic pickup office")!,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    order.state = "cancelled";
    await page.reload();
    await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
      "data-kind",
      "cancelled",
    );
    await expect(page.locator(".pickup-info")).toHaveCount(0);
  });
}

test("office-hour edits survive a stale save and merge with a newer shop phone", async ({
  page,
  request,
}) => {
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto("/staff/settings#settings/receipts");
  const editor = page.locator(".receipt-settings-form");
  await expect(editor.getByLabel("Office hours (English)")).toHaveValue(
    hours.en,
  );
  await editor
    .getByLabel("Office hours (English)")
    .fill("Monday by appointment");
  const newer = await save(page.request, {
    ...(await settings(page.request)),
    phone: "+1 202 555 0103",
  });
  await editor
    .getByRole("button", { name: "Save store & receipt details", exact: true })
    .click();
  await expect(editor.locator(".receipt-settings-conflict")).toBeVisible();
  await expect(editor.getByLabel("Office hours (English)")).toHaveValue(
    "Monday by appointment",
  );
  await editor
    .getByRole("button", { name: "Apply reviewed changes", exact: true })
    .click();
  await expect(editor.getByLabel("Phone", { exact: true })).toHaveValue(
    newer.phone,
  );
  await editor
    .getByRole("button", { name: "Save store & receipt details", exact: true })
    .click();
  await expect(editor.getByRole("status")).toContainText("saved");
  const current = await settings(page.request);
  expect(current.officeHoursEn).toBe("Monday by appointment");
  expect(current.officeHoursKm).toBe(hours.km);
  expect(current.phone).toBe(newer.phone);
});
