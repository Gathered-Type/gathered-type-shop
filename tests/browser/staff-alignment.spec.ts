import { test, expect, type Locator } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}
const near = (a: number, b: number) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(1);

test("staff form controls, account rows and page fields align at desktop and phone widths", async ({
  page,
  baseURL,
}) => {
  page.setDefaultTimeout(10000);
  expect(env.APP_ENV).not.toBe("production");
  const login = await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL!).origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: new URL(baseURL!).origin },
    })
  ).json();
  const users = [
    {
      id: String(data.actor.id),
      name: "Shop administrator",
      email: "admin@example.test",
      role: "admin",
      disabled: false,
    },
    {
      id: "alignment-manager",
      name: "Ministry coordinator with a longer staff display name",
      email: "a-long-staff-email-address-for-layout-checking@example.test",
      role: "manager",
      disabled: false,
    },
    {
      id: "alignment-fulfillment",
      name: "សមាជិកបុគ្គលិក",
      email: "fulfillment@example.test",
      role: "fulfillment",
      disabled: true,
    },
  ];
  let writes = 0;
  await page.route("**/shop-api/staff-accounts", async (route) => {
    if (route.request().method() === "GET")
      await route.fulfill({ json: users });
    else {
      writes++;
      await route.fulfill({
        status: 503,
        json: { error: "Layout fixture: no staff records changed" },
      });
    }
  });
  await mkdir(".local/staff-alignment", { recursive: true });
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/staff");
    await page.locator(".staff").waitFor();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    if (await menu.isVisible()) await menu.click();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Staff", exact: true })
      .click();
    const form = page.locator(".staff-add");
    const fields = [
      form.getByLabel("Name", { exact: true }),
      form.getByLabel("Email", { exact: true }),
      form.getByLabel("Role", { exact: true }),
    ];
    const bounds = await Promise.all(fields.map(box));
    for (const b of bounds) near(b.height, 44);
    if (width > 760) for (const b of bounds) near(b.y, bounds[0].y);
    else
      for (const b of bounds) {
        near(b.x, bounds[0].x);
        near(b.width, bounds[0].width);
      }
    const rows = page.locator(".staff-accounts .staff-list li");
    await expect(rows).toHaveCount(3);
    const roleBoxes = [],
      statusBoxes = [];
    for (const row of await rows.all()) {
      const role = await box(row.getByRole("combobox")),
        status = await box(row.locator(".staff-status"));
      roleBoxes.push(role);
      statusBoxes.push(status);
      near(role.y + role.height / 2, status.y + status.height / 2);
      if (width > 760)
        for (const button of await row.getByRole("button").all()) {
          const b = await box(button);
          near(b.y + b.height / 2, role.y + role.height / 2);
        }
    }
    for (const b of roleBoxes) near(b.x, roleBoxes[0].x);
    for (const b of statusBoxes) near(b.x, statusBoxes[0].x);
    await fields[0].focus();
    await page.keyboard.press("Tab");
    await expect(fields[1]).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(fields[2]).toBeFocused();
    await fields[2].selectOption("reader");
    await expect(fields[2]).toHaveValue("reader");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if ([1440, 390].includes(width))
      await page.screenshot({
        path: `.local/staff-alignment/accounts-${width}.png`,
        fullPage: true,
      });
    if (await menu.isVisible()) await menu.click();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Pages", exact: true })
      .click();
    await page.getByRole("button", { name: "New page", exact: true }).click();
    const pageForm = page.locator(".page-editor");
    const address = await box(pageForm.getByLabel("Address", { exact: true }));
    const published = await box(
      pageForm.getByLabel("Published in both shops").locator(".."),
    );
    if (width > 760)
      near(address.y + address.height / 2, published.y + published.height / 2);
    for (const input of await pageForm
      .locator("label > .ui-input:not([type=checkbox]), label > .ui-textarea")
      .all()) {
      expect(
        await input.evaluate((el) => [
          getComputedStyle(el).marginTop,
          getComputedStyle(el).marginBottom,
        ]),
      ).toEqual(["0px", "0px"]);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if ([1440, 390].includes(width))
      await page.screenshot({
        path: `.local/staff-alignment/pages-${width}.png`,
        fullPage: true,
      });
  }
  expect(writes).toBe(0);
});
