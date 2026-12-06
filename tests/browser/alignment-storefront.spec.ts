import { cartKey } from "./shop-fixture";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { Order, Product } from "../../src/domain/types";
import { alignmentWidths } from "./alignment-geometry";
import { captureAlignment, localAlignmentOrigin } from "./alignment-captures";

const widths = [320, ...alignmentWidths];
const locales = ["en", "km"] as const;

async function selection(
  page: Page,
  items: { productId: string; quantity: number }[],
) {
  await page.addInitScript(({ value: items, cartKey }) => {
    localStorage.setItem(cartKey, JSON.stringify(items));
  }, { value: items, cartKey });
}

for (const locale of locales) {
  for (const width of widths) {
    test.describe(`${locale} public alignment at ${width}px`, () => {
      test.use({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });

      test("browsing, product and informational screens", async ({
        page,
        baseURL,
        request,
      }) => {
        localAlignmentOrigin(baseURL!);
        const { products }: { products: Product[] } = await (
          await request.get("/shop-api/catalog")
        ).json();
        const books = products.filter(
          (p) => p.active && p.visible.includes(locale) && p.slug[locale],
        );
        const physical = books.find(
          (p) => p.images.length > 1 && p.price > 0 && (p.available ?? 0) > 0,
        );
        expect(physical).toBeTruthy();
        const audit = captureAlignment(
          page,
          "storefront",
          String(width),
          locale,
          "shop",
        );
        async function open(name: string, path: string, ready = "main h1") {
          await page.goto(`/${locale}${path}`, {
            waitUntil: "domcontentloaded",
          });
          await expect(page.locator(ready).first()).toBeVisible();
          await audit.screen(name);
        }
        try {
          await open("home", "");
          const browse = page.locator(".browse-trigger");
          if (await browse.isVisible()) {
            await browse.click();
            await expect(page.getByRole("menu")).toBeVisible();
            await audit.screen("browse-menu", true);
            await page.keyboard.press("Escape");
          }
          await open("catalog", "?view=all", ".book");
          const sort = page
            .locator(".catalog-controls")
            .getByRole("combobox")
            .last();
          await sort.click();
          await expect(page.getByRole("listbox")).toBeVisible();
          await audit.screen("catalog-sort", true);
          await page.keyboard.press("Escape");

          await open("category", "/category/children", ".catalog-heading");
          await open(
            "search",
            `?q=${encodeURIComponent(physical!.title[locale]!.split(/\s/)[0])}`,
            ".catalog-heading",
          );
          await open(
            "search-empty",
            "?q=__alignment_no_matching_title__",
            ".catalog-empty",
          );
          await open("product", `/product/${physical!.slug[locale]}`);
          await page.locator("html").evaluate((el) => {
            el.style.fontSize = "200%";
          });
          await audit.screen("product-200-percent");
          await page.locator("html").evaluate((el) => {
            el.style.removeProperty("font-size");
          });
          await page.locator(".product-thumbnails button").nth(1).click();
          await audit.screen("product-gallery-second-image", true);
          for (const [name, book] of [
            [
              "out-of-stock",
              books.find(
                (p) =>
                  p.managed &&
                  p.available === 0 &&
                  !p.backorder &&
                  !p.ebookOnly,
              ),
            ],
            ["ebook", books.find((p) => p.ebookOnly)],
            ["resources", books.find((p) => p.resources?.length)],
          ] as const) {
            if (!book) continue;
            await open(name, `/product/${book.slug[locale]}`);
            const download = page
              .locator(".book-resources button.download-button")
              .first();
            if (await download.isVisible()) {
              await download.click();
              await expect(page.locator(".download-signup-row")).toBeVisible();
              await audit.screen(`${name}-download-signup`, true);
            }
          }
          await open("privacy", "/pages/privacy-policy");
          await open("returns", "/pages/refund_returns");
          await open(
            "newsletter-no-link",
            "/newsletter-preferences",
            ".newsletter-preferences",
          );
          await page.route("**/shop-api/newsletter/preferences", (route) =>
            route.fulfill({
              json: {
                email: "reader-with-a-long-newsletter-address@example.test",
                languages: ["en", "km"],
                status: "subscribed",
                suppression: "none",
                version: 1,
              },
            }),
          );
          await open(
            "newsletter-preferences",
            "/newsletter-preferences?alignment=manage#manage.fixture",
            ".newsletter-preferences form",
          );
          await open("analytics-preferences", "/analytics-preferences");
          await open("your-orders", "/orders");
          await open("favorites-empty", "/favorites", ".cart-page .empty");
          await open("missing", "/alignment-missing-page");
          await page
            .locator("html")
            .evaluate((el) => (el.style.fontSize = "200%"));
          await audit.screen("missing-200-percent");
        } finally {
          await audit.save();
        }
      });

      test("cart, checkout, validation and order states", async ({
        page,
        baseURL,
        request,
      }) => {
        localAlignmentOrigin(baseURL!);
        const { products }: { products: Product[] } = await (
          await request.get("/shop-api/catalog")
        ).json();
        const books = products.filter(
          (p) =>
            p.active &&
            p.visible.includes(locale) &&
            p.slug[locale] &&
            (p.available ?? 0) > 0 &&
            p.price > 0 &&
            !p.ebookOnly &&
            !p.virtual &&
            !p.components.length,
        );
        expect(books.length).toBeGreaterThanOrEqual(2);
        const sorted = books.sort(
          (a, b) =>
            (b.title[locale]?.length ?? 0) - (a.title[locale]?.length ?? 0),
        );
        const first =
          sorted.find((book) => book.bookLanguage === "km") ?? sorted[0];
        const second = sorted.find((book) => book !== first)!;
        const items = [first, second].map((book) => ({
          productId: book.id,
          quantity: 1,
        }));
        const audit = captureAlignment(
          page,
          "storefront",
          String(width),
          locale,
          "checkout",
        );
        try {
          await page.goto(`/${locale}/cart`);
          await expect(page.locator(".cart-page .empty")).toBeVisible();
          await audit.screen("cart-empty");
          await selection(page, items);
          await page.reload();
          await expect(page.locator(".cart-item")).toHaveCount(2);
          await expect(
            page.locator('.cart-total a[href$="/checkout"]'),
          ).toBeVisible();
          await audit.screen("cart-many");
          await page.locator(".cart-item .text-button").last().click();
          await expect(page.locator(".cart-item")).toHaveCount(1);
          await expect(
            page.locator('.cart-total a[href$="/checkout"]'),
          ).toBeVisible();
          await audit.screen("cart-single");

          const scripts = Promise.withResolvers<void>();
          const waitForHydration = async (route: Route) => {
            if (route.request().resourceType() === "script")
              await scripts.promise;
            await route.continue();
          };
          await page.route("**/_next/static/**", waitForHydration);
          try {
            await page.goto(`/${locale}/checkout`, { waitUntil: "commit" });
            await expect(
              page.locator(".checkout-form-placeholder"),
            ).toBeVisible();
            await audit.screen("checkout-skeleton");
          } finally {
            scripts.resolve();
          }
          const form = page.locator("#checkout-form");
          const submit = form.locator(".checkout-submit");
          await expect(submit).toBeEnabled();
          await page.unroute("**/_next/static/**", waitForHydration);
          await audit.screen("checkout-pickup");
          const toggle = page.locator(".order-summary-toggle");
          if (await toggle.isVisible()) {
            await toggle.click();
            await expect(page.locator(".order-summary-content")).toBeVisible();
            await audit.screen("checkout-summary-open");
          }
          await submit.click();
          await expect(form.locator(".ui-form-errors")).toBeVisible();
          await audit.screen("checkout-required", true);
          await form.locator('[name="name"]').fill("Alignment test reader");
          await form.locator('[name="phone"]').fill("+1 202 555 0100");
          await form.locator('[name="email"]').fill("invalid-email");
          await submit.click();
          await expect(form.locator('[name="email"]')).toBeFocused();
          await audit.screen("checkout-invalid-email", true);
          await form.locator('[name="email"]').clear();
          await form.locator('[name="method"]').nth(1).check();
          await expect(submit).toBeEnabled();
          await audit.screen("checkout-delivery");
          await submit.click();
          await expect(form.locator('[name="address"]')).toBeFocused();
          await audit.screen("checkout-delivery-errors", true);
          await page
            .locator("html")
            .evaluate((el) => (el.style.fontSize = "200%"));
          await audit.screen("checkout-200-percent");
          await page
            .locator("html")
            .evaluate((el) => el.style.removeProperty("font-size"));
          await form.locator('[name="method"]').first().check();
          await expect(submit).toBeEnabled();
          const placing = Promise.withResolvers<void>();
          const reply = Promise.withResolvers<void>();
          await page.route("**/shop-api/orders", async (route) => {
            placing.resolve();
            await reply.promise;
            await route.fulfill({
              status: 503,
              json: { error: "Order could not be saved. Please retry." },
            });
          });
          try {
            await submit.click();
            await placing.promise;
            await expect(submit).toBeDisabled();
            await audit.screen("checkout-submitting", true);
          } finally {
            reply.resolve();
          }
          await expect(form.locator("p.error")).toBeVisible();
          await audit.screen("checkout-server-error", true);
          const sponsor = first.bookLanguage === "km" ? first : null;
          if (sponsor) {
            await page.goto(`/${locale}/checkout?sponsor=${sponsor.id}`);
            await expect(page.locator(".checkout-sponsorship")).toBeVisible();
            await audit.screen("checkout-sponsorship");
          }

          const quoteResponse = await request.post("/shop-api/quote", {
            data: { locale, method: "pickup", items },
          });
          expect(quoteResponse.ok()).toBe(true);
          const quote = await quoteResponse.json();
          await page.route("**/shop-api/payments/check", (route) =>
            route.fulfill({ json: {} }),
          );
          const id = "alignment-order";
          let order: Order | null;
          await page.route(`**/shop-api/orders/${id}`, (route) =>
            order
              ? route.fulfill({ json: order })
              : route.fulfill({
                  status: 403,
                  json: { error: "The order link is required." },
                }),
          );
          order = null;
          await page.goto(`/${locale}/orders/${id}`);
          await expect(page.locator(".order-recovery")).toBeVisible();
          await audit.screen("order-protected");
          for (const [payment, fulfillment, state, method] of [
            ["unpaid", "unfulfilled", "placed", "payway"],
            ["pending", "ready", "placed", "payway"],
            ["confirmed", "preparing", "placed", "payway"],
            ["confirmed", "ready", "placed", "person"],
            ["confirmed", "collected", "placed", "person"],
            ["confirmed", "dispatched", "placed", "person"],
            ["confirmed", "delivered", "placed", "external"],
            ["partially-refunded", "dispatched", "placed", "person"],
            ["refunded", "collected", "cancelled", "person"],
          ]) {
            order = {
              id,
              reference: "WEB-ALIGNMENT-001",
              channel: "web",
              locale,
              customer: { name: "Alignment test reader", phone: "+12025550100" },
              created_at: "2026-11-19T05:00:00Z",
              returned: {},
              refunded: 0,
              exception: null,
              quote,
              payment,
              fulfillment,
              state,
              method,
              external_payment:
                method === "external"
                  ? {
                      methodId: "local-funding",
                      label: "External funding",
                      amount: quote.total,
                      currency: "USD",
                      recordedAt: "2026-11-19T05:00:00Z",
                    }
                  : null,
            };
            await page.goto(
              `/${locale}/orders/${id}?alignment=${payment}-${fulfillment}#fixture-token`,
            );
            await expect(page.locator(".receipt-heading")).toBeVisible();
            await audit.screen(`order-${payment}-${fulfillment}`);
          }
          await page.locator('[aria-controls="order-receipt"]').click();
          await expect(page.locator(".order-receipt-preview")).toBeVisible();
          await audit.screen("order-receipt");
          await page.goto(`/${locale}/orders`);
          await expect(page.locator(".your-orders li")).toHaveCount(1);
          await audit.screen("your-orders-saved");

          await page.route("**/shop-api/turnstile", (route) =>
            route.fulfill({ json: { siteKey: "alignment-fixture" } }),
          );
          await page.addInitScript(() => {
            window.turnstile = {
              render(target, options) {
                const frame = document.createElement("iframe");
                const compact = options.size === "compact";
                frame.width = compact ? "150" : "300";
                frame.height = compact ? "140" : "65";
                frame.title = "Security check fixture";
                target.append(frame);
                return "alignment-fixture";
              },
              reset() {},
              remove() {},
            };
          });
          await page.goto(`/${locale}/checkout?alignment=human-check`);
          const frame = page.locator(".human-check iframe");
          await expect(frame).toBeVisible();
          await frame.scrollIntoViewIfNeeded();
          await audit.screen("checkout-human-check", true);
        } finally {
          await audit.save();
        }
      });
    });
  }
}
