import { browserOrigin, payNowKey } from "./shop-fixture";
import { test, expect } from "@playwright/test";

for (const locale of ["en", "km"] as const) {
  test(`${locale} hosted ABA form uses multipart and restores the protected order after bank return`, async ({
    page,
    request,
  }) => {
    const { products } = await (await request.get("/shop-api/catalog")).json();
    const p = products.find(
      (p: any) =>
        p.active &&
        p.price > 0 &&
        p.available > 0 &&
        p.visible.includes(locale) &&
        !p.components.length,
    );
    const placed = await request.post("/shop-api/orders", {
      data: {
        items: [{ productId: p.id, quantity: 1 }],
        locale,
        method: "pickup",
        payment: "payway",
        customer: { name: "PayWay browser fixture", phone: "+12025550100" },
        key: crypto.randomUUID(),
      },
    });
    expect(placed.ok()).toBe(true);
    const { order, token } = await placed.json();
    const start = await request.post("/shop-api/payments/start", {
      data: { orderId: order.id, token },
    });
    const mock = await start.json();
    expect(mock.provider).toBe("mock");
    const returnPage = `${browserOrigin}/${locale}/orders/${order.id}#${token}`;
    const action =
      "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase";
    const values = {
      tran_id: mock.attemptId,
      amount: (order.quote.total / 100).toFixed(2),
      currency: "USD",
      firstname: "សៀវភៅ",
      return_url: Buffer.from(
        "https://shop.test/shop-api/payway/callback",
      ).toString("base64"),
      cancel_url: returnPage,
      continue_success_url: returnPage,
      hash: "fixture-signature",
    };
    await page.route("**/shop-api/payments/start", (route) =>
      route.fulfill({
        json: {
          provider: "payway",
          action,
          attemptId: mock.attemptId,
          values,
          returnPage,
        },
      }),
    );
    // Without ABA's plugin the customer continues on ABA's full checkout page.
    await page.route("https://checkout.payway.com.kh/plugins/**", (route) =>
      route.abort(),
    );
    let submitted: Record<string, FormDataEntryValue> | undefined;
    await page.route(action, async (route) => {
      const req = route.request();
      expect(req.method()).toBe("POST");
      expect(req.headers()["content-type"]).toContain(
        "multipart/form-data; boundary=",
      );
      const form = await new Request(action, {
        method: "POST",
        headers: { "Content-Type": req.headers()["content-type"] },
        body: req.postData()!,
      }).formData();
      submitted = Object.fromEntries(form);
      expect(submitted).toEqual(values);
      // Only the local mock bank changes state. No request reaches ABA.
      const paid = await request.post("/shop-api/mock-payment", {
        data: { attemptId: mock.attemptId, token, outcome: "approved" },
      });
      expect(paid.ok()).toBe(true);
      await route.fulfill({
        status: 302,
        headers: { location: returnPage },
        body: "",
      });
    });
    await page.goto(returnPage);
    await expect(page.locator(".receipt-heading")).toBeVisible();
    await page.locator(".status-page .actions .button").click();
    await expect(
      page.getByText(
        locale === "en" ? "Payment confirmed" : "បានបញ្ជាក់ការទូទាត់",
        { exact: true },
      ),
    ).toBeVisible();
    expect(submitted).toEqual(values);
    expect(page.url()).toBe(returnPage);
    expect((await request.get(`/shop-api/orders/${order.id}`)).status()).toBe(
      404,
    );
  });
}
test("returning to an open order checks the server and recovers a payment without manual refresh", async ({
  page,
  request,
}) => {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const p = products.find(
    (p: any) =>
      p.active &&
      p.price > 0 &&
      p.available > 0 &&
      p.visible.includes("en") &&
      !p.components.length,
  );
  const { order, token } = await (
    await request.post("/shop-api/orders", {
      data: {
        items: [{ productId: p.id, quantity: 1 }],
        locale: "en",
        method: "pickup",
        payment: "payway",
        customer: { name: "Return recovery", phone: "+12025550100" },
        key: crypto.randomUUID(),
      },
    })
  ).json();
  const { attemptId } = await (
    await request.post("/shop-api/payments/start", {
      data: { orderId: order.id, token },
    })
  ).json();
  await page.goto(`/en/orders/${order.id}#${token}`);
  await expect(page.locator(".receipt-heading")).toBeVisible();
  await expect(page.locator(".actions .button")).toBeEnabled();
  await request.post("/shop-api/mock-payment", {
    data: { attemptId, token, outcome: "approved" },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("Payment confirmed", { exact: true }),
  ).toBeVisible();
});
test("Pay now opens ABA PayWay's own checkout window with the signed fields", async ({
  page,
  request,
}) => {
  const { products } = await (await request.get("/shop-api/catalog")).json();
  const p = products.find(
    (p: any) =>
      p.active && p.price > 0 && p.available > 0 && !p.components.length,
  );
  const placed = await request.post("/shop-api/orders", {
    data: {
      items: [{ productId: p.id, quantity: 1 }],
      locale: p.visible[0],
      method: "pickup",
      payment: "payway",
      customer: { name: "PayWay window fixture", phone: "+12025550100" },
      key: crypto.randomUUID(),
    },
  });
  const { order, token } = await placed.json();
  const values = {
    tran_id: "PPwindowfixture",
    amount: (order.quote.total / 100).toFixed(2),
    shipping: "0.00",
    hash: "fixture-signature",
    view_type: "hosted_view",
  };
  await page.route("**/shop-api/payments/start", (route) =>
    route.fulfill({
      json: {
        provider: "payway",
        action:
          "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase",
        attemptId: values.tran_id,
        values,
      },
    }),
  );
  // A stand-in for ABA's plugin records what its checkout() would open; no
  // request reaches ABA.
  await page.route("https://checkout.payway.com.kh/plugins/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `var AbaPayway = { checkout: function () {
        var f = document.getElementById("aba_merchant_request");
        window.abaCheckout = { target: f.target, method: f.method, action: f.action,
          fields: Object.fromEntries(new FormData(f)) };
      } };`,
    }),
  );
  // Arriving from "Pay now" at checkout opens the window without another click.
  await page.goto(`/${p.visible[0]}`);
  await page.evaluate(
    ({ value: id, payNowKey }) => sessionStorage.setItem(payNowKey, id),
    { value: order.id, payNowKey },
  );
  await page.goto(`/${p.visible[0]}/orders/${order.id}#${token}`);
  await expect
    .poll(() => page.evaluate(() => (window as any).abaCheckout))
    .toBeTruthy();
  const opened = await page.evaluate(() => (window as any).abaCheckout);
  expect(opened.target).toBe("aba_webservice");
  expect(opened.method).toBe("post");
  const { view_type, ...signed } = values;
  void view_type;
  expect(opened.fields).toEqual(signed);
  expect(
    await page.evaluate(({ payNowKey }) => sessionStorage.getItem(payNowKey), { payNowKey }),
  ).toBeNull();
  await expect(
    page.getByRole("button", {
      name: p.visible[0] === "km" ? "បង់ប្រាក់ឥឡូវនេះ" : "Pay now",
      exact: true,
    }),
  ).toBeVisible();
});
test("the WordPress PayWay addresses reach the new shop", async ({
  request,
}) => {
  // The legacy pushback address runs the verified callback handler, so an
  // unsigned request is refused rather than settling anything.
  const pushback = await request.post("/abapayway/pushback", {
    data: { tran_id: "not-a-payment", status: 0 },
  });
  expect(pushback.status()).toBe(401);
  expect((await pushback.json()).error).toBe("Invalid callback signature");
  const thanks = await request.get("/thank-you", { maxRedirects: 0 });
  expect(thanks.status()).toBe(307);
  expect(thanks.headers().location).toBe("/");
});
