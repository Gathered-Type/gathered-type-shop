import { cartKey } from "./shop-fixture";
import { expect, test, type Page, type Route } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { stabilityOrder } from "./staff-stability-fixtures";

declare global {
  interface Window {
    loadingShift?: number;
    loadingRevealed?: boolean;
    progressStarts?: number;
  }
}

const shots = ".impeccable/review/loading-states";
const env = Object.fromEntries(
  (await readFile(".env", "utf8")).split("\n").flatMap((line) => {
    const i = line.indexOf("=");
    return i > 0 ? [[line.slice(0, i), line.slice(i + 1)]] : [];
  }),
);

function deferred() {
  return Promise.withResolvers<void>();
}

function announcement(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

async function reveal(page: Page, label: string) {
  const status = announcement(page, label);
  await expect(status).toHaveCount(1);
  await expect(status).toHaveCSS("position", "absolute");
  const visual = status.locator("..").locator(".ui-loading-reveal");
  await expect(visual).toHaveCSS("opacity", "1");
  await expect(visual).toHaveAttribute("aria-hidden", "true");
  await expect(visual.locator("..")).toHaveAttribute("aria-busy", "true");
  return visual;
}

async function screenshot(page: Page, name: string) {
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, animations: "allow" });
}

async function watchShift(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const doc = window;
    doc.loadingShift = 0;
    new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[])
        if (!entry.hadRecentInput) doc.loadingShift! += entry.value;
    }).observe({ type: "layout-shift" });
  });
}

async function assertShift(page: Page, name: string) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const shift = await page.evaluate(() => window.loadingShift ?? 0);
  test.info().annotations.push({
    type: "layout shift",
    description: `${name}: ${shift}`,
  });
  expect(shift, name).toBeLessThan(0.02);
}

test("a fast protected order retry never reveals its indicator", async ({
  page,
}) => {
  const order = stabilityOrder();
  let available = false;
  await page.route("**/shop-api/payments/check", (route) =>
    route.fulfill({ json: {} }),
  );
  await page.route("**/shop-api/orders/*", (route) =>
    available
      ? route.fulfill({ json: order })
      : route.fulfill({
          status: 503,
          json: { error: "Fixture temporarily unavailable" },
        }),
  );
  await page.goto(`/en/orders/${order.id}#fixture-token`);
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await page.evaluate(() => {
    const win = window;
    win.loadingRevealed = false;
    document.addEventListener("animationstart", (event) => {
      if (event.animationName === "ui-loading-reveal")
        win.loadingRevealed = true;
    });
  });
  available = true;
  await retry.click();
  await expect(page.locator(".receipt-heading")).toContainText(order.reference);
  expect(await page.evaluate(() => window.loadingRevealed)).toBe(false);
});

for (const width of [390, 1440]) {
  test(`protected order preserves the viewport at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const locale = width === 390 ? "km" : "en";
    if (locale === "km") await page.emulateMedia({ reducedMotion: "reduce" });
    const gate = deferred();
    const order = stabilityOrder();
    await page.route("**/shop-api/orders/*", async (route) => {
      await gate.promise;
      await route.fulfill({ json: order });
    });
    try {
      await page.goto(`/${locale}/orders/${order.id}#fixture-token`);
      const label =
        locale === "en" ? "Loading your order…" : "កំពុងផ្ទុកព័ត៌មានបញ្ជាទិញ…";
      const visual = await reveal(page, label);
      const sweep = await visual
        .locator(".ui-skeleton")
        .first()
        .evaluate(
          (element) => getComputedStyle(element, "::after").animationName,
        );
      expect(sweep).toBe(locale === "km" ? "none" : "ui-loading-sweep");
      await screenshot(page, `order-before-${width}`);
      await watchShift(page);
      gate.resolve();
      await expect(page.locator(".receipt-heading")).toContainText(
        order.reference,
      );
      await expect(announcement(page, label)).toHaveCount(0);
      await assertShift(page, `order ${width}`);
      await screenshot(page, `order-after-${width}`);
    } finally {
      gate.resolve();
    }
  });

  test(`cart preserves the viewport at ${width}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const locale = width === 390 ? "km" : "en";
    const { products } = await (await request.get("/shop-api/catalog")).json();
    const book = products.find(
      (item: {
        active: boolean;
        price: number;
        available: number;
        ebookOnly?: boolean;
        visible: string[];
      }) =>
        item.active &&
        item.price > 0 &&
        item.available > 0 &&
        !item.ebookOnly &&
        item.visible.includes(locale),
    );
    await page.addInitScript(({ value: id, cartKey }) => {
      localStorage.setItem(
        cartKey,
        JSON.stringify([{ productId: id, quantity: 1 }]),
      );
    }, { value: book.id, cartKey });
    const scripts = deferred();
    const quote = deferred();
    await page.route("**/_next/static/**", async (route) => {
      if (route.request().resourceType() === "script") await scripts.promise;
      await route.continue();
    });
    await page.route("**/shop-api/quote", async (route) => {
      await quote.promise;
      await route.continue();
    });
    try {
      await page.goto(`/${locale}/favorites`, { waitUntil: "commit" });
      await reveal(
        page,
        locale === "en" ? "Loading your books…" : "កំពុងផ្ទុកសៀវភៅ…",
      );
      await screenshot(page, `cart-before-${width}`);
      await watchShift(page);
      scripts.resolve();
      await reveal(page, locale === "en" ? "Calculating…" : "កំពុងគណនា…");
      quote.resolve();
      const item = page.locator(".cart-list article");
      await expect(item).toContainText(book.title[locale] || book.title.en);
      await expect(page.locator(".cart-total .button")).toHaveJSProperty(
        "tagName",
        "A",
      );
      await assertShift(page, `cart ${width}`);
      await screenshot(page, `cart-after-${width}`);
    } finally {
      scripts.resolve();
      quote.resolve();
    }
  });

  for (const screen of [
    {
      name: "Customers",
      path: "**/shop-api/customers?*",
      label: "Loading customers…",
      loaded: "Customers table",
      hash: "customers",
    },
    {
      name: "Resellers",
      path: "**/shop-api/resellers",
      label: "Loading resellers…",
      loaded: "Resellers",
      hash: "resellers",
    },
  ]) {
    test(`${screen.name} keeps the workspace stable at ${width}`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      page.setDefaultTimeout(10_000);
      const gate = deferred();
      if (screen.hash === "customers") {
        await page.route(
          (url) => url.pathname === "/shop-api/staff",
          (route) =>
            route.fulfill({
              json: {
                actor: { id: "synthetic-manager", role: "manager" },
                products: [],
                orders: [],
                sessions: [],
                jobs: [],
                worklist: [],
                sponsorshipOrders: [],
              },
            }),
        );
        await page.route("**/shop-api/resellers", (route) =>
          route.fulfill({ json: {} }),
        );
        await page.route(screen.path, async (route) => {
          await gate.promise;
          await route.fulfill({
            json: {
              total: 30,
              customers: Array.from({ length: 30 }, (_, index) => ({
                id: `customer-${index}`,
                data: {
                  name: `Fixture customer ${index + 1}`,
                  phone: "+12025550100",
                },
                orderCount: 2,
                paidTotal: 500,
              })),
            },
          });
        });
      } else {
        const login = await page.request.post("/api/users/login", {
          headers: { Origin: new URL(baseURL!).origin },
          data: {
            email: env.BOOTSTRAP_EMAIL,
            password: env.BOOTSTRAP_PASSWORD,
          },
        });
        expect(login.ok()).toBe(true);
        await page.route(screen.path, async (route) => {
          await gate.promise;
          await route.continue();
        });
      }
      try {
        await page.goto(
          screen.hash === "resellers" ? "/staff#resellers" : "/staff",
        );
        if (screen.hash === "customers") {
          if (width < 1000)
            await page
              .getByRole("button", { name: "Menu", exact: true })
              .click();
          await page
            .locator(".workspace-nav")
            .getByRole("button", { name: "Customers", exact: true })
            .click();
        }
        await reveal(page, screen.label);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
        await screenshot(page, `${screen.hash}-before-${width}`);
        await watchShift(page);
        gate.resolve();
        if (screen.hash === "customers")
          await expect(
            page.getByRole("region", { name: screen.loaded, exact: true }),
          ).toBeVisible();
        else
          await expect(
            page.getByRole("heading", { name: "All resellers" }),
          ).toBeVisible();
        await assertShift(page, `${screen.hash} ${width}`);
        await screenshot(page, `${screen.hash}-after-${width}`);
      } finally {
        gate.resolve();
      }
    });
  }
}

test("storefront progress handles links, history, searches and a stalled navigation", async ({
  page,
}) => {
  test.setTimeout(30_000);
  await page.goto("/en");
  const line = page.locator(".shop-navigation-progress");
  const hold = deferred();
  let intercepted = deferred();
  const once = async (route: Route) => {
    if (route.request().headers().rsc) {
      intercepted.resolve();
      await hold.promise;
    }
    await route.continue();
  };
  await page.route((url) => url.pathname === "/en/favorites", once);
  const cart = page.locator("a.cart-link").first();
  await expect(cart).toBeVisible();
  await cart.click();
  try {
    await intercepted.promise;
    await expect(line).toHaveAttribute("data-phase", "pending");
    await expect(line).toHaveCSS("opacity", "1");
    await screenshot(page, "navigation-line");
  } finally {
    hold.resolve();
  }
  await expect(page).toHaveURL(/\/en\/favorites/);
  await expect(line).not.toHaveAttribute("data-phase");
  await page.evaluate(() => {
    window.progressStarts = 0;
    new MutationObserver((entries) => {
      window.progressStarts =
        (window.progressStarts ?? 0) +
        entries.filter((entry) => !entry.oldValue).length;
    }).observe(document.querySelector(".shop-navigation-progress")!, {
      attributes: true,
      attributeFilter: ["data-phase"],
      attributeOldValue: true,
    });
  });
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/en$/);
  await expect
    .poll(() => page.evaluate(() => window.progressStarts))
    .toBeGreaterThan(0);
  await expect(line).not.toHaveAttribute("data-phase");

  intercepted = deferred();
  const searchGate = deferred();
  await page.route("**/en?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("q") === "loading-probe") {
      intercepted.resolve();
      await searchGate.promise;
      await route.abort();
    } else await route.continue();
  });
  await page.clock.install();
  try {
    const search = page.getByRole("searchbox");
    await search.fill("loading-probe");
    await search.press("Enter");
    await intercepted.promise;
    await expect(line).toHaveAttribute("data-phase", "pending");
    await page.clock.fastForward(8_500);
    await expect(line).not.toHaveAttribute("data-phase");
  } finally {
    searchGate.resolve();
  }
});
