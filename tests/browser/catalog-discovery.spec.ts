import { test, expect } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { product } from "../app/fixtures";
const env = Object.fromEntries(
  (await readFile(".env", "utf8"))
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

test("Popular, Hot and automatic New ribbons work in both shops with recoverable sort URLs", async ({
  page,
  baseURL,
}) => {
  const headers = { Origin: new URL(baseURL!).origin };
  expect(
    (
      await page.request.post("/api/users/login", {
        headers,
        data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
      })
    ).ok(),
  ).toBe(true);
  const staff = async () => {
    const r = await page.request.get("/shop-api/staff", { headers });
    expect(r.ok(), await r.text()).toBe(true);
    return await r.json();
  };
  const before = await staff();
  const group = "BETA-DISCOVERY-" + crypto.randomUUID();
  const images = before.products.find((p: any) => p.images.length).images;
  const books = ["Alpha", "Beta", "Gamma"].map((title) =>
    product({
      id: crypto.randomUUID(),
      sku: `${group}-${title}`,
      barcodes: [],
      bookLanguage: "km",
      title: { en: `${title} ${group}`, km: `${title} ${group}` },
      slug: {
        en: `${group}-${title}`.toLowerCase(),
        km: `${group}-${title}`.toLowerCase(),
      },
      categories: [group],
      images,
      price: 0,
      taxBps: 0,
      managed: false,
    }),
  );
  const created: string[] = [];
  const save = async (product: unknown) =>
    page.request.post("/shop-api/operations", {
      headers,
      data: { op: "product", data: { product } },
    });
  try {
    for (const p of books) {
      const r = await save(p);
      expect(r.ok(), await r.text()).toBe(true);
      created.push(p.id);
    }
    // Two units make Gamma more popular than Beta's one; Alpha has no orders.
    for (const [p, quantity] of [
      [books[2], 2],
      [books[1], 1],
    ] as const) {
      const r = await page.request.post("/shop-api/orders", {
        headers,
        data: {
          items: [{ productId: p.id, quantity }],
          locale: "en",
          method: "pickup",
          payment: "person",
          customer: { name: "Synthetic discovery fixture", phone: "+12025550100" },
          key: crypto.randomUUID(),
        },
      });
      expect(r.ok(), await r.text()).toBe(true);
    }
    await mkdir(".local/catalog-discovery", { recursive: true });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const locale of ["en", "km"] as const) {
      const km = locale === "km";
      await page.setViewportSize({ width: km ? 390 : 1440, height: 1000 });
      await page.goto(`/${locale}/category/${group.toLowerCase()}`);
      await expect(page.locator(".book")).toHaveCount(3);
      await expect(page.locator(".book .new-book-badge")).toHaveText(
        Array(3).fill(km ? "ថ្មី" : "New"),
      );
      const ids = () =>
        page
          .locator(".book")
          .evaluateAll((nodes) =>
            nodes.map((n) => n.getAttribute("data-product-id")),
          );
      for (const sort of ["popular", "hot"]) {
        await page
          .getByRole("combobox", { name: km ? "តម្រៀប" : "Sort", exact: true })
          .click();
        await page
          .getByRole("option", {
            name:
              sort === "popular"
                ? km
                  ? "ពេញនិយម"
                  : "Popular"
                : km
                  ? "កំពុងពេញនិយម"
                  : "Hot",
            exact: true,
          })
          .click();
        await expect(page).toHaveURL(new RegExp(`sort=${sort}`));
        await expect.poll(ids).toEqual([books[2].id, books[1].id, books[0].id]);
        await page.reload();
        await expect.poll(ids).toEqual([books[2].id, books[1].id, books[0].id]);
      }
      await page.goBack();
      await expect(page).toHaveURL(/sort=popular/);
      await expect.poll(ids).toEqual([books[2].id, books[1].id, books[0].id]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page
        .locator(".catalog")
        .screenshot({ path: `.local/catalog-discovery/${locale}.png` });
      await page.goto(`/${locale}/product/${books[0].slug[locale]}`);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        const image = page.locator(".product-main-image");
        const ribbon = image.locator(".new-book-badge");
        await expect(ribbon).toHaveText(km ? "ថ្មី" : "New");
        await expect(
          page.locator(".product-heading .new-book-badge"),
        ).toHaveCount(0);
        const geometry = await ribbon.evaluate((badge) => {
          const rect = badge.getBoundingClientRect();
          const parent = badge.parentElement!.getBoundingClientRect();
          const style = getComputedStyle(badge);
          return {
            x: rect.x - parent.x,
            y: rect.y - parent.y,
            width: rect.width,
            clip: style.clipPath,
            pointer: style.pointerEvents,
          };
        });
        expect(geometry).toEqual({
          x: 0,
          y: 0,
          width: width > 760 ? 96 : 76,
          clip: "polygon(0px 0px, 100% 0px, 0px 100%)",
          pointer: "none",
        });
        await expect(image.locator("img")).toBeVisible();
        await page.locator(".product-grid").screenshot({
          path: `.local/catalog-discovery/product-ribbon-${locale}-${width}.png`,
        });
      }
    }
    expect(errors).toEqual([]);
  } finally {
    const current = await staff();
    for (const id of created) {
      const p = current.products.find((p: any) => p.id === id);
      expect((await save({ ...p, active: false, visible: [] })).ok()).toBe(
        true,
      );
    }
  }
});
