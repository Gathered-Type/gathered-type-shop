import { browserOrigin } from "./shop-fixture";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import type {
  ResellerDeliveryDetail,
  ResellerDocument,
  ResellerDetail,
  ResellerOverview,
  ResellerRecordReceipt,
  ResellerSettings,
  SaveResellerSettingsInput,
  ResellerTerms,
} from "../../src/domain/resellers";
import {
  emptySheetFields,
  importHeaderFingerprint,
  type ResellerReviewInventory,
  reviewResellerSheet,
  type ResellerPaymentSlipReading,
  type ResellerSalesSheetReading,
} from "../../src/domain/reseller-import";
import { businessDay, shiftDay } from "../../src/domain/analytics";
import type { Product } from "../../src/domain/types";
import { product } from "../app/fixtures";
import { fixtureIsbn, periodSheet } from "./reseller-period-fixture";
import { minimalResellerPdf } from "../app/reseller-pdf-fixture";

const env = Object.fromEntries(
  (await readFile(".env", "utf8")).split("\n").flatMap((line) => {
    const i = line.indexOf("=");
    return i > 0 ? [[line.slice(0, i), line.slice(i + 1)]] : [];
  }),
);
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };
const screens = ".impeccable/review/resellers";
const fixtureBooks = new WeakMap<APIRequestContext, Set<string>>();
const fixtureResellers = new WeakMap<APIRequestContext, Set<string>>();
const fixtureDocuments = new WeakMap<APIRequestContext, Set<string>>();

async function trackAttachment(
  page: Page,
  filename: string,
  request = page.request,
) {
  const link = page.getByRole("link", { name: filename, exact: true });
  await expect(link).toBeVisible();
  const id = (await link.getAttribute("href"))!.split("/").at(-1)!;
  const ids = fixtureDocuments.get(request) ?? new Set<string>();
  ids.add(id);
  fixtureDocuments.set(request, ids);
}

function trackReseller(request: APIRequestContext, id: string) {
  const ids = fixtureResellers.get(request) ?? new Set<string>();
  ids.add(id);
  fixtureResellers.set(request, ids);
}

async function account(request: APIRequestContext, id: string) {
  const response = await request.get(`/shop-api/resellers/${id}`, { headers });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as ResellerDetail;
}

test.afterEach(async ({ page }) => {
  const attached = new Set<string>();
  for (const resellerId of fixtureResellers.get(page.request) ?? []) {
    const state = await account(page.request, resellerId);
    for (const record of state.timeline)
      for (const document of record.documents ?? []) attached.add(document.id);
    const paths = {
      delivery: "deliveries",
      report: "sales-reports",
      payment: "payments",
      return: "returns",
      adjustment: "adjustments",
    };
    const active = state.timeline.filter((record) => !record.voidedAt);
    const ordered = [
      ...active.filter((record) => record.kind !== "delivery"),
      ...active.filter((record) => record.kind === "delivery"),
    ];
    for (const entry of ordered) {
      await write(page.request, `resellers/${paths[entry.kind]}/void`, {
        key: crypto.randomUUID(),
        resellerId,
        id: entry.id,
        reason: "Clean up synthetic browser fixture.",
        ...(entry.kind === "delivery"
          ? { stockReturned: entry.deliveryKind === "delivery" }
          : {}),
      });
    }
    if (state.terms && !state.terms.archived) {
      await write(page.request, "resellers/archive", {
        key: crypto.randomUUID(),
        resellerId,
        version: state.terms.version,
        archived: true,
      });
    }
  }
  for (const documentId of fixtureDocuments.get(page.request) ?? []) {
    if (attached.has(documentId)) continue;
    await write(page.request, "resellers/documents/remove", {
      key: crypto.randomUUID(),
      documentId,
      reason: "Clean up unattached synthetic browser evidence.",
    });
  }
  const ids = fixtureBooks.get(page.request);
  if (!ids?.size) return;
  const response = await page.request.get("/shop-api/staff", { headers });
  expect(response.ok()).toBe(true);
  const { products } = (await response.json()) as { products: Product[] };
  for (const book of products) {
    if (ids.has(book.id) && book.active) {
      await write(page.request, "operations", {
        op: "product",
        data: { product: { ...book, active: false } },
      });
    }
  }
});

async function login(
  request: APIRequestContext,
  identity = { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
) {
  const result = await request.post("/api/users/login", {
    headers,
    data: identity,
  });
  expect(result.ok(), `Staff sign-in returned ${result.status()}`).toBe(true);
}
async function write<T>(
  request: APIRequestContext,
  path: string,
  data: unknown,
) {
  const response = await request.post(`/shop-api/${path}`, { headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as T;
}
async function fixture(
  request: APIRequestContext,
  tag: string,
  overrides: Partial<Product> = {},
) {
  const id = crypto.randomUUID();
  const sku = `BETA-RSL-${id.slice(0, 8)}`;
  const book = product({
    id,
    sku,
    price: 125,
    bookLanguage: "km",
    title: { en: `Consignment Book ${tag}`, km: "សៀវភៅផ្ញើលក់" },
    barcodes: [sku],
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    ...overrides,
  });
  await write(request, "operations", {
    op: "product",
    data: {
      product: book,
      create: true,
      initialStock: book.components.length ? 0 : 20,
      stockReason: "Synthetic consignment browser fixture",
    },
  });
  const ids = fixtureBooks.get(request) ?? new Set<string>();
  ids.add(book.id);
  fixtureBooks.set(request, ids);
  return book;
}
async function createReseller(request: APIRequestContext, tag: string) {
  const reseller = await write<ResellerTerms>(request, "resellers", {
    key: crypto.randomUUID(),
    nameEn: `Consignment ${tag} ${crypto.randomUUID().slice(0, 6)}`,
    nameKm: "ហាងសៀវភៅ",
    taxMode: "none",
  });
  trackReseller(request, reseller.id);
  return reseller;
}
async function delivery(
  request: APIRequestContext,
  resellerId: string,
  productId: string,
  quantity = 1,
) {
  return write<ResellerRecordReceipt>(request, "resellers/deliveries", {
    key: crypto.randomUUID(),
    resellerId,
    deliveredOn: businessDay(),
    kind: "delivery",
    items: [{ productId, quantity }],
  });
}
async function detail(request: APIRequestContext, id: string) {
  const response = await request.get(`/shop-api/resellers/deliveries/${id}`, {
    headers,
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as ResellerDeliveryDetail;
}
async function stock(request: APIRequestContext, id: string) {
  const response = await request.get("/shop-api/staff", { headers });
  expect(response.ok()).toBe(true);
  const data = (await response.json()) as {
    stock: { product_id: string; on_hand: number }[];
  };
  return data.stock.find((row) => row.product_id === id)?.on_hand;
}
async function shot(page: Page, name: string) {
  await mkdir(screens, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    style: "nextjs-portal { display: none !important; }",
    path: `${screens}/${name}-${page.viewportSize()?.width}.png`,
    fullPage:
      !name.startsWith("signing") &&
      !name.startsWith("void-") &&
      name !== "signed-note-photo" &&
      name !== "sheet-format-turn-off",
    animations: "disabled",
  });
}
async function noOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        // WebKit can retain the previous overflow until scroll regions lay out after resize.
        document
          .querySelectorAll(".resellers [role=region]")
          .forEach((element) => {
            void element.scrollWidth;
          });
        return document.documentElement.scrollWidth - window.innerWidth;
      }),
    )
    .toBeLessThanOrEqual(1);
}
async function responsive(page: Page, name: string) {
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
    if (width === 1440 || width === 390) await shot(page, name);
    await noOverflow(page);
  }
}

async function openBooks(page: Page, reseller: ResellerTerms, opening = false) {
  await page.goto(
    `/staff/resellers#resellers/${opening ? "opening" : "deliver"}/${reseller.id}`,
  );
  await expect(
    page.getByRole("heading", { name: "Choose a reseller" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue to books" }).click();
  await expect(
    page.getByRole("combobox", { name: "Find or scan a book" }),
  ).toBeVisible();
}
async function scan(page: Page, sku: string) {
  const input = page.getByRole("combobox", { name: "Find or scan a book" });
  await input.fill(sku);
  await input.press("Enter");
}

test("scrolls a long reseller list and closes it after choosing by keyboard", async ({
  page,
}) => {
  await login(page.request);
  const resellers = Array.from({ length: 40 }, (_, index) => ({
    id: crypto.randomUUID(),
    nameEn: `Synthetic reseller ${String(index + 1).padStart(2, "0")}`,
    nameKm: "",
    archived: false,
    held: 0,
    retailValue: 0,
    netValue: 0,
    balance: 0,
    lastDelivery: null,
    lastReport: null,
    reportDue: false,
  }));
  const overview: ResellerOverview = {
    currency: "USD",
    asOf: businessDay(),
    totals: {
      held: 0,
      retailValue: 0,
      netValue: 0,
      amountToCollect: 0,
      deliveriesAwaitingSignature: 0,
      reportsDue: 0,
    },
    needsAttention: {
      unsignedDeliveries: [],
      reportsDue: [],
      unpaidBalances: [],
    },
    resellers,
  };
  await page.route("**/shop-api/resellers", (route) =>
    route.fulfill({ json: overview }),
  );
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/staff/resellers#resellers/deliver");
  const select = page.getByRole("combobox", { name: "Reseller", exact: true });
  await expect(select).toBeEnabled();
  await select.press("Enter");
  const list = page.getByRole("listbox", { name: "Reseller" });
  await expect(list.getByRole("option")).toHaveCount(41);
  await expect(
    list.locator('.ui-sdk-select-scroll[data-direction="down"]'),
  ).toBeVisible();
  await page.keyboard.press("End");
  const last = list.getByRole("option", { name: "Synthetic reseller 40" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await expect(
    list.locator('.ui-sdk-select-scroll[data-direction="up"]'),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(select).toHaveText("Synthetic reseller 40");
  await expect(select).toBeFocused();
});

async function draw(page: Page) {
  const pad = page.getByRole("img", { name: "Empty signing pad" });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  // CDP touch input produces browser Pointer Events with a real touch pointer.
  const session = await page.context().newCDPSession(page);
  const points = [
    [0.15, 0.6],
    [0.28, 0.35],
    [0.39, 0.67],
    [0.58, 0.51],
    [0.75, 0.56],
  ];
  for (const [[x, y], index] of points.map(
    (point, index) => [point, index] as const,
  )) {
    await session.send("Input.dispatchTouchEvent", {
      type: index === 0 ? "touchStart" : "touchMove",
      touchPoints: [{ x: box.x + box.width * x, y: box.y + box.height * y }],
    });
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await session.detach();
  await expect(
    page.getByRole("img", { name: "Signing pad with a drawn signature" }),
  ).toBeVisible();
}

test("adds a reseller, searches and scans books, retries a lost delivery response after reload and records stock once", async ({
  page,
}) => {
  await login(page.request);
  const first = await fixture(page.request, "Scan");
  const second = await fixture(page.request, "Search");
  const name = `Consignment Browser ${crypto.randomUUID().slice(0, 8)}`;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/staff/resellers");
  await page.getByRole("button", { name: "Add reseller" }).click();
  const addDialog = page.getByRole("dialog", { name: "Add reseller" });
  const tax = addDialog.getByRole("combobox", { name: "Tax treatment" });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await tax.click();
    const list = page.getByRole("listbox", { name: "Tax treatment" });
    await expect(list).toBeVisible();
    const bounds = (await list.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(640);
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(addDialog).toBeVisible();
    await expect(tax).toBeFocused();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("textbox", { name: "English name" }).fill(name);
  await page.getByRole("textbox", { name: "Khmer name" }).fill("ហាងសៀវភៅ");
  await page
    .getByRole("textbox", { name: "Contact person" })
    .fill("Synthetic contact");
  await page.getByRole("combobox", { name: "Tax treatment" }).click();
  await page.getByRole("option", { name: "No tax" }).click();
  await page.getByRole("button", { name: "Save reseller" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const resellerId = new URL(page.url()).hash.split("/")[1];
  trackReseller(page.request, resellerId);
  await page.getByRole("link", { name: "Deliver books" }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a reseller" }),
  ).toBeVisible();
  await responsive(page, "wizard-reseller");
  await page.getByRole("button", { name: "Continue to books" }).click();
  await scan(page, first.sku);
  const input = page.getByRole("combobox", { name: "Find or scan a book" });
  await input.fill(second.title.en!);
  await page.getByRole("option", { name: new RegExp(second.sku) }).click();
  const quantity = page.getByRole("spinbutton", {
    name: `Quantity for ${first.title.en}`,
  });
  await expect(quantity).toHaveValue("1");
  await quantity.fill("21");
  await expect(page.getByText(/Only 20 available/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review delivery" }),
  ).toBeDisabled();
  await quantity.fill("2");
  await responsive(page, "wizard-books");
  await page.getByRole("button", { name: "Review delivery" }).click();
  await expect(
    page.getByRole("heading", { name: "Review delivery" }),
  ).toBeVisible();
  await expect(page.getByText("$2.64").first()).toBeVisible();
  await responsive(page, "wizard-review");

  let original: unknown;
  let receipt: ResellerRecordReceipt;
  let retry: unknown;
  await page.route("**/shop-api/resellers/deliveries", async (route) => {
    if (!original) {
      original = route.request().postDataJSON();
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      receipt = await response.json();
      await route.abort("failed");
    } else {
      retry = route.request().postDataJSON();
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Record delivery" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: /could not be confirmed/i }),
  ).toBeVisible();
  expect(await stock(page.request, first.id)).toBe(18);
  await page.reload();
  await page.getByRole("button", { name: "Retry saved request" }).click();
  await expect(
    page.getByRole("heading", { name: "Consignment delivery note" }),
  ).toBeVisible();
  expect(retry).toEqual(original);
  expect(new URL(page.url()).pathname).toBe("/staff/resellers");
  expect(new URL(page.url()).hash).toBe(`#resellers/deliveries/${receipt!.id}`);
  expect(await stock(page.request, first.id)).toBe(18);
  expect(await stock(page.request, second.id)).toBe(19);

  await responsive(page, "delivery");
  await page.goto(`/staff/resellers/deliveries/${receipt!.id}/print`);
  await expect(
    page.getByRole("heading", { name: "Consignment delivery note" }),
  ).toBeVisible();
  await responsive(page, "print");
  await page.goto(`/staff/resellers#resellers/${resellerId}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await responsive(page, "reseller");
  await page.getByRole("link", { name: "Back to resellers" }).click();
  await page.getByRole("searchbox", { name: "Search resellers" }).fill(name);
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  await responsive(page, "home");
});

test("draws on a phone, survives rotation and upload response loss, and prints the saved signature", async ({
  page,
}) => {
  await login(page.request);
  const book = await fixture(page.request, "Drawn");
  const reseller = await createReseller(page.request, "Drawn");
  const receipt = await delivery(page.request, reseller.id, book.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/staff/resellers#resellers/deliveries/${receipt.id}/sign`);
  await page
    .getByRole("textbox", { name: "Signer name" })
    .fill("Synthetic recipient");
  await page
    .getByRole("textbox", { name: "Signer role" })
    .fill("Store manager");
  await expect(
    page.getByRole("button", { name: "Confirm receipt" }),
  ).toBeDisabled();
  await draw(page);
  await page
    .getByRole("button", { name: "Clear signature", exact: true })
    .click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Clear the saved signature?",
  });
  await expect(confirmation).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await noOverflow(page);
    await shot(page, "signing-clear-confirmation");
  }
  await confirmation
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: "Signing pad with a drawn signature" }),
  ).toBeVisible();
  for (const width of [390, 1440, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await expect(
      page.getByRole("img", { name: "Signing pad with a drawn signature" }),
    ).toBeVisible();
    const dialog = page.getByRole("dialog", {
      name: "Confirm receipt of books",
    });
    const dialogTitle = dialog.getByRole("heading", {
      name: "Confirm receipt of books",
    });
    await expect
      .poll(async () => Math.round((await dialog.boundingBox())?.width ?? 0))
      .toBe(width);
    await expect
      .poll(async () => (await dialogTitle.boundingBox())?.height ?? Infinity)
      .toBeLessThan(80);
    await noOverflow(page);
    if (width !== 320) await shot(page, "signing");
  }
  let uploadKey: string | undefined;
  let retried = false;
  await page.route("**/shop-api/resellers/documents", async (route) => {
    const key = route
      .request()
      .postData()
      ?.match(/name="key"\r\n\r\n([^\r]+)/)?.[1];
    expect(key).toBeTruthy();
    if (!uploadKey) {
      uploadKey = key;
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort("failed");
    } else {
      expect(key).toBe(uploadKey);
      retried = true;
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Confirm receipt" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "upload could not be confirmed" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("img", { name: "Signing pad with a drawn signature" }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Signer name" })).toHaveValue(
    "Synthetic recipient",
  );
  let originalAcknowledgement: unknown;
  await page.route(
    "**/shop-api/resellers/deliveries/acknowledge",
    async (route) => {
      if (originalAcknowledgement) {
        await route.continue();
        return;
      }
      originalAcknowledgement = route.request().postDataJSON();
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort("failed");
    },
  );
  await page.getByRole("button", { name: "Retry saved request" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /change could not be confirmed/i }),
  ).toBeVisible();
  expect((await detail(page.request, receipt.id)).delivery.state).toBe(
    "acknowledged",
  );
  await page.reload();
  const [replay] = await Promise.all([
    page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/resellers/deliveries/acknowledge"),
    ),
    page.getByRole("button", { name: "Retry saved request" }).click(),
  ]);
  await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Confirm receipt of books" }),
  ).toBeHidden();
  await expect(
    page.getByText("Receipt acknowledged.", { exact: true }),
  ).toBeVisible();
  expect(retried).toBe(true);
  expect(replay.postDataJSON()).toEqual(originalAcknowledgement);
  const saved = (await detail(page.request, receipt.id)).delivery;
  expect(saved.acknowledgement?.method).toBe("drawn");
  expect(saved.documents).toHaveLength(1);
  await page.goto(`/staff/resellers/deliveries/${receipt.id}/print`);
  await expect(
    page.getByRole("img", { name: "Recipient signature" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByRole("img", { name: "Recipient signature" })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await responsive(page, "print-signed");
});

test("uploads a signed note photo as a private JPEG scaled to 2,400 pixels", async ({
  page,
}) => {
  await login(page.request);
  const book = await fixture(page.request, "Photo");
  const reseller = await createReseller(page.request, "Photo");
  const receipt = await delivery(page.request, reseller.id, book.id);
  await page.goto(`/staff/resellers#resellers/deliveries/${receipt.id}/photo`);
  await page
    .getByRole("textbox", { name: "Signer name" })
    .fill("Synthetic paper signer");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 3000;
    canvas.height = 1200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#faf4e6";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#202622";
    context.font = "120px sans-serif";
    context.fillText("Synthetic signed note", 110, 300);
    return canvas.toDataURL().split(",")[1];
  });
  await page.getByLabel("Choose signed note photos").setInputFiles({
    name: "synthetic-note.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(page.getByText("synthetic-note.jpg")).toBeVisible();
  await responsive(page, "signed-note-photo");
  await page.getByRole("button", { name: "Confirm receipt" }).click();
  await expect(
    page.getByRole("dialog", { name: "Upload signed note photo" }),
  ).toBeHidden();
  await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
  const attachment = page.getByRole("link", { name: "synthetic-note.jpg" });
  await expect(attachment).toBeVisible();
  const saved = (await detail(page.request, receipt.id)).delivery;
  expect(saved.acknowledgement?.method).toBe("photo");
  expect(saved.documents?.[0]).toMatchObject({
    kind: "signed-note",
    contentType: "image/jpeg",
    width: 2400,
  });
  const file = await page.request.get(
    (await attachment.getAttribute("href"))!,
    { headers },
  );
  expect(file.ok()).toBe(true);
  expect(file.headers()["cache-control"]).toContain("no-store");
  expect(file.headers()["content-type"]).toBe("image/jpeg");
  const anonymous = await page.context().browser()!.newContext({ baseURL });
  try {
    const denied = await anonymous.request.get(
      (await attachment.getAttribute("href"))!,
      { headers },
    );
    expect(denied.status()).toBe(401);
  } finally {
    await anonymous.close();
  }
});

test("cashier can deliver and acknowledge but cannot change terms, discounts, or balances", async ({
  page,
  browser,
}) => {
  await login(page.request);
  const book = await fixture(page.request, "Cashier");
  const reseller = await createReseller(page.request, "Cashier");
  const receipt = await delivery(page.request, reseller.id, book.id);
  const identity = {
    email: `cashier-${crypto.randomUUID()}@example.test`,
    password: `Local-test-only-${crypto.randomUUID()}`,
  };
  const response = await page.request.post("/api/users", {
    headers,
    data: {
      ...identity,
      name: "Synthetic consignment cashier",
      role: "cashier",
    },
  });
  expect(response.ok()).toBe(true);
  const userId = (await response.json()).doc.id;
  const context = await browser.newContext({ baseURL });
  try {
    await login(context.request, identity);
    const cashier = await context.newPage();
    await cashier.goto("/staff/resellers");
    await expect(
      cashier.getByRole("heading", { name: "All resellers" }),
    ).toBeVisible();
    await expect(
      cashier.getByRole("button", { name: "Add reseller" }),
    ).toHaveCount(0);
    await cashier.goto(`/staff/resellers#resellers/${reseller.id}`);
    await expect(
      cashier.getByRole("link", { name: "Deliver books" }),
    ).toBeVisible();
    for (const label of [
      "Record opening balance",
      "Record sales and payment",
      "Record payment",
      "Adjust",
      "Export holdings CSV",
      "Export account CSV",
      "Statement of account (PDF)",
    ]) {
      await expect(
        cashier.getByRole("link", { name: label, exact: true }),
      ).toHaveCount(0);
    }
    await expect(
      cashier.getByRole("button", { name: "Edit terms" }),
    ).toHaveCount(0);
    await expect(
      cashier.getByRole("link", { name: "Record a return" }),
    ).toBeVisible();
    await expect(cashier.getByRole("button", { name: /^Void / })).toHaveCount(
      0,
    );
    await openBooks(cashier, reseller);
    await scan(cashier, book.sku);
    await expect(cashier.getByText("Reseller discount: 30%")).toBeVisible();
    await expect(
      cashier.getByRole("textbox", { name: /discount/ }),
    ).toHaveCount(0);
    await cashier.goto(`/staff/resellers#resellers/deliveries/${receipt.id}`);
    await expect(
      cashier.getByRole("link", { name: "Collect signature" }),
    ).toBeVisible();
    await expect(
      cashier.getByRole("button", { name: "Waive signature" }),
    ).toHaveCount(0);
    await expect(
      cashier.getByRole("button", { name: "Void delivery" }),
    ).toHaveCount(0);
  } finally {
    await context.close();
    await page.request.delete(`/api/users/${userId}`, { headers });
  }
});

test("opening balance leaves shop stock unchanged and voiding a stock delivery restores it", async ({
  page,
}) => {
  await login(page.request);
  const book = await fixture(page.request, "Opening");
  const reseller = await createReseller(page.request, "Opening");
  await openBooks(page, reseller, true);
  await expect(page.getByText(/shop stock will stay the same/i)).toBeVisible();
  await scan(page, book.sku);
  await page
    .getByRole("textbox", { name: "Agreed retail unit (USD)" })
    .fill("3.25");
  await page.getByRole("button", { name: "Review delivery" }).click();
  await expect(page.getByRole("cell", { name: "$3.25" })).toBeVisible();
  await page.getByRole("button", { name: "Save opening balance" }).click();
  await expect(page).toHaveURL(/#resellers\/deliveries\/[^/]+$/);
  await expect(
    page.getByRole("heading", { name: "Opening balance" }),
  ).toBeVisible();
  expect(await stock(page.request, book.id)).toBe(20);
  const normal = await delivery(page.request, reseller.id, book.id);
  expect(await stock(page.request, book.id)).toBe(19);
  await page.goto(`/staff/resellers#resellers/deliveries/${normal.id}`);
  await page.getByRole("button", { name: "Void delivery" }).click();
  const dialog = page.getByRole("dialog", { name: "Void delivery" });
  await dialog
    .getByRole("textbox", { name: "Reason" })
    .fill("Synthetic delivery returned intact.");
  const confirm = dialog.getByRole("button", { name: "Confirm void" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /physically back/i }).check();
  await confirm.click();
  await expect(page.getByText("Voided", { exact: true })).toBeVisible();
  expect(await stock(page.request, book.id)).toBe(20);
  const overview = (await (
    await page.request.get("/shop-api/resellers", { headers })
  ).json()) as ResellerOverview;
  expect(
    overview.resellers.find((entry) => entry.id === reseller.id)?.held,
  ).toBe(1);
});

test("version conflicts preserve edits and allow staff to reload without overwriting unrelated terms", async ({
  page,
}) => {
  await login(page.request);
  const reseller = await createReseller(page.request, "Version");
  await page.goto(`/staff/resellers#resellers/${reseller.id}`);
  await page.getByRole("button", { name: "Edit terms" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit terms" });
  await dialog
    .getByRole("textbox", { name: "Contact person" })
    .fill("My unsaved edit");
  await write(page.request, "resellers/update", {
    key: crypto.randomUUID(),
    resellerId: reseller.id,
    version: reseller.version,
    phone: "555-0100",
  });
  await dialog.getByRole("button", { name: "Save reseller" }).click();
  await dialog.getByRole("button", { name: "Reload latest terms" }).click();
  await expect(
    dialog.getByText(/values you entered are still here/i),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Contact person" }),
  ).toHaveValue("My unsaved edit");
  await dialog.getByRole("button", { name: "Save reseller" }).click();
  await expect(
    page.getByText("My unsaved edit", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("555-0100", { exact: true })).toBeVisible();
});

test("admin settings preserve a versioned request across reload and retry", async ({
  page,
}) => {
  await login(page.request);
  const response = await page.request.get("/shop-api/resellers/settings", {
    headers,
  });
  expect(response.ok()).toBe(true);
  const baseline = (await response.json()) as ResellerSettings;
  let request: SaveResellerSettingsInput | undefined;
  let updated: ResellerSettings | undefined;
  // Intercept policy writes so the shared beta's document-reading setting stays untouched.
  await page.route("**/shop-api/resellers/settings", async (route) => {
    if (route.request().method() === "GET") {
      if (updated) await route.fulfill({ json: updated });
      else await route.continue();
      return;
    }
    const data = route.request().postDataJSON() as SaveResellerSettingsInput;
    if (!request) {
      request = data;
      await route.abort("failed");
    } else {
      expect(data).toEqual(request);
      updated = {
        version: data.version + 1,
        readDocuments: data.readDocuments,
      };
      await route.fulfill({ json: updated });
    }
  });
  await page.goto("/staff/settings#settings/resellers");
  const setting = page.getByRole("switch", { name: "Read photos and PDFs" });
  await expect(setting).toBeEnabled();
  await setting.setChecked(!baseline.readDocuments);
  await page
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: /could not be confirmed/i }),
  ).toBeVisible();
  expect(request).toMatchObject({
    version: baseline.version,
    readDocuments: !baseline.readDocuments,
  });
  await page.reload();
  await page.getByRole("button", { name: "Retry saved request" }).click();
  await expect(page.getByText("Reseller settings saved.")).toBeVisible();
  await expect(setting).toBeChecked({ checked: !baseline.readDocuments });
});

async function startSales(page: Page, reseller: ResellerTerms) {
  await page.goto(`/staff/resellers#resellers/sales/${reseller.id}`);
  await expect(
    page.getByRole("heading", { name: "Reseller and period" }),
  ).toBeVisible();
}

async function uploadCsv(page: Page, lines: string[]) {
  const drop = page.getByLabel("Add sales sheet", { exact: true });
  await expect(drop).toBeEnabled();
  await drop.setInputFiles({
    name: "sales.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      ["Item code,Description,Quantity,Unit price,Line total", ...lines].join(
        "\n",
      ),
    ),
  });
  await trackAttachment(page, "sales.csv");
  await page
    .getByRole("button", { name: "Read sales sheet", exact: true })
    .click();
}

async function uploadSyntheticImage(page: Page, label: string, name: string) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 160;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 240, 160);
    context.fillStyle = "#222";
    context.fillText("Synthetic evidence", 20, 50);
    return canvas.toDataURL().split(",")[1];
  });
  const input = page.getByLabel(label, { exact: true });
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    name: `${name}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await trackAttachment(page, `${name}.jpg`);
}

test("learns a spreadsheet, resolves book matches, records sales and payment once after a lost response and remembers the match", async ({
  page,
}) => {
  await login(page.request);
  const reseller = await createReseller(page.request, "Sheet");
  const exact = await fixture(page.request, "Direct match");
  const unknown = await fixture(page.request, "Custom barcode");
  const over = await fixture(page.request, "Quantity check");
  await delivery(page.request, reseller.id, exact.id, 4);
  await delivery(page.request, reseller.id, unknown.id, 3);
  await delivery(page.request, reseller.id, over.id, 3);

  await startSales(page, reseller);
  await page.getByRole("textbox", { name: /Statement number/ }).fill("SYN-001");
  await responsive(page, "sales-period");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await responsive(page, "sales-documents");
  await uploadCsv(page, [
    `${exact.sku},Direct match,1,0.88,0.88`,
    "local-123,Unknown title,1,0.88,0.88",
    `${over.sku},Quantity check,5,0.88,4.40`,
    "Total,,7,,6.16",
  ]);
  await expect(
    page.getByRole("heading", { name: "Learn this format" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Sheet format name" })
    .fill("Monthly sales");
  await responsive(page, "sales-learn");
  await page.getByRole("button", { name: "Save format" }).click();
  const filter = page.getByRole("button", { name: "Needs a decision (2)" });
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Continue to payment" }),
  ).toBeDisabled();
  await responsive(page, "sales-books-3-before");
  await page.getByRole("link", { name: "Go to first decision" }).click();
  const unmatched = page.getByRole("listitem", {
    name: "Sheet row 2",
    exact: true,
  });
  await expect(unmatched).toBeFocused();
  const picker = unmatched.getByRole("combobox", {
    name: "Find or scan a book",
  });
  await picker.fill(unknown.sku);
  await picker.press("Enter");
  await expect(
    page.getByRole("button", { name: "Needs a decision (1)" }),
  ).toBeVisible();
  await page
    .getByRole("spinbutton", { name: `Copies sold, ${over.title.en}` })
    .fill("1");
  await expect(
    page.getByRole("button", { name: "Continue to payment" }),
  ).toBeEnabled();
  await expect(page.getByText("Every row is matched")).toBeVisible();
  await responsive(page, "sales-books-3-after");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("radio", { name: "Payment received" }).check();
  await page
    .getByRole("textbox", { name: "Amount received (USD)" })
    .fill("2.00");
  await responsive(page, "sales-payment");
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(
    page.getByRole("heading", { name: "Review and record" }),
  ).toBeVisible();
  const record = page.getByRole("button", {
    name: "Record sales and payment",
    exact: true,
  });
  await expect(record).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /difference between the printed total/ })
    .check();
  await expect(record).toBeDisabled();
  await page.getByRole("checkbox", { name: /short payment/ }).check();
  await expect(record).toBeEnabled();
  await responsive(page, "sales-review-3");

  let original: unknown;
  let replay: unknown;
  const routePattern = "**/shop-api/resellers/sales-reports";
  await page.route(routePattern, async (route) => {
    if (original) {
      replay = route.request().postDataJSON();
      await route.continue();
      return;
    }
    original = route.request().postDataJSON();
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    await route.abort("failed");
  });
  // Two activations in one turn must still persist and send just one command.
  await record.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(
    page.getByRole("alert").filter({ hasText: /could not be confirmed/i }),
  ).toBeVisible();
  expect(replay).toBeUndefined();
  await page.reload();
  await expect(page.getByRole("spinbutton")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry saved request" }).click();
  await expect(page.getByRole("heading", { name: "Recorded" })).toBeVisible();
  await expect(page.getByText(/CSR-.*recorded.*CPY-.*recorded/)).toBeVisible();
  await expect(page.getByText("$0.64 due")).toBeVisible();
  await responsive(page, "sales-recorded");
  expect(replay).toEqual(original);
  await page.unroute(routePattern);
  const saved = await account(page.request, reseller.id);
  expect(
    saved.timeline.filter((entry) => entry.kind === "report"),
  ).toHaveLength(1);
  expect(
    saved.timeline.filter((entry) => entry.kind === "payment"),
  ).toHaveLength(1);
  expect(saved.account.balance).toBe(64);
  expect(saved.holdings.map((row) => row.held).sort()).toEqual([2, 2, 3]);

  await page.getByRole("link", { name: "View reseller" }).click();
  await page
    .getByRole("link", { name: "Record sales and payment", exact: true })
    .click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await uploadCsv(page, [
    `${exact.sku},Direct match,1,0.88,0.88`,
    "local-123,Unknown title,1,0.88,0.88",
  ]);
  await expect(
    page.getByRole("heading", { name: "Books sold", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Learn this format" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("listitem", { name: "Sheet row 2", exact: true })
      .getByText(unknown.title.en!, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "All rows (2)" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goto(`/staff/resellers#resellers/${reseller.id}`);
  await expect(page.getByText("Read from spreadsheet")).toBeVisible();
  await expect(page.getByText("Monthly sales")).toBeVisible();
  await responsive(page, "reseller-account-formats");
  await page.getByRole("button", { name: "Turn off Monthly sales" }).click();
  await expect(
    page.getByRole("dialog", { name: "Turn off sheet format?" }),
  ).toBeVisible();
  await responsive(page, "sheet-format-turn-off");
  await page
    .getByRole("dialog", { name: "Turn off sheet format?" })
    .getByRole("button", { name: "Turn off", exact: true })
    .click();
  await expect(page.getByText("Monthly sales turned off.")).toBeVisible();
});

test("records manual sales and a standalone payment with checked slip details", async ({
  page,
}) => {
  await login(page.request);
  const reseller = await createReseller(page.request, "Manual");
  const book = await fixture(page.request, "Manual copies");
  await delivery(page.request, reseller.id, book.id, 5);
  await startSales(page, reseller);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const manualRequest = page.waitForResponse(
    (response) =>
      response.url().includes(`/${reseller.id}/sales-review?`) && response.ok(),
  );
  await page
    .getByRole("button", { name: "Enter by hand", exact: true })
    .click();
  await manualRequest;
  await page
    .getByRole("spinbutton", { name: `Copies sold, ${book.title.en}` })
    .fill("2");
  await responsive(page, "sales-manual");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("radio", { name: "No payment yet" }).check();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await page
    .getByRole("checkbox", { name: /added to the reseller’s balance/ })
    .check();
  await page.getByRole("button", { name: "Record sales", exact: true }).click();
  await expect(page.getByText("$1.76 due")).toBeVisible();
  const before = await account(page.request, reseller.id);
  expect(
    before.timeline.find((entry) => entry.kind === "report")?.documents,
  ).toEqual([]);

  const slip: ResellerPaymentSlipReading = {
    status: "read",
    failure: null,
    attempts: [],
    review: {
      amount: 176,
      currency: "USD",
      expectedAmount: 176,
      flags: [],
      printed: {
        amount: "1.76",
        currency: "USD",
        date: businessDay(),
        bankReference: "BETA-01",
        accountName: "Beta shop",
        accountNumber: "1234",
        depositor: "Beta payer",
      },
    },
  };
  await page.route(
    "**/shop-api/resellers/documents/*/read-payment-slip",
    (route) => route.fulfill({ json: slip }),
  );
  await page.getByRole("link", { name: "View reseller" }).click();
  await page.getByRole("link", { name: "Record payment", exact: true }).click();
  await uploadSyntheticImage(page, "Add payment slip", "payment");
  await expect(page.getByText(/Details read from the slip/)).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Amount received (USD)" }),
  ).toHaveValue("1.76");
  await expect(
    page.getByRole("textbox", { name: /Bank reference/ }),
  ).toHaveValue("BETA-01");
  await expect(page.getByRole("textbox", { name: /Payer/ })).toHaveValue(
    "Beta payer",
  );
  await responsive(page, "payment");
  await page
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Recorded" })).toBeVisible();
  await expect(page.getByText(/^New balance \$0\.00$/)).toBeVisible();
  const after = await account(page.request, reseller.id);
  expect(after.account.balance).toBe(0);
  const stored = after.timeline.find((entry) => entry.kind === "payment");
  expect(stored).toMatchObject({
    amount: 176,
    bankReference: "BETA-01",
    payer: "Beta payer",
  });
  expect(stored?.documents).toHaveLength(1);
});

test("returns a split book, adjusts each way and voids the entries with their stock and balance effects reversed", async ({
  page,
}) => {
  await login(page.request);
  const reseller = await createReseller(page.request, "Account");
  const book = await fixture(page.request, "Return and adjust");
  await delivery(page.request, reseller.id, book.id, 10);
  await page.goto(`/staff/resellers#resellers/return/${reseller.id}`);
  await expect(
    page.getByRole("heading", { name: "Record a return" }),
  ).toBeVisible();
  await responsive(page, "return-reseller");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await scan(page, book.sku);
  await scan(page, book.sku);
  await page.getByRole("spinbutton", { name: "Copies, line 1" }).fill("2");
  await expect(
    page.getByRole("combobox", { name: "Condition, line 2" }),
  ).toHaveText("Damaged — write off");
  await uploadSyntheticImage(page, "Add return photos", "returned");
  await responsive(page, "return-books");
  await page.getByRole("button", { name: "Review return" }).click();
  await expect(
    page.getByRole("heading", { name: "Review return" }),
  ).toBeVisible();
  await responsive(page, "return-review");
  await page.getByRole("button", { name: "Record return" }).click();
  await expect(page.getByRole("heading", { name: "Recorded" })).toBeVisible();
  expect(await stock(page.request, book.id)).toBe(12);
  expect((await account(page.request, reseller.id)).holdings[0].held).toBe(7);

  const kinds = [
    ["Write off copies", "write-off", null, 6, 0],
    ["Charge for missing copies", "charge", null, 5, 88],
    ["Credit the account", "credit", "0.25", 5, 63],
    ["Debit the account", "debit", "0.37", 5, 100],
  ] as const;
  for (const [label, kind, amount, held, balance] of kinds) {
    await page.getByRole("link", { name: "View reseller" }).click();
    await page.getByRole("link", { name: "Adjust", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Adjustment", exact: true })
      .click();
    await page.getByRole("option", { name: label, exact: true }).click();
    if (amount)
      await page.getByRole("textbox", { name: "Amount (USD)" }).fill(amount);
    else await scan(page, book.sku);
    await page
      .getByRole("textbox", { name: /Reason/ })
      .fill(`Synthetic ${kind}`);
    await responsive(page, `adjust-${kind}`);
    await page.getByRole("button", { name: "Record adjustment" }).click();
    await expect(page.getByRole("heading", { name: "Recorded" })).toBeVisible();
    const state = await account(page.request, reseller.id);
    expect(state.holdings[0].held).toBe(held);
    expect(state.account.balance).toBe(balance);
  }

  await write(page.request, "resellers/sales-reports", {
    key: crypto.randomUUID(),
    resellerId: reseller.id,
    periodStart: businessDay(),
    periodEnd: businessDay(),
    items: [{ productId: book.id, quantity: 1 }],
    payment: { receivedOn: businessDay(), amount: 50, method: "cash" },
  });
  const original = await account(page.request, reseller.id);
  expect(original.account.balance).toBe(138);
  expect(original.holdings[0].held).toBe(4);
  await page.goto(`/staff/resellers#resellers/${reseller.id}`);
  const voids = [
    ["report", "sales report", undefined, 5, 50],
    ["payment", "payment", undefined, 5, 100],
    ["return", "return", undefined, 8, 100],
    ["adjustment", "adjustment", "write-off", 9, 100],
    ["adjustment", "adjustment", "charge", 10, 12],
    ["adjustment", "adjustment", "credit", 10, 37],
    ["adjustment", "adjustment", "debit", 10, 0],
  ] as const;
  for (const [kind, label, adjustmentKind, held, balance] of voids) {
    const row = original.timeline.find(
      (row) =>
        row.kind === kind &&
        (row.kind !== "adjustment" || row.adjustmentKind === adjustmentKind),
    )!;
    await page
      .getByRole("button", { name: `Void ${row.reference}`, exact: true })
      .last()
      .click();
    const dialog = page.getByRole("dialog", { name: `Void ${label}` });
    await dialog
      .getByRole("textbox", { name: "Reason", exact: true })
      .fill("Correct the synthetic entry.");
    if (kind !== "adjustment" || adjustmentKind === "write-off")
      await responsive(page, `void-${kind}`);
    const stockBlocker =
      kind === "return"
        ? await delivery(page.request, reseller.id, book.id, 12)
        : null;
    try {
      await dialog
        .getByRole("button", { name: `Void ${label}`, exact: true })
        .click();
      if (stockBlocker) {
        await expect(dialog.getByRole("alert")).toContainText(
          "Not enough available stock",
        );
        const stillRecorded = await account(page.request, reseller.id);
        expect(
          stillRecorded.timeline.find((entry) => entry.id === row.id)?.voidedAt,
        ).toBeNull();
      }
    } finally {
      if (stockBlocker) {
        await write(page.request, "resellers/deliveries/void", {
          key: crypto.randomUUID(),
          resellerId: reseller.id,
          id: stockBlocker.id,
          stockReturned: true,
          reason: "Release stock used to test return refusal.",
        });
      }
    }
    if (stockBlocker)
      await dialog.getByRole("button", { name: "Retry saved request" }).click();
    await expect(
      page.getByText(`${row.reference} voided.`, { exact: true }),
    ).toBeVisible();
    const state = await account(page.request, reseller.id);
    expect(
      state.timeline.find((item) => item.id === row.id)?.voidedAt,
    ).toBeTruthy();
    expect(state.holdings[0].held).toBe(held);
    expect(state.account.balance).toBe(balance);
  }
  expect(await stock(page.request, book.id)).toBe(10);
});

for (const outcome of [
  "matched",
  "needs learning",
  "could not read",
  "cancel",
] as const) {
  test(`photo or PDF sales sheet UI when the read ${outcome}`, async ({
    page,
  }) => {
    await login(page.request);
    const reseller = await createReseller(page.request, "Photo sales");
    const book = await fixture(page.request, "Photo reader");
    await delivery(page.request, reseller.id, book.id, 4);
    const current = await account(page.request, reseller.id);
    const delivered = current.timeline.find(
      (record) => record.kind === "delivery",
    )!;
    const line = delivered.lines[0];
    const grid = {
      headers: [
        "Item code",
        "Description",
        "Quantity",
        "Unit price",
        "Line total",
      ],
      rows: [[book.sku, book.title.en!, "1", "0.88", "0.88"]],
      fields: {
        ...emptySheetFields(),
        totalAmount: "0.88",
        totalQuantity: "1",
      },
    };
    const inventory: ResellerReviewInventory = {
      books: [
        {
          productId: book.id,
          sku: book.sku,
          title: book.title,
          barcodes: book.barcodes,
          held: 4,
          previouslyHeld: true,
        },
      ],
      lots: [
        {
          id: line.id,
          productId: book.id,
          deliveryId: delivered.id,
          deliveredOn: delivered.effectiveOn,
          recordedAt: delivered.recordedAt,
          remaining: 4,
          netUnit: line.netUnit,
        },
      ],
      aliases: [],
      tax: delivered.taxEstimate.policy,
    };
    const firstReview = reviewResellerSheet(
      grid,
      "strong-model",
      inventory,
      null,
    );
    const profile = firstReview.proposal && {
      ...firstReview.proposal,
      id: crypto.randomUUID(),
      resellerId: reseller.id,
      version: 1,
      headerFingerprint: importHeaderFingerprint(grid.headers),
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      actor: "synthetic-staff",
    };
    const reviewed =
      outcome === "matched"
        ? reviewResellerSheet(grid, "strong-model", inventory, profile)
        : firstReview;
    const manual = await page.request.get(
      `/shop-api/resellers/${reseller.id}/sales-review`,
      { headers },
    );
    expect(manual.ok()).toBe(true);
    const reading: ResellerSalesSheetReading =
      outcome === "could not read"
        ? {
            status: "could-not-read",
            failure: "timeout",
            attempts: [
              {
                path: "strong-model",
                model: "synthetic",
                readAt: new Date().toISOString(),
                failure: "timeout",
                flags: [],
              },
            ],
            review: await manual.json(),
          }
        : {
            status: "read",
            failure: null,
            attempts: [
              {
                path: "strong-model",
                model: "synthetic",
                readAt: new Date().toISOString(),
                failure: null,
                flags: [],
              },
            ],
            review: reviewed,
          };
    let releaseRead!: () => void;
    const delay = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    await page.route(
      "**/shop-api/resellers/documents/*/read-sales-sheet",
      async (route) => {
        if (outcome === "cancel") {
          await delay;
          await route.abort().catch(() => {});
        } else await route.fulfill({ json: reading });
      },
    );
    await startSales(page, reseller);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    if (outcome === "needs learning") {
      const input = page.getByLabel("Add sales sheet", { exact: true });
      await expect(input).toBeEnabled();
      await input.setInputFiles({
        name: "scanned-sheet.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(minimalResellerPdf()),
      });
      await trackAttachment(page, "scanned-sheet.pdf");
    } else {
      await uploadSyntheticImage(page, "Add sales sheet", "photo-sheet");
    }
    await page
      .getByRole("button", { name: "Read sales sheet", exact: true })
      .click();
    if (outcome === "cancel") {
      try {
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: /Reading the sales sheet/ }),
        ).toBeVisible();
        await responsive(page, "sales-photo-reading");
        await page
          .getByRole("button", { name: "Cancel reading and enter by hand" })
          .click();
        await expect(
          page.getByRole("heading", { name: "Books sold", exact: true }),
        ).toBeVisible();
      } finally {
        releaseRead();
      }
    } else if (outcome === "needs learning") {
      await expect(
        page.getByRole("heading", { name: "Learn this format" }),
      ).toBeVisible();
      await expect(
        page.getByRole("textbox", { name: "Sheet format name" }),
      ).toBeVisible();
    } else {
      await expect(
        page.getByRole("heading", { name: "Books sold", exact: true }),
      ).toBeVisible();
      if (outcome === "could not read") {
        await expect(
          page.getByText(/The sheet could not be read/),
        ).toBeVisible();
        await responsive(page, "sales-photo-fallback");
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(
          page.getByRole("link", { name: "photo-sheet.jpg" }),
        ).toBeVisible();
      } else
        await expect(
          page.getByRole("button", { name: "Continue to payment" }),
        ).toBeEnabled();
    }
  });
}

test("reader can see reseller activity with no documents or operational actions", async ({
  page,
  browser,
}) => {
  await login(page.request);
  const reseller = await createReseller(page.request, "Reader");
  const book = await fixture(page.request, "Reader access");
  const drop = await delivery(page.request, reseller.id, book.id, 2);
  const delivered = (await detail(page.request, drop.id)).delivery;
  const image = await sharp({
    create: { width: 90, height: 50, channels: 3, background: "#faf4e6" },
  })
    .png()
    .toBuffer();
  const upload = await page.request.post("/shop-api/resellers/documents", {
    headers,
    multipart: {
      key: crypto.randomUUID(),
      resellerId: reseller.id,
      kind: "signed-note",
      file: {
        name: "private-evidence.png",
        mimeType: "image/png",
        buffer: image,
      },
    },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const evidence = (await upload.json()) as ResellerDocument;
  await write(page.request, "resellers/deliveries/acknowledge", {
    key: crypto.randomUUID(),
    resellerId: reseller.id,
    id: drop.id,
    method: "photo",
    contentsDigest: delivered.contentsDigest,
    signerName: "Synthetic reader-test recipient",
    documentIds: [evidence.id],
  });
  const identity = {
    email: `reader-${crypto.randomUUID()}@example.test`,
    password: `Local-test-only-${crypto.randomUUID()}`,
  };
  const response = await page.request.post("/api/users", {
    headers,
    data: { ...identity, name: "Synthetic consignment reader", role: "reader" },
  });
  expect(response.ok()).toBe(true);
  const userId = (await response.json()).doc.id;
  const context = await browser.newContext({ baseURL });
  try {
    await login(context.request, identity);
    const reader = await context.newPage();
    await reader.goto(`/staff/resellers#resellers/${reseller.id}`);
    await expect(
      reader.getByRole("heading", { name: "Books held" }),
    ).toBeVisible();
    for (const action of [
      "Deliver books",
      "Record sales and payment",
      "Record payment",
      "Record a return",
      "Adjust",
    ]) {
      await expect(
        reader.getByRole("link", { name: action, exact: true }),
      ).toHaveCount(0);
    }
    await reader.getByRole("link", { name: drop.reference }).click();
    await expect(
      reader.getByRole("heading", { name: "Consignment delivery note" }),
    ).toBeVisible();
    await expect(
      reader.getByRole("link", {
        name: /Print|Download PDF|Collect signature/,
      }),
    ).toHaveCount(0);
    await expect(reader.getByRole("button", { name: /^Void / })).toHaveCount(0);
    await expect(
      reader.getByRole("link", { name: "private-evidence.png" }),
    ).toHaveCount(0);
    const denied = await context.request.get(
      `/shop-api/resellers/documents/${evidence.id}`,
      { headers },
    );
    expect(denied.status()).toBe(403);
  } finally {
    await context.close();
    await page.request.delete(`/api/users/${userId}`, { headers });
  }
});

test("dashboard links to capped reseller work and archived resellers stay out of pickers", async ({
  page,
}) => {
  await login(page.request);
  const live = await createReseller(page.request, "Pending delivery");
  const archived = await createReseller(page.request, "Archived");
  const book = await fixture(page.request, "Pending delivery");
  await write(page.request, "resellers/archive", {
    key: crypto.randomUUID(),
    resellerId: archived.id,
    version: archived.version,
    archived: true,
  });
  for (let index = 0; index < 6; index++)
    await delivery(page.request, live.id, book.id);

  await page.goto("/staff");
  const attention = page.getByRole("region", { name: "What needs attention?" });
  const link = attention.getByRole("link", {
    name: /Resellers.*awaiting signature/,
  });
  await expect(link).toBeVisible();
  await responsive(page, "staff-dashboard-resellers");
  await link.click();
  const waiting = page.getByRole("region", {
    name: "Awaiting signature",
    exact: true,
  });
  await expect(waiting.getByRole("listitem")).toHaveCount(5);
  await waiting
    .getByRole("button", { name: "Show all awaiting signature" })
    .click();
  await expect
    .poll(() => waiting.getByRole("listitem").count())
    .toBeGreaterThan(5);
  await waiting
    .getByRole("button", { name: "Show fewer awaiting signature" })
    .click();
  await expect(waiting.getByRole("listitem")).toHaveCount(5);
  await expect(
    page.getByRole("link", { name: archived.nameEn, exact: true }),
  ).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show archived" }).check();
  await expect(
    page.getByRole("link", { name: archived.nameEn, exact: true }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Record a return", exact: true })
    .click();
  const picker = page.getByRole("combobox", { name: "Reseller", exact: true });
  await picker.click();
  await expect(
    page.getByRole("option", { name: live.nameEn, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: new RegExp(archived.nameEn) }),
  ).toHaveCount(0);
});

async function asResellerRole<T>(
  admin: APIRequestContext,
  browser: Browser,
  role: "manager" | "cashier" | "reader",
  work: (page: Page) => Promise<T>,
) {
  const identity = {
    email: `consignment-${role}-${crypto.randomUUID()}@example.test`,
    password: `Local-test-only-${crypto.randomUUID()}`,
  };
  const response = await admin.post("/api/users", {
    headers,
    data: { ...identity, name: `Synthetic consignment ${role}`, role },
  });
  expect(response.ok()).toBe(true);
  const { doc } = await response.json();
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await login(context.request, identity);
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    return await work(page);
  } finally {
    try {
      await context.close();
    } finally {
      expect(
        (await admin.delete(`/api/users/${doc.id}`, { headers })).ok(),
      ).toBe(true);
    }
  }
}

async function chooseDeliveryDate(page: Page, daysBack: number) {
  const button = page.getByRole("button", { name: "Delivery date" });
  await button.click();
  const selected = page
    .getByRole("gridcell", { selected: true })
    .getByRole("button");
  await selected.press("ArrowLeft");
  for (let day = 1; day < daysBack; day++)
    await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(button).toHaveText(shiftDay(businessDay(), -daysBack));
}

async function signDelivery(page: Page, name: string, capture: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Collect signature" }).click();
  await page.getByRole("textbox", { name: "Signer name" }).fill(name);
  await draw(page);
  await shot(page, capture);
  // The local Next dev indicator can sit above the modal's bottom action.
  await page.getByRole("button", { name: "Confirm receipt" }).press("Enter");
  await expect(page.getByText(name, { exact: false }).first()).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Confirm receipt of books" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Consignment delivery note" }),
  ).toBeFocused();
}

async function downloadEvidence(page: Page, label: string, filename: string) {
  const received = page.waitForEvent("download");
  await page.getByRole("link", { name: label, exact: true }).click();
  const file = await received;
  const path = `${screens}/${filename}`;
  await file.saveAs(path);
  return (await readFile(path)).toString("utf8");
}

test("rehearses two 24-row consignment periods with FIFO prices, stock, exports and staff roles", async ({
  page: adminPage,
  browser,
}) => {
  test.setTimeout(180_000);
  const admin = adminPage.request;
  await login(admin);
  const suffix = String(parseInt(crypto.randomUUID().slice(0, 8), 16))
    .padStart(7, "0")
    .slice(-7);
  const codes = Array.from({ length: 24 }, (_, index) =>
    fixtureIsbn(`979${suffix}${String(index).padStart(2, "0")}`),
  );
  const readers: Product[] = [];
  for (const [index, code] of codes.entries()) {
    if (index === 3) continue;
    readers.push(
      await fixture(admin, `Rehearsal ${index + 1} ${suffix}`, {
        price: index === 1 ? 170 : 125,
        barcodes: index === 2 ? [] : [code],
      }),
    );
  }
  const [a, b, c, leafOne, leafTwo] = readers;
  const setCode = `SET${suffix}-7`;
  const bundle = await fixture(admin, `Rehearsal Set ${suffix}`, {
    price: 1110,
    managed: false,
    components: [
      { productId: leafOne.id, quantity: 1 },
      { productId: leafTwo.id, quantity: 2 },
    ],
    barcodes: [setCode],
  });
  const books = [a, b, c, bundle, ...readers.slice(3)];
  const sheetBooks = books.map((book, index) => ({
    code:
      index === 2 ? `${codes[index]}A` : index === 3 ? setCode : codes[index],
    description:
      index === 2
        ? "Pocket reading series, edition A"
        : index === 4
          ? 'A long printed description, including "quoted" text and the edition used by this reseller'
          : book.title.en!,
  }));
  const expectedShop = [15, 15, 17, 17, 15, ...Array(18).fill(19)];
  async function shopQuantities() {
    const response = await admin.get("/shop-api/staff", { headers });
    expect(response.ok()).toBe(true);
    const { stock } = (await response.json()) as {
      stock: { product_id: string; on_hand: number }[];
    };
    const counts = new Map(stock.map((row) => [row.product_id, row.on_hand]));
    return readers.map((book) => counts.get(book.id));
  }

  let reseller!: ResellerTerms;
  let drop!: NonNullable<Awaited<ReturnType<typeof detail>>>["delivery"];
  let firstReport!: string;
  let firstPayment!: string;
  let openingReference!: string;
  let secondReport!: string;
  let standalonePayment!: string;
  const originalAdjustments = new Map<string, string>();

  async function assertState(
    shown: Page,
    held: number[],
    balance: number,
    shop = expectedShop,
  ) {
    await expect(
      shown.getByRole("heading", { name: reseller.nameEn, exact: true }),
    ).toBeVisible();
    const actual = await account(admin, reseller.id);
    expect(
      books.map(
        (book) =>
          actual.holdings.find((line) => line.productId === book.id)?.held ?? 0,
      ),
    ).toEqual([...held, ...Array(20).fill(1)]);
    expect(actual.account.balance).toBe(balance);
    expect(await shopQuantities()).toEqual(shop);
    for (const [index, quantity] of held.entries()) {
      const row = shown
        .getByRole("row")
        .filter({ hasText: books[index].title.en! });
      await expect(row.first()).toBeVisible();
      const values = await row.first().getByRole("cell").allTextContents();
      expect(values[5]).toBe(String(quantity));
    }
    return actual;
  }

  async function viewReseller(page: Page) {
    await page
      .getByRole("link", { name: "View reseller", exact: true })
      .click();
  }

  async function reportPeriod(page: Page, period: 1 | 2) {
    await startSales(page, reseller);
    const end = shiftDay(businessDay(), period === 1 ? -1 : 0);
    await page.getByLabel("Period from", { exact: true }).fill(end);
    await page.getByLabel("Period to", { exact: true }).fill(end);
    await page
      .getByRole("textbox", { name: /Statement number/ })
      .fill(`REHEARSAL-0${period}`);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const file = periodSheet(sheetBooks, period, period === 1 ? "csv" : "xlsx");
    await page
      .getByLabel("Add sales sheet", { exact: true })
      .setInputFiles(file);
    await trackAttachment(page, file.name, admin);
    await page
      .getByRole("button", { name: "Read sales sheet", exact: true })
      .click();
  }

  async function voidEntry(page: Page, reference: string, label: string) {
    const trigger = page
      .getByRole("button", { name: `Void ${reference}`, exact: true })
      .last();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: `Void ${label}` });
    await dialog
      .getByRole("textbox", { name: "Reason", exact: true })
      .fill("Reverse this synthetic rehearsal entry.");
    await dialog
      .getByRole("button", { name: `Void ${label}`, exact: true })
      .click();
    await expect(
      page.getByText(`${reference} voided.`, { exact: true }),
    ).toBeVisible();
    await expect(trigger).toHaveCount(0);
    await expect(
      page.getByRole("heading", {
        name: label === "return" ? "Activity" : "Account",
        exact: true,
      }),
    ).toBeFocused();
  }

  await asResellerRole(admin, browser, "manager", async (page) => {
    const unexpected: string[] = [];
    page.on("pageerror", (error) => unexpected.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") unexpected.push(message.text());
    });
    page.on("response", (response) => {
      if (response.url().includes("/shop-api/") && response.status() >= 400)
        unexpected.push(
          `${response.status()} ${new URL(response.url()).pathname}`,
        );
    });
    await page.route("https://openrouter.ai/**", async (route) => {
      unexpected.push("A browser request attempted to reach OpenRouter.");
      await route.abort();
    });

    await test.step("Open a 30% no-tax account and deliver two FIFO price lots", async () => {
      const name = `Consignment Rehearsal ${suffix}`;
      await page.goto("/staff/resellers");
      await page.getByRole("button", { name: "Add reseller" }).click();
      await page.getByRole("textbox", { name: "English name" }).fill(name);
      await page.getByRole("combobox", { name: "Tax treatment" }).click();
      await page.getByRole("option", { name: "No tax" }).click();
      await page.getByRole("button", { name: "Save reseller" }).click();
      await expect(
        page.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
      const id = new URL(page.url()).hash.split("/")[1];
      trackReseller(admin, id);
      reseller = (await account(admin, id)).terms!;
      expect(reseller).toMatchObject({ discountBps: 3000, taxMode: "none" });

      await page.getByRole("link", { name: "Record opening balance" }).click();
      await chooseDeliveryDate(page, 2);
      await page.getByRole("button", { name: "Continue to books" }).click();
      await scan(page, a.sku);
      await page
        .getByRole("spinbutton", { name: `Quantity for ${a.title.en}` })
        .fill("2");
      await scan(page, b.sku);
      await page.getByRole("button", { name: "Review delivery" }).click();
      await expect(page.getByText("$2.95", { exact: true })).toBeVisible();
      await shot(page, "rehearsal-opening");
      await page.getByRole("button", { name: "Save opening balance" }).click();
      await expect(page).toHaveURL(/#resellers\/deliveries\/[^/]+$/);
      await expect(
        page.getByRole("heading", { name: "Opening balance" }),
      ).toBeVisible();
      expect(await shopQuantities()).toEqual(Array(23).fill(20));
      openingReference = (await account(admin, id)).timeline[0].reference;

      await page.goto(`/staff/resellers#resellers/deliver/${id}`);
      await chooseDeliveryDate(page, 1);
      await page.getByRole("button", { name: "Continue to books" }).click();
      for (const [index, book] of books.entries()) {
        await scan(page, book.sku);
        const quantity = [5, 5, 3, 2][index];
        if (quantity)
          await page
            .getByRole("spinbutton", { name: `Quantity for ${book.title.en}` })
            .fill(String(quantity));
      }
      await page
        .getByRole("textbox", { name: "Line discount (%)" })
        .first()
        .fill("20");
      await page.getByRole("button", { name: "Review delivery" }).click();
      await expect(page.getByText("$46.73", { exact: true })).toBeVisible();
      await shot(page, "rehearsal-delivery-review");
      await page
        .getByRole("button", { name: "Record delivery", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Consignment delivery note" }),
      ).toBeVisible();
      const deliveryId = new URL(page.url()).hash.split("/").at(-1)!;
      drop = (await detail(admin, deliveryId)).delivery;
      expect(drop.lines.reduce((sum, line) => sum + line.quantity, 0)).toBe(35);
      expect(drop.retailTotal).toBe(6570);
      expect(drop.taxEstimate).toMatchObject({ total: 4673, tax: 0 });
      expect(await shopQuantities()).toEqual(expectedShop);
      expect((await stock(admin, bundle.id)) ?? 0).toBe(0);

      await signDelivery(page, "Synthetic shop receiver", "signing-rehearsal");
      expect(
        (await detail(admin, deliveryId)).delivery.acknowledgement?.method,
      ).toBe("drawn");
      expect(
        await downloadEvidence(page, "Download PDF", "rehearsal-delivery.pdf"),
      ).toMatch(/^%PDF-/);
      await page.setViewportSize({ width: 1440, height: 1000 });
    });

    await test.step("Learn CSV, review 24 rows, preserve work and record a short payment", async () => {
      await reportPeriod(page, 1);
      await expect(
        page.getByRole("heading", { name: "Learn this format" }),
      ).toBeVisible();
      await page
        .getByRole("textbox", { name: "Sheet format name" })
        .fill("Rehearsal sales");
      await shot(page, "rehearsal-learn");
      await page
        .getByRole("button", { name: "Save format", exact: true })
        .click();
      const all = page.getByRole("button", { name: "All rows (24)" });
      const decisions = page.getByRole("button", {
        name: "Needs a decision (2)",
      });
      const continueButton = page.getByRole("button", {
        name: "Continue to payment",
      });
      await expect(decisions).toHaveAttribute("aria-pressed", "true");
      await expect(continueButton).toBeDisabled();
      await responsive(page, "sales-books-24-before");
      await page.setViewportSize({ width: 1440, height: 1000 });
      await all.click();
      const exact = page.getByRole("row", { name: "Sheet row 3", exact: true });
      await expect(exact).toBeVisible();
      expect((await exact.boundingBox())!.height).toBeLessThanOrEqual(56);
      expect(
        await exact
          .locator(".resellers-review-clipped")
          .evaluateAll((cells) =>
            cells.every(
              (cell) => getComputedStyle(cell).whiteSpace === "nowrap",
            ),
          ),
      ).toBe(true);
      await expect(
        page
          .getByRole("row", { name: "Sheet row 6", exact: true })
          .locator("[title]")
          .filter({ hasText: /long printed description/ }),
      ).toHaveAttribute("title", sheetBooks[4].description);
      await expect(
        page
          .getByRole("row", { name: "Sheet row 2", exact: true })
          .getByText("$0.88 / $1.00"),
      ).toBeVisible();
      const columns = await exact
        .getByRole("cell")
        .evaluateAll((cells) =>
          cells.map((cell) => cell.getBoundingClientRect().width),
        );
      await exact.getByRole("button", { name: "Edit for sheet row 3" }).click();
      await expect(
        page.getByRole("button", { name: "Change book" }).last(),
      ).toBeVisible();
      expect(
        await exact
          .getByRole("cell")
          .evaluateAll((cells) =>
            cells.map((cell) => cell.getBoundingClientRect().width),
          ),
      ).toEqual(columns);
      await exact
        .getByRole("button", { name: "Hide details for sheet row 3" })
        .click();
      await decisions.click();
      await page
        .getByRole("button", { name: "Mark checked", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Needs a decision (1)" }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Needs a decision (1)" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(continueButton).toBeDisabled();
      const unmatched = page.getByRole("combobox", {
        name: "Find or scan a book",
      });
      await unmatched.fill(c.sku);
      await unmatched.press("Enter");
      await expect(continueButton).toBeEnabled();
      await expect(all).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText("Every row is matched")).toBeVisible();
      await expect(
        page.getByText("The sheet’s total is $0.12 less than the amount due."),
      ).toBeVisible();
      await responsive(page, "sales-books-24-after");
      const firstCard = page.getByRole("listitem", {
        name: "Sheet row 2",
        exact: true,
      });
      await expect(firstCard).toBeVisible();
      await expect(firstCard.getByRole("spinbutton")).toHaveCount(0);
      await firstCard
        .getByRole("button", { name: "Edit for sheet row 2" })
        .click();
      await expect(firstCard.getByRole("spinbutton")).toHaveValue("3");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() =>
        window.scrollTo(0, document.body.scrollHeight - innerHeight - 180),
      );
      await expect(continueButton).toBeInViewport();
      await continueButton.click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(all).toHaveAttribute("aria-pressed", "true");
      await continueButton.click();
      await page.getByRole("radio", { name: "Payment received" }).check();
      await page
        .getByRole("textbox", { name: "Amount received (USD)" })
        .fill("8.00");
      await page.getByRole("button", { name: "Continue to review" }).click();
      await expect(
        page.getByRole("heading", { name: "Review and record" }),
      ).toBeFocused();
      await page
        .getByRole("checkbox", { name: /difference between the printed total/ })
        .check();
      await page.getByRole("checkbox", { name: /short payment/ }).check();
      await responsive(page, "sales-review-24");
      await page
        .getByRole("button", { name: "Record sales and payment", exact: true })
        .click();
      await expect(page.getByText("$4.60 due", { exact: true })).toBeVisible();
      await viewReseller(page);
      await page.setViewportSize({ width: 1440, height: 1000 });
      const state = await assertState(page, [4, 5, 2, 1], 460);
      await expect(
        page.getByText("Partially paid", { exact: true }),
      ).toBeVisible();
      await shot(page, "rehearsal-first-statement");
      const report = state.timeline.find((record) => record.kind === "report")!;
      firstReport = report.reference;
      firstPayment = state.timeline.find(
        (record) => record.kind === "payment",
      )!.reference;
      expect(report).toMatchObject({
        printedTotal: 1248,
        printedDifference: -12,
        totals: { total: 1260, tax: 0 },
      });
      expect(
        report.lines.map((line) => [line.quantity, line.netTotal]),
      ).toEqual([
        [3, 276],
        [1, 119],
        [1, 88],
        [1, 777],
      ]);
      expect(
        report.lines[0].allocations.map(({ quantity, netUnit }) => [
          quantity,
          netUnit,
        ]),
      ).toEqual([
        [2, 88],
        [1, 100],
      ]);
      expect(
        state.account.entries.find((entry) => entry.id === report.id)
          ?.reportPayment,
      ).toEqual({
        status: "partially-paid",
        paidAmount: 800,
        outstanding: 460,
      });
    });

    await test.step("Reuse the learned format and matching decision for XLSX, then overpay", async () => {
      await reportPeriod(page, 2);
      await expect(
        page.getByRole("button", { name: "All rows (24)" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.getByRole("heading", { name: "Learn this format" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("row", { name: "Sheet row 4", exact: true }),
      ).toContainText(c.title.en!);
      await expect(page.getByText("Every row is matched")).toBeVisible();
      await shot(page, "rehearsal-xlsx-matches");
      await page.getByRole("button", { name: "Continue to payment" }).click();
      await page.getByRole("button", { name: "Continue to review" }).click();
      await expect(page.getByText(/sheet’s total is/)).toHaveCount(0);
      await page
        .getByRole("checkbox", { name: /added to the reseller’s balance/ })
        .check();
      await page
        .getByRole("button", { name: "Record sales", exact: true })
        .click();
      await expect(page.getByText("$7.67 due", { exact: true })).toBeVisible();
      await viewReseller(page);
      const state = await assertState(page, [3, 4, 1, 1], 767);
      const report = state.timeline
        .filter((entry) => entry.kind === "report")
        .find((entry) => entry.reference !== firstReport)!;
      secondReport = report.reference;
      expect(report).toMatchObject({
        printedTotal: 307,
        printedDifference: 0,
        totals: { total: 307, tax: 0 },
      });
      expect(report.lines.map((line) => line.netTotal)).toEqual([100, 119, 88]);
      await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();

      await page
        .getByRole("link", { name: "Record payment", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Amount received (USD)" })
        .fill("10.00");
      await page.getByRole("combobox", { name: "Payment method" }).click();
      await page.getByRole("option", { name: "Cash", exact: true }).click();
      await page
        .getByRole("button", { name: "Record payment", exact: true })
        .click();
      await expect(
        page.getByText("$2.33 credit", { exact: true }),
      ).toBeVisible();
      await viewReseller(page);
      const paid = await assertState(page, [3, 4, 1, 1], -233);
      await expect(page.getByText("Paid", { exact: true })).toHaveCount(2);
      standalonePayment = paid.timeline.find(
        (entry) => entry.kind === "payment" && !entry.reportId,
      )!.reference;
      await shot(page, "rehearsal-credit");
    });

    await test.step("Return with two dispositions, adjust in every direction, then void each", async () => {
      await page
        .getByRole("link", { name: "Record a return", exact: true })
        .click();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await scan(page, a.sku);
      await scan(page, a.sku);
      await expect(
        page.getByRole("combobox", { name: "Condition, line 2" }),
      ).toHaveText("Damaged — write off");
      await page.getByRole("button", { name: "Review return" }).click();
      await shot(page, "rehearsal-return");
      await page.getByRole("button", { name: "Record return" }).click();
      await viewReseller(page);
      const restocked = [16, ...expectedShop.slice(1)];
      const afterReturn = await assertState(
        page,
        [1, 4, 1, 1],
        -233,
        restocked,
      );
      const returned = afterReturn.timeline.find(
        (entry) => entry.kind === "return",
      )!;
      if (returned.kind !== "return")
        throw new Error("Expected the saved return");
      expect(
        returned.lines.map((line) => [line.quantity, line.disposition]),
      ).toEqual([
        [1, "restock"],
        [1, "damaged"],
      ]);

      for (const [label, kind, amount, held, balance] of [
        ["Write off copies", "write-off", null, [1, 3, 1, 1], -233],
        ["Charge for missing copies", "charge", null, [0, 3, 1, 1], -133],
        ["Credit the account", "credit", "0.25", [0, 3, 1, 1], -158],
        ["Debit the account", "debit", "0.37", [0, 3, 1, 1], -121],
      ] as const) {
        await page.getByRole("link", { name: "Adjust", exact: true }).click();
        await page
          .getByRole("combobox", { name: "Adjustment", exact: true })
          .click();
        await page.getByRole("option", { name: label, exact: true }).click();
        if (amount)
          await page
            .getByRole("textbox", { name: "Amount (USD)" })
            .fill(amount);
        else await scan(page, kind === "write-off" ? b.sku : a.sku);
        await page
          .getByRole("textbox", { name: "Reason" })
          .fill(`Synthetic ${kind}`);
        await shot(page, `rehearsal-adjust-${kind}`);
        await page.getByRole("button", { name: "Record adjustment" }).click();
        await viewReseller(page);
        const adjusted = await assertState(page, [...held], balance, restocked);
        originalAdjustments.set(
          kind,
          adjusted.timeline.find(
            (entry) =>
              entry.kind === "adjustment" && entry.adjustmentKind === kind,
          )!.reference,
        );
      }
      for (const [reference, label, held, balance, shop] of [
        [secondReport, "sales report", [1, 4, 2, 1], -428, restocked],
        [standalonePayment, "payment", [1, 4, 2, 1], 572, restocked],
        [returned.reference, "return", [3, 4, 2, 1], 572, expectedShop],
        [
          originalAdjustments.get("write-off")!,
          "adjustment",
          [3, 5, 2, 1],
          572,
          expectedShop,
        ],
        [
          originalAdjustments.get("charge")!,
          "adjustment",
          [4, 5, 2, 1],
          472,
          expectedShop,
        ],
        [
          originalAdjustments.get("credit")!,
          "adjustment",
          [4, 5, 2, 1],
          497,
          expectedShop,
        ],
        [
          originalAdjustments.get("debit")!,
          "adjustment",
          [4, 5, 2, 1],
          460,
          expectedShop,
        ],
      ] as const) {
        await voidEntry(page, reference, label);
        await assertState(page, [...held], balance, shop);
      }
      await shot(page, "rehearsal-voids-recorded");
    });

    await test.step("Download and reconcile the current holdings and ledger", async () => {
      const holdings = await downloadEvidence(
        page,
        "Export holdings CSV",
        "rehearsal-holdings.csv",
      );
      const holdingRows = holdings
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) =>
          Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), ([, value]) =>
            value.replaceAll('""', '"'),
          ),
        );
      expect(holdingRows.reduce((sum, row) => sum + Number(row[9]), 0)).toBe(
        32,
      );
      expect(holdingRows.reduce((sum, row) => sum + Number(row[11]), 0)).toBe(
        3708,
      );
      const ledger = await downloadEvidence(
        page,
        "Export account CSV",
        "rehearsal-account.csv",
      );
      const financial = ledger
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) =>
          Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), ([, value]) =>
            value.replaceAll('""', '"'),
          ),
        );
      expect(
        financial.find((row) => row[0] === firstReport)?.slice(6, 10),
      ).toEqual(["1260", "1260", "1260", "partially-paid"]);
      expect(financial.at(-1)?.[8]).toBe("460");
      expect(
        await downloadEvidence(
          page,
          "Statement of account (PDF)",
          "rehearsal-statement.pdf",
        ),
      ).toMatch(/^%PDF-/);
    });

    await test.step("Cashier delivers, signs and returns, and reader sees no actions or documents", async () => {
      const cashierRecords = await asResellerRole(
        admin,
        browser,
        "cashier",
        async (cashier) => {
          await cashier.goto(`/staff/resellers#resellers/${reseller.id}`);
          for (const action of [
            "Record opening balance",
            "Record sales and payment",
            "Record payment",
            "Adjust",
            "Statement of account (PDF)",
          ])
            await expect(
              cashier.getByRole("link", { name: action, exact: true }),
            ).toHaveCount(0);
          await cashier
            .getByRole("link", { name: "Deliver books", exact: true })
            .click();
          await cashier
            .getByRole("button", { name: "Continue to books" })
            .click();
          await scan(cashier, b.sku);
          await cashier
            .getByRole("button", { name: "Review delivery" })
            .click();
          await expect(
            cashier.getByText("$1.19", { exact: true }).first(),
          ).toBeVisible();
          await cashier
            .getByRole("button", { name: "Record delivery", exact: true })
            .click();
          await expect(
            cashier.getByRole("heading", { name: "Consignment delivery note" }),
          ).toBeVisible();
          const deliveryId = new URL(cashier.url()).hash.split("/").at(-1)!;
          const delivered = (await detail(admin, deliveryId)).delivery;
          expect(await stock(admin, b.id)).toBe(14);
          await signDelivery(
            cashier,
            "Synthetic cashier handover",
            "signing-rehearsal-cashier",
          );
          await cashier.goto(`/staff/resellers#resellers/${reseller.id}`);
          await cashier
            .getByRole("link", { name: "Record a return", exact: true })
            .click();
          await cashier
            .getByRole("button", { name: "Continue", exact: true })
            .click();
          await scan(cashier, b.sku);
          await cashier.getByRole("button", { name: "Review return" }).click();
          await cashier.getByRole("button", { name: "Record return" }).click();
          await viewReseller(cashier);
          const result = await account(admin, reseller.id);
          expect(result.account.balance).toBe(460);
          expect(
            result.holdings.find((item) => item.productId === b.id)?.held,
          ).toBe(5);
          expect(await stock(admin, b.id)).toBe(15);
          await shot(cashier, "rehearsal-cashier");
          return {
            delivery: delivered,
            returned: result.timeline.find(
              (entry) => entry.kind === "return" && !entry.voidedAt,
            )!,
          };
        },
      );

      await asResellerRole(admin, browser, "reader", async (reader) => {
        await reader.goto(`/staff/resellers#resellers/${reseller.id}`);
        await expect(
          reader.getByRole("heading", { name: "Books held" }),
        ).toBeVisible();
        for (const action of [
          "Deliver books",
          "Record a return",
          "Record payment",
          "Record sales and payment",
          "Adjust",
          "Export holdings CSV",
          "Export account CSV",
          "Statement of account (PDF)",
        ])
          await expect(
            reader.getByRole("link", { name: action, exact: true }),
          ).toHaveCount(0);
        await expect(
          reader.getByRole("button", { name: /^Void / }),
        ).toHaveCount(0);
        await reader
          .getByRole("link", { name: drop.reference, exact: true })
          .click();
        await expect(
          reader.getByRole("heading", { name: "Consignment delivery note" }),
        ).toBeVisible();
        await expect(
          reader.getByRole("link", {
            name: /Print|Download PDF|Collect signature/,
          }),
        ).toHaveCount(0);
        await shot(reader, "rehearsal-reader");
      });

      // Separate Chromium contexts do not always move OS focus between windows.
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await voidEntry(page, cashierRecords.returned.reference, "return");
      await assertState(page, [4, 6, 2, 1], 460, [
        15,
        14,
        ...expectedShop.slice(2),
      ]);
      await page
        .getByRole("link", {
          name: cashierRecords.delivery.reference,
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: "Void delivery", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "Void delivery" });
      await dialog
        .getByRole("textbox", { name: "Reason" })
        .fill("The synthetic handover books were returned.");
      await dialog.getByRole("checkbox", { name: /physically back/i }).check();
      await dialog.getByRole("button", { name: "Confirm void" }).click();
      await expect(page.getByText("Voided", { exact: true })).toBeVisible();
      await page
        .getByRole("link", { name: "Back to reseller", exact: true })
        .click();
      await assertState(page, [4, 5, 2, 1], 460);
    });
    await test.step("Edit a quantity with 40 rows in view", async () => {
      await startSales(page, reseller);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      const largerSheet = periodSheet(
        [...sheetBooks, ...sheetBooks.slice(4, 20)],
        2,
        "xlsx",
      );
      largerSheet.name = "timing.xlsx";
      await page
        .getByLabel("Add sales sheet", { exact: true })
        .setInputFiles(largerSheet);
      await trackAttachment(page, largerSheet.name, admin);
      await page
        .getByRole("button", { name: "Read sales sheet", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "All rows (40)" }),
      ).toHaveAttribute("aria-pressed", "true");
      const quantity = page.getByRole("spinbutton", {
        name: `Copies sold, ${b.title.en}`,
        exact: true,
      });
      await quantity.focus();
      const timings = await quantity.evaluate(async (input) => {
        const samples: number[] = [];
        for (const key of ["ArrowUp", "ArrowDown", "ArrowUp", "ArrowDown"]) {
          const start = performance.now();
          input.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true }),
          );
          await new Promise(requestAnimationFrame);
          samples.push(performance.now() - start);
        }
        return samples;
      });
      await expect(quantity).toHaveValue("1");
      await expect(quantity).toBeFocused();
      await expect(page.locator(".resellers-review-summary")).toContainText(
        "$3.07",
      );
      await writeFile(
        `${screens}/rehearsal-quantity-timings.json`,
        JSON.stringify({ rows: 40, millisecondsToFrame: timings }),
      );
    });
    await test.step("Reopen the remaining lots by voiding the first period and the opening balance", async () => {
      await page
        .getByRole("link", { name: "Back to reseller", exact: true })
        .click();
      await voidEntry(page, firstReport, "sales report");
      await assertState(page, [7, 6, 3, 2], -800);
      await voidEntry(page, firstPayment, "payment");
      await assertState(page, [7, 6, 3, 2], 0);
      await page
        .getByRole("link", { name: openingReference, exact: true })
        .click();
      await page.getByRole("button", { name: "Void opening balance" }).click();
      const dialog = page.getByRole("dialog", { name: "Void opening balance" });
      await expect(
        dialog.getByRole("checkbox", { name: /physically back/i }),
      ).toHaveCount(0);
      await dialog
        .getByRole("textbox", { name: "Reason" })
        .fill("Reverse the examples already held at the start.");
      await dialog.getByRole("button", { name: "Confirm void" }).click();
      await expect(
        page.getByText("Opening balance voided.", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("link", { name: "Back to reseller", exact: true })
        .click();
      await assertState(page, [5, 5, 3, 2], 0);
    });
    expect(unexpected).toEqual([]);
  });
});
