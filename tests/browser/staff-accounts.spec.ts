import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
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
async function signIn(page: Page, email: string, password: string) {
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
// The newest message to an address in the local Mailpit sink, as plain text.
async function mailTo(request: APIRequestContext, to: string, subject: string) {
  for (let i = 0; i < 20; i++) {
    const box = await (
      await request.get(
        `${mailpitOrigin}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
      )
    ).json();
    const message = box.messages?.find((m: any) => m.Subject === subject);
    if (message) {
      const full = await (
        await request.get(`${mailpitOrigin}/api/v1/message/${message.ID}`)
      ).json();
      return `${full.Text || ""}\n${full.HTML || ""}`;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error(`No "${subject}" email to ${to}`);
}
const setPasswordLink = (text: string) =>
  new URL(text.match(/https?:\/\/[^\s"<]+\/staff\/set-password#[\w-]+/)![0]);

test("an admin invites staff, who choose their own password, and can disable them", async ({
  page,
  browser,
  request,
}) => {
  const id = crypto.randomUUID().slice(0, 8);
  const email = `cashier-${id}@localhost.test`;
  await signIn(page, env.BOOTSTRAP_EMAIL, env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill(`Test cashier ${id}`);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Role", { exact: true }).selectOption("cashier");
  await page
    .getByRole("button", { name: "Add and send invite", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    `Invite sent to ${email}`,
  );
  await expect(
    page.locator(".staff-list li", { hasText: email }),
  ).toContainText("Active");

  // The invite opens the workspace's own page, not Payload's admin.
  const invite = setPasswordLink(
    await mailTo(request, email, `Your ${testBrand.name.en} staff account`),
  );
  const staff = await browser.newContext({
    baseURL: browserOrigin,
  });
  const cashier = await staff.newPage();
  await cashier.goto(invite.pathname + invite.hash);
  // The browser enforces the 10-character minimum; mismatches are caught too.
  await cashier
    .getByLabel("New password", { exact: true })
    .fill("first-password-1");
  await cashier
    .getByLabel("New password again", { exact: true })
    .fill("other-password-2");
  await cashier
    .getByRole("button", { name: "Save password and sign in" })
    .click();
  await expect(cashier.locator("p.error")).toContainText("do not match");
  const password = `Cashier-${id}-password`;
  await cashier.getByLabel("New password", { exact: true }).fill(password);
  await cashier
    .getByLabel("New password again", { exact: true })
    .fill(password);
  await cashier
    .getByRole("button", { name: "Save password and sign in" })
    .click();
  // Saving the password signs them straight in.
  await expect(cashier).toHaveURL(/\/staff$/);
  await expect(
    cashier.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  // Cashiers cannot manage staff.
  await expect(
    cashier.getByRole("button", { name: "Staff", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await cashier.request.get("/shop-api/staff-accounts", {
        headers: { Origin: browserOrigin },
      })
    ).status(),
  ).toBe(403);

  // A forgotten password is reset from the sign-in page.
  const signedOut = await browser.newContext({
    baseURL: browserOrigin,
  });
  const reset = await signedOut.newPage();
  await reset.goto("/staff");
  await reset.getByRole("button", { name: "Forgot password?" }).click();
  await reset.getByLabel("Your staff email", { exact: true }).fill(email);
  await reset.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(reset.getByRole("status")).toContainText("reset link");
  const link = setPasswordLink(
    await mailTo(request, email, `Reset your ${testBrand.name.en} password`),
  );
  expect(link.pathname).toBe("/staff/set-password");

  // A disabled account can no longer sign in.
  await page
    .locator(".staff-list li", { hasText: email })
    .getByRole("button", { name: "Disable" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Disable account", exact: true })
    .click();
  await expect(
    page.locator(".staff-list li", { hasText: email }),
  ).toContainText("Disabled");
  const blocked = await browser.newContext({
    baseURL: browserOrigin,
  });
  const again = await blocked.newPage();
  await signIn(again, email, password);
  await expect(again.locator("p.error")).toContainText(
    "Could not sign in. Check your email and password",
  );
  // You cannot disable yourself.
  await expect(
    page
      .locator(".staff-list li", { hasText: "(you)" })
      .getByRole("button", { name: "Disable" }),
  ).toHaveCount(0);
  await staff.close();
  await signedOut.close();
  await blocked.close();
});

test("managers edit the shop's pages in the workspace, and /admin leads there", async ({
  page,
}) => {
  const slug = `test-page-${crypto.randomUUID().slice(0, 8)}`;
  await signIn(page, env.BOOTSTRAP_EMAIL, env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Pages", exact: true }).click();
  await page.getByRole("button", { name: "New page", exact: true }).click();
  await page.getByLabel("Address", { exact: true }).fill(slug);
  await page.getByLabel("Published in both shops").check();
  const english = page.locator(".page-editor fieldset", { hasText: "English" });
  await english.getByLabel("Title", { exact: true }).fill("Test page");
  await english
    .getByLabel("Text", { exact: true })
    .fill("First paragraph.\n\nSecond paragraph,\nwith a line break.");
  await page.getByRole("button", { name: "Save page", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Page saved." }),
  ).toHaveAttribute("data-tone", "success");
  await expect(page.locator(".staff-list li", { hasText: slug })).toContainText(
    "Published",
  );
  await page.goto(`/en/pages/${slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Test page");
  await expect(page.locator("main p")).toHaveCount(2);
  await expect(page.locator("main p").nth(1).locator("br")).toHaveCount(1);
  // Payload's own admin screens are not used; the address leads to the workspace.
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/staff$/);
  // Leave the fixture unpublished.
  await page.getByRole("button", { name: "Pages", exact: true }).click();
  await page
    .locator(".staff-list li", { hasText: slug })
    .getByRole("button", { name: "Edit" })
    .click();
  await page.getByLabel("Published in both shops").uncheck();
  await page.getByRole("button", { name: "Save page", exact: true }).click();
  await expect(page.locator(".staff-list li", { hasText: slug })).toContainText(
    "Draft",
  );
});
