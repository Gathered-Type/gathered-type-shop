import { browserOrigin, mailpitOrigin, testBrand } from "./shop-fixture";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { product } from "../app/fixtures";
import { quoteCart } from "../../src/domain/quote";
import { cashSettlement } from "../../src/domain/money";
import { formatMoney } from "../../src/domain/money";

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
async function post(r: APIRequestContext, url: string, data: unknown) {
  const response = await r.post(url, { headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function operation(r: APIRequestContext, op: string, data: unknown) {
  return post(r, "/shop-api/operations", { op, data });
}
async function messages(email: string) {
  const response = await fetch(
    `${mailpitOrigin}/api/v1/search?query=` +
      encodeURIComponent(`to:${email}`),
  );
  expect(response.ok).toBe(true);
  return (await response.json()).messages || [];
}
async function deliverMessages(
  request: APIRequestContext,
  recipients: { email: string }[],
  count: number,
) {
  // Other browser journeys leave legitimate local jobs ahead of these receipts.
  // Rehearse the bounded worker batches until every expected message arrives,
  // rather than assuming the shared beta queue contains fewer than 125 jobs.
  await expect(async () => {
    const result = await request.post("/shop-api/jobs", {
      headers: { ...headers, Authorization: `Bearer ${env.JOB_TOKEN}` },
    });
    expect(result.ok(), await result.text()).toBe(true);
    for (const recipient of recipients)
      expect(await messages(recipient.email)).toHaveLength(count);
  }).toPass({ timeout: 30000, intervals: [100, 250, 500] });
}

test("web invoices become cash or verified office ABA receipts, alongside synchronized POS PDF receipts", async ({
  page,
}) => {
  const request = page.request;
  await mkdir(".local/office-payments", { recursive: true });
  expect(env.APP_ENV).not.toBe("production");
  expect(["localhost", "127.0.0.1"]).toContain(env.SMTP_HOST);
  await post(request, "/api/users/login", {
    email: env.BOOTSTRAP_EMAIL,
    password: env.BOOTSTRAP_PASSWORD,
  });
  const initial = await (
    await request.get("/shop-api/staff", { headers })
  ).json();
  expect(initial.receipts).toBeTruthy();
  const delivery = await (
    await request.get("/shop-api/email-delivery", { headers })
  ).json();
  const id = crypto.randomUUID(),
    p = product({
      id,
      sku: `BETA-PDF-${id}`,
      bookLanguage: "km",
      managed: false,
      barcodes: [],
      slug: { en: id, km: id },
      taxBps: 1000,
      posTaxBps: 1000,
    });
  const logo =
    "data:image/png;base64," +
    (await readFile(`public${testBrand.logo}`)).toString("base64");
  await operation(request, "product", { product: p, create: true });
  const recipients: { email: string; prefix: string }[] = [];
  const web: any[] = [];
  try {
    await operation(request, "receipt-settings", {
      ...initial.receipts,
      displayName: "PDF Sample Shop",
      legalName: "PDF Sample Legal Entity",
      logo,
    });
    if (delivery.settings.activeProvider === "none")
      await post(request, "/shop-api/email-delivery/settings", {
        ...delivery.settings,
        activeProvider: "purelymail",
        purelymailEnabled: true,
        confirmPause: false,
        reason: "Local PDF attachment rehearsal",
      });
    for (const locale of ["en", "km"]) {
      const email = `pdf-${locale}-${id}@example.test`;
      const placed = await post(request, "/shop-api/orders", {
        locale,
        method: "pickup",
        payment: "person",
        items: [{ productId: id, quantity: 2 }],
        key: crypto.randomUUID(),
        customer: { name: "PDF sample buyer", email, phone: "+12025550100" },
      });
      web.push({ ...placed, email, locale });
      recipients.push({ email, prefix: "invoice-" });
    }
    const till = await post(request, "/shop-api/pos/enroll", {
      name: "PDF email test till",
    });
    const snap = await (
      await request.get(`/shop-api/pos/catalog?deviceId=${till.deviceId}`, {
        headers,
      })
    ).json();
    let sessionId: string | undefined;
    if (snap.policy.tillManagementEnabled) {
      sessionId = crypto.randomUUID();
      await operation(request, "session-open", {
        id: sessionId,
        deviceId: till.deviceId,
        opening: { USD: 0, KHR: 0 },
      });
    }
    const quote = quoteCart(
      snap.products,
      [{ productId: id, quantity: 1 }],
      "en",
      "pickup",
      "pos",
    );
    const email = `pdf-pos-${id}@example.test`;
    const sale = {
      schema: 1,
      eventId: crypto.randomUUID(),
      deviceId: till.deviceId,
      catalogId: snap.id,
      staffId: till.actor.id,
      sessionId,
      occurredAt: new Date().toISOString(),
      quote,
      cash: cashSettlement(
        quote.total,
        [{ currency: "USD", amount: quote.total }],
        snap.policy.rate,
      ),
      customer: { name: "PDF POS buyer", email, phone: "+12025550100" },
    };
    const first = await post(request, "/shop-api/pos/sync", { events: [sale] });
    expect(first.results[0].acknowledged).toBe(true);
    expect(
      (await post(request, "/shop-api/pos/sync", { events: [sale] })).results,
    ).toEqual(first.results);
    recipients.push({ email, prefix: "receipt-POS-" });
    // Later identity changes must not rewrite any of these saved documents.
    const current = (
      await (await request.get("/shop-api/staff", { headers })).json()
    ).receipts;
    await operation(request, "receipt-settings", {
      ...current,
      legalName: "Later legal entity",
    });
    await deliverMessages(request, recipients, 1);
    for (const recipient of recipients) {
      const list = await messages(recipient.email);
      expect(list).toHaveLength(1);
      const message = await (
        await fetch(`${mailpitOrigin}/api/v1/message/${list[0].ID}`)
      ).json();
      expect(message.Text).toContain("PDF Sample Legal Entity");
      expect(message.Text).not.toContain("Later legal entity");
      expect(message.Attachments).toHaveLength(1);
      const attachment = message.Attachments[0];
      expect(attachment.FileName).toMatch(new RegExp(`^${recipient.prefix}`));
      expect(attachment.ContentType).toBe("application/pdf");
      const response = await fetch(
        `${mailpitOrigin}/api/v1/message/${list[0].ID}/part/${attachment.PartID}`,
      );
      expect(response.ok).toBe(true);
      const pdf = Buffer.from(await response.arrayBuffer());
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.length).toBeLessThan(150_000);
      if (recipient.prefix === "invoice-") {
        expect(message.Text).toContain(
          recipient.email.includes("-en-")
            ? "Not paid. Balance due:"
            : "មិនទាន់បង់ប្រាក់",
        );
        await writeFile(
          `.local/office-payments/invoice-${recipient.email.includes("-en-") ? "en" : "km"}.pdf`,
          pdf,
        );
      }
    }
    await operation(request, "cash-policy", {
      ...initial.policy,
      tillManagementEnabled: false,
      reason: "Test office collection without a managed till",
    });
    await page.goto("/staff#orders");
    const dialog = page.getByRole("dialog");
    const workflow = dialog.getByRole("region", { name: "Next order action" });
    const open = async (reference: string) => {
      await page.getByLabel("Search orders").fill(reference);
      await page.getByRole("button", { name: reference, exact: true }).click();
    };
    const cashOrder = web[0],
      bankOrder = web[1];
    await open(cashOrder.order.reference);
    await expect(
      workflow.getByRole("combobox", { name: "Cash session", exact: true }),
    ).toHaveCount(0);
    await workflow
      .getByLabel("USD received", { exact: true })
      .fill(formatMoney(cashOrder.order.quote.total).slice(1));
    const collect = workflow.getByRole("button", {
      name: "Record payment only",
      exact: true,
    });
    await expect(collect).toBeEnabled();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await collect.scrollIntoViewIfNeeded();
      await dialog.screenshot({
        path: `.local/office-payments/cash-${width}.png`,
      });
    }
    await collect.click();
    await expect(dialog).toHaveCount(0);
    // A repeated cash acknowledgment must not queue another paid receipt.
    await operation(request, "person-paid", {
      orderId: cashOrder.order.id,
      cash: cashSettlement(
        cashOrder.order.quote.total,
        [
          { currency: "USD", amount: cashOrder.order.quote.total },
          { currency: "KHR", amount: 0 },
        ],
        initial.policy.rate,
      ),
    });
    await open(bankOrder.order.reference);
    await workflow
      .getByRole("button", { name: "Prepare ABA payment", exact: true })
      .click();
    await expect(
      workflow.getByRole("link", { name: "Open ABA checkout", exact: true }),
    ).toHaveAttribute("href", new RegExp(`/km/orders/${bankOrder.order.id}#`));
    await expect(
      workflow.getByLabel("USD received", { exact: true }),
    ).toHaveCount(0);
    await workflow
      .getByRole("button", { name: "Check payment status", exact: true })
      .click();
    await expect(workflow).toContainText("Wait for verified ABA payment");
    expect((await messages(bankOrder.email)).length).toBe(1);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await dialog.screenshot({
        path: `.local/office-payments/aba-${width}.png`,
      });
    }
    const attempt = await post(request, "/shop-api/payments/start", {
      orderId: bankOrder.order.id,
      token: bankOrder.token,
    });
    expect(attempt.provider).toBe("mock");
    for (let i = 0; i < 2; i++)
      await post(request, "/shop-api/mock-payment", {
        attemptId: attempt.attemptId,
        token: bankOrder.token,
        outcome: "approved",
      });
    await workflow
      .getByRole("button", { name: "Check payment status", exact: true })
      .click();
    await expect(
      workflow.getByRole("button", { name: "Mark picked up", exact: true }),
    ).toBeVisible();
    await expect(dialog).toContainText("ABA PayWay");
    await deliverMessages(request, web, 2);
    for (const [index, placed] of web.entries()) {
      const list = await messages(placed.email);
      expect(list).toHaveLength(2);
      const mail = await Promise.all(
        list.map(async (m: any) =>
          (await fetch(`${mailpitOrigin}/api/v1/message/${m.ID}`)).json(),
        ),
      );
      const receipt = mail.find((m) =>
        m.Attachments[0].FileName.startsWith("receipt-"),
      );
      expect(receipt).toBeTruthy();
      expect(receipt.Text).toContain(
        index === 0 ? "Payment method: Cash" : "ABA PayWay",
      );
      expect(receipt.Text).toContain("$0.00");
      expect(receipt.Text).toContain("PDF Sample Legal Entity");
      const response = await fetch(
        `${mailpitOrigin}/api/v1/message/${receipt.ID}/part/${receipt.Attachments[0].PartID}`,
      );
      await writeFile(
        `.local/office-payments/receipt-${index === 0 ? "cash-en" : "aba-km"}.pdf`,
        Buffer.from(await response.arrayBuffer()),
      );
    }
    // Staff print uses the same method and paid/unpaid distinction as attached PDFs.
    await page.goto(`/staff/receipt/${cashOrder.order.id}`);
    await expect(page.locator(".sales-receipt h1")).toHaveText("Sales receipt");
    await expect(page.locator(".sales-receipt-payment")).toContainText("Cash");
    await expect(page.locator(".sales-receipt-totals")).toContainText(
      "Balance due (USD)$0.00",
    );
  } finally {
    await operation(request, "cash-policy", {
      ...initial.policy,
      reason: "Restore office payment test policy",
    });
    const current = (
      await (await request.get("/shop-api/staff", { headers })).json()
    ).receipts;
    await operation(request, "receipt-settings", {
      ...initial.receipts,
      version: current.version,
    });
    const currentDelivery = (
      await (await request.get("/shop-api/email-delivery", { headers })).json()
    ).settings;
    if (currentDelivery.activeProvider !== delivery.settings.activeProvider)
      await post(request, "/shop-api/email-delivery/settings", {
        ...delivery.settings,
        version: currentDelivery.version,
        confirmPause: true,
        reason: "Restore local PDF rehearsal settings",
      });
    const staff = await (
      await request.get("/shop-api/staff", { headers })
    ).json();
    const saved = staff.products.find((x: any) => x.id === id);
    await operation(request, "product", {
      product: { ...saved, active: false },
    });
  }
});
