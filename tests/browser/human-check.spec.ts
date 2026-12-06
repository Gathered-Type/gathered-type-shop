import { browserOrigin, cartKey } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = {
  Origin: new URL(browserOrigin)
    .origin,
};
// A stand-in for Cloudflare's widget: each render or reset issues the next
// numbered token for that form.
const widget = `(() => {
  let n = 0;
  const widgets = {};
  const issue = (id) => setTimeout(() => widgets[id] && widgets[id].callback("stub-" + widgets[id].action + "-" + ++n), 20);
  window.turnstile = {
    render(el, o) { const id = "w" + Math.random(); widgets[id] = o; issue(id); return id; },
    reset(id) { issue(id); },
    remove(id) { delete widgets[id]; },
  };
})();`;
async function turnstileOn(page: Page) {
  await page.route("**/shop-api/turnstile", (r) =>
    r.fulfill({ json: { siteKey: "stub-site-key" } }),
  );
  await page.route("https://challenges.cloudflare.com/turnstile/**", (r) =>
    r.fulfill({ contentType: "text/javascript", body: widget }),
  );
}
const token = (page: Page, path: string) =>
  page
    .waitForRequest((r) => r.url().endsWith(path) && r.method() === "POST")
    .then(
      (r) => r.headers()["x-turnstile-token"] ?? r.postDataJSON().turnstile,
    );

test("staff sign-in, password reset, the till and checkout each send a fresh security check token", async ({
  page,
  browser,
  request,
}) => {
  await turnstileOn(page);
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  let sent = token(page, "/api/users/login");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const first = await sent;
  expect(first).toMatch(/^stub-staff-login-\d+$/);
  await expect(page.locator("p.error")).toContainText(
    "Could not sign in. Check your email and password",
  );
  // A retry needs a new token, since each works once.
  await page
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  sent = token(page, "/api/users/login");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect(await sent).toMatch(/^stub-staff-login-\d+$/);
  expect(await sent).not.toBe(first);
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();

  const signedOut = await browser.newContext({
    baseURL: browserOrigin,
  });
  const reset = await signedOut.newPage();
  await turnstileOn(reset);
  await reset.goto("/staff");
  await reset.getByRole("button", { name: "Forgot password?" }).click();
  await reset
    .getByLabel("Your staff email", { exact: true })
    .fill("nobody@localhost.test");
  sent = token(reset, "/api/users/forgot-password");
  await reset.getByRole("button", { name: "Email me a reset link" }).click();
  expect(await sent).toMatch(/^stub-staff-reset-\d+$/);
  await expect(reset.getByRole("status")).toContainText("reset link");

  const till = await signedOut.newPage();
  await turnstileOn(till);
  await till.goto("/pos/index.html");
  await till
    .getByLabel("Staff email", { exact: true })
    .fill(env.BOOTSTRAP_EMAIL);
  await till
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  sent = token(till, "/api/users/login");
  await till.getByRole("button", { name: "Sign in & prepare offline" }).click();
  expect(await sent).toMatch(/^stub-staff-login-\d+$/);
  await signedOut.close();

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
  await page
    .getByLabel("Your name", { exact: true })
    .fill("Security check test");
  await page.getByLabel("Phone number", { exact: true }).fill("+12025550100");
  await page.getByRole("radio", { name: /Pay in person/ }).check();
  sent = token(page, "/shop-api/orders");
  await page.getByRole("button", { name: "Place order", exact: true }).click();
  expect(await sent).toMatch(/^stub-checkout-\d+$/);
  await expect(page).toHaveURL(/\/en\/orders\/[^/#]+#/);
});

test("with Turnstile on, the shop refuses sign-in, reset emails and orders without a passed check", async ({
  page,
  request,
}) => {
  const { siteKey } = await (await request.get("/shop-api/turnstile")).json();
  test.skip(
    !siteKey,
    "Start the beta with Cloudflare's test keys to check the real widget",
  );
  const login = await request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.status()).toBe(400);
  expect((await login.json()).errors[0].message).toContain("security check");
  const forgot = await request.post("/api/users/forgot-password", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL },
  });
  expect(forgot.status()).toBe(400);
  const order = await request.post("/shop-api/orders", {
    headers,
    data: {
      items: [{ productId: "any", quantity: 1 }],
      locale: "en",
      method: "pickup",
      payment: "person",
      key: crypto.randomUUID(),
      customer: { name: "Bot", phone: "+12025550100" },
    },
  });
  expect(order.status()).toBe(400);
  expect((await order.json()).code).toBe("human_check");
  // Cloudflare's own widget passes a real person straight through.
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await page
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
});
