import brand from "../../src/server/installation.json" with { type: "json" };
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { CART_KEY } from "../../src/components/selection-store";
import { product } from "../app/fixtures";

const database = process.env.TEST_DATABASE_URL;

test("a Spanish storefront keeps the existing book and selection identities", async ({ page, baseURL }) => {
  test.skip(
    process.env.SHOP_STOREFRONT_LOCALES !== "es" || !database,
    "Requires an isolated Spanish-enabled beta",
  );
  expect(new URL(database!).pathname).toMatch(/_test$/);
  expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  const db = new Pool({ connectionString: database });
  const id = crypto.randomUUID();
  const fixture = product({
    id,
    sku: `BETA-TRANSLATION-${id}`,
    visible: ["en"],
    title: { en: "An English localization fixture" },
    storefrontCopy: { es: { description: "Una guía de cometas de papel." } },
    slug: { en: `colección-de-cometas-${id}` },
    managed: false,
    barcodes: [],
  });
  try {
    await db.query("INSERT INTO shop.products(id, sku, data) VALUES($1,$2,$3)", [id, fixture.sku, fixture]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/en");
    await page.getByRole("link", { name: "Español" }).click();
    await expect(page).toHaveURL(/\/es$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("heading", { name: brand.site.copy.headline.es })).toBeVisible();

    const search = page.getByRole("searchbox", { name: "Buscar por título, autor o ISBN" });
    await search.fill("coleccion de cometas");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.getByRole("link", { name: fixture.title.en }).click();
    await expect(page.getByRole("heading", { name: fixture.title.en })).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { name: "Acerca de este libro" })).toBeVisible();
    await expect(page.getByText("Una guía de cometas de papel.", { exact: true })).toHaveAttribute("lang", "es");
    await expect(async () => {
      const saved = await page.evaluate((key) => localStorage.getItem(key), CART_KEY);
      if (!saved?.includes(id))
        await page.getByRole("button", { name: /Guardar en favoritos|Añadir al carrito/ }).click();
      expect(await page.evaluate((key) => localStorage.getItem(key), CART_KEY)).toContain(id);
    }).toPass({ timeout: 10_000 });
    await page.getByRole("link", { name: /^(Favoritos|Carrito)$/ }).click();
    await page.getByRole("link", { name: "Finalizar pedido" }).click();
    await expect(page).toHaveURL(/\/es\/checkout$/);
    await expect(page.getByRole("heading", { name: "Finalizar pedido" })).toBeVisible();
    await page.getByRole("radio", { name: /Pagar en persona/ }).check();
    await page.getByRole("button", { name: "Hacer pedido" }).click();
    await expect(page.getByText("Completa este campo.").first()).toBeVisible();
    await page.getByRole("textbox", { name: /Tu nombre/ }).fill("Cliente de prueba");
    await page.getByRole("textbox", { name: /Teléfono/ }).fill("+12025550100");
    await page.getByRole("button", { name: "Hacer pedido" }).click();
    await expect(page).toHaveURL(/\/es\/orders\/[a-f0-9-]+#/);
    await expect(page.getByRole("heading", { name: "Gracias. Hemos recibido tu pedido" })).toBeVisible();
    const [{ locale, display_locale }] = (
      await db.query("SELECT locale, display_locale FROM shop.orders WHERE id = $1", [
        new URL(page.url()).pathname.split("/").at(-1),
      ])
    ).rows;
    expect({ locale, display_locale }).toEqual({ locale: "en", display_locale: "es" });
    await page.getByRole("link", { name: "Tus pedidos" }).click();
    await expect(page.getByRole("link", { name: "Ver pedido" })).toHaveAttribute("href", /^\/es\/orders\//);

    await page.getByRole("link", { name: "Cómo comprar" }).click();
    await expect(page.getByRole("heading", { name: "Cómo comprar" })).toBeVisible();
    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    const unknown = await page.goto("/zz/product/" + fixture.slug.en);
    expect(unknown?.status()).toBe(404);
  } finally {
    await db.query("DELETE FROM shop.products WHERE id = $1", [id]);
    await db.end();
  }
});

test("Spanish bank return stays on the localized private order and mock confirmation", async ({
  request,
  page,
  baseURL,
}) => {
  test.skip(
    process.env.SHOP_STOREFRONT_LOCALES !== "es" || !database,
    "Requires an isolated Spanish-enabled beta and mock payments",
  );
  expect(new URL(database!).pathname).toMatch(/_test$/);
  expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  const db = new Pool({ connectionString: database });
  const id = crypto.randomUUID();
  const fixture = product({ id, sku: `BETA-LOCALE-PAYMENT-${id}`, managed: false, barcodes: [] });
  const input = {
    items: [{ productId: id, quantity: 1 }],
    locale: "en",
    displayLocale: "es",
    method: "pickup",
    payment: "payway",
    customer: { name: "Cliente de prueba", phone: "+12025550100" },
    key: crypto.randomUUID(),
  };
  const headers = { Origin: new URL(baseURL!).origin };
  try {
    await db.query("INSERT INTO shop.products(id, sku, data) VALUES($1,$2,$3)", [id, fixture.sku, fixture]);
    const mismatch = await request.post("/shop-api/orders", { headers, data: { ...input, locale: "km" } });
    expect(mismatch.status()).toBe(400);
    const placed = await request.post("/shop-api/orders", { headers, data: input });
    expect(placed.ok(), await placed.text()).toBe(true);
    const { order, token } = await placed.json();
    const attempt = await request.post("/shop-api/payments/start", {
      headers,
      data: { orderId: order.id, token },
    });
    expect(attempt.ok(), await attempt.text()).toBe(true);
    const bank = await attempt.json();
    expect(bank.provider).toBe("mock");
    expect(bank.returnPage).toBe(`${new URL(baseURL!).origin}/es/orders/${order.id}#${token}`);

    await page.goto(bank.returnPage);
    await expect(page.getByRole("heading", { name: "Estado del pedido" })).toBeVisible();
    await page.getByRole("button", { name: "Pagar ahora" }).click();
    await page.getByRole("button", { name: "Simular pago aprobado" }).click();
    await expect(page.getByRole("heading", { name: "Gracias. Tu pago está confirmado" })).toBeVisible();
    await page.getByRole("button", { name: "Ver comprobante" }).click();
    await expect(page.getByRole("heading", { name: "Comprobante de pago" })).toBeVisible();
  } finally {
    await db.query("DELETE FROM shop.products WHERE id = $1", [id]);
    await db.end();
  }
});
