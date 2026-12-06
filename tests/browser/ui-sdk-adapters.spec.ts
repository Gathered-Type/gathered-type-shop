import {
  test as base,
  chromium,
  webkit,
  expect,
  type Page,
} from "@playwright/test";
import {
  disableNativePosOverlays,
  expectPosPopupInViewport,
} from "./pos-overlays";

const fixture = "/staff/ui-sdk-fixture";
const credentials = process.loadEnvFile
  ? (() => {
      process.loadEnvFile();
      return {
        email: process.env.BOOTSTRAP_EMAIL,
        password: process.env.BOOTSTRAP_PASSWORD,
      };
    })()
  : {};

async function signIn(page: Page, baseURL: string) {
  const response = await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL).origin },
    data: credentials,
  });
  expect(response.ok()).toBe(true);
}

async function openFixture(page: Page) {
  const response = await page.goto(fixture);
  expect(response?.status()).toBe(200);
  await expect(page.locator("[data-fixture-ready=true]")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Control gallery", exact: true }),
  ).toBeVisible();
}

base("requires a staff session", async ({ request }) => {
  expect((await request.get(fixture)).status()).toBe(404);
});

for (const browserName of ["chromium", "webkit"] as const) {
  const test = base.extend({
    page: async ({ baseURL }, use) => {
      const browser = await (
        browserName === "webkit" ? webkit : chromium
      ).launch();
      try {
        const page = await browser.newPage({
          baseURL,
          reducedMotion: "reduce",
          timezoneId: "America/Los_Angeles",
        });
        page.setDefaultTimeout(6500);
        await use(page);
      } finally {
        await browser.close();
      }
    },
  });
  test.describe(browserName, () => {
    test.beforeEach(async ({ page, baseURL }) => signIn(page, baseURL!));

    test("keeps native submission, menu keyboard and nonmodal popover focus", async ({
      page,
    }) => {
      await openFixture(page);
      const scope = page.locator(".sdk-fixture-column");
      await expect(
        scope.getByRole("link", { name: "Composed link" }),
      ).toHaveAttribute("href", /^#/);
      await expect(
        scope.getByRole("button", { name: "Disabled action" }),
      ).toBeDisabled();
      await expect(
        scope.getByRole("button", { name: "Saving…" }),
      ).toBeDisabled();
      const select = scope.getByRole("combobox", { name: "Pick a book" });
      await scope.getByRole("button", { name: "Submit" }).click();
      await expect(select).toBeFocused();
      await expect(select).toHaveAttribute("aria-invalid", "true");
      await select.press("ArrowDown");
      const list = page.getByRole("listbox");
      await expect(list).toBeVisible();
      await expect(
        list.getByRole("option", { name: "Disabled" }),
      ).toHaveAttribute("aria-disabled", "true");
      await expect(list.getByRole("option", { name: "Alpha" })).toBeFocused();
      await page.keyboard.press("b");
      await expect(list.getByRole("option", { name: "Bravo" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(select).toBeFocused();
      await expect(select).toContainText("Bravo");
      await scope.getByRole("textbox", { name: "Reference" }).press("Enter");
      await expect(scope.getByRole("status", { name: "Form data" })).toHaveText(
        '[["book","bravo"],["optional",""],["reference","សៀវភៅ"],["submit","save"]]',
      );

      const menu = scope.getByRole("button", { name: "Actions" });
      await menu.press("ArrowDown");
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(
        page.getByRole("menuitem", { name: "Current book" }),
      ).toHaveAttribute("aria-current", "page");
      await page.keyboard.press("b");
      await expect(page.getByRole("menuitem", { name: "Bravo" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        scope.getByRole("status", { name: "Menu selection" }),
      ).toHaveText("Bravo");
      await expect(menu).toBeFocused();

      const details = scope.getByRole("button", { name: "Show details" });
      await details.press("Enter");
      const detail = page.getByRole("dialog", { name: "Details" });
      await expect(
        detail.getByRole("button", { name: "Details action" }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
      await expect(details).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        scope.getByRole("combobox", { name: "Customer name" }),
      ).toBeFocused();
      const customer = scope.getByRole("combobox", { name: "Customer name" });
      await customer.fill("Manual name");
      await expect(
        page.getByRole("status").filter({ hasText: "Keep this name" }),
      ).toBeVisible();
      await customer.press("Escape");
      await expect(customer).toHaveValue("Manual name");
      await customer.fill("sam");
      await expect(
        page.getByRole("option", { name: "Sample Reader" }),
      ).toBeVisible();
      await customer.press("ArrowDown");
      await customer.press("Enter");
      await expect(customer).toHaveValue("Sample Reader");
    });

    test("nests select, calendar and search within a modal with guarded dismissal", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.clock.install();
      await openFixture(page);
      const trigger = page.getByRole("button", {
        name: "Open example dialog",
      });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Example dialog" });
      await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
      await dialog.getByRole("combobox", { name: "Pick a book" }).click();
      await page.getByRole("option", { name: /^A long bilingual/ }).click();
      await expect(
        dialog.getByRole("combobox", { name: "Pick a book" }),
      ).toHaveText(/^A long bilingual/);

      const date = dialog.getByRole("button", { name: "Business date" });
      await date.click();
      await expect(page.getByRole("grid")).toBeVisible();
      await page
        .getByRole("grid")
        .locator('button[data-day="11/18/2026"]')
        .focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByRole("grid").locator('button[data-day="11/19/2026"]'),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(date).toHaveText("2026-11-19");
      await expect(date).toBeFocused();

      const book = dialog.getByRole("combobox", {
        name: "Find or scan a book",
      });
      await book.fill("al");
      await expect(
        page.getByRole("status").filter({ hasText: "Searching books…" }),
      ).toBeVisible();
      await book.fill("br");
      await expect(
        page.getByRole("option", { name: "Bravo book" }),
      ).toBeVisible();
      await page.clock.runFor(500);
      await expect(
        page.getByRole("option", { name: "Bravo book" }),
      ).toBeVisible();
      await expect(
        page.getByRole("option", { name: "Alpha book" }),
      ).toHaveCount(0);
      await book.press("ArrowDown");
      await book.press("Enter");
      await expect(
        dialog.getByRole("status", { name: "Added books" }),
      ).toHaveText("Bravo book");

      await book.fill("456");
      await expect(
        page.getByRole("option", { name: "Unavailable book" }),
      ).toHaveAttribute("aria-disabled", "true");
      await book.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(page.getByRole("listbox")).toBeHidden();
      await book.fill("123456");
      await expect(
        page.getByRole("option", { name: "Alpha book" }),
      ).toBeVisible();
      await book.dispatchEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      await expect(
        page.locator('.staff-modal output[aria-label="Added books"]'),
      ).toHaveText("Bravo book");
      await book.press("Enter");
      await expect(
        dialog.getByRole("status", { name: "Added books" }),
      ).toHaveText("Bravo book, Alpha book");

      await book.fill("ចំណង");
      await expect(
        page.getByRole("option", { name: "ចំណងជើងសៀវភៅ" }),
      ).toBeVisible();
      await book.press("Escape");
      await expect(page.getByRole("listbox")).toBeHidden();
      await dialog.getByRole("button", { name: "Set busy" }).click();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Close" }),
      ).toBeDisabled();
      await dialog.getByRole("button", { name: "Clear busy" }).click();
      await page.mouse.click(2, 2);
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test("uses the installation date and enforces the civil-date bounds", async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
      await openFixture(page);
      await page.getByRole("button", { name: "ខ្មែរ", exact: true }).click();
      const date = page.getByRole("button", { name: "Bounded business date" });
      await date.press("Enter");
      const grid = page.getByRole("grid");
      await expect(grid.locator('[aria-current="date"]')).toHaveAttribute(
        "data-iso-day",
        "2026-12-01",
      );
      await expect(grid.locator('[data-iso-day="2026-12-03"]')).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(
        page.getByRole("button", { name: "ខែបន្ទាប់" }),
      ).toHaveAttribute("aria-disabled", "true");
      await grid.locator('[data-iso-day="2026-12-02"]').click();
      await expect(date).toHaveText("2026-12-02");
    });

    test("keeps early typed input through hydration", async ({ page }) => {
      let releaseScripts!: () => void;
      const paused = new Promise<void>((resolve) => {
        releaseScripts = resolve;
      });
      await page.route("**/_next/static/**/*.js*", async (route) => {
        await paused;
        await route.continue();
      });
      try {
        await page.goto(fixture, { waitUntil: "commit" });
        const input = page
          .locator(".sdk-fixture-column")
          .getByRole("combobox", {
            name: "Find or scan a book",
          });
        await input.pressSequentially("br");
        await expect(input).toHaveValue("br");
        await expect(page.locator("[data-fixture-ready=false]")).toBeVisible();
        releaseScripts();
        await expect(page.locator("[data-fixture-ready=true]")).toBeVisible();
        await expect(input).toHaveValue("br");
        await expect(
          page.getByRole("option", { name: "Bravo book" }),
        ).toBeVisible();
      } finally {
        releaseScripts();
      }
    });

    test("validates native fields and confirms or cancels with focus restoration", async ({
      page,
    }) => {
      await openFixture(page);
      const opener = page.getByRole("button", {
        name: "Open confirmation",
        exact: true,
      });
      await opener.press("Enter");
      const confirm = page.getByRole("alertdialog", {
        name: "Discard sample?",
      });
      const cancel = confirm.getByRole("button", {
        name: "Cancel",
        exact: true,
      });
      await expect(confirm).toHaveAccessibleDescription(
        "Discard the unsaved gallery example.",
      );
      await expect(cancel).toBeFocused();
      await cancel.press("Enter");
      const result = page.getByRole("status", { name: "Confirmation result" });
      await expect(result).toHaveText("Kept");
      await expect(opener).toBeFocused();
      await opener.press("Enter");
      await confirm
        .getByRole("button", { name: "Discard", exact: true })
        .click();
      await expect(result).toHaveText("Discarded");
      await expect(opener).toBeFocused();

      const native = page.getByRole("region", {
        name: "Native and app controls",
      });
      const notes = native.getByRole("textbox", { name: "Notes", exact: true });
      const submit = native.getByRole("button", { name: "Submit notes" });
      await expect(
        native.getByRole("combobox", { name: "Disabled selection" }),
      ).toBeDisabled();
      await submit.click();
      await expect(notes).toBeFocused();
      await notes.fill("Ready");
      const quantity = native.getByRole("spinbutton", {
        name: "Quantity",
        exact: true,
      });
      const lower = native.getByRole("button", { name: "Decrease Quantity" });
      const raise = native.getByRole("button", { name: "Increase Quantity" });
      await expect(lower).toBeDisabled();
      await quantity.press("ArrowUp");
      await expect(quantity).toHaveValue("2");
      await raise.click();
      await expect(raise).toBeDisabled();
      await quantity.fill("99");
      await quantity.press("Enter");
      await expect(quantity).toHaveValue("3");
      const payload = native.getByRole("status", { name: "Notes form data" });
      await expect(payload).toBeEmpty();
      await submit.click();
      await expect(payload).toHaveText(
        '[["search","សៀវភៅ"],["notes","Ready"],["quantity","3"]]',
      );
      await expect(
        native.getByRole("region", { name: "Sample books" }),
      ).toBeVisible();
      await expect(
        native.getByLabel("Sample cover", { exact: true }),
      ).toHaveAttribute("accept", "image/png");
    });

    for (const mode of ["native", "fallback"] as const) {
      test(`uses only local browser facilities with ${mode} popovers`, async ({
        page,
        baseURL,
      }) => {
        if (mode === "fallback") await disableNativePosOverlays(page.context());
        const origin = new URL(baseURL!).origin;
        const external: string[] = [];
        const errors: string[] = [];
        page.on("request", (request) => {
          if (new URL(request.url()).origin !== origin)
            external.push(request.url());
        });
        page.on("console", (message) => {
          const text = message.text();
          // WebKit reports this viewport feature it ignores as a console error.
          const ignoredViewportFeature =
            browserName === "webkit" &&
            text ===
              'Viewport argument key "interactive-widget" not recognized and ignored.';
          if (message.type() === "error" && !ignoredViewportFeature)
            errors.push(text);
        });
        page.on("pageerror", (error) => errors.push(error.message));
        await page.addInitScript(() => {
          const calls: string[] = [];
          Object.defineProperty(window, "galleryModelContextCalls", {
            value: calls,
          });
          const modelContext = {
            registerTool: () => calls.push("registerTool"),
            registerTools: () => calls.push("registerTools"),
            provideContext: () => calls.push("provideContext"),
          };
          Object.defineProperty(document, "modelContext", {
            value: modelContext,
          });
          Object.defineProperty(navigator, "modelContext", {
            value: modelContext,
          });
        });
        await openFixture(page);
        if (mode === "fallback")
          expect(
            await page.evaluate(() => typeof HTMLElement.prototype.showPopover),
          ).toBe("undefined");
        const controls = page.locator(".sdk-fixture-column");
        await page.getByRole("button", { name: "ខ្មែរ", exact: true }).click();
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await expect
            .poll(
              () => page.evaluate(() => document.documentElement.scrollWidth),
              `Page width at ${width}px`,
            )
            .toBeLessThanOrEqual(width);
          const select = controls.getByRole("combobox", {
            name: "ជម្រើស",
            exact: true,
          });
          await select.press("ArrowDown");
          const option = page.getByRole("option", {
            name: /^A long bilingual/,
          });
          await expectPosPopupInViewport(option);
          await page.keyboard.press("Escape");
          await expect(option).toBeHidden();
          await expect(select).toBeFocused();
        }
        const opener = page.getByRole("button", {
          name: "Open example dialog",
        });
        await opener.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Example dialog" });
        const customer = dialog.getByRole("combobox", {
          name: "Find or scan a book",
        });
        await customer.fill("ចំណង");
        await expectPosPopupInViewport(
          page.getByRole("option", { name: "ចំណងជើងសៀវភៅ" }),
        );
        await customer.press("Escape");
        await expect(dialog).toBeVisible();
        await expect(customer).toBeFocused();
        await customer.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
        expect(external, "Out-of-origin requests").toEqual([]);
        expect(errors, "Browser errors").toEqual([]);
        expect(
          await page.evaluate(() =>
            Reflect.get(window, "galleryModelContextCalls"),
          ),
          "Model Context registrations",
        ).toEqual([]);
      });
    }
  });
}
