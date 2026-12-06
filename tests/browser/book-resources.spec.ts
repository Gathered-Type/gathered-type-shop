import { browserOrigin } from "./shop-fixture";
import { uploadTestCover, uploadTestPdf } from "./synthetic-media";
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { rememberDownloadSignup } from "./download-access";
import { readFile, mkdir, writeFile } from "node:fs/promises";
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
const base = new URL(browserOrigin)
  .origin;
const headers = { Origin: base };
const shots = ".impeccable/review/book-resources";
const capturePositions: Record<string, unknown> = {};
await mkdir(shots, { recursive: true });
async function login(r: APIRequestContext) {
  expect(
    (
      await r.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function capture(page: Page, name: string, width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
  await page.evaluate(async () => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((i) => i.decode().catch(() => {})),
    );
    document.documentElement.style.scrollBehavior = "auto";
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.scrollTo(0, 0);
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.scrollTo(0, 0);
        return window.scrollY;
      }),
    )
    .toBe(0);
  if (name === "regular-files-desktop") {
    await expect(
      page.getByRole("button", { name: "Back to catalog", exact: true }),
    ).toBeInViewport();
    await expect(page.locator(".book-editor-section").first()).toBeInViewport();
  }
  const beforeViewport = await page.evaluate(() => scrollY);
  await page.screenshot({
    path: `${shots}/${name}-viewport.png`,
    animations: "disabled",
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  const beforeFull = await page.evaluate(() => scrollY);
  await page.screenshot({
    path: `${shots}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  capturePositions[name] = {
    width,
    beforeViewport,
    beforeFull,
    afterFull: await page.evaluate(() => scrollY),
  };
  await writeFile(
    `${shots}/capture-positions.json`,
    JSON.stringify(capturePositions, null, 2),
  );
}
async function select(page: Page, name: string, option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function fileControlsViewport(page: Page, name: string) {
  await page
    .locator(".book-files-editor")
    .evaluate((n) => n.scrollIntoView({ block: "start" }));
  await page.evaluate(() => {
    window.scrollBy(0, -200);
  });
  await page.screenshot({
    path: `${shots}/${name}-scrolled-viewport.png`,
    animations: "disabled",
  });
}
function englishSamplePdf() {
  const stream =
    "BT /F1 16 Tf 30 100 Td (Beta English sample - UI fixture only) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let text = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(text.length);
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text);
}

test("file metadata survives regular/guided editing, rejects duplicates and distinguishes languages, sample and audio", async ({
  page,
}) => {
  await login(page.request);
  const pdf = await uploadTestPdf(page.request, base);
  await rememberDownloadSignup(page);
  const id = crypto.randomUUID(),
    sku = "BETA-FILES-" + id;
  const uploaded = await page.request.post("/api/media", {
    headers,
    multipart: {
      _payload: JSON.stringify({ alt: "Beta English sample fixture" }),
      file: {
        name: sku + ".pdf",
        mimeType: "application/pdf",
        buffer: englishSamplePdf(),
      },
    },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const englishUrl = new URL((await uploaded.json()).doc.url, base).pathname;
  const p = product({
    id,
    sku,
    barcodes: [],
    bookLanguage: "km",
    managed: false,
    title: { en: "Reading files beta fixture", km: "សៀវភៅសាកល្បង" },
    slug: { en: "files-" + id, km: "files-" + id },
    images: [await uploadTestCover(page.request, base)],
    categories: ["Reading", "Questions"],
    resources: [
      {
        id: "khmer",
        url: pdf,
        format: "pdf",
        language: "km",
        kind: "full",
        shops: ["en", "km"],
      },
      {
        id: "english",
        url: englishUrl,
        format: "pdf",
        language: "en",
        kind: "sample",
        shops: ["en", "km"],
      },
      {
        id: "audio",
        url: "https://example.test/listen?type=audio",
        format: "audio",
        language: "km",
        kind: "full",
        shops: ["en", "km"],
      },
    ],
  });
  expect(
    (
      await page.request.post("/shop-api/operations", {
        headers,
        data: { op: "product", data: { product: p } },
      })
    ).ok(),
  ).toBe(true);
  try {
    await page.goto("/en/product/" + p.slug.en);
    await expect(page.locator(".book-resources li")).toHaveCount(3);
    await expect(
      page.getByRole("link", {
        name: "Download PDF — Khmer · PDF",
        exact: true,
      }),
    ).toHaveAttribute("href", pdf);
    await expect(
      page.getByRole("link", {
        name: "Read sample PDF — English · PDF",
        exact: true,
      }),
    ).toHaveAttribute("href", englishUrl);
    await expect(
      page.getByRole("link", { name: "Listen — Khmer · Audio", exact: true }),
    ).toHaveAttribute("href", /type=audio/);
    await capture(page, "multiple-files-en-desktop");
    await capture(page, "multiple-files-en-mobile", 390);
    await page.goto("/km/product/" + p.slug.km);
    await expect(page.locator(".book-resources li")).toHaveCount(3);
    await capture(page, "multiple-files-km-mobile", 390);

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff");
    await page.getByRole("button", { name: "Catalog", exact: true }).click();
    await page.getByLabel("Search catalog").fill(sku);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = page.locator(".book-editor");
    await expect(editor.locator(".book-file-row")).toHaveCount(3);
    await editor.locator(".book-file-row").nth(1).locator("summary").click();
    await editor
      .getByLabel("English file label 2", { exact: true })
      .fill("English sample edition");
    await editor
      .getByLabel("Khmer file label 2", { exact: true })
      .fill("អានសាកល្បងជាភាសាអង់គ្លេស");
    await capture(page, "regular-files-desktop");
    await fileControlsViewport(page, "regular-files-desktop");
    await editor
      .locator(".book-files-editor")
      .screenshot({ path: `${shots}/regular-files-desktop-region.png` });
    await capture(page, "regular-files-mobile", 390);
    await fileControlsViewport(page, "regular-files-mobile");
    await editor
      .locator(".book-files-editor")
      .screenshot({ path: `${shots}/regular-files-mobile-region.png` });
    await editor
      .getByRole("button", { name: "Use guided entry", exact: true })
      .click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(
      editor.getByRole("heading", { name: "Covers & files", exact: true }),
    ).toBeVisible();
    await expect(
      editor.getByLabel("English file label 2", { exact: true }),
    ).toHaveValue("English sample edition");
    await capture(page, "wizard-files-mobile", 390);
    await fileControlsViewport(page, "wizard-files-mobile");
    await capture(page, "wizard-files-desktop");
    await fileControlsViewport(page, "wizard-files-desktop");
    await editor
      .getByRole("button", { name: "Add eBook (PDF)", exact: true })
      .click();
    await editor.getByLabel("File URL 4", { exact: true }).fill(pdf);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(editor.getByRole("alert")).toContainText("already listed");
    await editor
      .getByRole("button", { name: "Remove file 4", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Remove file 3", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Use regular editor", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Save catalog changes", exact: true })
      .click();
    await expect(editor).toHaveCount(0);
    const saved = (
      await (await page.request.get("/shop-api/staff", { headers })).json()
    ).products.find((b: any) => b.id === id);
    expect(saved.resources).toHaveLength(2);
    expect(saved.resources[1]).toMatchObject({
      language: "en",
      kind: "sample",
      label: { en: "English sample edition" },
    });
    expect(saved.bookLanguage).toBe("km");
    expect(saved.visible).toEqual(["en", "km"]);
    await page.goto("/en/product/" + p.slug.en);
    await expect(page.locator(".book-resources li")).toHaveCount(2);
    await expect(page.locator(".book-resources li").nth(1)).toContainText(
      "Sample · English",
    );
    await expect(
      page.getByRole("link", {
        name: "Read sample PDF — English sample edition",
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    const saved = (
      await (await page.request.get("/shop-api/staff", { headers })).json()
    ).products.find((b: any) => b.id === id);
    expect(
      (
        await page.request.post("/shop-api/operations", {
          headers,
          data: {
            op: "product",
            data: { product: { ...saved, active: false, visible: [] } },
          },
        })
      ).ok(),
    ).toBe(true);
  }
});
test("an unavailable legacy computer-file link is shown honestly and can be repaired without changing source copy", async ({
  page,
}) => {
  await login(page.request);
  const pdf = await uploadTestPdf(page.request, base);
  await rememberDownloadSignup(page);
  const id = crypto.randomUUID(),
    sku = "BETA-FILES-MISSING-" + id;
  const content = {
    en: [
      {
        tag: "a",
        href: "/en/pages/Users/example/Downloads/missing.pdf",
        children: [{ tag: "text", text: "Free PDF" }],
      },
    ],
  };
  const p = product({
    id,
    sku,
    barcodes: [],
    slug: { en: "missing-" + id, km: "missing-" + id },
    bookLanguage: "km",
    managed: false,
    content,
  });
  expect(
    (
      await page.request.post("/shop-api/operations", {
        headers,
        data: { op: "product", data: { product: p } },
      })
    ).ok(),
  ).toBe(true);
  try {
    for (const locale of ["en", "km"] as const) {
      await page.goto(`/${locale}/product/${p.slug[locale]}`);
      await expect(page.locator(".book-resource-unavailable")).toHaveText(
        locale === "en"
          ? "File link needs updating"
          : "តំណឯកសារត្រូវការការកែប្រែ",
      );
      await expect(page.locator(".book-resources a")).toHaveCount(0);
      await expect(page.locator(".book-resources")).not.toContainText(
        /Language not confirmed|មិនទាន់បញ្ជាក់ភាសា/,
      );
      await expect(page.locator(".book-resource-copy span")).toHaveText(
        locale === "en" ? "Free download" : "ទាញយកដោយឥតគិតថ្លៃ",
      );
      await capture(page, `unavailable-file-${locale}-desktop`);
      await capture(page, `unavailable-file-${locale}-mobile`, 390);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff");
    await page.getByRole("button", { name: "Catalog", exact: true }).click();
    await page.getByLabel("Search catalog").fill(sku);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = page.locator(".book-editor");
    await expect(
      editor.getByLabel("File language 1", { exact: true }),
    ).toContainText("Language not confirmed");
    await expect(
      editor.getByText(/This imported link points to an old computer file/),
    ).toBeVisible();
    await editor
      .getByRole("button", { name: "Save catalog changes", exact: true })
      .click();
    await expect(editor.getByRole("alert")).toContainText(
      "Replace the old computer-file link",
    );
    await expect(editor.getByLabel("File URL 1", { exact: true })).toHaveValue(
      content.en[0].href,
    );
    await editor.getByLabel("File URL 1", { exact: true }).fill(pdf);
    await select(page, "File language 1", "Khmer");
    await select(page, "File purpose 1", "Full book");
    await editor
      .getByRole("button", { name: "Save catalog changes", exact: true })
      .click();
    await expect(editor).toHaveCount(0);
    const saved = (
      await (await page.request.get("/shop-api/staff", { headers })).json()
    ).products.find((b: any) => b.id === id);
    expect(saved.content).toEqual(content);
    expect(saved.resources[0]).toMatchObject({
      url: pdf,
      language: "km",
      kind: "full",
    });
    await page.goto("/en/product/" + p.slug.en);
    await expect(page.locator(".book-resource-unavailable")).toHaveCount(0);
    await expect(page.locator(".book-resources a")).toHaveAttribute(
      "href",
      pdf,
    );
  } finally {
    const saved = (
      await (await page.request.get("/shop-api/staff", { headers })).json()
    ).products.find((b: any) => b.id === id);
    expect(
      (
        await page.request.post("/shop-api/operations", {
          headers,
          data: {
            op: "product",
            data: { product: { ...saved, active: false, visible: [] } },
          },
        })
      ).ok(),
    ).toBe(true);
  }
});
