import { testBrand } from "./shop-fixture";
import { coverPdf } from "../fixtures/cover-pdfs";
import { test, expect, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { dropFiles, dropOutside } from "./drop-files";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const shots = ".impeccable/review/uploads";
await mkdir(shots, { recursive: true });
const png = await readFile(`public${testBrand.logo}`);
const icon = await readFile("public/brand/icon-192.png");
const pdf = Buffer.from(await coverPdf({ frontOnly: true }));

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
}
async function newBook(page: Page) {
  if (await page.getByRole("button", { name: "Menu", exact: true }).isVisible())
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Catalog", exact: true }).click();
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const sku = "BETA-UPLOAD-" + crypto.randomUUID();
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  await editor
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Upload " + sku.slice(-6));
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  return { editor, sku };
}

test("book covers and PDFs can be dropped, wrong files are explained, and a missed drop keeps the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  const { editor, sku } = await newBook(page);
  const covers = editor.locator(".ui-dropzone").filter({
    has: page.getByLabel("Upload cover images", { exact: true }),
  });
  await expect(covers).toContainText(
    "Drag cover images or a PDF here, or choose files",
  );
  await expect(covers).toContainText("Choose files");
  await covers.screenshot({ path: `${shots}/covers-empty.png` });

  // A file that is not an image is refused with a reason; nothing uploads.
  await dropFiles(covers.locator(".ui-dropzone-body"), [
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
  ]);
  await expect(covers.getByRole("alert")).toContainText(
    "Choose a JPG, PNG, WebP, AVIF or GIF image, or a cover PDF. “notes.txt” is a different kind of file",
  );
  await expect(editor.locator(".book-cover-list img")).toHaveCount(0);

  // Two images dropped together both upload, in order.
  await dropFiles(covers.locator(".ui-dropzone-body"), [
    { name: `${sku}-front.png`, mimeType: "image/png", buffer: png },
    { name: `${sku}-back.png`, mimeType: "image/png", buffer: icon },
  ]);
  await expect(editor.locator(".book-cover-list img")).toHaveCount(2);
  await expect(covers.getByRole("alert")).toHaveCount(0);

  // A file dropped beside the zone must not open in the tab and lose the book.
  expect(
    await dropOutside(page, {
      name: "stray.png",
      mimeType: "image/png",
      buffer: png,
    }),
  ).toEqual({ dragover: true, drop: true });
  await expect(editor.getByLabel("ISBN")).toHaveValue(sku);

  // A PDF dropped on a file entry uploads and becomes that entry's link.
  await editor
    .getByRole("button", { name: "Add eBook (PDF)", exact: true })
    .click();
  const pdfZone = editor.locator(".ui-dropzone").filter({
    has: page.getByLabel("Upload PDF for file 1", { exact: true }),
  });
  await expect(pdfZone).toContainText("Drag the PDF here, or choose it");
  await dropFiles(pdfZone.locator(".ui-dropzone-body"), [
    { name: `${sku}.pdf`, mimeType: "application/pdf", buffer: pdf },
  ]);
  await expect(
    editor.getByRole("link", { name: "Open file 1", exact: true }),
  ).toBeVisible();
  await expect(editor.getByLabel("File URL 1", { exact: true })).toHaveValue(
    /^\/api\/media\/file\/.+\.pdf$/,
  );
  await editor
    .locator(".book-editor-section")
    .nth(2)
    .screenshot({
      path: `${shots}/covers-and-files.png`,
    });

  // Clicking the zone opens the browser's own picker.
  const chooser = page.waitForEvent("filechooser");
  await covers.locator(".ui-dropzone-body").click();
  expect((await chooser).isMultiple()).toBe(true);
  await editor
    .getByRole("button", { name: "Back to catalog", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and return", exact: true })
    .click();
});

test("the cover drop zone is keyboard reachable and fits a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const { editor } = await newBook(page);
  const input = editor.getByLabel("Upload cover images", { exact: true });
  await input.focus();
  await expect(input).toBeFocused();
  const zone = editor.locator(".ui-dropzone").filter({
    has: page.getByLabel("Upload cover images", { exact: true }),
  });
  expect(
    await zone.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await zone.screenshot({ path: `${shots}/covers-phone.png` });
  await editor
    .getByRole("button", { name: "Back to catalog", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and return", exact: true })
    .click();
});

test("the receipt logo can be dropped and replaced", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  if (await page.getByRole("button", { name: "Menu", exact: true }).isVisible())
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Store & receipts", exact: true })
    .click();
  const zone = page.locator(".ui-dropzone").filter({
    has: page.getByLabel("Receipt logo", { exact: true }),
  });
  await dropFiles(zone.locator(".ui-dropzone-body"), [
    {
      name: "logo.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from("<svg />"),
    },
  ]);
  await expect(zone.getByRole("alert")).toContainText(
    "Choose a PNG, JPEG or WebP image",
  );
  await dropFiles(zone.locator(".ui-dropzone-body"), [
    { name: "logo.png", mimeType: "image/png", buffer: png },
  ]);
  await expect(
    page.getByAltText("Selected receipt logo", { exact: true }),
  ).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect(zone).toContainText("Drag a new logo here to replace it");
  await zone.screenshot({ path: `${shots}/receipt-logo.png` });
  // The logo is only a draft until the settings are saved; leave it unsaved.
});

test("staff add an eBook, an audiobook and a sample by name, and eBook-only books ask for the PDF", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  if (await page.getByRole("button", { name: "Menu", exact: true }).isVisible())
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Catalog", exact: true }).click();
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor
    .getByLabel("eBook only — free download", { exact: true })
    .check();
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const sku = "BETA-FILES-" + crypto.randomUUID();
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  await editor
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Files " + sku.slice(-6));
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  const files = editor.locator(".book-files-editor");
  await expect(
    files.getByRole("heading", { name: "eBook & audiobook", exact: true }),
  ).toBeVisible();
  const required = files.getByRole("note");
  await expect(required).toContainText("needs the full-book PDF");

  // The eBook: a typed entry that leads with the upload, marked Full book.
  await files
    .getByRole("button", { name: "Add eBook (PDF)", exact: true })
    .click();
  const ebook = files.locator(".book-file-row").nth(0);
  await expect(ebook.locator("legend")).toHaveText("File 1: eBook (PDF)");
  await expect(
    ebook.getByRole("combobox", { name: "File purpose 1", exact: true }),
  ).toContainText("Full book");
  await dropFiles(ebook.locator(".ui-dropzone-body"), [
    { name: `${sku}.pdf`, mimeType: "application/pdf", buffer: pdf },
  ]);
  await expect(ebook.getByLabel("File URL 1", { exact: true })).toHaveValue(
    /^\/api\/media\/file\/.+\.pdf$/,
  );
  await expect(ebook.locator(".ui-dropzone")).toContainText(
    "Drag a new PDF here to replace it",
  );
  await expect(required).toHaveCount(0);

  // The audiobook: a link field, no upload.
  await files
    .getByRole("button", { name: "Add audiobook (link)", exact: true })
    .click();
  const audio = files.locator(".book-file-row").nth(1);
  await expect(audio.locator("legend")).toHaveText("File 2: Audiobook");
  await expect(audio.locator(".ui-dropzone")).toHaveCount(0);
  await audio
    .getByLabel("File URL 2", { exact: true })
    .fill("https://example.com/audiobook");
  await expect(audio).toContainText("Customers see: Audio");
  await expect(audio).toContainText("Full book");

  // A sample starts as a sample PDF and can become an audio sample.
  await files
    .getByRole("button", { name: "Add a sample or other file", exact: true })
    .click();
  const sample = files.locator(".book-file-row").nth(2);
  await expect(sample.locator("legend")).toHaveText("File 3: Sample (PDF)");
  await sample
    .getByRole("combobox", { name: "File type 3", exact: true })
    .click();
  await page.getByRole("option", { name: "Audio link", exact: true }).click();
  await expect(sample.locator("legend")).toHaveText("File 3: Audio sample");
  await expect(sample.getByText("Audiobook link")).toBeVisible();
  await files.screenshot({ path: `${shots}/ebook-audiobook.png` });
  const add = files.locator(".book-files-add");
  await add.scrollIntoViewIfNeeded();
  await add.screenshot({ path: `${shots}/add-choices.png` });
  await ebook.screenshot({ path: `${shots}/ebook-entry.png` });

  await editor
    .getByRole("button", { name: "Back to catalog", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and return", exact: true })
    .click();
});
