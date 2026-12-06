import { browserOrigin } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const baseURL = browserOrigin;
const headers = { Origin: new URL(baseURL).origin };
async function placed(
  request: APIRequestContext,
  locale: "en" | "km" = "en",
  method = "pickup",
  payment = "payway",
) {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const p = products.find(
    (p: any) =>
      p.active &&
      p.visible.includes(locale) &&
      p.price > 0 &&
      p.available > 0 &&
      !p.virtual &&
      !p.components.length,
  );
  const response = await request.post("/shop-api/orders", {
    headers,
    data: {
      key: crypto.randomUUID(),
      items: [{ productId: p.id, quantity: 1 }],
      locale,
      method,
      payment,
      customer: {
        name: "Synthetic order completion",
        phone: "+12025550100",
        address: "Synthetic delivery address",
        city: "Example Borough",
      },
    },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}
const sdk = (throws: boolean) => `const AbaPayway = {
  checkout: function () {
    window.abaOpened = (window.abaOpened || 0) + 1;
    document.body.style.overflowY = 'hidden';
    var root = document.createElement('div'); root.id = '${throws ? "aba_checkout_app" : "aba-checkout"}';
    ${throws ? "var placeholder = document.createElement('div'); placeholder.id = 'aba-checkout'; document.body.append(placeholder);" : ""}
    root.className = 'aba-checkout-desktop';
    root.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#ffffffee';
    root.innerHTML = '<iframe id="aba_webservice" title="ABA test checkout" srcdoc="<p>Processing payment…</p>"></iframe>';
    var sheet = document.createElement('div'); sheet.id = 'aba_checkout_sheet'; sheet.style.display = 'flex';
    sheet.append(root); document.body.append(sheet);
  },
  closeCheckoutByContinueUrl: function () {
    window.abaClosed = (window.abaClosed || 0) + 1;
    ${throws ? "throw new Error('Synthetic plugin cleanup failure');" : "document.getElementById('aba-checkout').replaceChildren();"}
  }
};`;
for (const locale of ["en", "km"] as const) {
  test(`${locale} stuck ABA processing screen closes only after server verification, including mobile cleanup`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({
      width: locale === "en" ? 1440 : 390,
      height: 1000,
    });
    const { order, token } = await placed(request, locale);
    const { attemptId } = await (
      await request.post("/shop-api/payments/start", {
        headers,
        data: { orderId: order.id, token },
      })
    ).json();
    await page.route(
      /^https:\/\/checkout(?:-sandbox)?\.payway\.com\.kh\//,
      (r) => r.abort(),
    );
    await page.route(
      "https://checkout.payway.com.kh/plugins/checkout2-0.js",
      (r) =>
        r.fulfill({
          contentType: "text/javascript",
          body: sdk(locale === "km"),
        }),
    );
    await page.route("**/shop-api/payments/start", (r) =>
      r.fulfill({
        json: {
          provider: "payway",
          action:
            "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase",
          attemptId,
          values: {
            tran_id: attemptId,
            amount: "4.50",
            hash: "synthetic-signature",
          },
        },
      }),
    );
    const url = `${baseURL}/${locale}/orders/${order.id}#${token}`;
    await page.goto(url);
    const previousOverflow = await page.evaluate(
      () => document.body.style.overflowY,
    );
    await page
      .getByRole("button", {
        name: locale === "en" ? "Pay now" : "បង់ប្រាក់ឥឡូវនេះ",
        exact: true,
      })
      .click();
    await expect(page.locator("#aba_webservice")).toBeVisible();
    let navigations = 0;
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) navigations++;
    });
    // A client/bank-looking message never proves payment. The server is still unpaid.
    await page.evaluate(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { status: "APPROVED", _abaCallbackOnSuccess: true },
          origin: "https://checkout.payway.com.kh",
        }),
      );
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
      "data-kind",
      "payway-pending",
    );
    await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
      "data-tone",
      "warning",
    );
    await expect(page.locator("#aba_webservice")).toBeVisible();
    expect(
      (
        await (
          await request.get(`/shop-api/orders/${order.id}`, {
            headers: { "x-order-token": token },
          })
        ).json()
      ).payment,
    ).toBe("unpaid");
    const paid = await request.post("/shop-api/mock-payment", {
      headers,
      data: { attemptId, token, outcome: "approved" },
    });
    expect(paid.ok()).toBe(true);
    // No reload, focus or user click: the active checkout polls and dismisses itself.
    await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
      "data-kind",
      "payway-paid",
      { timeout: 10000 },
    );
    await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
      "data-tone",
      "success",
    );
    await expect(page.locator("#aba-checkout")).toBeHidden();
    await expect(page.locator("#aba_checkout_sheet")).toBeHidden();
    await expect(page.locator("#aba_merchant_request")).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflowY))
      .toBe(previousOverflow);
    await expect
      .poll(() => page.evaluate(() => (window as any).abaClosed))
      .toBe(1);
    await expect(page.locator(".order-acknowledgement")).toBeFocused();
    await expect(page.locator(".pickup-info")).toBeVisible();
    expect(page.url()).toBe(url);
    expect(navigations).toBe(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mkdir(".local/order-completion", { recursive: true });
    await page.locator(".status-page").screenshot({
      path: `.local/order-completion/paid-pickup-${locale}.png`,
      style: "header { visibility:hidden!important; }",
    });
  });
}

test("a late unpaid response cannot overwrite a newly confirmed order", async ({
  page,
  request,
}) => {
  const { order, token } = await placed(request);
  const { attemptId } = await (
    await request.post("/shop-api/payments/start", {
      headers,
      data: { orderId: order.id, token },
    })
  ).json();
  await page.goto(`/en/orders/${order.id}#${token}`);
  await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
    "data-kind",
    "payway-pending",
  );
  let held = false,
    holdNext = true;
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route(`**/shop-api/orders/${order.id}`, async (r) => {
    if (!holdNext) return r.continue();
    holdNext = false;
    const response = await r.fetch();
    const pending = await response.json();
    held = true;
    await gate;
    await r.fulfill({ json: pending });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => held).toBe(true);
  await request.post("/shop-api/mock-payment", {
    headers,
    data: { attemptId, token, outcome: "approved" },
  });
  await page
    .getByRole("button", { name: "Check payment status", exact: true })
    .click();
  await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
    "data-kind",
    "payway-paid",
  );
  const staleResponse = page.waitForResponse((r) =>
    r.url().endsWith(`/shop-api/orders/${order.id}`),
  );
  release();
  await staleResponse;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(page.locator(".order-acknowledgement")).toHaveAttribute(
    "data-kind",
    "payway-paid",
  );
  await expect(
    page.getByRole("button", { name: "Pay now", exact: true }),
  ).toHaveCount(0);
});

test("leaving while the ABA script loads cannot open a checkout over the next page", async ({
  page,
  request,
}) => {
  const { order, token } = await placed(request);
  let loading = false;
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route(/^https:\/\/checkout(?:-sandbox)?\.payway\.com\.kh\//, (r) =>
    r.abort(),
  );
  await page.route(
    "https://checkout.payway.com.kh/plugins/checkout2-0.js",
    async (r) => {
      loading = true;
      await gate;
      await r.fulfill({ contentType: "text/javascript", body: sdk(false) });
    },
  );
  await page.route("**/shop-api/payments/start", (r) =>
    r.fulfill({
      json: {
        provider: "payway",
        action:
          "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase",
        values: { tran_id: "synthetic-loading", hash: "synthetic" },
      },
    }),
  );
  await page.goto(`/en/orders/${order.id}#${token}`);
  await page.getByRole("button", { name: "Pay now", exact: true }).click();
  await expect.poll(() => loading).toBe(true);
  await page
    .getByRole("link", { name: "Continue shopping", exact: true })
    .click();
  await expect(page).toHaveURL(/\/en$/);
  release();
  await page.waitForFunction('typeof AbaPayway !== "undefined"');
  // Let the pending loader's next poll run, so an obsolete late opening would be observed.
  await page.waitForTimeout(300);
  await expect(page.locator("#aba_merchant_request")).toHaveCount(0);
  await expect(page.locator("#aba-checkout")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).abaOpened || 0)).toBe(0);
});

test("cash pickup and delivery show the right next steps in both languages", async ({
  page,
  request,
}) => {
  await mkdir(".local/order-completion", { recursive: true });
  for (const locale of ["en", "km"] as const)
    for (const method of ["pickup", "delivery"]) {
      const { order, token } = await placed(request, locale, method, "person");
      await page.setViewportSize({
        width: method === "pickup" ? 1440 : 390,
        height: 1000,
      });
      await page.goto(`/${locale}/orders/${order.id}#${token}`);
      const ack = page.locator(".order-acknowledgement");
      await expect(ack).toHaveAttribute("data-kind", "pay-in-person");
      if (locale === "en")
        await expect(ack).toContainText(
          method === "pickup"
            ? "pay when you collect"
            : "before your books are sent",
        );
      if (method === "pickup")
        await expect(ack.locator(".pickup-info")).toBeVisible();
      else await expect(ack.locator(".pickup-info")).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.locator(".status-page").screenshot({
        path: `.local/order-completion/${locale}-cash-${method}.png`,
        style: "header { visibility:hidden!important; }",
      });
    }
});

for (const locale of ["en", "km"] as const) {
  for (const paid of [false, true]) {
    test(`${locale} ${paid ? "paid" : "unpaid"} receipt previews and prints on a phone without another order`, async ({
      page,
      request,
      browserName,
    }) => {
      await page.setViewportSize({ width: 320, height: 740 });
      const { order, token } = await placed(
        request,
        locale,
        "pickup",
        paid ? "payway" : "person",
      );
      if (paid) {
        const { attemptId } = await (
          await request.post("/shop-api/payments/start", {
            headers,
            data: { orderId: order.id, token },
          })
        ).json();
        expect(
          (
            await request.post("/shop-api/mock-payment", {
              headers,
              data: { attemptId, token, outcome: "approved" },
            })
          ).ok(),
        ).toBe(true);
      }
      await page.addInitScript(() => {
        window.print = () => {
          (window as any).receiptPrintCalls =
            ((window as any).receiptPrintCalls || 0) + 1;
        };
      });
      let mutations = 0;
      page.on("request", (r) => {
        if (
          r.method() === "POST" &&
          /\/shop-api\/(orders|mock-payment|payments\/start)(?:\?|$)/.test(
            r.url(),
          )
        )
          mutations++;
      });
      const url = `${baseURL}/${locale}/orders/${order.id}#${token}`;
      await page.goto(url);
      const print = page.getByRole("button", {
        name: locale === "en" ? "Print receipt" : "បោះពុម្ពបង្កាន់ដៃ",
        exact: true,
      });
      const view = page.getByRole("button", {
        name: locale === "en" ? "View receipt" : "មើលបង្កាន់ដៃ",
        exact: true,
      });
      await expect(print).toBeVisible();
      await expect(page.locator("#order-receipt")).toBeHidden();
      await view.click();
      await expect(page.locator("#order-receipt")).toBeVisible();
      await expect(page.locator("#order-receipt")).toBeFocused();
      await expect(page.locator(".sales-receipt h1")).toHaveText(
        locale === "en"
          ? paid
            ? "Sales receipt"
            : "Invoice"
          : paid
            ? "បង្កាន់ដៃលក់"
            : "វិក្កយបត្រ",
      );
      await expect(page.locator(".receipt-reference")).toHaveText(
        order.reference,
      );
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await mkdir(".local/order-completion", { recursive: true });
      const name = `${browserName}-${locale}-${paid ? "paid" : "unpaid"}-receipt`;
      await page
        .locator("#order-receipt")
        .screenshot({ path: `.local/order-completion/${name}-phone.png` });
      await print.click();
      await print.click();
      expect(await page.evaluate(() => (window as any).receiptPrintCalls)).toBe(
        2,
      );
      // Collapsing the on-screen preview must still leave a complete printable receipt.
      await page
        .getByRole("button", {
          name: locale === "en" ? "Hide receipt" : "លាក់បង្កាន់ដៃ",
          exact: true,
        })
        .click();
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".sales-receipt")).toBeVisible();
      await expect(print).toBeHidden();
      await expect(page.locator(".receipt-heading")).toBeHidden();
      await expect(page.locator(".order-acknowledgement")).toBeHidden();
      await expect(page.locator(".sales-receipt-table tbody tr")).toHaveCount(
        1,
      );
      if (browserName === "chromium")
        await page.pdf({
          path: `.local/order-completion/${name}-a4.pdf`,
          preferCSSPageSize: true,
        });
      await page.emulateMedia({ media: "screen" });
      expect(page.url()).toBe(url);
      expect(mutations).toBe(0);
      // Browsers without a print API still expose the readable receipt and menu instructions.
      await page.evaluate(() => {
        (window as any).print = undefined;
      });
      await print.click();
      await expect(page.locator("#order-receipt")).toBeVisible();
      const saved = await (
        await request.get(`/shop-api/orders/${order.id}`, {
          headers: { "x-order-token": token },
        })
      ).json();
      expect(saved.payment).toBe(paid ? "confirmed" : "unpaid");
    });
  }
}
