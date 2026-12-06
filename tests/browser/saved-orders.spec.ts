import { cartKey, orderHistoryKey } from "./shop-fixture";
import { test, expect } from "@playwright/test";

test("an unpaid bank order keeps its books and stays in Your orders until it is paid", async ({
  page,
  request,
}) => {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const book = products.find(
    (p: any) =>
      p.active &&
      p.price > 0 &&
      p.available > 0 &&
      p.visible.includes("en") &&
      !p.components.length,
  );
  await page.goto("/en");
  await page.evaluate(
    ({ value: id, cartKey }) =>
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      ),
    { value: book.id, cartKey },
  );
  await page.goto("/en/checkout");
  await page.getByLabel("Your name", { exact: true }).fill("Saved order test");
  await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
  await page.getByRole("radio", { name: /ABA Pay/ }).check();
  await page.getByRole("button", { name: "Pay now", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/orders\/[^/#]+#/);
  // Checkout kept the order's private link in this browser.
  const saved = await page.evaluate(({ orderHistoryKey }) =>
    JSON.parse(localStorage.getItem(orderHistoryKey) || "[]"), { orderHistoryKey },
  );
  const id = new URL(page.url()).pathname.split("/").pop();
  const reference = saved.find((o: any) => o.id === id)?.reference;
  expect(reference).toBeTruthy();

  // Leaving without paying keeps the book and offers the waiting order.
  await page.locator("a.cart-link").first().click();
  await expect(page.locator(".pending-order")).toContainText(reference!);
  expect(
    await page.evaluate(({ cartKey }) => localStorage.getItem(cartKey), { cartKey }),
  ).toContain(book.id);
  await page.goto("/en/orders");
  const row = page.locator(".your-orders li", { hasText: reference! });
  await expect(row).toContainText("Not paid");
  await expect(row.getByRole("button", { name: "Pay now" })).toBeVisible();

  // Paying (the local test bank) settles the order and removes its book.
  await row.getByRole("link", { name: "View order" }).click();
  await page.getByRole("button", { name: "Pay now", exact: true }).click();
  await page.getByRole("button", { name: "Simulate approved payment" }).click();
  await expect(
    page.getByText("Payment confirmed", { exact: true }),
  ).toBeVisible();
  await page.locator("a.cart-link").first().click();
  await expect(page.locator(".pending-order")).toHaveCount(0);
  expect(
    await page.evaluate(({ cartKey }) => localStorage.getItem(cartKey), { cartKey }),
  ).not.toContain(book.id);
});
