import { browserOrigin, testBrand } from "./shop-fixture";
import { coverPdf } from "../fixtures/cover-pdfs";
import sharp from "sharp";
import { test, expect, type Page } from "@playwright/test";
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
const shots = ".impeccable/review/book-authoring";
await mkdir(shots, { recursive: true });
async function capture(
  page: Page,
  options: { path: string; fullPage: boolean },
) {
  await page.evaluate(async () => {
    document.documentElement.style.scrollBehavior = "auto";
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
        return scrollY;
      }),
    )
    .toBe(0);
  await page.screenshot({ ...options, animations: "disabled" });
}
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
function panel(page: Page, n: number) {
  return page.locator(".book-editor-section").nth(n);
}
async function archive(page: Page, id: string) {
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: browserOrigin },
    })
  ).json();
  const product = data.products.find((p: any) => p.id === id);
  const saved = await page.request.post("/shop-api/operations", {
    headers: { Origin: browserOrigin },
    data: {
      op: "product",
      data: { product: { ...product, active: false, visible: [] } },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
}
for (const language of ["English", "Khmer"] as const)
  test(`${language} book generates and retains an internal code when adding and editing`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({
      width: language === "English" ? 1440 : 390,
      height: 1000,
    });
    await login(page);
    await page.getByRole("button", { name: "New book", exact: true }).click();
    const editor = page.locator(".book-editor");
    await editor
      .getByRole("radio", {
        name:
          language === "English"
            ? /^English English books/
            : /^Khmer A Khmer book/,
      })
      .check();
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
    const input = editor.getByRole("textbox", {
      name: "ISBN",
      exact: true,
    });
    const generate = editor.getByRole("button", {
      name: "Generate internal shop code",
      exact: true,
    });
    await expect(input).toHaveValue("");
    await expect(generate).toBeEnabled();
    await input.fill("9781234567897");
    await expect(generate).toBeDisabled();
    await input.clear();
    await context.setOffline(true);
    await generate.focus();
    await page.keyboard.press("Space");
    await expect(input).toBeFocused();
    const first = await input.inputValue();
    expect(first).toMatch(new RegExp(`^${testBrand.site.skuPrefix}-[A-F0-9]{20}$`));
    await expect(generate).toBeDisabled();
    const inputBox = await input.boundingBox();
    const buttonBox = await generate.boundingBox();
    expect(
      Math.abs(
        inputBox!.y + inputBox!.height - buttonBox!.y - buttonBox!.height,
      ),
    ).toBeLessThan(1);
    await editor.locator(".book-code-field").screenshot({
      path: `${shots}/${language.toLowerCase()}-internal-code.png`,
    });
    await context.setOffline(false);
    const title = `Beta internal code ${crypto.randomUUID()}`;
    const titles = panel(page, 1).getByRole("textbox", {
      name: "Title",
      exact: true,
    });
    await titles
      .first()
      .fill(language === "Khmer" ? `សៀវភៅសាកល្បង ${title.slice(-8)}` : title);
    if (language === "Khmer") await titles.nth(1).fill(title);
    await editor
      .getByRole("button", { name: "Use regular editor", exact: true })
      .click();
    await expect(input).toHaveValue(first);
    expect(
      await editor
        .locator("form")
        .evaluate((form) => new FormData(form as HTMLFormElement).get("sku")),
    ).toBe(first);
    await editor
      .getByLabel("Categories, separated by commas", { exact: true })
      .fill("Beta fixtures");
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(editor).toHaveCount(0, { timeout: 30_000 });
    const headers = { Origin: browserOrigin };
    const data = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    const book = data.products.find((p: any) => p.sku === first);
    expect(book.title.en).toBe(title);
    await page.getByRole("searchbox", { name: "Search catalog" }).fill(first);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(input).toHaveValue(first);
    await expect(generate).toBeDisabled();
    await input.clear();
    await generate.focus();
    await page.keyboard.press("Enter");
    const replacement = await input.inputValue();
    expect(replacement).toMatch(new RegExp(`^${testBrand.site.skuPrefix}-[A-F0-9]{20}$`));
    expect(replacement).not.toBe(first);
    await expect(input).toBeFocused();
    await editor
      .getByRole("button", { name: "Use guided entry", exact: true })
      .click();
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(input).toHaveValue(replacement);
    await expect(generate).toBeDisabled();
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(editor).toHaveCount(0, { timeout: 30_000 });
    const updated = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    expect(updated.products.find((p: any) => p.id === book.id).sku).toBe(
      replacement,
    );
    expect(updated.products.some((p: any) => p.sku === first)).toBe(false);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await archive(page, book.id);
  });
test("guided English book preserves fields across modes, uploads media and replays a lost create response once", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const error = editor.getByRole("alert");
    await expect(error).toContainText("Choose the language");
    await expect(error).toBeFocused();
    expect(
      await error.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const header = document
          .querySelector(".workspace-head")!
          .getBoundingClientRect();
        const actions = document
          .querySelector(".book-editor-actions")!
          .getBoundingClientRect();
        return rect.top >= header.bottom && rect.bottom <= actions.top;
      }),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await expect(
    editor.getByRole("checkbox", { name: "Khmer shop", exact: true }),
  ).toBeDisabled();
  await capture(page, {
    fullPage: true,
    path: `${shots}/desktop-language.png`,
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor
    .getByRole("button", { name: "Generate internal shop code", exact: true })
    .click();
  const sku = await editor.getByLabel("ISBN", { exact: true }).inputValue();
  expect(sku).toMatch(new RegExp(`^${testBrand.site.skuPrefix}-[A-F0-9]{20}$`));
  const en = panel(page, 1)
    .locator("fieldset")
    .filter({
      has: page.locator("legend").getByText("English", { exact: true }),
    });
  const km = panel(page, 1)
    .locator("fieldset")
    .filter({
      has: page.locator("legend").getByText("ខ្មែរ", { exact: true }),
    });
  await en
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("A guided book " + sku.slice(-8));
  // An English book needs no Khmer title, and the editor does not offer one.
  await expect(km).toHaveCount(0);
  await expect(
    panel(page, 1).getByText("Add Khmer listing details"),
  ).toHaveCount(0);
  await expect(panel(page, 1)).toContainText("need no Khmer title");
  await editor
    .getByLabel("Categories, separated by commas", { exact: true })
    .fill("Beta fixtures, Guided books");
  await capture(page, {
    fullPage: true,
    path: `${shots}/desktop-details.png`,
  });
  await editor
    .getByRole("button", { name: "Use regular editor", exact: true })
    .click();
  await expect(km).toHaveCount(0);
  const price = panel(page, 3).locator("input[name='price']");
  await price.fill("8.25");
  await capture(page, {
    fullPage: true,
    path: `${shots}/regular-desktop.png`,
  });
  await editor
    .getByRole("button", { name: "Use guided entry", exact: true })
    .click();
  await expect(editor.getByLabel("ISBN", { exact: true })).toHaveValue(sku);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: `${sku}.png`,
      mimeType: "image/png",
      buffer: await sharp({
        create: {
          width: 800,
          height: 1200,
          channels: 3,
          background: "#1d4e9a",
        },
      })
        .png()
        .toBuffer(),
    });
  await expect(editor.locator(".book-cover-list img")).toHaveCount(1);
  await editor
    .getByRole("button", { name: "Add a sample or other file", exact: true })
    .click();
  await editor
    .getByRole("combobox", { name: "File language 1", exact: true })
    .click();
  await page
    .getByRole("listbox", { name: "File language" })
    .getByRole("option", { name: "English", exact: true })
    .click();
  await editor
    .getByRole("combobox", { name: "File purpose 1", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Sample / excerpt", exact: true })
    .click();
  await editor
    .getByLabel("Upload PDF for file 1", { exact: true })
    .setInputFiles({
      name: `${sku}.pdf`,
      mimeType: "application/pdf",
      buffer: Buffer.from(await coverPdf({ frontOnly: true })),
    });
  await expect(
    editor.getByRole("link", { name: "Open file 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(price).toHaveValue("8.25");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByLabel("Opening quantity", { exact: true }).fill("7");
  await editor
    .getByLabel("Opening stock reference", { exact: true })
    .fill("Beta guided opening count");
  await editor.getByLabel("Weight in grams", { exact: true }).fill("500");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(editor.locator(".book-review-totals")).toContainText("$8.25");
  await editor
    .getByRole("button", { name: "Use regular editor", exact: true })
    .click();
  await price.fill("9.00");
  await editor
    .getByRole("button", { name: "Use guided entry", exact: true })
    .click();
  await expect(editor.locator(".book-review-totals")).toContainText("$9.00");
  await capture(page, {
    fullPage: true,
    path: `${shots}/desktop-review.png`,
  });
  let dropped = false;
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/shop-api/operations", async (route) => {
    const payload = route.request().postDataJSON();
    if (!dropped && payload.op === "product" && payload.data.create) {
      dropped = true;
      await saveGate;
      const upstream = await route.fetch();
      expect(upstream.ok()).toBe(true);
      await route.fulfill({
        status: 503,
        json: {
          error: "Response interrupted after save. Retry the same book.",
        },
      });
    } else await route.continue();
  });
  await editor.getByRole("button", { name: "Add book", exact: true }).click();
  await expect(en.getByLabel("Title", { exact: true })).toBeDisabled();
  await expect(price).toBeDisabled();
  await expect(
    editor.locator('button[aria-label="Generate internal shop code"]'),
  ).toBeDisabled();
  await capture(page, {
    path: `${shots}/desktop-pending-save.png`,
    fullPage: true,
  });
  releaseSave();
  await expect(editor.getByRole("alert")).toContainText("Response interrupted");
  await expect(editor.getByLabel("ISBN", { exact: true })).toHaveValue(sku);
  await editor.getByRole("button", { name: "Add book", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Book added to the catalog." }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveCount(0);
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: browserOrigin },
    })
  ).json();
  const product = data.products.find((p: any) => p.sku === sku);
  expect(product).toBeTruthy();
  expect(product.bookLanguage).toBe("en");
  expect(product.title).toEqual({ en: "A guided book " + sku.slice(-8) });
  expect(product.price).toBe(900);
  expect(product.visible).toEqual(["en"]);
  expect(product.categories).toEqual(["Beta fixtures", "Guided books"]);
  expect(data.stock.find((s: any) => s.product_id === product.id).on_hand).toBe(
    7,
  );
  expect(product.images[0]).toMatch(/^\/api\/media\/file\//);
  expect(product.resources[0].url).toMatch(/^\/api\/media\/file\//);
  expect(
    (
      await request.get(
        `/km/product/${encodeURIComponent(product.slug.km || product.slug.en)}`,
      )
    ).status(),
  ).toBe(404);
  await page.goto(`/en/product/${encodeURIComponent(product.slug.en)}`);
  await expect(
    page.getByRole("link", {
      name: "Read sample PDF — English · PDF",
      exact: true,
    }),
  ).toBeVisible();
  await archive(page, product.id);
});
test("Khmer books require both titles in either editor and save one unpublished draft", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^Khmer A Khmer book/ }).check();
  await expect(
    editor.getByRole("checkbox", { name: "English shop", exact: true }),
  ).toBeChecked();
  await expect(
    editor.getByRole("checkbox", { name: "Khmer shop", exact: true }),
  ).toBeChecked();
  await capture(page, {
    fullPage: true,
    path: `${shots}/mobile-language.png`,
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const sku = "BETA-DRAFT-" + crypto.randomUUID();
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  await panel(page, 1)
    .locator("fieldset")
    .filter({ has: page.locator("legend").getByText("ខ្មែរ", { exact: true }) })
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("សៀវភៅ សេចក្តីសង្ឃឹម " + sku.slice(-8));
  const englishTitle = panel(page, 1)
    .locator("fieldset")
    .filter({
      has: page.locator("legend").getByText("English", { exact: true }),
    })
    .getByRole("textbox", { name: "Title", exact: true });
  await expect(englishTitle).toBeVisible();
  await expect(englishTitle).toHaveAttribute("required", "");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("English translation");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("English translation");
  await capture(page, {
    fullPage: true,
    path: `${shots}/khmer-required-mobile.png`,
  });
  await englishTitle.fill("A book of hope " + sku.slice(-8));
  await capture(page, {
    fullPage: true,
    path: `${shots}/mobile-details.png`,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await editor
    .getByRole("button", { name: "Use regular editor", exact: true })
    .click();
  await englishTitle.fill("  ");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("English translation");
  await capture(page, {
    fullPage: true,
    path: `${shots}/khmer-required-regular.png`,
  });
  // One price covers both shops; there is no separate Khmer or English price.
  await expect(editor.locator("input[name^='price']")).toHaveCount(1);
  await editor.getByLabel("Price (USD)", { exact: true }).fill("3.75");
  await englishTitle.fill("A book of hope " + sku.slice(-8));
  await editor
    .getByRole("button", { name: "Use guided entry", exact: true })
    .click();
  await expect(englishTitle).toHaveValue("A book of hope " + sku.slice(-8));
  await capture(page, {
    fullPage: true,
    path: `${shots}/khmer-required-desktop.png`,
  });
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Book draft saved." }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveCount(0);
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: browserOrigin },
    })
  ).json();
  const product = data.products.find((p: any) => p.sku === sku);
  expect(product.active).toBe(false);
  expect(product.title.en).toBe("A book of hope " + sku.slice(-8));
  expect(product.title.km).toBe("សៀវភៅ សេចក្តីសង្ឃឹម " + sku.slice(-8));
  expect(product.visible).toEqual(["en", "km"]);
  expect(product.price).toBe(375);
  expect(product.localePolicies.en.price).toBe(375);
  expect(product.localePolicies.km.price).toBe(375);
  const publicData = await (await request.get("/shop-api/catalog")).json();
  expect(publicData.products.some((p: any) => p.id === product.id)).toBe(false);
  expect(
    (
      await request.get(`/km/product/${encodeURIComponent(product.slug.km)}`)
    ).status(),
  ).toBe(404);
});
test("regular entry retains details after a rejected save and prevents accidental free publication", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Use regular editor", exact: true })
    .click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: browserOrigin },
    })
  ).json();
  const existing = data.products.find((p: any) => p.active && p.sku);
  await editor.getByLabel("ISBN", { exact: true }).fill(existing.sku);
  const en = panel(page, 1)
    .locator("fieldset")
    .filter({
      has: page.locator("legend").getByText("English", { exact: true }),
    });
  await en
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Retained details " + crypto.randomUUID());
  await editor.getByRole("button", { name: "Add book", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "Confirm the free price",
  );
  await panel(page, 3).locator("input[name='price']").fill("4.00");
  await editor.getByRole("button", { name: "Add book", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("SKU is already used");
  await expect(en.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    /Retained details/,
  );
  await expect(editor.getByLabel("ISBN", { exact: true })).toHaveValue(
    existing.sku,
  );
  await editor
    .getByLabel("Upload cover images", { exact: true })
    .setInputFiles({
      name: "wrong.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
  // The cover drop zone explains the wrong file type next to the field.
  await expect(
    editor.getByRole("alert").filter({ hasText: "Choose a JPG" }),
  ).toBeVisible();
  await expect(en.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    /Retained details/,
  );
});
test("guided steps align in a desktop rail and a compact strip when the editor is narrow", async ({
  page,
}) => {
  for (const width of [1440, 1024, 900, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width === 1440) {
      await login(page);
      await page.getByRole("button", { name: "New book", exact: true }).click();
    }
    const steps = page.locator(".book-steps .ui-button");
    await expect(steps).toHaveCount(6);
    const boxes = await steps.evaluateAll((buttons) =>
      buttons.map((b) => {
        const circle = b.querySelector("span")!.getBoundingClientRect();
        return {
          circle: Math.round(circle.left),
          row: Math.round(circle.top),
          text: getComputedStyle(b).textAlign,
          justify: getComputedStyle(b).justifyContent,
        };
      }),
    );
    const line = boxes.map((b) => (width === 1440 ? b.circle : b.row));
    expect(new Set(line).size, `${width}px`).toBe(1);
    for (const b of boxes) {
      expect(b.text).toBe("left");
      // Newer Chromium serializes the same alignment as flow-start.
      const justify = b.justify === "flow-start" ? "flex-start" : b.justify;
      expect(justify).toBe("flex-start");
    }
    await page
      .locator(".book-steps")
      .screenshot({ path: `${shots}/steps-${width}.png` });
  }
});
test("a Khmer book listed only in English has one editable price and matching POS fallback", async ({
  page,
}) => {
  await login(page);
  const sku = "BETA-KH-EN-" + crypto.randomUUID();
  await page.getByRole("searchbox", { name: "Search catalog" }).fill(sku);
  await page.getByRole("button", { name: "New book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^Khmer A Khmer book/ }).check();
  await editor
    .getByRole("checkbox", { name: "Khmer shop", exact: true })
    .uncheck();
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByLabel("ISBN", { exact: true }).fill(sku);
  await panel(page, 1)
    .locator("fieldset")
    .filter({ has: page.locator("legend").getByText("ខ្មែរ", { exact: true }) })
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("សៀវភៅ " + sku.slice(-8));
  await panel(page, 1)
    .locator("fieldset")
    .filter({
      has: page.locator("legend").getByText("English", { exact: true }),
    })
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Book " + sku.slice(-8));
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  const price = panel(page, 3).locator("input[name='price']");
  await expect(price).toBeEditable();
  await price.fill("4.25");
  await expect(
    editor.getByRole("checkbox", {
      name: "Use this price at POS",
      exact: true,
    }),
  ).toBeChecked();
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(editor).toHaveCount(0, { timeout: 15_000 });
  const data = await (
    await page.request.get("/shop-api/staff", {
      headers: { Origin: browserOrigin },
    })
  ).json();
  const book = data.products.find((p: any) => p.sku === sku);
  expect(book.price).toBe(425);
  expect(book.visible).toEqual(["en"]);
  expect(book.bookLanguage).toBe("km");
});
test("guided review preserves an imported book's unconfirmed language", async ({
  page,
}) => {
  await login(page);
  // Every imported beta book now has a confirmed language, so this fixture is
  // created like any book and then saved without one, as an unclassified import is.
  const headers = { Origin: browserOrigin };
  const id = crypto.randomUUID(),
    book = {
      id,
      sku: "BETA-UNCONFIRMED-" + id,
      bookLanguage: "km",
      title: { en: "Unconfirmed language", km: "សៀវភៅសាកល្បង" },
      slug: { en: "unconfirmed-" + id, km: "unconfirmed-" + id },
      description: { en: "", km: "" },
      author: "",
      categories: ["Beta fixtures"],
      images: [],
      visible: ["en", "km"],
      active: true,
      price: 500,
      posPrice: null,
      choices: [],
      posChoices: [],
      taxBps: 1000,
      posTaxBps: 0,
      weightGrams: 0,
      managed: false,
      backorder: false,
      components: [],
      barcodes: [],
      version: 1,
    };
  const created = await page.request.post("/shop-api/operations", {
    headers,
    data: { op: "product", data: { product: book, create: true } },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const saved = (
    await (await page.request.get("/shop-api/staff", { headers })).json()
  ).products.find((p: any) => p.id === id);
  const unclassified = await page.request.post("/shop-api/operations", {
    headers,
    data: {
      op: "product",
      data: { product: { ...saved, bookLanguage: undefined } },
    },
  });
  expect(unclassified.ok(), await unclassified.text()).toBe(true);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByLabel("Search catalog", { exact: true }).fill(book.sku);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor
    .getByRole("button", { name: "Use guided entry", exact: true })
    .click();
  for (let i = 0; i < 5; i++)
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(editor.locator(".book-review-heading")).toContainText(
    "Language not confirmed",
  );
  await capture(page, {
    path: `${shots}/desktop-legacy-review.png`,
    fullPage: true,
  });
  await editor
    .getByRole("button", { name: "Back to catalog", exact: true })
    .click();
  await archive(page, id);
});
