import { browserOrigin, testBrand } from "./shop-fixture";
import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import sharp from "sharp";
import { coverPdf } from "../fixtures/cover-pdfs";

const origin = browserOrigin;
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    }),
);
const shots = ".impeccable/review/pdf-covers";
await mkdir(shots, { recursive: true });
async function start(page: Page, regular = false, khmer = false) {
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
  await page
    .getByRole("button", {
      name: regular ? "Use regular editor" : "New book",
      exact: true,
    })
    .click();
  const editor = page.locator(".book-editor"),
    sku = `BETA-PDF-COVER-${crypto.randomUUID()}`;
  await editor
    .getByRole("radio", {
      name: khmer ? /^Khmer A Khmer book/ : /^English English books/,
    })
    .check();
  if (!regular)
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  const titles = editor.getByRole("textbox", { name: "Title", exact: true });
  await titles
    .first()
    .fill(khmer ? `សៀវភៅ ${sku.slice(-8)}` : `PDF cover ${sku.slice(-8)}`);
  if (khmer) await titles.nth(1).fill(`PDF cover ${sku.slice(-8)}`);
  if (!regular)
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
  return { editor, sku };
}
async function savedBook(page: Page, sku: string) {
  const data = await (
    await page.request.get("/shop-api/staff", { headers: { Origin: origin } })
  ).json();
  return data.products.find((p: any) => p.sku === sku);
}
async function archive(page: Page, product: any) {
  const r = await page.request.post("/shop-api/operations", {
    headers: { Origin: origin },
    data: {
      op: "product",
      data: { product: { ...product, active: false, visible: [] } },
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
}

test("a cover spread PDF supplies the front and printed spine for automatic mockup saving", async ({
  page,
  request,
}) => {
  const denied = await request.post("/shop-api/book-cover-pdf", {
    headers: { Origin: origin, "Content-Type": "application/pdf" },
    data: Buffer.from(await coverPdf()),
  });
  expect(denied.status()).toBe(401);
  const { editor, sku } = await start(page);
  const mediaTypes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/media")
      mediaTypes.push(
        req
          .postDataBuffer()
          ?.includes(Buffer.from("Content-Type: application/pdf"))
          ? "pdf"
          : "image",
      );
  });
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "synthetic-proof.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(
        await coverPdf({ guides: true, bytes: 20 * 1024 * 1024 }),
      ),
    });
  const pdf = editor.getByRole("region", { name: "PDF cover", exact: true });
  await expect(
    pdf.getByRole("img", { name: "PDF front cover preview", exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(pdf).toContainText("Print trim and bleed removed.");
  await expect(editor.locator(".book-cover-list img")).toHaveCount(1);
  const front = await editor
    .locator(".book-cover-list img")
    .first()
    .getAttribute("src");
  await pdf.locator("summary").click();
  await expect(
    pdf.getByRole("slider", { name: "Front cover selection", exact: true }),
  ).toBeVisible();
  await pdf.screenshot({ path: `${shots}/desktop-pdf-crop.png` });
  const mockup = editor.locator(".book-mockup-panel");
  const templates = testBrand.site.mockupTemplates;
  const spineStyle = templates.find((style) => style.spine);
  const style = spineStyle ?? templates[0];
  await mockup
    .getByRole("radio")
    .and(mockup.locator(`input[value="${style.id}"]`))
    .check();
  const spine = mockup.getByRole("combobox", { name: "Spine", exact: true });
  if (spineStyle) {
    await expect(spine).toContainText("Printed spine from the cover PDF");
  } else {
    await expect(spine).toHaveCount(0);
  }
  let photo: any;
  await page.route("**/shop-api/book-mockups", async (route) => {
    photo = route.request().postDataJSON();
    await route.continue();
  });
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Book draft saved." }),
  ).toBeVisible({ timeout: 30_000 });
  const book = await savedBook(page, sku);
  expect(book.images).toHaveLength(2);
  expect(book.images[0]).toContain("store-photo");
  expect(photo.cover).toBe(book.images[1]);
  if (spineStyle) {
    expect(photo.spine).toMatch(/^\/api\/media\/file\/.*spine.*\.png$/);
    expect(book.images).not.toContain(photo.spine);
  } else {
    expect(photo.spine).toBeUndefined();
  }
  expect(mediaTypes).not.toContain("pdf");
  expect(front).toMatch(/front.*\.jpg$/);
  await archive(page, book);
});

test("PDF page and keyboard crop edits apply on Save and survive a rejected crop upload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { editor, sku } = await start(page, true, true);
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "invalid.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("Not a PDF"),
    });
  await expect(editor.locator(".book-editor-error")).toContainText("PDF file");
  await expect(editor.getByLabel("ISBN", { exact: true })).toHaveValue(sku);
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "too-large.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    });
  await expect(editor.locator(".book-editor-error")).toContainText("20 MB");
  await expect(editor.getByLabel("ISBN", { exact: true })).toHaveValue(sku);
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "two-pages.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await coverPdf({ pages: 2 })),
    });
  let pdf = editor.getByRole("region", { name: "PDF cover", exact: true });
  await expect(pdf).toBeVisible({ timeout: 30_000 });
  await pdf.locator("summary").click();
  await pdf.getByRole("combobox", { name: "PDF page", exact: true }).click();
  await page.getByRole("option", { name: "Page 2", exact: true }).click();
  await expect(
    editor.getByLabel("Upload cover images", { exact: true }),
  ).toBeEnabled({ timeout: 30_000 });
  await expect(
    pdf.getByRole("img", { name: "PDF front cover preview", exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    pdf.getByRole("combobox", { name: "PDF page", exact: true }),
  ).toContainText("Page 2");
  await expect(
    pdf.getByRole("combobox", { name: "PDF page", exact: true }),
  ).toBeFocused();
  await pdf.getByRole("button", { name: "Front on left", exact: true }).click();
  const mockup = editor.locator(".book-mockup-panel");
  const paperback = testBrand.site.mockupTemplates.find(({ binding, thickness }) =>
    binding === "paperback" && thickness === "thick"
  )!;
  await mockup
    .getByRole("radio")
    .and(mockup.locator(`input[value="${paperback.id}"]`))
    .check();
  const photos: any[] = [];
  await page.route("**/shop-api/book-mockups", async (route) => {
    photos.push(route.request().postDataJSON());
    await route.continue();
  });
  await mockup.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    mockup.getByRole("img", { name: /Store photo preview/ }),
  ).toBeVisible({ timeout: 30_000 });
  const selection = pdf.getByRole("slider", {
    name: "Front cover selection",
    exact: true,
  });
  await selection.focus();
  const before = await selection.getAttribute("aria-valuetext");
  await page.keyboard.press("ArrowRight");
  await expect(selection).not.toHaveAttribute("aria-valuetext", before!);
  await pdf.screenshot({ path: `${shots}/phone-pdf-crop.png` });
  let uploads = 0,
    saves = 0;
  await page.route("**/api/media?*", async (route) => {
    uploads++;
    if (uploads === 1)
      return route.fulfill({
        status: 503,
        json: { error: "Crop upload unavailable. Retry Save." },
      });
    await route.continue();
  });
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/shop-api/operations"
    )
      saves++;
  });
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(editor.locator(".book-editor-error")).toContainText(
    "Crop upload unavailable",
  );
  expect(saves).toBe(0);
  expect(photos).toHaveLength(1);
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Book draft saved." }),
  ).toBeVisible({ timeout: 30_000 });
  const book = await savedBook(page, sku);
  expect(book.images).toHaveLength(2);
  expect(photos).toHaveLength(2);
  expect(photos[1].cover).toBe(book.images[1]);
  expect(photos[1].cover).not.toBe(photos[0].cover);
  const pixel = await sharp(
    await (await page.request.get(book.images[1])).body(),
  )
    .resize(1, 1)
    .removeAlpha()
    .raw()
    .toBuffer();
  expect(pixel[2]).toBeGreaterThan(pixel[1]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await archive(page, book);
});
