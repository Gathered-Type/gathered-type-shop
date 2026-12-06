import { test, expect, type Locator } from "@playwright/test";
import { stabilityOrder } from "./staff-stability-fixtures";
import { product } from "../app/fixtures";

async function contrast(message: Locator) {
  return message.evaluate((text) => {
    const panel = text.closest(".staff-feedback-panel")!;
    const luminance = (color: string) => {
      const channels = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number)
        .map((v) => {
          const n = v / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const values = [
      luminance(getComputedStyle(text).color),
      luminance(getComputedStyle(panel).backgroundColor),
    ].sort((a, b) => a - b);
    return (values[1] + 0.05) / (values[0] + 0.05);
  });
}

for (const width of [1440, 390, 320])
  test(`${width}: colored progress/success toasts are legible, recoverable and do not overlap workflows`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let order = stabilityOrder();
    const shippingOrder = {
      ...order,
      id: "toast-shipment",
      reference: "BETA-TOAST-SHIP",
      quote: { ...order.quote, method: "delivery" },
    };
    let showShipping = true;
    const shipment = Promise.withResolvers<void>();
    let rejectNextSave = false;
    const book = {
      ...product({
        id: "toast-book",
        sku: "BETA-TOAST-BOOK",
        bookLanguage: "en",
        title: { en: "Toast test book", km: "សៀវភៅ" },
        barcodes: ["BETA-TOAST-BOOK"],
      }),
      available: 20,
    };
    let releaseSave = () => {};
    const saving = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    // Entirely synthetic transport. No credentials, stock or payment writes.
    await page.route("**/shop-api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/shop-api/staff")
        await route.fulfill({
          json: {
            actor: { id: "toast-manager", role: "manager" },
            products: [book],
            orders: [showShipping ? shippingOrder : order],
            sessions: [],
            jobs: [],
            worklist: [],
            sponsorshipOrders: [],
            orderSummary: { count: 1 },
            taskCounts: {
              process: 1,
              pickup: 1,
              ship: 0,
              payment: 0,
              delivery: 0,
              exceptions: 0,
            },
          },
        });
      else if (url.pathname === "/shop-api/operations") {
        const command = route.request().postDataJSON();
        expect(command.op).toBe("fulfillment");
        if (command.data.state === "dispatched") {
          await shipment.promise;
          await route.fulfill({ json: { ok: true } });
          return;
        }
        if (rejectNextSave) {
          await route.fulfill({
            status: 409,
            json: { error: "Books changed. Please review." },
          });
          return;
        }
        await saving;
        const before = order.fulfillment;
        order = { ...order, fulfillment: command.data.state };
        await route.fulfill({
          json: {
            undo: {
              actionId: "toast-action",
              orderId: order.id,
              reference: order.reference,
              before,
              after: order.fulfillment,
              expiresAt: new Date(Date.now() + 1800000).toISOString(),
              books: [],
            },
          },
        });
      } else if (url.pathname === "/shop-api/book-share") {
        await route.fulfill({
          json:
            route.request().method() === "POST"
              ? { id: crypto.randomUUID(), status: "recorded" }
              : {
                  records: [],
                  count: 0,
                  summary: { books: 0, giveaways: 0, reversed: 0 },
                  byBook: [],
                  byRecipient: [],
                },
        });
      } else
        await route.fulfill({
          status: 500,
          json: { error: "Unexpected toast fixture request" },
        });
    });
    const feedback = page.getByRole("region", { name: "Recent shop action" });
    async function section(name: string) {
      const menu = page.getByRole("button", { name: "Menu", exact: true });
      if (
        (await menu.isVisible()) &&
        (await menu.getAttribute("aria-expanded")) !== "true"
      )
        await menu.click();
      await page
        .getByRole("navigation", { name: "Workspace sections" })
        .getByRole("button", { name, exact: true })
        .click();
    }
    try {
      await page.goto("/staff");
      await page
        .getByRole("button", { name: /Process existing orders/ })
        .click();
      await page
        .getByRole("button", { name: "Prepare shipment", exact: true })
        .click();
      const checklist = page.locator(".order-pick-list").getByRole("checkbox");
      for (const checkbox of await checklist.all()) await checkbox.check();
      await page
        .getByRole("button", { name: "Continue to packing", exact: true })
        .click();
      await page
        .getByLabel(
          "All books are packed and the recipient details are correct.",
        )
        .check();
      await page
        .getByRole("button", { name: "Continue to handover", exact: true })
        .click();
      await page
        .getByLabel("The driver or delivery service has taken this parcel.")
        .check();
      await page
        .getByRole("button", { name: "Mark shipped", exact: true })
        .click();
      await expect(feedback).toHaveAttribute("data-tone", "progress");
      const progress = feedback.getByRole("status");
      await expect(progress).toContainText("Saving change…");
      const indicator = progress.locator("..").locator(".ui-loading-reveal");
      await expect(indicator).toHaveCSS("opacity", "1");
      await expect(indicator).toHaveAttribute("aria-hidden", "true");
      expect(
        await contrast(indicator.locator(".ui-dot-label > span:last-child")),
      ).toBeGreaterThan(7);
      await expect(feedback.locator(".staff-feedback-panel")).toHaveCSS(
        "background-color",
        "rgb(255, 241, 219)",
      );
      await expect(indicator.locator(".ui-dot-ring")).toBeVisible();
      showShipping = false;
      shipment.resolve();
      await page
        .getByRole("button", { name: "Start preparing", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Saving preparation…", exact: true }),
      ).toBeDisabled();
      await expect(feedback).toHaveCount(0);
      releaseSave();
      await expect(feedback).toHaveAttribute("data-tone", "success");
      const success = feedback.getByRole("status");
      expect(await contrast(success)).toBeGreaterThan(7);
      await expect(feedback.locator(".staff-feedback-panel")).toHaveCSS(
        "background-color",
        "rgb(234, 244, 238)",
      );
      await expect(
        feedback.getByRole("button", {
          name: "Undo status change",
          exact: true,
        }),
      ).toBeVisible();
      if (width < 700)
        expect(
          await feedback
            .getByRole("button", { name: "Undo status change", exact: true })
            .innerText(),
        ).toBe("Undo");
      if (width < 700)
        expect((await feedback.boundingBox())!.height).toBeLessThan(110);

      // A newer failed action must never inherit an older green success toast.
      rejectNextSave = true;
      await page
        .getByRole("button", { name: "Mark ready for pickup", exact: true })
        .click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Books changed. Please review." }),
      ).toBeVisible();
      await expect(feedback).toHaveCount(0);
      rejectNextSave = false;
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(
        feedback.getByRole("button", {
          name: "Undo status change",
          exact: true,
        }),
      ).toBeVisible();

      await section("Book Share");
      await expect(
        page.getByLabel("Recipient ministry / organization"),
      ).toBeVisible();
      await expect(feedback).toHaveCount(0);
      await section("Dashboard");
      await page.getByRole("button", { name: /Give away books/ }).click();
      await page
        .getByLabel("Recipient ministry / organization")
        .fill("Toast QA ministry");
      // A delayed animation frame must not steal focus after staff start a scan.
      await page.evaluate(() => {
        const original = window.requestAnimationFrame;
        const queued: FrameRequestCallback[] = [];
        window.requestAnimationFrame = (callback) => queued.push(callback);
        (
          window as Window & { releaseWizardFrames?: () => void }
        ).releaseWizardFrames = () => {
          window.requestAnimationFrame = original;
          queued.forEach((callback) => callback(performance.now()));
        };
      });
      await page.getByRole("button", { name: "Continue to books" }).click();
      const scan = page.getByRole("combobox", { name: "Find or scan a book" });
      await scan.fill(book.sku);
      await page.evaluate(() => {
        (
          window as Window & { releaseWizardFrames?: () => void }
        ).releaseWizardFrames?.();
      });
      await expect(scan).toBeFocused();
      await scan.press("Enter");
      await page.getByRole("button", { name: "Review giveaway" }).click();
      await expect(
        page.getByRole("button", { name: "Record free giveaway", exact: true }),
      ).toBeEnabled();
      await page
        .getByRole("button", { name: "Record free giveaway", exact: true })
        .click();
      await expect(feedback).toHaveCount(1);
      await expect(feedback.getByRole("status")).toContainText(
        "Book Share recorded",
      );
      await expect(
        feedback.getByRole("button", { name: "Undo giveaway", exact: true }),
      ).toBeVisible();
      await expect(
        feedback.getByRole("button", {
          name: "Undo status change",
          exact: true,
        }),
      ).toHaveCount(0);

      // Minimized Book Share recovery moves to chrome and keeps its Undo.
      await feedback
        .getByRole("button", { name: "Minimize notification" })
        .click();
      await expect(feedback).toHaveCount(0);
      const showGiveaway = page
        .locator(width > 1000 ? ".workspace-head" : ".staff > aside")
        .getByRole("button", { name: "Undo available", exact: true });
      await expect(showGiveaway).toBeInViewport({ ratio: 1 });
      await showGiveaway.click();
      const undoGiveaway = page.getByRole("button", {
        name: "Undo giveaway",
        exact: true,
      });
      await expect(undoGiveaway).toBeInViewport({ ratio: 1 });
      await undoGiveaway.click();
      const reverseDialog = page.getByRole("dialog");
      await expect(reverseDialog).toBeVisible();
      await expect(
        reverseDialog.getByRole("button", { name: "Close", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(reverseDialog).toHaveCount(0);
      await expect(showGiveaway).toBeFocused();

      await section("Dashboard");
      await expect(feedback).toHaveCount(1);
      await expect(
        feedback.getByRole("button", {
          name: "Undo status change",
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    } finally {
      shipment.resolve();
      releaseSave();
    }
  });
