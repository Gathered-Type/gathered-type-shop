import { browserOrigin } from "./shop-fixture";
import { test, expect } from "@playwright/test";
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
const origin = browserOrigin;

test("reconciliation cards identify the right job/device and retain a rejected retry without writing live data", async ({
  page,
}) => {
  expect(env.APP_ENV).not.toBe("production");
  const signedIn = await page.request.post("/api/users/login", {
    headers: { Origin: origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(signedIn.ok()).toBe(true);
  const base = await (
    await page.request.get("/shop-api/staff", { headers: { Origin: origin } })
  ).json();
  const jobId = crypto.randomUUID(),
    deviceId = crypto.randomUUID();
  const writes: any[] = [];
  await page.route("**/shop-api/staff{,?*}", (route) =>
    route.fulfill({
      json: {
        ...base,
        worklist: [],
        attempts: [],
        jobs: [
          {
            id: jobId,
            kind: "staff-order-email",
            state: "failed",
            error: "Synthetic delivery failure; review the saved route.",
          },
        ],
        devices: [
          {
            id: deviceId,
            name: "Synthetic backup till with a long descriptive name",
            revoked: false,
            expires_at: "2099-01-01T00:00:00.000Z",
          },
        ],
      },
    }),
  );
  await page.route("**/shop-api/operations", async (route) => {
    writes.push(route.request().postDataJSON());
    await route.fulfill({
      status: 503,
      json: { error: "Synthetic rejection: no records were changed." },
    });
  });
  await page.goto("/staff");
  await page.getByRole("button", { name: /^Sync & exceptions/ }).click();
  const job = page.locator(".staff-record-list .staff-card").filter({
    has: page.getByRole("heading", {
      name: "Staff order notification",
      exact: true,
    }),
  });
  const device = page.locator(".staff-record-list .staff-card").filter({
    has: page.getByRole("heading", {
      name: "Synthetic backup till with a long descriptive name",
      exact: true,
    }),
  });
  await expect(job).toContainText("Failed");
  await expect(job).toContainText(jobId);
  await job
    .getByRole("button", { name: "Queue failed job again", exact: true })
    .click();
  expect(writes).toHaveLength(0);
  await job
    .getByLabel("Retry reason", { exact: true })
    .fill("Retry this synthetic staff notification only");
  await job
    .getByRole("button", { name: "Queue failed job again", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Synthetic rejection" }),
  ).toBeVisible();
  expect(writes[0]).toMatchObject({
    op: "job-retry",
    data: { id: jobId, reason: "Retry this synthetic staff notification only" },
  });
  await expect(job.getByLabel("Retry reason", { exact: true })).toHaveValue(
    "Retry this synthetic staff notification only",
  );
  await device.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({
    op: "device-revoke",
    data: { id: deviceId },
  });
  await expect(device).toContainText("Active");
  await mkdir(".local/staff-card-audit/after", { recursive: true });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    for (const [name, card] of [
      ["job", job],
      ["device", device],
    ] as const) {
      await card.scrollIntoViewIfNeeded();
      expect(
        await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
      await card.screenshot({
        path: `.local/staff-card-audit/after/${name}-fixture-${width}.png`,
      });
    }
  }
});
