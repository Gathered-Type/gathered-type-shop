import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";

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
async function post(r: APIRequestContext, path: string, data: unknown) {
  const response = await r.post(path, { headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function mail(reference: string) {
  const result = await fetch(
    `${mailpitOrigin}/api/v1/search?query=` +
      encodeURIComponent(`subject:${reference}`),
  );
  return (await result.json()).messages || [];
}

test("branded sponsorship emails distinguish customer and staff actions, and staff links survive sign-in", async ({
  page,
  request,
  browser,
}) => {
  expect(env.APP_ENV).not.toBe("production");
  expect(["127.0.0.1", "localhost"]).toContain(env.SMTP_HOST);
  await post(request, "/api/users/login", {
    email: env.BOOTSTRAP_EMAIL,
    password: env.BOOTSTRAP_PASSWORD,
  });
  const settings = await (
    await request.get("/shop-api/email-delivery", { headers })
  ).json();
  const id = crypto.randomUUID();
  const book = product({
    id,
    sku: `BETA-EMAIL-${id}`,
    bookLanguage: "km",
    managed: false,
    choices: [100, 0],
    barcodes: [],
    slug: { en: id, km: id },
  });
  await post(request, "/shop-api/operations", {
    op: "product",
    data: { product: book, create: true },
  });
  await mkdir(".local/email-actions", { recursive: true });
  try {
    if (settings.settings.activeProvider === "none")
      await post(request, "/shop-api/email-delivery/settings", {
        ...settings.settings,
        activeProvider: "purelymail",
        purelymailEnabled: true,
        confirmPause: false,
        reason: "Local email action rehearsal",
      });
    const placed = await post(request, "/shop-api/orders", {
      locale: "km",
      method: "pickup",
      payment: "person",
      key: crypto.randomUUID(),
      items: [
        {
          productId: id,
          quantity: 2,
          chosenPrice: 100,
          sponsorship: {
            reason: "Our local reading group needs help paying for books.",
            soughtElsewhere: false,
          },
        },
      ],
      customer: {
        name: "Email action test",
        phone: "+12025550100",
        notes:
          "Please help our reading group.\nWe need these books for a village class.",
        email: `email-action-${id}@example.test`,
      },
    });
    const reference = placed.order.reference;
    await expect(async () => {
      const jobs = await request.post("/shop-api/jobs", {
        headers: { ...headers, Authorization: `Bearer ${env.JOB_TOKEN}` },
      });
      expect(jobs.ok(), await jobs.text()).toBe(true);
      expect(await mail(reference)).toHaveLength(2);
    }).toPass({ timeout: 30000, intervals: [100, 250, 500] });
    const list = await mail(reference);
    const messages = await Promise.all(
      list.map(async (m: any) =>
        (await fetch(`${mailpitOrigin}/api/v1/message/${m.ID}`)).json(),
      ),
    );
    const staff = messages.find((m) => m.Subject.includes("review needed"));
    const customer = messages.find((m) =>
      m.Subject.startsWith("Sponsorship ·"),
    );
    expect(staff).toBeTruthy();
    expect(customer).toBeTruthy();
    expect(staff.From.Name).toBe(testBrand.name.en);
    expect(staff.ReplyTo[0].Address).toBe(`email-action-${id}@example.test`);
    expect(staff.Text).not.toContain(placed.token);
    expect(customer.Text).toContain(placed.token);
    expect(customer.Attachments).toHaveLength(1);
    expect(staff.Inline).toHaveLength(1);
    const reviewLink = staff.HTML.match(
      /href="([^"]+\/staff#sponsorship\/[^\"]+)"/,
    )![1];
    const context = await browser.newContext();
    const workspace = await context.newPage();
    try {
      await workspace.goto(reviewLink);
      await expect(
        workspace.getByRole("heading", { name: "Staff sign in" }),
      ).toBeVisible();
      await workspace
        .getByLabel("Email", { exact: true })
        .fill(env.BOOTSTRAP_EMAIL);
      await workspace
        .getByLabel("Password", { exact: true })
        .fill(env.BOOTSTRAP_PASSWORD);
      await workspace
        .getByRole("button", { name: "Sign in", exact: true })
        .click();
      await expect(
        workspace.getByRole("heading", {
          name: `Review sponsorship · ${reference}`,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        workspace.getByRole("region", { name: "Customer message" }),
      ).toContainText("Please help our reading group.");
      await expect(
        workspace.getByText(
          "Our local reading group needs help paying for books.",
          { exact: true },
        ),
      ).toBeVisible();
      await workspace
        .getByRole("button", { name: "Approve requested amount", exact: true })
        .click();
      await workspace.getByText("Request details", { exact: true }).click();
      await expect(
        workspace.getByRole("region", { name: "Customer message" }),
      ).toContainText("We need these books for a village class.");
      await workspace
        .getByRole("button", { name: "Back to requests", exact: true })
        .click();
      await workspace
        .getByLabel("Find a customer", { exact: true })
        .fill(reference);
      await expect(workspace.locator(".guided-order-card")).toHaveCount(1);
      await workspace.setViewportSize({ width: 390, height: 1000 });
      await workspace.screenshot({
        path: ".local/email-actions/sponsorship-queue-390.png",
        fullPage: true,
      });
      await workspace
        .getByRole("button", { name: "Review sponsorship", exact: true })
        .click();
      await workspace.screenshot({
        path: ".local/email-actions/sponsorship-message-390.png",
        fullPage: true,
      });
      await workspace.goto(`${headers.Origin}/staff#orders/${reference}`);
      await workspace.reload();
      await expect(workspace.getByRole("dialog")).toContainText(reference);
    } finally {
      await context.close();
    }
    // Inspect the exact delivered HTML; embed the MIME logo for local rendering.
    for (const [name, message] of [
      ["staff", staff],
      ["customer-km", customer],
    ] as const) {
      const part = message.Inline[0];
      const logo = Buffer.from(
        await (
          await fetch(
            `${mailpitOrigin}/api/v1/message/${message.ID}/part/${part.PartID}`,
          )
        ).arrayBuffer(),
      ).toString("base64");
      for (const width of [600, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.setContent(
          message.HTML.replaceAll(
            `cid:${testBrand.site.namespace}-shop-logo`,
            `data:image/png;base64,${logo}`,
          ),
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const button = page.getByRole("link", {
          name:
            name === "staff" ? "Review sponsorship request" : "មើលសំណើឧបត្ថម្ភ",
          exact: true,
        });
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        await page.screenshot({
          path: `.local/email-actions/${name}-${width}.png`,
          fullPage: true,
        });
      }
    }
  } finally {
    const staff = await (
      await request.get("/shop-api/staff", { headers })
    ).json();
    const saved = staff.products.find((p: any) => p.id === id);
    await post(request, "/shop-api/operations", {
      op: "product",
      data: { product: { ...saved, active: false } },
    });
    const current = (
      await (await request.get("/shop-api/email-delivery", { headers })).json()
    ).settings;
    if (current.activeProvider !== settings.settings.activeProvider)
      await post(request, "/shop-api/email-delivery/settings", {
        ...settings.settings,
        version: current.version,
        confirmPause: true,
        reason: "Restore local email action test settings",
      });
  }
});
