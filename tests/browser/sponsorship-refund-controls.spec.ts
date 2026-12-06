import { expect, test, type Page } from "@playwright/test";
import type { Sponsorship } from "../../src/domain/sponsorship";
import type { Order } from "../../src/domain/types";

function orderFixture(
  sponsorship: Partial<Sponsorship> = {},
  overrides: Partial<Order> = {},
): Order {
  const now = new Date().toISOString();
  const quote: Order["quote"] = {
    lines: [
      {
        productId: "synthetic-book",
        sku: "BETA-SPONSORSHIP-REFUND",
        title: "Synthetic sponsorship book",
        quantity: 1,
        unit: 350,
        gross: 350,
        discount: 0,
        tax: 0,
        weightGrams: 500,
        components: [],
        managed: true,
        backorder: false,
      },
    ],
    subtotal: 350,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 0,
    total: 350,
    weightGrams: 500,
    method: "pickup",
    currency: "USD",
    version: "synthetic-v1",
    coupon: "",
    channel: "web",
  };
  return {
    id: "synthetic-cancelled-sponsorship",
    reference: "BETA-SPONSORSHIP-REFUND",
    channel: "web",
    locale: "km",
    customer: { name: "Synthetic refund customer", phone: "+12025550100" },
    quote,
    payment: "confirmed",
    fulfillment: "unfulfilled",
    state: "cancelled",
    method: "payway",
    created_at: now,
    exception: "Late payment: check inventory and fulfillment",
    refunded: 0,
    returned: {},
    sponsorship: {
      status: "cancelled",
      version: 1,
      requestedAt: now,
      acceptedAt: now,
      lines: [],
      regularQuote: quote,
      requestedQuote: quote,
      ...sponsorship,
    },
    ...overrides,
  };
}

async function openOrder(page: Page, order: Order, role = "manager") {
  await page.route("**/shop-api/staff{,?*}", (route) =>
    route.fulfill({
      json: {
        actor: { id: "synthetic-staff", role },
        orders:
          new URL(route.request().url()).searchParams.get("scope") ===
            "current" && order.state === "cancelled"
            ? []
            : [order],
        sessions: [],
        worklist: [],
      },
    }),
  );
  await page.goto("/staff#orders");
  await page.getByRole("button", { name: "All orders", exact: true }).click();
  await page
    .getByRole("button", { name: order.reference, exact: true })
    .click();
  return page.getByRole("dialog");
}

test.beforeEach(async ({ page }) => {
  // Run against an isolated app. Every shop API response is synthetic; no
  // credentials, existing beta data, payments or inventory writes are needed.
  await page.route("**/shop-api/**", (route) =>
    route.fulfill({
      status: 500,
      json: { error: "Unexpected fixture request" },
    }),
  );
});

test("a manager can submit a late sponsorship refund without reopening or returning goods", async ({
  page,
}) => {
  const commands: { op: string; data: Record<string, unknown> }[] = [];
  let releaseResponse!: () => void;
  const responseReady = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  await page.route("**/shop-api/operations", async (route) => {
    commands.push(route.request().postDataJSON());
    await responseReady;
    await route.fulfill({
      status: 409,
      json: { error: "Synthetic server reconciliation required" },
    });
  });
  const order = orderFixture();
  const dialog = await openOrder(page, order);
  await expect(dialog).toContainText("Recorded payments can be refunded");
  const workflow = dialog.getByRole("region", { name: "Next order action" });
  await expect(workflow.getByRole("button")).toHaveCount(0);
  const reopen = dialog.getByRole("checkbox", {
    name: /Reopen this paid order/,
  });
  await expect(reopen).not.toBeChecked();
  await dialog
    .getByText("Refunds, returns & cancellation", { exact: true })
    .click();
  const refund = dialog.locator("form").filter({
    has: page.getByRole("heading", { name: "Refund payment", exact: true }),
  });
  const amount = refund.getByLabel("USD amount", { exact: true });
  const reason = refund.getByLabel("Reason", { exact: true });
  const record = refund.getByRole("button", {
    name: "Record refund",
    exact: true,
  });
  const restock = dialog.getByRole("checkbox", {
    name: "Restock returned books",
  });
  const goodsReturn = dialog.getByRole("button", {
    name: "Record goods return",
  });
  await expect(amount).toBeEnabled();
  await expect(record).toBeEnabled();
  await expect(restock).toBeDisabled();
  await expect(
    dialog.getByRole("combobox", { name: "Book", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByLabel("Quantity", { exact: true })).toBeDisabled();
  await expect(goodsReturn).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Cancel unpaid order" }),
  ).toHaveCount(0);
  await expect(dialog).toContainText("This order is cancelled.");
  await amount.fill("3.50");
  await reason.fill("Verified late bank payment refunded");
  await refund
    .getByLabel("External refund reference")
    .fill("SYNTHETIC-BANK-REFUND");
  try {
    await record.click();
    await expect.poll(() => commands.length).toBe(1);
    expect(commands[0]).toEqual({
      op: "refund",
      data: {
        orderId: order.id,
        key: expect.any(String),
        amount: 350,
        reason: "Verified late bank payment refunded",
        externalReference: "SYNTHETIC-BANK-REFUND",
        cashCurrency: "USD",
      },
    });
    await expect(record).toBeDisabled();
    await expect(amount).toBeDisabled();
    await expect(reason).toBeDisabled();
    await expect(restock).toBeDisabled();
    await expect(goodsReturn).toBeDisabled();
    releaseResponse();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Synthetic server reconciliation required",
    );
    await expect(amount).toHaveValue("3.50");
    await expect(reason).toHaveValue("Verified late bank payment refunded");
    await expect(record).toBeEnabled();
    await expect(reopen).not.toBeChecked();
    await expect(goodsReturn).toBeDisabled();
    await expect(workflow.getByRole("button")).toHaveCount(0);
    expect(commands.map((command) => command.op)).toEqual(["refund"]);
  } finally {
    releaseResponse();
  }
});

const cases: {
  name: string;
  sponsorship?: Partial<Sponsorship>;
  order?: Partial<Order>;
  refund: boolean;
  returns?: boolean;
}[] = [
  {
    name: "partial late refund",
    order: { payment: "partially-refunded", refunded: 100 },
    refund: true,
  },
  {
    name: "fully refunded cancellation",
    order: { payment: "refunded", refunded: 350 },
    refund: false,
  },
  {
    name: "unpaid cancellation",
    order: { payment: "unpaid" },
    refund: false,
  },
  {
    name: "never accepted cancellation",
    sponsorship: { acceptedAt: undefined },
    refund: false,
  },
  ...(["pending", "offered", "expired"] as const).map((status) => ({
    name: `${status} sponsorship with a recorded payment`,
    sponsorship: { status, acceptedAt: undefined },
    order: { state: "awaiting-confirmation" },
    refund: false,
  })),
  {
    name: "cancelled sponsorship on an uncancelled order",
    order: { state: "placed" },
    refund: false,
  },
  {
    name: "accepted sponsorship",
    sponsorship: { status: "accepted" },
    order: { state: "placed", exception: null },
    refund: true,
    returns: true,
  },
  {
    name: "ordinary paid order",
    order: { sponsorship: null, state: "placed", exception: null },
    refund: true,
    returns: true,
  },
];
for (const scenario of cases) {
  test(`correction eligibility: ${scenario.name}`, async ({ page }) => {
    const dialog = await openOrder(
      page,
      orderFixture(scenario.sponsorship, scenario.order),
    );
    await dialog
      .getByText("Refunds, returns & cancellation", { exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Record refund", exact: true }),
    ).toBeEnabled({ enabled: scenario.refund });
    await expect(
      dialog.getByRole("button", { name: "Record goods return" }),
    ).toBeEnabled({ enabled: !!scenario.returns });
    await expect(
      dialog.getByRole("checkbox", { name: "Restock returned books" }),
    ).toBeEnabled({ enabled: !!scenario.returns });
  });
}

for (const role of ["cashier", "fulfillment", "reader"]) {
  test(`${role} cannot access late sponsorship refund controls`, async ({
    page,
  }) => {
    const dialog = await openOrder(page, orderFixture(), role);
    await expect(
      dialog.getByText("Refunds, returns & cancellation", { exact: true }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Record refund", exact: true }),
    ).toHaveCount(0);
  });
}
