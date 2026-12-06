import { browserOrigin, testBrand } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import sharp from "sharp";

// Requires the store photo renderer on the server (pnpm mockups:build, or BOOKMOCK_BIN).
const origin = browserOrigin;
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const shots = ".impeccable/review/book-mockups";
await mkdir(shots, { recursive: true });

async function login(page: Page) {
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await page
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  if (await page.getByRole("button", { name: "Menu", exact: true }).isVisible())
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Catalog", exact: true }).click();
}

/** A flat 5.5 x 8.5 inch cover exported on a white page, as staff often receive them. */
async function flatCover() {
  const band = await sharp({
    create: { width: 1100, height: 260, channels: 3, background: "#f2c14e" },
  })
    .png()
    .toBuffer();
  const cover = await sharp({
    create: { width: 1100, height: 1700, channels: 3, background: "#1d4e9a" },
  })
    .composite([{ input: band, left: 0, top: 1200 }])
    .png()
    .toBuffer();
  return sharp({
    create: { width: 1300, height: 1900, channels: 3, background: "#ffffff" },
  })
    .composite([{ input: cover, left: 100, top: 100 }])
    .png()
    .toBuffer();
}

test("guided save automatically makes the suggested store photo without preview and reuses it after a lost response", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const sku = "BETA-MOCKUP-" + crypto.randomUUID();
  const title = "A store photo book " + sku.slice(-8);
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  await editor.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await editor.getByLabel("Number of pages", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "number of pages as a whole number",
  );
  await editor.getByLabel("Number of pages", { exact: true }).fill("158");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  const panel = editor.locator(".book-mockup-panel");
  await expect(panel).toContainText(
    "The suggested store photo will be created when you save.",
  );
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: `${sku}-flat.png`,
      mimeType: "image/png",
      buffer: await flatCover(),
    });
  await expect(editor.locator(".book-cover-list img")).toHaveCount(1);
  const flat = await editor
    .locator(".book-cover-list img")
    .first()
    .getAttribute("src");
  // The page count answered in Titles & details is already filled in here.
  await expect(
    panel.getByLabel("Number of pages", { exact: true }),
  ).toHaveValue("158");
  const templates = testBrand.site.mockupTemplates;
  const thick = templates.find(({ binding, thickness }) =>
    binding === "paperback" && thickness === "thick",
  )!;
  const paperback = panel
    .getByRole("group", { name: "Photo style", exact: true })
    .getByRole("radio")
    .and(panel.locator(`input[value="${thick.id}"]`));
  await expect(paperback).toBeChecked();
  // A short book prefers a thin style or booklet when the pack offers one.
  await panel.getByLabel("Number of pages", { exact: true }).fill("48");
  const hasShortStyle = templates.some(({ binding, thickness }) =>
    binding === "booklet" || (binding === "paperback" && thickness !== "thick"),
  );
  if (hasShortStyle) await expect(paperback).not.toBeChecked();
  else await expect(paperback).toBeChecked();
  await expect(panel.getByRole("radio", { name: /Suggested/ })).toBeChecked();
  await panel.getByLabel("Number of pages", { exact: true }).fill("158");
  await expect(paperback).toBeChecked();

  await expect(
    panel.getByRole("checkbox", {
      name: "Create store photo on save",
      exact: true,
    }),
  ).toHaveCount(0);
  const images = editor.locator(".book-cover-list img");
  await expect(images).toHaveCount(1);
  await expect(
    panel.getByRole("img", { name: /Store photo preview/ }),
  ).toHaveCount(0);
  let renders = 0,
    uploads = 0,
    saves = 0;
  let releaseRender!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseRender = resolve;
  });
  await page.route("**/shop-api/book-mockups", async (route) => {
    renders++;
    await gate;
    await route.continue();
  });
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/media")
      uploads++;
  });
  await page.route("**/shop-api/operations", async (route) => {
    const data = route.request().postDataJSON();
    if (data.op === "product" && data.data.create) {
      saves++;
      if (saves === 1) {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        return route.fulfill({
          status: 503,
          json: { error: "Response lost after saving the book." },
        });
      }
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.locator("input[name='price']").fill("6.50");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByLabel("Weight in grams", { exact: true }).fill("300");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(editor.locator(".book-review-heading")).toContainText(
    "158 pages",
  );
  await editor
    .getByRole("button", { name: "Add book", exact: true })
    .evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
  await expect.poll(() => renders).toBe(1);
  await expect(editor.getByLabel("ISBN", { exact: true })).toBeDisabled();
  await expect(
    editor.getByRole("button", { name: "Saving…", exact: true }),
  ).toBeDisabled();
  expect(saves).toBe(0);
  releaseRender();
  await expect(editor.getByRole("alert")).toContainText("Response lost", {
    timeout: 30_000,
  });
  await expect(images).toHaveCount(2);
  const main = await images.first().getAttribute("src");
  expect(main).toMatch(/^\/api\/media\/file\/.*store-photo.*\.jpg$/);
  expect(await images.nth(1).getAttribute("src")).toBe(flat);
  await editor.getByRole("button", { name: "Add book", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Book added to the catalog." }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveCount(0);
  expect({ renders, uploads, saves }).toEqual({
    renders: 1,
    uploads: 1,
    saves: 2,
  });

  const data = await (
    await page.request.get("/shop-api/staff", { headers: { Origin: origin } })
  ).json();
  const product = data.products.find((p: { sku: string }) => p.sku === sku);
  expect(product.pages).toBe(158);
  expect(product.images).toEqual([main, flat]);

  await page.goto(`/en/product/${product.slug.en}`);
  await expect(page.locator(".book-specs")).toContainText("Pages158");
  await expect(page.locator(".product-main-image img")).toHaveAttribute(
    "src",
    main!,
  );
  const photo = await (await page.request.get(main!)).body();
  expect((await sharp(photo).metadata()).width).toBe(2000);

  const saved = await page.request.post("/shop-api/operations", {
    headers: { Origin: origin },
    data: {
      op: "product",
      data: { product: { ...product, active: false, visible: [] } },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
});
