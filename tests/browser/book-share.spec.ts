import { brandFilename } from "../../src/domain/brand-filename";
import {
  bookShareStoragePrefix,
  browserOrigin,
  testBrand,
} from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((s) => s.includes("="))
    .map((s) => {
      const i = s.indexOf("=");
      return [s.slice(0, i), s.slice(i + 1)];
    }),
);
const installationDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: testBrand.operations.timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };
async function login(request: APIRequestContext) {
  expect(
    (
      await request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
}
async function op(request: APIRequestContext, op: string, data: unknown) {
  const res = await request.post("/shop-api/operations", {
    headers,
    data: { op, data },
  });
  expect(res.ok(), await res.text()).toBe(true);
}
async function fixture(request: APIRequestContext, tag: string) {
  const id = crypto.randomUUID(),
    sku = `BETA-SHARE-${tag}-${id.slice(0, 8)}`;
  const p = product({
    id,
    sku,
    title: { en: `Book Share ${tag}`, km: "សៀវភៅសម្រាប់ចែកជូន" },
    slug: { en: sku.toLowerCase(), km: sku.toLowerCase() },
    barcodes: [sku],
    bookLanguage: "km",
  });
  await op(request, "product", {
    product: p,
    create: true,
    initialStock: 20,
    stockReason: "Synthetic Book Share fixture",
  });
  return p;
}
async function stock(request: APIRequestContext, id: string) {
  const data = await (await request.get("/shop-api/staff", { headers })).json();
  return data.stock.find((s: any) => s.product_id === id).on_hand;
}

test("staff records a free multi-book giveaway, recovers a lost response once, reports and reverses stock", async ({
  page,
}) => {
  await login(page.request);
  const a = await fixture(page.request, "conference"),
    b = await fixture(page.request, "ministry");
  const reference = `Synthetic share ${crypto.randomUUID()}`;
  const shots = ".local/book-share";
  await mkdir(shots, { recursive: true });
  let entryId = "";
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/staff");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Give books through Book Share" }),
    ).toBeVisible();
    await page
      .getByLabel("Recipient ministry / organization", { exact: true })
      .fill("Synthetic Conference Ministry");
    await page
      .getByLabel("Conference / reference", { exact: true })
      .fill(reference);
    await page.getByLabel("Find or scan a book", { exact: true }).fill(a.sku);
    await page
      .getByLabel("Find or scan a book", { exact: true })
      .press("Enter");
    await page
      .getByRole("spinbutton", {
        name: `Quantity for ${a.title.en}`,
        exact: true,
      })
      .fill("3");
    await page.getByLabel("Find or scan a book", { exact: true }).fill(b.sku);
    await page.getByRole("option").filter({ hasText: b.sku }).click();
    await page
      .getByRole("spinbutton", {
        name: `Quantity for ${b.title.en}`,
        exact: true,
      })
      .fill("2");
    await page
      .getByLabel("Staff notes", { exact: true })
      .fill("Synthetic giveaway fixture. Always free.");
    await page
      .getByRole("heading", { name: "Books to give", exact: true })
      .click();
    await expect(page.locator(".book-share-save")).toContainText(
      "5 books · Free",
    );
    await expect(page.locator(".book-share-entry")).toContainText(
      "Payment due: $0.00",
    );
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator(".book-share-entry").screenshot({
        path: `${shots}/entry-${width}.png`,
        style:
          ".workspace-head, .staff > aside { visibility: hidden !important; }",
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await page.reload();
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    await expect(
      page.getByLabel("Recipient ministry / organization", { exact: true }),
    ).toHaveValue("Synthetic Conference Ministry");
    await expect(page.locator(".book-share-save")).toContainText(
      "5 books · Free",
    );
    let loseResponse = true;
    await page.route("**/shop-api/book-share", async (route) => {
      if (!loseResponse || route.request().method() !== "POST")
        return route.continue();
      loseResponse = false;
      entryId = route.request().postDataJSON().key;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Record free giveaway", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Retry saved request", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Recipient ministry / organization", { exact: true }),
    ).toBeDisabled();
    expect(await stock(page.request, a.id)).toBe(17);
    await page.reload();
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Retry saved request", exact: true })
      .click();
    await expect(page.locator(".book-share-success")).toContainText("5 books");
    expect(await stock(page.request, a.id)).toBe(17);
    expect(await stock(page.request, b.id)).toBe(18);
    await page
      .getByRole("button", { name: "Book Share report", exact: true })
      .click();
    await page
      .getByLabel("Recipient / conference", { exact: true })
      .fill(reference);
    await expect(page.locator(".staff-summary")).toContainText("Giveaways1");
    await expect(page.locator(".book-share-history")).toContainText(
      "3 × Book Share conference",
    );
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Export Book Share CSV", exact: true })
      .click();
    expect((await download).suggestedFilename()).toBe(brandFilename("book-share.csv"));
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.locator(".book-share").screenshot({
        path: `${shots}/report-${width}.png`,
        style:
          ".workspace-head, .staff > aside { visibility: hidden !important; }",
      });
    }
    await page
      .getByRole("button", { name: "Reverse entry", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Reverse and restore stock",
        exact: true,
      }),
    ).toBeDisabled();
    await page
      .getByLabel("Reversal reason", { exact: true })
      .fill("Synthetic test books never left the shop");
    await page
      .getByLabel("All listed books are physically back in stock.", {
        exact: true,
      })
      .check();
    await page
      .getByRole("button", { name: "Reverse and restore stock", exact: true })
      .click();
    await expect(page.locator(".book-share-success")).toContainText(
      "Entry reversed",
    );
    await expect(page.locator(".staff-summary")).toContainText(
      "Reversed entries1",
    );
    expect(await stock(page.request, a.id)).toBe(20);
  } finally {
    if (entryId)
      await page.request.post("/shop-api/book-share/reverse", {
        headers,
        data: {
          id: entryId,
          reason: "Synthetic test books never left the shop",
          stockReturned: true,
        },
      });
    for (const p of [a, b]) {
      const data = await (
        await page.request.get("/shop-api/staff", { headers })
      ).json();
      await op(page.request, "product", {
        product: {
          ...data.products.find((x: any) => x.id === p.id),
          active: false,
        },
      });
    }
  }
});

test("Book Share combobox supports keyboard choice, scan retries, empty results and disabled stock", async ({
  page,
}) => {
  await login(page.request);
  const prefix = "Finder" + crypto.randomUUID().slice(0, 8);
  const a = await fixture(page.request, `${prefix} alpha`);
  const b = await fixture(page.request, `${prefix} beta`);
  const zero = await fixture(page.request, `${prefix} zero`);
  await op(page.request, "stock", {
    productId: zero.id,
    quantity: -20,
    key: crypto.randomUUID(),
    reason: "Synthetic empty stock",
  });
  try {
    await page.goto("/staff");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    const input = page.getByRole("combobox", {
      name: "Find or scan a book",
      exact: true,
    });
    await input.fill(prefix);
    await expect(page.getByRole("listbox")).toBeVisible();
    const emptyStock = page.getByRole("option").filter({ hasText: zero.sku });
    await expect(emptyStock).toHaveAttribute("aria-disabled", "true");
    await mkdir(".local/staff-order-workflows", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({
        path: `.local/staff-order-workflows/book-finder-${width}.png`,
      });
      const box = await page.getByRole("listbox").boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    await input.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(input).toHaveValue(prefix);
    await page
      .getByRole("button", { name: "Show matching books", exact: true })
      .click();
    await input.press("ArrowDown");
    // Responsive screenshots can leave the pointer over a different option.
    // Choose alpha explicitly by keyboard before testing two scans of beta.
    const alphaId = await page
      .getByRole("option")
      .filter({ hasText: a.sku })
      .getAttribute("id");
    for (
      let i = 0;
      i < 3 && (await input.getAttribute("aria-activedescendant")) !== alphaId;
      i++
    )
      await input.press("ArrowDown");
    await expect(input).toHaveAttribute("aria-activedescendant", alphaId!);
    await input.press("Enter");
    await expect(page.locator(".book-share-lines > li")).toHaveCount(1);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.fill(b.sku);
    await input.press("Enter");
    await input.fill(b.sku);
    await input.press("Enter");
    await expect(
      page.getByRole("spinbutton", {
        name: `Quantity for ${b.title.en}`,
        exact: true,
      }),
    ).toHaveValue("2");
    await input.fill(zero.sku);
    await input.press("Enter");
    await expect(page.locator(".book-share-entry [role=alert]")).toContainText(
      "no available stock",
    );
    await input.fill("NO-SUCH-BOOK-FINDER");
    await expect(
      page.getByRole("status").filter({ hasText: "No matching tracked books" }),
    ).toBeVisible();
    await input.press("Enter");
    await expect(page.locator(".book-share-lines > li")).toHaveCount(2);
  } finally {
    for (const p of [a, b, zero]) {
      const data = await (
        await page.request.get("/shop-api/staff", { headers })
      ).json();
      await op(page.request, "product", {
        product: {
          ...data.products.find((item: any) => item.id === p.id),
          active: false,
        },
      });
    }
  }
});
test("API enforces anonymous, cashier and reader boundaries and rejects price/stock bypasses", async ({
  page,
  playwright,
}) => {
  await login(page.request);
  const p = await fixture(page.request, "permissions");
  const ids: string[] = [];
  const roles: Record<string, APIRequestContext> = {};
  const password = `Local-test-only-${crypto.randomUUID()}`;
  try {
    for (const role of ["cashier", "reader"]) {
      const email = `${role}-${crypto.randomUUID()}@example.test`;
      const response = await page.request.post("/api/users", {
        headers,
        data: { name: "Synthetic Book Share role", email, password, role },
      });
      expect(response.ok()).toBe(true);
      ids.push((await response.json()).doc.id);
      const request = await playwright.request.newContext({
        baseURL,
      });
      await request.post("/api/users/login", {
        headers,
        data: { email, password },
      });
      roles[role] = request;
    }
    const payload = {
      key: crypto.randomUUID(),
      givenOn: installationDay.format(new Date()),
      recipient: "Synthetic restricted recipient",
      reference: crypto.randomUUID(),
      items: [{ productId: p.id, quantity: 1 }],
    };
    const anon = await playwright.request.newContext({
      baseURL,
    });
    expect((await anon.get("/shop-api/book-share", { headers })).status()).toBe(
      401,
    );
    expect(
      (
        await anon.post("/shop-api/book-share", { headers, data: payload })
      ).status(),
    ).toBe(401);
    await anon.dispose();
    expect(
      (
        await roles.reader.post("/shop-api/book-share", {
          headers,
          data: payload,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await roles.cashier.post("/shop-api/book-share", {
          headers,
          data: { ...payload, price: 0 },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await roles.cashier.post("/shop-api/book-share", {
          headers,
          data: payload,
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await roles.cashier.post("/shop-api/book-share/reverse", {
          headers,
          data: { id: payload.key, reason: "Test", stockReturned: true },
        })
      ).status(),
    ).toBe(403);
    const own = await (
      await roles.cashier.get("/shop-api/book-share", { headers })
    ).json();
    expect(own.scope).toBe("own");
    expect(own.count).toBe(1);
    const redacted = await (
      await roles.reader.get("/shop-api/book-share", { headers })
    ).json();
    expect(redacted.privateDetails).toBe(false);
    expect(redacted.byRecipient).toEqual([]);
    expect(redacted.records.some((r: any) => "recipient" in r)).toBe(false);
    expect(
      (
        await roles.reader.get("/shop-api/book-share?q=Synthetic", { headers })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post("/shop-api/book-share", {
          headers: { Origin: "https://untrusted.example" },
          data: payload,
        })
      ).status(),
    ).toBe(403);
    await page.request.post("/shop-api/book-share/reverse", {
      headers,
      data: {
        id: payload.key,
        reason: "Synthetic fixture returned",
        stockReturned: true,
      },
    });
  } finally {
    for (const request of Object.values(roles)) await request.dispose();
    for (const id of ids)
      await page.request.patch(`/api/users/${id}`, {
        headers,
        data: { disabled: true },
      });
    const data = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    await op(page.request, "product", {
      product: {
        ...data.products.find((x: any) => x.id === p.id),
        active: false,
      },
    });
  }
});

test("shortage and browser storage failures retain inputs; report outages hide stale totals", async ({
  page,
}) => {
  await login(page.request);
  const p = await fixture(page.request, "recovery");
  const reference = `Synthetic recovery ${crypto.randomUUID()}`;
  let entryId = "";
  try {
    await page.goto("/staff");
    await page
      .locator(".workspace-nav")
      .getByRole("button", { name: "Book Share", exact: true })
      .click();
    await page
      .getByLabel("Recipient ministry / organization", { exact: true })
      .fill("Synthetic recovery ministry");
    await page
      .getByLabel("Conference / reference", { exact: true })
      .fill(reference);
    await page.getByLabel("Find or scan a book", { exact: true }).fill(p.sku);
    await page
      .getByLabel("Find or scan a book", { exact: true })
      .press("Enter");
    const quantity = page.getByRole("spinbutton", {
      name: `Quantity for ${p.title.en}`,
      exact: true,
    });
    await quantity.fill("21");
    let requests = 0;
    page.on("request", (r) => {
      if (
        new URL(r.url()).pathname === "/shop-api/book-share" &&
        r.method() === "POST"
      ) {
        requests++;
        entryId = r.postDataJSON().key;
      }
    });
    await page
      .getByRole("button", { name: "Record free giveaway", exact: true })
      .click();
    await expect(page.locator(".book-share-entry [role=alert]")).toContainText(
      "Not enough available stock",
    );
    await expect(quantity).toHaveValue("21");
    await expect(quantity).toBeEnabled();
    expect(await stock(page.request, p.id)).toBe(20);
    await quantity.fill("1");
    await quantity.press("Tab");
    await page.evaluate(({ bookShareStoragePrefix }) => {
      const original = Storage.prototype.setItem;
      (window as any).restoreShareStorage = () => {
        Storage.prototype.setItem = original;
      };
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith(bookShareStoragePrefix))
          throw new DOMException("Synthetic quota", "QuotaExceededError");
        original.call(this, key, value);
      };
    }, { bookShareStoragePrefix });
    await page
      .getByRole("button", { name: "Record free giveaway", exact: true })
      .click();
    await expect(page.locator(".book-share-entry [role=alert]")).toContainText(
      "Nothing was sent",
    );
    expect(requests).toBe(1);
    expect(await stock(page.request, p.id)).toBe(20);
    await page.evaluate(() => (window as any).restoreShareStorage());
    await page
      .getByRole("button", { name: "Record free giveaway", exact: true })
      .click();
    await expect(page.locator(".book-share-success")).toContainText("1 book");
    expect(await stock(page.request, p.id)).toBe(19);
    let fail = true;
    await page.route("**/shop-api/book-share?*", (r) =>
      fail
        ? r.fulfill({ status: 503, json: { error: "Synthetic report outage" } })
        : r.continue(),
    );
    await page
      .getByRole("button", { name: "Book Share report", exact: true })
      .click();
    await page
      .getByLabel("Recipient / conference", { exact: true })
      .fill(reference);
    await expect(page.locator(".book-share [role=alert]")).toContainText(
      "Synthetic report outage",
    );
    await expect(page.locator(".book-share .staff-summary")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Export Book Share CSV", exact: true }),
    ).toBeDisabled();
    fail = false;
    await page
      .getByRole("button", { name: "Refresh report", exact: true })
      .click();
    await expect(page.locator(".book-share .staff-summary")).toContainText(
      "Books given1",
    );
    await page
      .getByLabel("Recipient / conference", { exact: true })
      .fill(crypto.randomUUID());
    await expect(
      page.getByRole("heading", {
        name: "No Book Share entries in this view",
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    if (entryId)
      await page.request.post("/shop-api/book-share/reverse", {
        headers,
        data: {
          id: entryId,
          reason: "Synthetic fixture returned",
          stockReturned: true,
        },
      });
    const data = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    await op(page.request, "product", {
      product: {
        ...data.products.find((x: any) => x.id === p.id),
        active: false,
      },
    });
  }
});

test("keeps the installation date and draft, then hands minimized Undo to a guarded dialog", async ({
  page,
}) => {
  await login(page.request);
  const book = await fixture(page.request, "dialog");
  const clock = new Date("2026-11-30T17:05:00Z");
  const initialDay = installationDay.format(clock);
  const selectedDay = `${initialDay.slice(0, 7)}-02`;
  const monthDate = new Date(`${initialDay}T00:00:00Z`);
  const month = new Intl.DateTimeFormat("en", {
    month: "long",
    timeZone: "UTC",
  }).format(monthDate);
  const week = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const weekStart = testBrand.operations.weekStartsOn;
  let reverseStarted = false;
  const allowReverse = Promise.withResolvers<void>();
  const review = process.env.STAFF_SDK_REVIEW;
  const width = Number(process.env.STAFF_SDK_REVIEW_WIDTH || 390);
  page.setDefaultTimeout(8000);
  try {
    await page.setViewportSize({ width, height: 680 });
    await page.clock.setFixedTime(clock);
    await page.goto("/staff");
    await expect(
      page.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    if (width <= 1000) await menu.click();
    if (review)
      await page.addStyleTag({
        content: "nextjs-portal { display: none !important }",
      });
    await page
      .getByRole("navigation", { name: "Workspace sections" })
      .getByRole("button", { name: "Book Share", exact: true })
      .click();

    const date = page.getByRole("button", { name: "Date given", exact: true });
    await expect(date).toHaveText(initialDay);
    await date.click();
    const grid = page.getByRole("grid", {
      name: `${month} ${monthDate.getUTCFullYear()}`,
    });
    await expect(grid).toBeVisible();
    await expect(grid.getByRole("columnheader")).toHaveText([
      ...week.slice(weekStart),
      ...week.slice(0, weekStart),
    ]);
    if (review)
      await page.screenshot({
        path: `${review}/date-field-${width}.png`,
        animations: "disabled",
      });
    await grid
      .getByRole("button", { name: new RegExp(`${month} 2nd,`) })
      .click();
    await expect(date).toHaveText(selectedDay);

    const recipient = page.getByLabel("Recipient ministry / organization");
    await recipient.fill("Synthetic overlay recipient");
    const search = page.getByRole("combobox", { name: "Find or scan a book" });
    await search.fill(book.sku);
    await expect(
      page.getByRole("option").filter({ hasText: book.sku }),
    ).toBeVisible();
    if (review)
      await page.screenshot({
        path: `${review}/combobox-${width}.png`,
        animations: "disabled",
      });
    await search.press("Enter");
    const quantity = page.getByRole("spinbutton", {
      name: `Quantity for ${book.title.en}`,
    });
    await expect(quantity).toHaveValue("1");

    const discard = page.getByRole("button", { name: "Discard draft" });
    await discard.click();
    const confirmation = page.getByRole("alertdialog", {
      name: "Discard this Book Share draft?",
    });
    await expect(
      confirmation.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    if (review)
      await page.screenshot({
        path: `${review}/confirmation-${width}.png`,
        animations: "disabled",
      });
    await page.keyboard.press("Escape");
    await expect(confirmation).toBeHidden();
    await expect(discard).toBeFocused();
    await expect(recipient).toHaveValue("Synthetic overlay recipient");
    await expect(date).toHaveText(selectedDay);
    await expect(quantity).toHaveValue("1");

    await page.route("**/shop-api/book-share", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const data = route.request().postDataJSON();
      expect(data.givenOn).toBe(selectedDay);
      expect(data.items).toEqual([{ productId: book.id, quantity: 1 }]);
      await route.fulfill({ json: { id: data.key, status: "recorded" } });
    });
    await page.route("**/shop-api/book-share/reverse", async (route) => {
      reverseStarted = true;
      await allowReverse.promise;
      await route.fulfill({ json: { status: "reversed" } });
    });
    await page.getByRole("button", { name: "Record free giveaway" }).click();
    await page.getByRole("button", { name: "Minimize notification" }).click();
    const undo = page.getByRole("button", { name: "Undo available" });
    await undo.click();
    const action = page.getByRole("button", { name: "Undo giveaway" });
    await expect(action).toBeVisible();
    if (review)
      await page.screenshot({
        path: `${review}/feedback-popover-${width}.png`,
        animations: "disabled",
      });
    await action.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "Reverse Book Share entry",
    });
    const close = dialog.getByRole("button", { name: "Close" });
    await expect(close).toBeFocused();
    if (review)
      await page.screenshot({
        path: `${review}/book-share-dialog-${width}.png`,
        animations: "disabled",
      });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(undo).toBeFocused();

    await undo.press("Enter");
    await action.press("Enter");
    await dialog
      .getByLabel("Reversal reason")
      .fill("Synthetic physical return");
    await dialog.getByRole("checkbox").check();
    await dialog
      .getByRole("button", { name: "Reverse and restore stock" })
      .click();
    await expect.poll(() => reverseStarted).toBe(true);
    await page.keyboard.press("Escape");
    await page.mouse.click(2, 2);
    await expect(dialog).toBeVisible();
    await expect(close).toBeDisabled();
    allowReverse.resolve();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Book Share", exact: true }),
    ).toBeFocused();
  } finally {
    allowReverse.resolve();
    const data = await (
      await page.request.get("/shop-api/staff", { headers })
    ).json();
    await op(page.request, "product", {
      product: {
        ...data.products.find((item: any) => item.id === book.id),
        active: false,
      },
    });
  }
});
