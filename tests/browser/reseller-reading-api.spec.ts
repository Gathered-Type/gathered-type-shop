import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { ResellerSalesSheetReading } from "../../src/domain/reseller-import";
import type {
  ResellerDocument,
  ResellerTerms,
} from "../../src/domain/resellers";

test("local beta reads and reuses a spreadsheet with the current reseller migrations", async ({
  request,
  baseURL,
}) => {
  const env = Object.fromEntries(
    (await readFile(".env", "utf8")).split("\n").flatMap((line) => {
      const equals = line.indexOf("=");
      return equals > 0
        ? [[line.slice(0, equals), line.slice(equals + 1)]]
        : [];
    }),
  );
  const headers = { Origin: new URL(baseURL!).origin };
  const login = await request.post("/api/users/login", {
    headers,
    data: { email: env.BOOTSTRAP_EMAIL, password: env.BOOTSTRAP_PASSWORD },
  });
  expect(login.ok(), `Staff sign-in returned ${login.status()}`).toBe(true);
  const created = await request.post("/shop-api/resellers", {
    headers,
    data: {
      key: crypto.randomUUID(),
      nameEn: `Synthetic schema test ${crypto.randomUUID().slice(0, 8)}`,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const reseller = (await created.json()) as ResellerTerms;
  let evidence: ResellerDocument | undefined;
  try {
    const upload = await request.post("/shop-api/resellers/documents", {
      headers,
      multipart: {
        resellerId: reseller.id,
        kind: "sales-sheet",
        key: crypto.randomUUID(),
        file: {
          name: "schema-check.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("Item code,Quantity\nSYNTHETIC,1\n"),
        },
      },
    });
    expect(upload.ok(), await upload.text()).toBe(true);
    evidence = (await upload.json()) as ResellerDocument;
    const read = async () => {
      const response = await request.post(
        `/shop-api/resellers/documents/${evidence!.id}/read-sales-sheet`,
        {
          headers,
          data: { resellerId: reseller.id },
        },
      );
      expect(response.ok(), await response.text()).toBe(true);
      return (await response.json()) as ResellerSalesSheetReading;
    };
    const first = await read();
    expect(first).toMatchObject({
      status: "read",
      attempts: [{ model: null, path: "spreadsheet" }],
      review: { learningNeeded: true, lines: [{ quantity: 1 }] },
    });
    expect(await read()).toEqual(first);
  } finally {
    if (evidence) {
      const removed = await request.post(
        "/shop-api/resellers/documents/remove",
        {
          headers,
          data: {
            key: crypto.randomUUID(),
            documentId: evidence.id,
            reason: "Clean up synthetic schema evidence.",
          },
        },
      );
      expect(removed.ok(), await removed.text()).toBe(true);
    }
    const archived = await request.post("/shop-api/resellers/archive", {
      headers,
      data: {
        key: crypto.randomUUID(),
        resellerId: reseller.id,
        version: reseller.version,
        archived: true,
      },
    });
    expect(archived.ok(), await archived.text()).toBe(true);
  }
});
