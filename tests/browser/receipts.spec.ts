import { browserOrigin, posDatabase, testBrand } from "./shop-fixture";
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
import { receiptIdentitySchema } from "../../src/domain/receipts";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);
const headers = { Origin: browserOrigin };
const dir = ".impeccable/review/receipts";
test.use({ actionTimeout: 10000 });
await mkdir(dir, { recursive: true });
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
async function op(r: APIRequestContext, name: string, data: unknown) {
  const res = await r.post("/shop-api/operations", {
    headers,
    data: { op: name, data },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}
async function settings(r: APIRequestContext) {
  const res = await r.get("/shop-api/staff", { headers });
  expect(res.ok()).toBe(true);
  const data = await res.json();
  expect(
    data.receipts,
    `Receipt settings missing for role ${data.actor?.role}`,
  ).toBeTruthy();
  return data.receipts;
}
async function reset(r: APIRequestContext, initial: any) {
  const current = await settings(r);
  await op(r, "receipt-settings", { ...initial, version: current.version });
}
async function capture(p: Page, name: string, width = 1440) {
  await p.setViewportSize({ width, height: 1000 });
  await p.evaluate(async () => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    await document.fonts.ready;
    await Promise.all(
      [
        ...document.querySelectorAll<HTMLImageElement>(".sales-receipt img"),
      ].map((i) => i.decode().catch(() => {})),
    );
    document.documentElement.style.scrollBehavior = "auto";
    window.scrollTo(0, 0);
    await new Promise(requestAnimationFrame);
  });
  await expect.poll(() => p.evaluate(() => scrollY)).toBe(0);
  await p.screenshot({
    path: `${dir}/${name}-viewport.png`,
    animations: "disabled",
  });
  await p.screenshot({
    path: `${dir}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
}
async function pdf(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  await p.emulateMedia({ media: "print" });
  await p.pdf({
    path: `${dir}/${name}.pdf`,
    preferCSSPageSize: true,
    printBackground: false,
  });
  await p.emulateMedia({ media: "screen" });
}
async function fixture(r: APIRequestContext) {
  const id = crypto.randomUUID();
  const p = product({
    id,
    sku: `BETA-RECEIPT-${id}`,
    bookLanguage: "km",
    title: {
      en: `Receipt layout test ${id.slice(0, 6)}`,
      km: "សៀវភៅសម្រាប់សាកល្បងបង្កាន់ដៃ",
    },
    slug: { en: id, km: id },
    managed: false,
    price: 300,
    posPrice: 300,
    barcodes: [],
    taxBps: 1000,
    posTaxBps: 1000,
  });
  await op(r, "product", { product: p, create: true });
  return p;
}
async function archive(r: APIRequestContext, p: any) {
  const data = await (await r.get("/shop-api/staff", { headers })).json();
  const current = data.products.find((x: any) => x.id === p.id);
  if (current)
    await op(r, "product", { product: { ...current, active: false } });
}

test("store receipt settings save, preserve history and print localized multi-page A4", async ({
  page,
  context,
  browser,
}) => {
  await login(context.request);
  const initial = await settings(context.request);
  const p = await fixture(context.request);
  try {
    await page.goto("/staff#orders");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Store & receipts", exact: true })
      .click();
    await page
      .getByLabel("Shop display name", { exact: true })
      .fill("Sample Bookshop");
    await page
      .getByLabel("Legal business name", { exact: true })
      .fill("Sample Legal Bookshop Organization");
    await page
      .getByLabel("Business address", { exact: true })
      .fill("Sample address, Street 123\nExample Borough");
    await page.getByLabel("Phone", { exact: true }).fill("+1 202 555 0100");
    await page
      .getByLabel("Email", { exact: true })
      .fill("receipts@example.test");
    await page
      .getByLabel("Tax / registration number", { exact: true })
      .fill("SAMPLE-REGISTRATION");
    await page.getByLabel("Receipt logo", { exact: true }).setInputFiles({
      name: "invalid.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from("<svg />"),
    });
    await expect(
      page.getByRole("alert").filter({ hasText: "Choose a PNG, JPEG or WebP" }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Legal business name", { exact: true }),
    ).toHaveValue("Sample Legal Bookshop Organization");
    await page
      .getByLabel("Receipt logo", { exact: true })
      .setInputFiles(`public${testBrand.logo}`);
    await page
      .getByLabel("Receipt note", { exact: true })
      .fill("Sample receipt note\nសូមអរគុណ");
    let releaseSave!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route("**/shop-api/operations", async (route) => {
      if (route.request().postDataJSON()?.op === "receipt-settings") await gate;
      await route.continue();
    });
    await page
      .getByRole("button", {
        name: "Save store & receipt details",
        exact: true,
      })
      .click();
    try {
      await expect(
        page.getByLabel("Legal business name", { exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Orders", exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Reset changes", exact: true }),
      ).toBeDisabled();
    } finally {
      releaseSave();
    }

    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Store and receipt details saved" }),
    ).toBeVisible();
    await capture(page, "settings-desktop");
    await capture(page, "settings-mobile", 390);
    const first = await settings(context.request);
    expect(first.logo).toMatch(/^data:image\/png;base64,/);
    const request = {
      key: crypto.randomUUID(),
      locale: "en",
      method: "pickup",
      payment: "person",
      items: [{ productId: p.id, quantity: 2 }],
      customer: { name: "Sample receipt customer", phone: "+12025550100" },
    };
    const response = await context.request.post("/shop-api/orders", {
      headers,
      data: request,
    });
    expect(response.ok()).toBe(true);
    const placed = await response.json();
    expect(placed.order.receipt.legalName).toBe(first.legalName);
    await op(context.request, "receipt-settings", {
      ...first,
      legalName: "Later Sample Business",
    });
    const old = await (
      await context.request.get(`/shop-api/orders/${placed.order.id}`, {
        headers: { "x-order-token": placed.token },
      })
    ).json();
    expect(old.receipt).toEqual(receiptIdentitySchema.parse(first));
    await page.goto(`/en/orders/${placed.order.id}#${placed.token}`);
    await expect(
      page.getByRole("button", { name: "Print receipt", exact: true }),
    ).toBeVisible();
    await pdf(page, "web-en-a4");
    await page.goto(`/km/orders/${placed.order.id}#${placed.token}`);
    await expect(page.locator(".receipt-heading")).toBeVisible();
    await pdf(page, "web-km-a4");
    await page.goto(`/staff/receipt/${placed.order.id}`);
    await expect(
      page.getByRole("heading", { name: first.legalName, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Not paid", { exact: true })).toBeVisible();
    expect(
      await page
        .locator(".sales-receipt h1")
        .evaluate((e) => getComputedStyle(e).fontFamily),
    ).toContain("Montserrat");
    await capture(page, "staff-receipt-desktop");
    await capture(page, "staff-receipt-mobile", 390);
    await pdf(page, "staff-a4");
    const anonymous = await browser.newContext();
    expect(
      (
        await anonymous.request.get(
          `${browserOrigin}/shop-api/staff-receipt/${placed.order.id}`,
        )
      ).status(),
    ).toBe(401);
    await anonymous.close();
    // Controlled layout fixture only: pagination is not a financial acceptance case.
    const lines = Array.from({ length: 44 }, (_, i) => ({
      ...old.quote.lines[0],
      productId: `layout-${i}`,
      sku: `LAYOUT-${i + 1}`,
      title: `${i + 1}. Long bilingual sample title / សៀវភៅគំរូសម្រាប់សាកល្បងការបោះពុម្ព`,
      quantity: 1,
      gross: 300,
      unit: 300,
      discount: 0,
    }));
    await page.route(`**/shop-api/staff-receipt/${placed.order.id}`, (route) =>
      route.fulfill({
        json: {
          ...old,
          quote: {
            ...old.quote,
            lines,
            subtotal: 13200,
            discount: 0,
            tax: 1200,
            total: 13200,
          },
        },
      }),
    );
    await page.reload();
    await expect(page.locator(".sales-receipt-table tbody tr")).toHaveCount(44);
    await pdf(page, "long-a4");
    await page.unroute(`**/shop-api/staff-receipt/${placed.order.id}`);
    await page.route(`**/shop-api/staff-receipt/${placed.order.id}`, (route) =>
      route.fulfill({
        json: { ...old, payment: "partially-refunded", refunded: 100 },
      }),
    );
    await page.reload();
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    await expect(page.getByText("Refunded", { exact: true })).toBeVisible();
  } finally {
    await reset(context.request, initial);
    await archive(context.request, p);
  }
});

test("POS keeps uploaded logo and legal identity through offline reload, recovery and sync", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: browserOrigin,
  });
  const page = await context.newPage();
  await login(context.request);
  const initial = await settings(context.request);
  const p = await fixture(context.request);
  try {
    const logo = `data:image/png;base64,${(await readFile(`public${testBrand.logo}`)).toString("base64")}`;
    const first = await op(context.request, "receipt-settings", {
      ...initial,
      displayName: "Sample Offline Bookshop",
      legalName: "Sample Offline Legal Organization",
      address: "Sample Example Borough address",
      logo,
    });
    await page.goto("/pos/index.html");
    // Already signed in to the shop: the till is prepared without signing in again.
    await page.getByRole("button", { name: "Prepare this POS" }).click();
    await expect(page.getByLabel("Scan barcode or search books")).toBeEnabled();
    await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await page.getByLabel("Scan barcode or search books").fill(p.sku);
    await page.getByLabel("Scan barcode or search books").press("Enter");
    await page.getByLabel("USD received", { exact: true }).fill("10");
    await page
      .getByRole("button", { name: "Complete cash sale", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: first.legalName, exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Sale saved on this device. Sync pending." }),
    ).toHaveAttribute("data-tone", "info");
    expect(
      await page
        .locator(".sales-receipt-logo")
        .evaluate((i: any) => i.complete && i.naturalWidth > 0),
    ).toBe(true);
    const ref = await page.locator(".receipt-reference").innerText();
    await capture(page, "pos-receipt-desktop");
    await capture(page, "pos-receipt-mobile", 390);
    await pdf(page, "pos-offline-a4");
    await page
      .getByRole("button", { name: "Back to till", exact: true })
      .click();
    await page.reload();
    await page.getByRole("button", { name: "Receipts", exact: true }).click();
    await page.getByRole("button").filter({ hasText: ref }).click();
    await expect(
      page.getByRole("heading", { name: first.legalName, exact: true }),
    ).toBeVisible();
    const row = await page.evaluate(async ({ posDatabase }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(posDatabase, 1);
        r.onsuccess = () => resolve(r.result);
        r.onerror = reject;
      });
      return new Promise<any>((resolve) => {
        const r = db.transaction("sales").objectStore("sales").getAll();
        r.onsuccess = () => resolve(r.result[0]);
      });
    }, { posDatabase });
    expect(row.receipt).toEqual(receiptIdentitySchema.parse(first));
    expect(row.sale.receipt).toBeUndefined();
    await context.setOffline(false);
    await op(context.request, "receipt-settings", {
      ...first,
      legalName: "Later Sample Organization",
      logo: "",
    });
    await page
      .getByRole("button", { name: "Back to till", exact: true })
      .click();
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByRole("button", { name: "Retry sync", exact: true }).click();
    await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
    const data = await (
      await context.request.get("/shop-api/staff", { headers })
    ).json();
    const synced = data.orders.find((o: any) => o.reference === ref);
    expect(synced).toBeTruthy();
    const replay = await context.request.post("/shop-api/pos/sync", {
      headers,
      data: { events: [row.sale] },
    });
    expect(replay.ok()).toBe(true);
    expect(await replay.json()).toMatchObject({
      results: [
        {
          eventId: row.sale.eventId,
          orderId: synced.id,
          reference: ref,
          acknowledged: true,
        },
      ],
    });
    const server = await (
      await context.request.get(`/shop-api/staff-receipt/${synced.id}`, {
        headers,
      })
    ).json();
    expect(server.receipt).toEqual(receiptIdentitySchema.parse(first));
  } finally {
    await context.setOffline(false);
    await reset(context.request, initial);
    await archive(context.request, p);
    await context.close();
  }
});

test("receipt setting conflicts reconcile newer values while retaining the draft and selected logo", async ({
  page,
  context,
}) => {
  await login(context.request);
  const initial = await settings(context.request);
  try {
    await page.goto("/staff#orders");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Store & receipts", exact: true })
      .click();
    await page
      .getByLabel("Legal business name", { exact: true })
      .fill("My sample legal edit");
    await page
      .getByLabel("Receipt note", { exact: true })
      .fill("My retained sample note");
    await page
      .getByLabel("Receipt logo", { exact: true })
      .setInputFiles(`public${testBrand.logo}`);
    await expect(
      page.getByAltText("Selected receipt logo", { exact: true }),
    ).toHaveAttribute("src", /^data:image\/png;base64,/);
    const chosenLogo = await page
      .getByAltText("Selected receipt logo", { exact: true })
      .getAttribute("src");
    await op(context.request, "receipt-settings", {
      ...initial,
      legalName: "Other manager sample legal edit",
      address: "Concurrent sample business address",
      logo: "",
    });
    await page
      .getByRole("button", {
        name: "Save store & receipt details",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Review newer saved details",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Apply reviewed changes", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByAltText("Your selected receipt logo", { exact: true }),
    ).toHaveAttribute("src", chosenLogo!);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const refreshed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/shop-api/staff" && response.ok(),
    );
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Refresh settings", exact: true })
      .click();
    expect(await (await refreshed).finished()).toBeNull();
    await expect(
      page.getByLabel("Legal business name", { exact: true }),
    ).toHaveValue("My sample legal edit");
    await expect(page.getByLabel("Receipt note", { exact: true })).toHaveValue(
      "My retained sample note",
    );
    await capture(page, "conflict-review-desktop");
    await page.locator(".receipt-settings-conflict").evaluate((e) => {
      e.scrollIntoView({ block: "start" });
      const head =
        document.querySelector(".workspace-head")?.getBoundingClientRect()
          .height || 0;
      const rail =
        innerWidth <= 1000
          ? document.querySelector(".staff > aside")?.getBoundingClientRect()
              .height || 0
          : 0;
      window.scrollBy(0, -head - rail - 16);
    });
    await page.screenshot({
      path: `${dir}/conflict-details-desktop-viewport.png`,
      animations: "disabled",
    });
    await capture(page, "conflict-review-mobile", 390);
    await page.locator(".receipt-settings-conflict").evaluate((e) => {
      e.scrollIntoView({ block: "start" });
      const head =
        document.querySelector(".workspace-head")?.getBoundingClientRect()
          .height || 0;
      const rail =
        innerWidth <= 1000
          ? document.querySelector(".staff > aside")?.getBoundingClientRect()
              .height || 0
          : 0;
      window.scrollBy(0, -head - rail - 16);
    });
    await page.screenshot({
      path: `${dir}/conflict-details-mobile-viewport.png`,
      animations: "disabled",
    });
    await page
      .getByRole("radio", {
        name: "Legal business name: keep my change",
        exact: true,
      })
      .check();
    await page
      .getByRole("radio", { name: "Receipt logo: keep my change", exact: true })
      .check();
    const applyReview = page.getByRole("button", {
      name: "Apply reviewed changes",
      exact: true,
    });
    await expect(applyReview).toBeEnabled();
    await applyReview.evaluate((button) =>
      button.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await applyReview.click();
    await expect(
      page.getByLabel("Business address", { exact: true }),
    ).toHaveValue("Concurrent sample business address");
    await expect(
      page.getByLabel("Legal business name", { exact: true }),
    ).toHaveValue("My sample legal edit");
    await expect(page.getByLabel("Receipt note", { exact: true })).toHaveValue(
      "My retained sample note",
    );
    await expect(
      page.getByAltText("Selected receipt logo", { exact: true }),
    ).toHaveAttribute("src", chosenLogo!);
    await page
      .getByRole("button", {
        name: "Save store & receipt details",
        exact: true,
      })
      .click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Store and receipt details saved" }),
    ).toBeVisible();
    const saved = await settings(context.request);
    expect(saved.legalName).toBe("My sample legal edit");
    expect(saved.address).toBe("Concurrent sample business address");
    expect(saved.note).toBe("My retained sample note");
    expect(saved.logo).toMatch(/^data:image\/png;base64,/);
    await capture(page, "conflict-resolved-mobile", 390);
  } finally {
    await reset(context.request, initial);
  }
});
