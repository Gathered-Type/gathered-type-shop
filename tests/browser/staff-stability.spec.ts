import { browserOrigin } from "./shop-fixture";
import { test, expect, chromium, webkit, type Page } from "@playwright/test";
import { stabilityOrder } from "./staff-stability-fixtures";

const origin = browserOrigin;
async function geometry(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height };
    };
    return {
      search: rect("#guided-customer-search"),
      card: rect(".guided-order-card"),
      action: rect(".guided-order-buttons .ui-button:first-child"),
      view: rect(".guided-order-buttons .ui-button:last-child"),
      scrollY,
    };
  });
}
function unchanged(
  before: Awaited<ReturnType<typeof geometry>>,
  after: Awaited<ReturnType<typeof geometry>>,
) {
  for (const key of ["search", "card", "action", "view"] as const)
    for (const dimension of ["x", "y", "width", "height"] as const)
      expect(
        Math.abs(after[key][dimension] - before[key][dimension]),
        `${key}.${dimension}`,
      ).toBeLessThan(1);
  expect(Math.abs(after.scrollY - before.scrollY)).toBeLessThan(1);
}

for (const [name, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
] as const)
  for (const width of [1440, 390])
    test(`${name} ${width}: search, save, recovery and dialog clicks retain the working layout`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext({
        baseURL: origin,
        viewport: { width, height: 900 },
        hasTouch: width === 390,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.clock.install();
      let order = stabilityOrder();
      let releaseSearch = () => {};
      let releaseSave = () => {};
      const searchGate = new Promise<void>((resolve) => {
        releaseSearch = resolve;
      });
      const saveGate = new Promise<void>((resolve) => {
        releaseSave = resolve;
      });
      let holdSearch = false;
      // Synthetic transport only: actual stock/payment/Undo contracts are
      // exercised by the real operations and dashboard journeys.
      await context.route("**/shop-api/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/shop-api/staff") {
          if (holdSearch) await searchGate;
          await route.fulfill({
            json: {
              actor: { id: "synthetic-manager", role: "manager" },
              products: [],
              orders: [order],
              sessions: [],
              worklist: [],
              jobs: [],
              sponsorshipOrders: [],
              taskCounts: {
                process: 1,
                pickup: 1,
                ship: 0,
                payment: 0,
                delivery: 0,
                exceptions: 0,
              },
              orderSummary: { count: 1 },
            },
          });
        } else if (url.pathname === "/shop-api/operations") {
          const command = route.request().postDataJSON();
          expect(command.op).toBe("fulfillment");
          await saveGate;
          const before = order.fulfillment;
          order = { ...order, fulfillment: command.data.state };
          await route.fulfill({
            json: {
              undo: {
                actionId: "synthetic-action",
                orderId: order.id,
                reference: order.reference,
                before,
                after: order.fulfillment,
                expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
                customerName: order.customer.name,
                books: [],
              },
            },
          });
        } else
          await route.fulfill({
            status: 500,
            json: { error: "Unexpected stability fixture request" },
          });
      });
      try {
        await page.goto("/staff");
        await page
          .getByRole("button", { name: /Process existing orders/ })
          .click();
        const search = page.getByRole("searchbox", { name: "Find a customer" });
        await search.fill("Stability test");
        const card = page.locator(
          ".guided-queue-results > .guided-order-list > article",
        );
        const start = card.getByRole("button", {
          name: "Start preparing",
          exact: true,
        });
        await expect(start).toBeEnabled();
        await search.scrollIntoViewIfNeeded();
        const beforeSearch = await geometry(page);
        holdSearch = true;
        await search.fill("Stability test customer");
        await expect(
          page.locator(".guided-queue-results .ui-loading-reveal"),
        ).toHaveCSS("opacity", "1");
        await expect(card).toHaveCount(0);
        await expect(page.locator(".guided-search-count")).toHaveText("");
        await expect(search).toBeFocused();
        expect(await search.boundingBox()).toMatchObject({
          x: beforeSearch.search.x,
          y: beforeSearch.search.y - beforeSearch.scrollY,
        });
        holdSearch = false;
        releaseSearch();
        await expect(start).toBeEnabled();
        unchanged(beforeSearch, await geometry(page));

        await start.scrollIntoViewIfNeeded();
        const beforeSave = await geometry(page);
        await start.click();
        await expect(
          card.getByRole("button", {
            name: "Saving preparation…",
            exact: true,
          }),
        ).toBeDisabled();
        unchanged(beforeSave, await geometry(page));
        releaseSave();
        const ready = card.getByRole("button", {
          name: "Mark ready for pickup",
          exact: true,
        });
        await expect(ready).toBeEnabled();
        unchanged(beforeSave, await geometry(page));
        const notification = page.getByRole("region", {
          name: "Recent shop action",
        });
        await expect(
          notification.getByRole("button", {
            name: "Undo status change",
            exact: true,
          }),
        ).toBeVisible();
        const notificationBox = await notification.boundingBox();
        expect(notificationBox!.height).toBeLessThanOrEqual(405);
        if (width === 390)
          expect(notificationBox!.height).toBeLessThanOrEqual(110);
        expect(notificationBox!.y).toBeGreaterThanOrEqual(0);
        expect(
          notificationBox!.y + notificationBox!.height,
        ).toBeLessThanOrEqual(900);
        // The toast stays pinned to its corner instead of filling the page frame.
        if (width === 1440)
          expect(
            Math.abs(notificationBox!.x + notificationBox!.width - 1416),
          ).toBeLessThan(1);
        else
          expect(
            notificationBox!.x + notificationBox!.width,
          ).toBeLessThanOrEqual(width);
        const minimize = notification.getByRole("button", {
          name: "Minimize notification",
        });
        await minimize.focus();
        await minimize.press("Enter");
        await expect(notification).toHaveCount(0);
        unchanged(beforeSave, await geometry(page));

        // Minimized recovery lives in chrome that stays visible and covers no work.
        const showRecent = page
          .locator(width === 1440 ? ".workspace-head" : ".staff > aside")
          .getByRole("button", { name: "Undo available", exact: true });
        await expect(showRecent).toBeFocused();
        await showRecent.press("Enter");
        const undo = page.getByRole("button", {
          name: "Undo status change",
          exact: true,
        });
        await expect(undo).toBeVisible();
        await expect(undo).toBeInViewport({ ratio: 1 });
        unchanged(beforeSave, await geometry(page));

        // The popover's pointer touches the control that opened it.
        await page
          .locator(".staff-feedback-popover")
          .evaluate((element) =>
            Promise.all(element.getAnimations().map((a) => a.finished)),
          );
        const trigger = (await showRecent.boundingBox())!;
        const arrow = (await page
          .locator(".staff-feedback-arrow")
          .boundingBox())!;
        expect(Math.abs(arrow.y - (trigger.y + trigger.height))).toBeLessThan(
          1,
        );
        expect(
          Math.abs(arrow.x + arrow.width / 2 - (trigger.x + trigger.width / 2)),
        ).toBeLessThan(2);

        await page.keyboard.press("Escape");
        await expect(undo).toHaveCount(0);
        await expect(showRecent).toBeFocused();

        // Leaving the undo dialog returns to the button, not an unmounted action.
        await showRecent.click();
        await undo.click();
        const undoDialog = page.getByRole("dialog", {
          name: "Undo order status",
        });
        await expect(undoDialog).toBeVisible();
        await expect(
          undoDialog.getByRole("button", { name: "Close", exact: true }),
        ).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(undoDialog).toHaveCount(0);
        await expect(showRecent).toBeFocused();
        unchanged(beforeSave, await geometry(page));

        await card.getByRole("button", { name: /^View order/ }).click();
        const dialog = page.getByRole("dialog", { name: order.reference });
        await expect(dialog).toBeVisible();
        await dialog
          .getByRole("button", { name: "Close", exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
        unchanged(beforeSave, await geometry(page));
        const view = card.getByRole("button", { name: /^View order/ });
        await expect(view).toBeFocused();
        // Keyboard activation also restores focus without moving the page.
        await view.focus();
        await view.press("Enter");
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(
          card.getByRole("button", { name: /^View order/ }),
        ).toBeFocused();
        await page.emulateMedia({ reducedMotion: "reduce" });
        expect(
          await page.evaluate(
            () => getComputedStyle(document.documentElement).scrollBehavior,
          ),
        ).toBe("auto");
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);

        // Once Undo expires nothing is recoverable, so the control leaves
        // without reopening the old toast.
        await expect(showRecent).toBeVisible();
        await page.clock.fastForward(31 * 60000);
        await expect(showRecent).toHaveCount(0);
        await expect(notification).toHaveCount(0);
      } finally {
        releaseSearch();
        releaseSave();
        await context.close();
        await browser.close();
      }
    });
