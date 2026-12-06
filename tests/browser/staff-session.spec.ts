import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { readFile } from "node:fs/promises";

// Uses the local beta's Mailpit sink for the invite, like staff-accounts.spec.
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const origin = browserOrigin;
const week = 7 * 24 * 3600;

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}
async function inviteLink(request: APIRequestContext, to: string) {
  for (let i = 0; i < 20; i++) {
    const box = await (
      await request.get(
        `${mailpitOrigin}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
      )
    ).json();
    const message = box.messages?.find(
      (m: { Subject: string }) =>
        m.Subject === `Your ${testBrand.name.en} staff account`,
    );
    if (message) {
      const full = await (
        await request.get(`${mailpitOrigin}/api/v1/message/${message.ID}`)
      ).json();
      const text = `${full.Text || ""}\n${full.HTML || ""}`;
      return new URL(
        text.match(/https?:\/\/[^\s"<]+\/staff\/set-password#[\w-]+/)![0],
      );
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error(`No invite email to ${to}`);
}

test("staff stay signed in for a week, and a password change signs out only other devices", async ({
  page,
  browser,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/staff");
  await expect(page.locator(".staff-login-note")).toHaveText(
    "You stay signed in on this device for 7 days. On a shared computer, choose Sign out when you finish.",
  );
  await signIn(page, env.BOOTSTRAP_EMAIL, env.BOOTSTRAP_PASSWORD);
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "payload-token",
  )!;
  // The sign-in token is valid for exactly a week.
  const claims = JSON.parse(
    Buffer.from(cookie.value.split(".")[1], "base64url").toString(),
  );
  expect(claims.exp - claims.iat).toBe(week);
  // So is the cookie. Payload dates it in the server's local time, so on a
  // machine crossing the end of daylight saving it can run an hour longer.
  const lasts = cookie.expires - Date.now() / 1000;
  expect(lasts).toBeGreaterThan(week - 600);
  expect(lasts).toBeLessThanOrEqual(week + 3600 + 60);

  // A throwaway cashier, so the shared local administrator is never changed.
  const id = crypto.randomUUID().slice(0, 8);
  const email = `session-${id}@example.test`;
  const created = await page.request.post("/shop-api/staff-accounts", {
    headers: { Origin: origin },
    data: {
      action: "create",
      name: `Session check ${id}`,
      email,
      role: "cashier",
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const invite = await inviteLink(request, email);
  const password = `Session-${id}-password-1`;
  const here = await browser.newContext({ baseURL: origin });
  const elsewhere = await browser.newContext({ baseURL: origin });
  try {
    const cashier = await here.newPage();
    await cashier.setViewportSize({ width: 1440, height: 1000 });
    await cashier.goto(invite.pathname + invite.hash);
    await cashier.getByLabel("New password", { exact: true }).fill(password);
    await cashier
      .getByLabel("New password again", { exact: true })
      .fill(password);
    await cashier
      .getByRole("button", { name: "Save password and sign in" })
      .click();
    await expect(
      cashier.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
    // The same cashier is also signed in on another device.
    const other = await elsewhere.newPage();
    await signIn(other, email, password);

    const next = `Session-${id}-password-2`;
    await cashier.locator(".workspace-account > summary").click();
    await cashier
      .getByRole("button", { name: "Change password", exact: true })
      .click();
    const dialog = cashier.getByRole("dialog", { name: "Change password" });
    await dialog.getByLabel("Current password", { exact: true }).fill(password);
    await dialog.getByLabel("New password", { exact: true }).fill(next);
    await dialog.getByLabel("New password again", { exact: true }).fill(next);
    await dialog
      .getByRole("button", { name: "Change password", exact: true })
      .click();
    await expect(dialog.getByRole("status")).toHaveText(
      "Your password has been changed.",
    );
    // The footer Close (the dialog also has its own corner close button).
    await dialog
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();

    // This device stays signed in and keeps working; the other device's
    // session ended with the old password. (The workspace's own staff API is
    // the check: Payload only reads its cookie with an allowed Origin.)
    const staffAs = (p: Page) =>
      p.request.get("/shop-api/staff", { headers: { Origin: origin } });
    const mine = await staffAs(cashier);
    expect(mine.status()).toBe(200);
    expect((await mine.json()).actor.role).toBe("cashier");
    await cashier.reload();
    await expect(
      cashier.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
    expect((await staffAs(other)).status()).toBe(401);
    await other.reload();
    await expect(
      other.getByRole("heading", { name: "Staff sign in", exact: true }),
    ).toBeVisible();
  } finally {
    await here.close();
    await elsewhere.close();
    // Disable the throwaway account.
    const list = await (
      await page.request.get("/shop-api/staff-accounts", {
        headers: { Origin: origin },
      })
    ).json();
    const account = list.find((u: { email: string }) => u.email === email);
    if (account) {
      const disabled = await page.request.post("/shop-api/staff-accounts", {
        headers: { Origin: origin },
        data: { action: "update", id: account.id, disabled: true },
      });
      expect(disabled.ok(), await disabled.text()).toBe(true);
    }
  }
});
