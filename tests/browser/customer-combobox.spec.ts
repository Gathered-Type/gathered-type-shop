import { browserOrigin } from "./shop-fixture";
import { test, expect, chromium, webkit } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import {
  disableNativePosOverlays,
  expectPosPopupInViewport,
} from "./pos-overlays";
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
const shots = ".impeccable/review/customer-combobox";
for (const [engineName, engine, fallback] of [
  ["chromium", chromium, false],
  ["webkit", webkit, false],
  ["chromium", chromium, true],
  ["webkit", webkit, true],
] as const) {
  test(`${engineName}${fallback ? " without native overlays" : ""} customer combobox handles async search, keyboard and touch without clipping`, async ({
    request,
  }) => {
    await mkdir(shots, { recursive: true });
    expect(
      (
        await request.post("/api/users/login", {
          headers,
          data: {
            email: env.BOOTSTRAP_EMAIL,
            password: env.BOOTSTRAP_PASSWORD,
          },
        })
      ).ok(),
    ).toBe(true);
    const id = crypto.randomUUID(),
      customer = {
        id,
        name: "Returning customer " + id.slice(0, 8),
        phone: "+12025550100",
        email: "combobox-" + id + "@example.test",
        organization: "Example church",
      };
    expect(
      (
        await request.post("/shop-api/customers", {
          headers,
          data: {
            id,
            version: 0,
            archived: false,
            data: {
              ...customer,
              address: "",
              city: "",
              locale: "km",
              staffNotes: "",
            },
          },
        })
      ).ok(),
    ).toBe(true);
    const browser = await engine.launch(),
      context = await browser.newContext({
        baseURL: browserOrigin,
        hasTouch: true,
        viewport: { width: 820, height: 1180 },
      });
    if (fallback) await disableNativePosOverlays(context);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    let calls = 0,
      slowStarted = false,
      releaseSlow = () => {};
    try {
      await page.goto("/pos/index.html", { waitUntil: "domcontentloaded" });
      await page.getByLabel("Staff email").fill(env.BOOTSTRAP_EMAIL);
      await page
        .getByLabel("Password", { exact: true })
        .fill(env.BOOTSTRAP_PASSWORD);
      await page
        .getByRole("button", { name: "Sign in & prepare offline" })
        .tap();
      await expect(
        page.getByLabel("Scan barcode or search books"),
      ).toBeEnabled();
      const data = await (
        await request.get("/shop-api/staff", { headers })
      ).json();
      const book = data.products.find(
        (p: any) => p.active && p.available > 20 && !p.components.length,
      );
      await page.getByLabel("Scan barcode or search books").fill(book.sku);
      await page.getByLabel("Scan barcode or search books").press("Enter");
      await expect(page.locator(".sale-line")).toHaveCount(1);
      // Isolated context only: release service-worker ownership so both engines
      // can intercept deterministic API responses. Real offline POS coverage is
      // retained in the existing customer/tablet journeys.
      await page.evaluate(async () => {
        for (const worker of await navigator.serviceWorker.getRegistrations())
          await worker.unregister();
      });
      // Unregistering leaves the current document controlled. Leave the POS
      // scope, and prevent launch from registering a new worker before routes
      // take ownership of this test's delayed/error responses (notably WebKit).
      await context.addInitScript(() => {
        Object.defineProperty(navigator.serviceWorker, "register", {
          value: () =>
            Promise.reject(
              Error("Service workers disabled for lookup fixtures"),
            ),
        });
      });
      await page.goto("/robots.txt");
      await page.goto("/pos/index.html", { waitUntil: "domcontentloaded" });
      expect(
        await page.evaluate(() => navigator.serviceWorker.controller === null),
      ).toBe(true);
      await context.route("**/shop-api/customers/lookup?*", async (route) => {
        calls++;
        const q = new URL(route.request().url()).searchParams.get("q");
        if (q === "slow") {
          slowStarted = true;
          await new Promise<void>((resolve) => {
            releaseSlow = resolve;
          });
          await route
            .fulfill({
              json: { customers: [{ ...customer, name: "Outdated result" }] },
            })
            .catch(() => {});
        } else if (q === "error") {
          await route.fulfill({
            status: 503,
            json: { error: "Customer search temporarily unavailable" },
          });
        } else {
          await route.fulfill({
            json: {
              customers:
                q === "none" || q?.startsWith("New customer") ? [] : [customer],
            },
          });
        }
      });
      const input = page.getByRole("combobox", {
        name: "Name",
      });
      await input.fill("r");
      await expect(
        page.getByText("Type at least 2 characters to find a customer.", {
          exact: true,
        }),
      ).toBeVisible();
      await page.waitForTimeout(350);
      expect(calls).toBe(0);
      await input.fill("slow");
      await expect.poll(() => slowStarted).toBe(true);
      await expect(
        page.getByRole("status").filter({ hasText: "Searching customers…" }),
      ).toBeVisible();
      await input.fill("0123");
      const option = page.getByRole("option", {
        name: new RegExp(customer.name),
      });
      await expect(option).toBeVisible();
      releaseSlow();
      await expect(
        page.getByRole("option", { name: /Outdated result/ }),
      ).toHaveCount(0);
      await input.press("Escape");
      await expect(input).toHaveAttribute("aria-expanded", "false");
      await expect(option).toBeHidden();
      await input.press("ArrowDown");
      await expect(option).toBeVisible();
      if (!(await input.getAttribute("aria-activedescendant")))
        await input.press("ArrowDown");
      await expect(input).toHaveAttribute("aria-activedescendant", /.+/);
      await input.press("Enter");
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
        customer.name,
      );
      await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(
        customer.phone,
      );
      await expect(page.getByLabel("Email", { exact: true })).toHaveValue(
        customer.email,
      );
      await expect(input).toHaveValue(customer.name);
      await input.fill("none");
      await expect(
        page.getByText("No matching customer. Keep this name for the sale.", {
          exact: true,
        }),
      ).toBeVisible();
      // One name field handles an unmatched customer without re-entry.
      const newName = "New customer " + id.slice(0, 8) + " សុភា";
      await expect(page.getByLabel("Name", { exact: true })).toHaveCount(1);
      await input.fill("");
      await input.pressSequentially(newName, { delay: 0 });
      await expect(
        page.getByText("No matching customer. Keep this name for the sale.", {
          exact: true,
        }),
      ).toBeVisible();
      await input.press("Tab");
      await expect(input).toHaveValue(newName);
      await expect(page.locator(".customer-attached")).toHaveCount(0);
      await page.getByRole("button", { name: "Hold", exact: true }).tap();
      await page.locator("summary").filter({ hasText: "Held carts" }).tap();
      await page.getByRole("button", { name: /books$/ }).tap();
      await expect(input).toHaveValue(newName);
      await page.reload();
      await expect(input).toHaveValue(newName);
      await input.fill("error");
      await expect(page.getByRole("alert")).toContainText(
        "Customer search temporarily unavailable",
      );
      await input.fill("0123");
      await expect(option).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      for (const [width, height] of [
        [1180, 820],
        [820, 1180],
        [390, 844],
      ]) {
        // Touch suggestions are modal. Finish this popup before changing the
        // viewport/pane, then independently reopen and measure it at each size.
        await page.keyboard.press("Escape");
        await expect(page.locator(".customer-lookup-popup")).toHaveCount(0);
        await expect(input).toBeFocused();
        await page.setViewportSize({ width, height });
        if (width === 390)
          await page.getByRole("button", { name: /^Current sale \(/ }).tap();
        await input.fill("0123");
        await input.tap();
        await expect(option).toBeVisible();
        await expectPosPopupInViewport(option);
        if (fallback)
          await expect(
            page.locator(".customer-lookup-popup"),
          ).not.toHaveAttribute("popover", /.+/);
        const bounds = await page
          .locator(".customer-lookup-popup")
          .boundingBox();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
        expect(bounds!.y).toBeGreaterThanOrEqual(0);
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height);
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(
          await option.evaluate((el) => getComputedStyle(el).fontFamily),
        ).toContain("system-ui");
        await page.screenshot({
          path: fallback
            ? `.impeccable/review/ui-sdk-till/after/${engineName}-fallback-customer-${width}x${height}.png`
            : `${shots}/${engineName}-open-${width}.png`,
          animations: "disabled",
        });
      }
      if (fallback) {
        // Model a keyboard shrinking and then panning the visual viewport.
        const bottom = await input.evaluate((field) => {
          const viewport = window.visualViewport!;
          const height = 480;
          const offsetTop = Math.max(
            0,
            field.getBoundingClientRect().bottom + 24 - height,
          );
          Object.defineProperties(viewport, {
            height: { configurable: true, value: height },
            offsetTop: { configurable: true, value: offsetTop },
          });
          viewport.dispatchEvent(new Event("resize"));
          return offsetTop + height;
        });
        await expect(input).toBeFocused();
        await expect
          .poll(async () => {
            const rect = await page
              .locator(".customer-lookup-popup")
              .boundingBox();
            return !!rect && rect.y + rect.height <= bottom;
          })
          .toBe(true);
        await expectPosPopupInViewport(option);
        await page.evaluate(() => {
          const viewport = window.visualViewport!;
          Reflect.deleteProperty(viewport, "height");
          Reflect.deleteProperty(viewport, "offsetTop");
          viewport.dispatchEvent(new Event("resize"));
        });
      }
      await option.tap();
      await expect(input).toHaveAttribute("aria-expanded", "false");
      await page.getByLabel("Name").fill("0123");
      await expect(option).toBeVisible();
      await context.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(input).toBeEnabled();
      await expect(
        page.getByRole("button", { name: "Show customer suggestions" }),
      ).toBeDisabled();
      await expect(option).toBeHidden();
      await page
        .getByLabel("Name", { exact: true })
        .fill("Manual offline customer");
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
        "Manual offline customer",
      );
    } finally {
      releaseSlow();
      await context.close();
      await browser.close();
      const cleanup = await request.get("/shop-api/customers/" + id, {
        headers,
      });
      const current = (await cleanup.json()).customer;
      if (current)
        expect(
          (
            await request.post("/shop-api/customers", {
              headers,
              data: {
                id,
                version: current.version,
                archived: true,
                data: current.data,
              },
            })
          ).ok(),
        ).toBe(true);
    }
  });
}
