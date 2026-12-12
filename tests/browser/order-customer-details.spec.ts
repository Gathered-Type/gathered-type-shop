import { browserOrigin } from "./shop-fixture";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { product } from "../app/fixtures";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };

test("the staff order dialog labels every customer detail, including email", async ({
  page,
}) => {
  const r = page.context().request;
  const login = await r.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const id = crypto.randomUUID();
  const created = await r.post("/shop-api/operations", {
    headers,
    data: {
      op: "product",
      data: {
        create: true,
        product: product({
          id,
          sku: `BETA-CUSTOMER-${id}`,
          barcodes: [],
          bookLanguage: "km",
          title: { en: `Customer ${id.slice(0, 6)}`, km: "សៀវភៅសាកល្បង" },
          slug: { en: id, km: id },
          managed: false,
          price: 300,
          posPrice: 300,
        }),
      },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const customer = {
    name: `Customer ${id.slice(0, 6)}`,
    phone: "+12025550104",
    email: `buyer-${id.slice(0, 6)}@example.test`,
    organization: "Synthetic church",
    address: "Synthetic bus station",
    city: "Example Borough",
    notes: "Synthetic customer note",
  };
  const placed = await r.post("/shop-api/orders", {
    headers,
    data: {
      key: crypto.randomUUID(),
      locale: "en",
      method: "delivery",
      payment: "person",
      items: [{ productId: id, quantity: 1 }],
      customer,
    },
  });
  expect(placed.ok(), await placed.text()).toBe(true);
  const { order } = await placed.json();
  await page.goto(`/staff/orders#orders/${order.reference}`);
  const details = page.getByRole("dialog").locator(".order-customer-details");
  await expect(details).toBeVisible();
  for (const [label, value] of [
    ["Name", customer.name],
    ["Phone", customer.phone],
    ["Email", customer.email],
    ["Church / organization", customer.organization],
    ["Address", customer.address],
    ["City / province", customer.city],
    ["Customer notes", customer.notes],
  ])
    await expect(details.locator(`dt:text-is("${label}") + dd`)).toHaveText(
      value,
    );
  await details.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/order-customer-desktop.png" });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "test-results/order-customer-narrow.png" });
});
