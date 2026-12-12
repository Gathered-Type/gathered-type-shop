import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";

const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
);
async function signIn(page: Page, baseURL: string) {
  expect(env.APP_ENV).not.toBe("production");
  const response = await page.request.post("/api/users/login", {
    headers: { Origin: new URL(baseURL).origin },
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(response.ok()).toBe(true);
}
const nav = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace sections" });
const dashboard = (page: Page) =>
  page.getByRole("heading", { name: "Dashboard", exact: true });

test("staff navigation groups tasks and keeps account actions separate and keyboard reachable", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/staff");
  await expect(dashboard(page)).toBeVisible();
  for (const group of ["Daily work", "Books", "Reports", "Administration"])
    await expect(
      nav(page).getByRole("region", { name: group, exact: true }),
    ).toBeVisible();
  await expect(
    nav(page).getByRole("link", { name: "Stock", exact: true }),
  ).toHaveCount(0);
  await expect(
    nav(page).getByRole("link", { name: /^Sync & exceptions/ }),
  ).toHaveCount(0);
  const daily = nav(page).getByRole("region", {
    name: "Daily work",
    exact: true,
  });
  await expect(
    daily.getByRole("link").filter({ hasNotText: /^Cash sessions$/ }),
  ).toHaveText([
    "Dashboard",
    "Orders",
    "Customers",
    "Sponsorship",
    "Book Share",
    "Resellers",
  ]);
  await expect(
    nav(page)
      .getByRole("region", { name: "Books", exact: true })
      .getByRole("link"),
  ).toHaveText(["Catalog", "Add Book"]);
  await expect(
    nav(page).getByRole("link", { name: "Change password" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Change password" }),
  ).toBeHidden();
  await expect(
    page.locator(".workspace-links").getByRole("link", { name: "Open POS" }),
  ).toBeInViewport();
  const account = page.locator(".workspace-account > summary");
  await expect(account).toBeInViewport();
  await account.focus();
  await page.keyboard.press("Enter");
  const password = page.getByRole("button", {
    name: "Change password",
    exact: true,
  });
  await password.click();
  await page
    .getByRole("dialog", { name: "Change password" })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(password).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(password).toBeHidden();
  await expect(account).toBeFocused();
  // Each urgent task appears once; the shorter daily task list is still complete.
  for (const name of [
    "Prepare orders to ship",
    "Review sponsorship requests",
    "Process existing orders",
    "Give away books",
    "Add a new book",
  ])
    await expect(
      page.getByRole("button", { name: new RegExp(name) }),
    ).toHaveCount(1);
  await page.getByRole("button", { name: /^Process existing orders/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Process existing orders",
      exact: true,
      level: 1,
    }),
  ).toBeVisible();
  await nav(page).getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(dashboard(page)).toBeVisible();
  for (const [button, heading] of [
    ["Sales reports", "Sales reports"],
    ["Activity log", "Activity log"],
    ["Settings", "Settings"],
    ["Dashboard", "Dashboard"],
  ]) {
    await nav(page)
      .getByRole("link", { name: new RegExp(`^${button}`) })
      .click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true, level: 1 }),
    ).toBeFocused();
  }
  await mkdir(".local/staff-navigation", { recursive: true });
  await page.screenshot({
    path: ".local/staff-navigation/desktop.png",
    fullPage: true,
  });
});

test("mobile menu closes with Escape or selection and password dialog returns focus", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/staff");
    await expect(dashboard(page)).toBeVisible();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    await menu.click();
    await nav(page)
      .getByRole("link", { name: "Book Share", exact: true })
      .focus();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.click();
    await nav(page)
      .getByRole("link", { name: "Book Share", exact: true })
      .click();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(
      page.getByRole("heading", { name: "Book Share", exact: true, level: 1 }),
    ).toBeFocused();
    await menu.click();
    await page.locator(".workspace-account > summary").click();
    const password = page.getByRole("button", {
      name: "Change password",
      exact: true,
    });
    await password.click();
    const dialog = page.getByRole("dialog", { name: "Change password" });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() =>
        nav(page).evaluate((element) => Boolean(element.closest("[inert]"))),
      )
      .toBe(true);
    const scrollBefore = await page.evaluate(() => scrollY);
    await page.mouse.move(2, 2);
    await page.mouse.wheel(0, 220);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await page.evaluate(() => scrollY)).toBe(scrollBefore);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(password).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.click();
    await nav(page)
      .getByRole("link", { name: "Dashboard", exact: true })
      .click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mkdir(".local/staff-navigation", { recursive: true });
    await page.screenshot({
      path: `.local/staff-navigation/mobile-${width}.png`,
      fullPage: true,
    });
    await menu.click();
    await page.screenshot({
      path: `.local/staff-navigation/menu-${width}.png`,
    });
  }
});

test("navigation and daily actions retain role-specific visibility", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  // Presentation fixtures only. Server permission checks remain covered by staff-security tests.
  const response = await page.request.get("/shop-api/staff", {
    headers: { Origin: new URL(baseURL!).origin },
  });
  expect(response.ok()).toBe(true);
  const data = await response.json();
  let role = "cashier";
  await page.route("**/shop-api/staff{,?*}", (route) =>
    route.fulfill({ json: { ...data, actor: { ...data.actor, role } } }),
  );
  for (const nextRole of ["cashier", "fulfillment", "reader", "manager"]) {
    role = nextRole;
    await page.goto("/staff");
    await expect(dashboard(page)).toBeVisible();
    await expect(
      nav(page).getByRole("link", { name: "Staff", exact: true }),
    ).toHaveCount(0);
    for (const name of ["Settings", "Pages", "Sponsorship", "Add Book"])
      await expect(
        nav(page).getByRole("link", { name, exact: true }),
      ).toHaveCount(role === "manager" ? 1 : 0);
    await expect(
      nav(page).getByRole("link", { name: "Sales reports", exact: true }),
    ).toHaveCount(["reader", "manager"].includes(role) ? 1 : 0);
    await expect(page.getByRole("link", { name: /Sell books/ })).toHaveCount(
      role === "reader" ? 0 : 1,
    );
    if (role === "reader") {
      await expect(
        page.getByRole("button", { name: /Book Share report/ }),
      ).toBeVisible();
      await expect(page.locator(".home-action-layout-single")).toBeVisible();
    }
  }
});

test("dashboard opens low stock in Catalog and only shows sync review when needed", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  const response = await page.request.get("/shop-api/staff", {
    headers: { Origin: new URL(baseURL!).origin },
  });
  expect(response.ok()).toBe(true);
  const base = await response.json();
  let failed = false;
  await page.route("**/shop-api/staff{,?*}", (route) =>
    route.fulfill({
      json: {
        ...base,
        worklist: [],
        attempts: [],
        jobs: failed
          ? [
              {
                id: crypto.randomUUID(),
                kind: "order-email",
                state: "failed",
                error: "Synthetic failed job",
              },
            ]
          : [],
      },
    }),
  );
  await page.goto("/staff");
  await expect(dashboard(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Sync & exceptions/ }),
  ).toHaveCount(0);
  await page.goto("/staff#reconciliation");
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "Sync & exceptions",
      exact: true,
      level: 1,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("No import decisions waiting for review.", { exact: true }),
  ).toBeVisible();
  await page.goto("/staff");
  await page.getByRole("button", { name: /Low \/ out of stock/ }).click();
  await expect(
    page.getByRole("heading", { name: "Catalog", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Stock status" }),
  ).toContainText("Low stock");
  failed = true;
  await page.goto("/staff");
  await page.getByRole("button", { name: /^Sync & exceptions/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Sync & exceptions",
      exact: true,
      level: 1,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Synthetic failed job", { exact: true }),
  ).toBeVisible();
  await expect(
    nav(page).getByRole("link", { name: /^Sync & exceptions/ }),
  ).toHaveCount(0);
});

test("Add Book opens guided entry and preserves a draft until navigation is confirmed", async ({
  page,
  baseURL,
}) => {
  page.setDefaultTimeout(10000);
  await signIn(page, baseURL!);
  async function chooseSection(name: string) {
    await page.locator(".staff").waitFor();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    if (
      (await menu.isVisible()) &&
      (await menu.getAttribute("aria-expanded")) !== "true"
    )
      await menu.click();
    await nav(page).getByRole("link", { name, exact: true }).click();
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/staff");
    await chooseSection("Add Book");
    const editor = page.getByRole("region", {
      name: "Add a book",
      exact: true,
    });
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("navigation", { name: "Book setup steps" }),
    ).toBeVisible();
    await expect(
      page.locator('.workspace-nav a[aria-current="page"]'),
    ).toHaveText(["Add Book"]);
    await editor.getByRole("radio", { name: /^English/ }).check();
    await editor.getByRole("button", { name: "Continue", exact: true }).click();
    const isbn = editor.getByLabel("ISBN", { exact: true });
    await isbn.fill("BETA-UNSAVED-MENU");
    await chooseSection("Add Book");
    await expect(isbn).toHaveValue("BETA-UNSAVED-MENU");
    await chooseSection("Catalog");
    const prompt = page.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    const cancel = prompt.getByRole("button", { name: "Cancel", exact: true });
    await expect(cancel).toBeFocused();
    await expect(prompt).toHaveAccessibleDescription(/unsaved book details/);
    await mkdir(".local/confirmation-review", { recursive: true });
    await page.screenshot({
      path: `.local/confirmation-review/confirm-${width}.png`,
    });
    await cancel.press("Escape");
    await expect(prompt).toHaveCount(0);
    await expect(
      nav(page).getByRole("link", { name: "Catalog", exact: true }),
    ).toBeFocused();
    await expect(isbn).toHaveValue("BETA-UNSAVED-MENU");
    await chooseSection("Catalog");
    await prompt
      .getByRole("button", { name: "Discard and switch", exact: true })
      .click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByLabel("Search catalog")).toBeVisible();
    await expect(
      page.locator('.workspace-nav a[aria-current="page"]'),
    ).toHaveText(["Catalog"]);
  }
});

test("Cash sessions is offered only when till management is enabled and the role permits it", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  const response = await page.request.get("/shop-api/staff", {
    headers: { Origin: new URL(baseURL!).origin },
  });
  expect(response.ok()).toBe(true);
  const base = await response.json();
  let enabled: boolean | undefined = false,
    role = "admin";
  await page.route("**/shop-api/staff{,?*}", (route) =>
    route.fulfill({
      json: {
        ...base,
        actor: { ...base.actor, role },
        policy: { ...base.policy, tillManagementEnabled: enabled },
      },
    }),
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [value, user, visible] of [
      [false, "admin", false],
      [undefined, "admin", false],
      [true, "admin", true],
      [true, "manager", true],
      [true, "cashier", false],
      [true, "reader", false],
      [false, "manager", false],
    ] as const) {
      enabled = value;
      role = user;
      await page.goto("/staff");
      await expect(dashboard(page)).toBeVisible();
      const menu = page.getByRole("button", { name: "Menu", exact: true });
      if (await menu.isVisible()) await menu.click();
      const item = nav(page).getByRole("link", {
        name: "Cash sessions",
        exact: true,
      });
      await expect(item).toHaveCount(visible ? 1 : 0);
      if (visible) {
        await item.click();
        await expect(
          page.getByRole("heading", {
            name: "Cash sessions",
            level: 1,
            exact: true,
          }),
        ).toBeVisible();
      }
    }
  }
});

function heading(page: Page) {
  return page.locator(".workspace-head h1");
}

test("staff links set the section URL and restore it on reload and traversal", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  await page.goto("/staff");
  await expect(heading(page)).toHaveText("Dashboard");
  const catalog = nav(page).getByRole("link", {
    name: "Catalog",
    exact: true,
  });
  const analytics = nav(page).getByRole("link", {
    name: "Analytics",
    exact: true,
  });
  await expect(analytics).toHaveAttribute("href", "/staff/analytics");
  await analytics.click();
  await expect(page).toHaveURL(/\/staff\/analytics$/);
  await expect(heading(page)).toBeFocused();
  await expect(analytics).toHaveAttribute("aria-current", "page");
  await catalog.click();
  await expect(page).toHaveURL(/\/staff\/catalog$/);
  await expect(catalog).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(heading(page)).toHaveText("Catalog");
  await page.goBack();
  await expect(heading(page)).toHaveText("Analytics");
  await expect(analytics).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(heading(page)).toHaveText("Catalog");
});

test("direct Add Book survives sign-in and preserves edits when section navigation is canceled", async ({
  page,
}) => {
  await page.goto("/staff/add-book");
  await page.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_EMAIL);
  await page
    .getByLabel("Password", { exact: true })
    .fill(env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/add-book$/);
  await expect(heading(page)).toHaveText("Add Book");
  await expect(page.locator(".book-editor")).toBeVisible();
  await page.reload();
  await expect(page.locator(".book-editor")).toBeVisible();
  await nav(page).getByRole("link", { name: "Catalog", exact: true }).click();
  await nav(page).getByRole("link", { name: "Add Book", exact: true }).click();
  const editor = page.locator(".book-editor");
  await editor.getByRole("radio", { name: /^English English books/ }).check();
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  const title = editor
    .getByRole("textbox", { name: "Title", exact: true })
    .first();
  await title.fill("A synthetic book draft");
  const canceledBack = page.waitForEvent("dialog").then(async (prompt) => {
    expect(prompt.type()).toBe("confirm");
    expect(prompt.message()).toContain("unsaved book details");
    await prompt.dismiss();
  });
  await page.evaluate(() => window.history.back());
  await canceledBack;
  await expect(page).toHaveURL(/\/staff\/add-book$/);
  await expect(title).toHaveValue("A synthetic book draft");
  await nav(page).getByRole("link", { name: "Catalog", exact: true }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(title).toHaveValue("A synthetic book draft");
  await expect(page).toHaveURL(/\/staff\/add-book$/);
});

test("legacy section links and saved dashboard task URLs still open their view", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!);
  await page.goto("/staff#support-reports");
  await expect(heading(page)).toHaveText("Support reports");
  await page.goto("/staff?task=process");
  await expect(heading(page)).toHaveText("Process existing orders");
  await nav(page).getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(heading(page)).toHaveText("Dashboard");
  await page.goBack();
  await expect(heading(page)).toHaveText("Process existing orders");
});
