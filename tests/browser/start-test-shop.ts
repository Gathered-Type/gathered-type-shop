import { request, type APIResponse } from "@playwright/test";
import { product } from "../app/fixtures";
import { uploadTestCover, uploadTestPdf } from "./synthetic-media";

import { join } from "node:path";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { prepareStandalone } from "../../tools/start.mjs";

function localConfig(env: NodeJS.ProcessEnv) {
  const shop = URL.parse(env.APP_URL || "");
  const database = URL.parse(env.DATABASE_URL || "");
  if (
    env.APP_ENV !== "local" ||
    env.PAYMENT_PROVIDER !== "mock" ||
    !shop ||
    shop.pathname !== "/" ||
    shop.search ||
    shop.hash ||
    shop.username ||
    shop.password ||
    shop.protocol !== "http:" ||
    shop.hostname !== "127.0.0.1" ||
    !shop.port ||
    (env.PLAYWRIGHT_BASE_URL && env.PLAYWRIGHT_BASE_URL !== shop.origin) ||
    !database ||
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    database.hostname !== "127.0.0.1" ||
    database.search ||
    database.hash ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(database.pathname) ||
    !env.BOOTSTRAP_EMAIL ||
    !env.BOOTSTRAP_PASSWORD
  ) {
    throw new Error(
      "Use APP_ENV=local, mock payments, an HTTP 127.0.0.1 shop with an explicit port, bootstrap credentials, and a fresh PostgreSQL database on 127.0.0.1 ending in _test without URL options.",
    );
  }
  return {
    shop,
    database,
    email: env.BOOTSTRAP_EMAIL,
    password: env.BOOTSTRAP_PASSWORD,
  };
}

async function checked(response: APIResponse, action: string) {
  if (!response.ok()) {
    throw new Error(
      `${action} failed (${response.status()}): ${await response.text()}`,
    );
  }
  return response.json();
}

async function seedBrowserShop(
  origin: string,
  { email, password }: { email: string; password: string },
) {
  const api = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { Origin: origin },
    maxRedirects: 0,
  });
  try {
    await checked(
      await api.post("/api/users/login", {
        data: { email, password },
      }),
      "Staff sign-in",
    );
    const { products } = await checked(
      await api.get("/shop-api/staff"),
      "Read test catalog",
    );
    const { totalDocs } = await checked(
      await api.get("/api/pages?limit=1"),
      "Read test pages",
    );
    if (products.length || totalDocs) {
      throw new Error(
        "Browser fixtures require an empty catalog and empty Pages collection.",
      );
    }

    const images = [
      await uploadTestCover(api, origin),
      await uploadTestCover(api, origin),
    ];
    const pdf = await uploadTestPdf(api, origin);

    // The incremental catalog test checks two complete 24-book pages. Include
    // a gallery, both printed languages, an unavailable book and a free download.
    for (let index = 0; index < 50; index++) {
      const number = String(index + 1).padStart(2, "0");
      const sku = `BROWSER-CATALOG-${number}`;
      const slug = sku.toLowerCase();
      const english = index === 0;
      const ebookOnly = index === 49;
      const available = index !== 48 && !ebookOnly;
      const book = product({
        id: `50000000-0000-4000-8000-${number.padStart(12, "0")}`,
        sku,
        slug: { en: slug, km: slug },
        title: { en: `Garden Stories ${number}`, km: `រឿងសួនច្បារ ${number}` },
        description: {
          en: "An invented book about a garden.",
          km: "រឿងសាកល្បងអំពីសួនច្បារ។",
        },
        bookLanguage: english ? "en" : "km",
        visible: english ? ["en"] : ["en", "km"],
        categories: ["children"],
        barcodes: [sku],
        images,
        price: ebookOnly ? 0 : 350,
        choices: english || ebookOnly ? [] : [350, 250, 0],
        posChoices: ebookOnly ? [] : [350, 250],
        managed: !ebookOnly,
        ebookOnly,
        resources: ebookOnly
          ? [
              {
                id: "sample-book",
                url: pdf,
                format: "pdf",
                kind: "full",
                language: "km",
                shops: ["en", "km"],
              },
            ]
          : [],
      });
      await checked(
        await api.post("/shop-api/operations", {
          data: {
            op: "product",
            data: {
              product: book,
              create: true,
              initialStock: available ? 300 : 0,
              stockReason: "Browser catalog fixture",
            },
          },
        }),
        `Create ${sku}`,
      );
    }

    for (const page of [
      { slug: "privacy-policy", en: "Privacy policy", km: "គោលការណ៍ឯកជនភាព" },
      { slug: "refund_returns", en: "Returns policy", km: "គោលការណ៍ប្រគល់ទំនិញវិញ" },
    ]) {
      const { doc } = await checked(
        await api.post("/api/pages?locale=en", {
          data: {
            slug: page.slug,
            title: page.en,
            published: true,
            body: "Synthetic browser test policy.",
          },
        }),
        `Publish ${page.slug}`,
      );
      await checked(
        await api.patch(`/api/pages/${doc.id}?locale=km`, {
          data: { title: page.km, body: "គោលការណ៍សម្រាប់ការសាកល្បង។" },
        }),
        `Translate ${page.slug}`,
      );
    }
    console.log("Seeded the synthetic browser catalog and policy pages.");
  } finally {
    await api.dispose();
  }
}

async function startTestShop() {
  if (!process.send)
    throw new Error("Start this shop with the browser launcher.");
  process.once("disconnect", () => process.exit(1));
  const connectionString = process.env.DATABASE_URL;
  const { shop, database, email, password } = localConfig(process.env);
  const root = process.cwd();
  const dir = join(root, ".next/standalone");
  const { config } = JSON.parse(
    await readFile(join(root, ".next/required-server-files.json"), "utf8"),
  );
  await prepareStandalone(root);

  // Use the built standalone settings with the same server startup as server.js.
  // startServer resolves only after this process binds the requested address and
  // loads its request handlers. On EADDRINUSE it exits before any seed requests.
  const require = createRequire(join(dir, "server.js"));
  process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(config);
  process.chdir(dir);
  const { startServer } = require("next/dist/server/lib/start-server");
  await startServer({
    dir,
    isDev: false,
    config,
    hostname: shop.hostname,
    port: Number(shop.port),
    allowRetry: false,
  });

  if (process.env.DATABASE_URL !== connectionString)
    throw new Error(
      "The owned browser shop changed its database configuration.",
    );
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
  });
  try {
    await client.connect();
    const { rows } = await client.query("SELECT current_database() AS name");
    if (rows[0]?.name !== database.pathname.slice(1))
      throw new Error(
        "The owned browser shop connected to an unexpected database.",
      );
  } finally {
    await client.end();
  }
  await seedBrowserShop(shop.origin, { email, password });
  process.send(shop.origin);
}
try {
  await startTestShop();
} catch (error) {
  console.error(error);
  process.exit(1);
}
