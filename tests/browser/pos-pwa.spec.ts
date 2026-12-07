import { brandFilename } from "../../src/domain/brand-filename";
import { posCachePrefix, posDatabase, posWorkspaceKey, testBrand } from "./shop-fixture";
import { test, expect, chromium, webkit, type Page } from "@playwright/test";
import { createPosRelease } from "../../tools/pos-release.mjs";
import { createServer, type Server } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { product } from "../app/fixtures";
import { dropFiles } from "./drop-files";
import {
  disableNativePosOverlays,
  expectPosPopupInViewport,
} from "./pos-overlays";
import {
  displacedScans,
  humanKeyDelay,
  scannerBarcode,
  scannerNotice,
  sendPosScan,
} from "./pos-scanner";
import { originalReceiptIdentity } from "../../src/server/receipt-identity";

// Real browser service workers and IndexedDB; a private loopback fixture avoids
// production accounts, orders, stock, payment or email side effects.
let server: Server, origin: string;
let version = "v1",
  failShell = false,
  corruptShell = false,
  failCatalog = false,
  expiredSignIn = false,
  noStaffSession = false,
  staffRole = "manager",
  cashierDiscountsEnabled = true,
  tillManagementEnabled = false,
  sessionOpens = 0,
  bankOrders = 0,
  catalogDelay = 0,
  nextCatalogDuration = 86400000,
  coverDelay = 0;
let catalogGate: Promise<void> | null = null;
let bankGate: Promise<void> | null = null;
let coverRequests: string[] = [],
  staffRequests = 0,
  catalogRequests = 0;
const books = Array.from({ length: 10 }, (_, n) =>
  product({
    id: `book-${n}`,
    sku: `PWA-${n}`,
    title: { en: `Offline book ${n}`, km: "សៀវភៅ" },
    images: [`/legacy-media/pwa-${n}.png`],
    available: 100,
    barcodes: [`PWA-${n}`, ...(n === 9 ? ["9789999999991"] : [])],
    posChoices: n === 9 ? [350, 400, 500] : [],
  }),
);
let releaseFiles: Map<string, Buffer>;
const releases = new Map<string, ReturnType<typeof createPosRelease>>();
let workerTemplate = "";
const predecessor = process.env.POS_PREDECESSOR_DIR;

async function builtRelease(
  directory: string,
): Promise<ReturnType<typeof createPosRelease>> {
  const { buildId, assets } = JSON.parse(
    await readFile(resolve(directory, "release.json"), "utf8"),
  );
  const output = new Map<string, Buffer>();
  for (const { url } of assets) {
    if (!/^\/pos\/assets\/[\w.-]+$/.test(url))
      throw Error("Invalid immutable POS asset path");
    output.set(
      url,
      await readFile(resolve(directory, url.slice("/pos/".length))),
    );
  }
  return {
    buildId,
    assets,
    output,
    worker: await readFile(resolve(directory, "sw.js"), "utf8"),
    html: await readFile(resolve(directory, "index.html"), "utf8"),
    js: output.get(
      assets.find((asset: { path: string }) => asset.path === "/pos/app.js")
        .url,
    ),
    css: output.get(
      assets.find((asset: { path: string }) => asset.path === "/pos/app.css")
        .url,
    ),
  };
}

function releaseFor(version: string) {
  if (!releases.has(version))
    releases.set(
      version,
      createPosRelease(
        releaseFiles,
        workerTemplate,
        "private-pwa-fixture",
        `pwa-test-${version}`,
      ),
    );
  return releases.get(version)!;
}
test.beforeAll(async () => {
  await mkdir(".local/pos-pwa/screens", { recursive: true });
  const built = JSON.parse(await readFile("public/pos/release.json", "utf8"));
  releaseFiles = new Map();
  for (const asset of built.assets)
    releaseFiles.set(asset.path, await readFile(`public${asset.url}`));
  releaseFiles.set(
    "/pos/app.js",
    Buffer.from(
      releaseFiles
        .get("/pos/app.js")!
        .toString()
        .replaceAll(built.buildId, "__POS_BUILD_ID__"),
    ),
  );
  releaseFiles.set("/pos/index.html", await readFile("src/pos/index.html"));
  workerTemplate = (await readFile("src/pos/service-worker.js", "utf8"))
    .replace("__POS_NAMESPACE__", testBrand.site.namespace);
  releaseFor("v1");
  if (predecessor) {
    releases.set("previous-build", await builtRelease(predecessor));
    releases.set("current-build", await builtRelease("public/pos"));
  }
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    try {
      if (path === "/api/users/login") {
        const recovering = noStaffSession;
        noStaffSession = false;
        return json({
          user: {
            id: recovering ? "pwa-staff" : "pwa-other-staff",
            name: "Another cashier",
            role: "cashier",
          },
        });
      }
      if (path === "/api/users/me") {
        // Exercise a late, stale account reply after sync has reported 401.
        if (expiredSignIn) await new Promise((r) => setTimeout(r, 300));
        if (noStaffSession) return json({ user: null });
        return json({
          user: { id: "pwa-staff", name: "PWA test cashier", role: staffRole },
        });
      }
      if (path === "/shop-api/turnstile") return json({ siteKey: null });
      if (path === "/shop-api/pos/enroll")
        return json({ deviceId: crypto.randomUUID() });
      if (path === "/shop-api/pos/catalog") {
        catalogRequests++;
        if (noStaffSession) return json({ error: "Sign in required" }, 401);
        await catalogGate;
        await new Promise((r) => setTimeout(r, catalogDelay));
        if (failCatalog)
          return json(
            { error: "Catalog connection interrupted. Try preparing again." },
            503,
          );
        const expiresAt = new Date(
          Date.now() + nextCatalogDuration,
        ).toISOString();
        nextCatalogDuration = 86400000;
        return json({
          id: crypto.randomUUID(),
          deviceId: new URL(req.url!, "http://localhost").searchParams.get(
            "deviceId",
          ),
          products: books,
          policy: {
            tillManagementEnabled,
            staffId: "pwa-staff",
            expiresAt,
            rate: 4200,
            version: "fx-test",
            canDiscount: staffRole === "manager" || cashierDiscountsEnabled,
            cashierDiscountsEnabled,
            receipt: originalReceiptIdentity,
          },
          session: null,
        });
      }
      if (path === "/shop-api/staff") {
        staffRequests++;
        return json(
          { error: "Full staff dashboard must not be requested" },
          500,
        );
      }
      if (path === "/shop-api/pos/sync") {
        if (expiredSignIn) {
          res.writeHead(401, { "content-type": "text/html" });
          return res.end("<html>unreadable sign-in failure</html>");
        }
        return json({ results: [] });
      }
      if (path === "/shop-api/pos/order") {
        bankOrders++;
        await bankGate;
        return json({
          order: { id: "pwa-bank-order" },
          token: "browser-fixture",
        });
      }
      if (path === "/shop-api/operations" && tillManagementEnabled) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { op, data } = JSON.parse(Buffer.concat(chunks).toString());
        if (op === "session-open") {
          sessionOpens++;
          return json(data);
        }
      }
      if (path === "/shop-api/customers/lookup") {
        const q = new URL(req.url!, origin).searchParams.get("q");
        return json({
          customers:
            q === "Reader"
              ? [
                  {
                    id: "pwa-reader",
                    name: "Reader Example",
                    phone: "0123456789",
                    email: "reader@example.test",
                    organization: "",
                  },
                ]
              : [],
        });
      }
      if (path.startsWith("/legacy-media/pwa-")) {
        coverRequests.push(path);
        await new Promise((r) => setTimeout(r, coverDelay));
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(await readFile("public/brand/icon-192.png"));
      }
      if (path === "/pos/sw.js") {
        res.writeHead(200, {
          "content-type": "text/javascript",
          "cache-control": "no-store",
        });
        return res.end(releaseFor(version).worker);
      }
      const release = releaseFor(version);
      if (path === "/pos/index.html" || path === "/pos/new-entry.html") {
        res.writeHead(200, {
          "content-type": "text/html",
          "cache-control": "no-store",
        });
        return res.end(release.html);
      }
      const khmer = release.assets.find(
        (a: { path: string }) => a.path === "/fonts/khmer.ttf",
      );
      if (failShell && (path === "/fonts/khmer.ttf" || path === khmer.url)) {
        res.writeHead(503);
        return res.end("Required font unavailable");
      }
      if (path.startsWith("/pos/assets/")) {
        const body = [...releases.values()]
          .map((r) => r.output.get(path))
          .find(Boolean);
        if (!body) {
          res.writeHead(404);
          return res.end();
        }
        if (
          corruptShell &&
          path ===
            release.assets.find(
              (a: { path: string }) => a.path === "/pos/app.js",
            ).url
        ) {
          res.writeHead(200, {
            "content-type": "text/javascript",
            "cache-control": "no-store",
          });
          return res.end("/* corrupt proxy response */");
        }

        const type = path.endsWith(".html")
          ? "text/html"
          : path.endsWith(".js")
            ? "text/javascript"
            : path.endsWith(".css")
              ? "text/css"
              : path.endsWith(".ttf")
                ? "font/ttf"
                : path.endsWith(".png")
                  ? "image/png"
                  : "application/manifest+json";
        res.writeHead(200, {
          "content-type": type,
          "cache-control": "public, max-age=31536000, immutable",
        });
        return res.end(body);
      }
      if (path === "/pos/uncoordinated.html") {
        res.writeHead(200, {
          "content-type": "text/html",
          "cache-control": "no-store",
        });
        return res.end("<h1>Legacy POS window fixture</h1>");
      }
      const file = resolve("public", `.${path}`);
      if (!file.startsWith(resolve("public") + "/")) {
        res.writeHead(403);
        return res.end();
      }
      const body = await readFile(file);
      const types: Record<string, string> = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".png": "image/png",
        ".ttf": "font/ttf",
        ".webmanifest": "application/manifest+json",
      };
      res.writeHead(200, {
        "content-type": types[extname(file)] || "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
test.beforeEach(() => {
  version = "v1";
  failShell = false;
  corruptShell = false;
  failCatalog = false;
  expiredSignIn = false;
  noStaffSession = false;
  staffRole = "manager";
  cashierDiscountsEnabled = true;
  tillManagementEnabled = false;
  sessionOpens = 0;
  bankOrders = 0;
  bankGate = null;
  catalogRequests = 0;
  catalogDelay = 0;
  nextCatalogDuration = 86400000;
  coverDelay = 0;
  coverRequests = [];
  catalogGate = null;
  staffRequests = 0;
});
async function prepare(page: Page) {
  await page.goto(`${origin}/pos/index.html`);
  await page
    .getByRole("button", { name: "Prepare this POS", exact: true })
    .click();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
}
async function saved(page: Page) {
  return page.evaluate(
    ({ posDatabase, posWorkspaceKey }) =>
      new Promise<any>((resolve) => {
        const open = indexedDB.open(posDatabase, 1);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(["meta", "sales", "held"]);
          const catalog = tx.objectStore("meta").get("catalog");
          const sales = tx.objectStore("sales").getAll();
          const held = tx.objectStore("held").getAll();
          const key = `workspace:${sessionStorage.getItem(posWorkspaceKey)}:`;
          const cart = tx.objectStore("meta").get(key + "cart");
          const customer = tx.objectStore("meta").get(key + "customer");
          const device = tx.objectStore("meta").get(key + "deviceId");
          tx.oncomplete = () => {
            resolve({
              catalog: catalog.result,
              sales: sales.result,
              held: held.result,
              cart: cart.result,
              customer: customer.result,
              device: device.result,
            });
            db.close();
          };
        };
      }), { posDatabase, posWorkspaceKey },
  );
}

test("shows real preparation stages, installs without blocking on covers, reuses media and opens offline", async ({
  page,
  context,
}) => {
  let releaseCatalog!: () => void;
  catalogGate = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  coverDelay = 400;
  await page.goto(`${origin}/pos/index.html`);
  await page
    .getByRole("button", { name: "Prepare this POS", exact: true })
    .click();
  await expect(
    page.getByText("Downloading catalog & policies", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.screenshot({
      path: `.local/pos-pwa/screens/preparing-${width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  releaseCatalog();
  catalogGate = null;
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Saving book covers for offline use/ }),
  ).toBeVisible();
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await expect(scan).toBeFocused();
  await expect(scan).toHaveValue("PWA-0");
  await scan.clear();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Saving book covers for offline use/ }),
  ).toHaveCount(0);
  expect(staffRequests).toBe(0);
  const before = coverRequests.length;
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByRole("button", { name: "Refresh this POS", exact: true })
    .click();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Saving book covers for offline use/ }),
  ).toHaveCount(0);
  expect(coverRequests.length).toBe(before);
  expect((await saved(page)).catalog.products).toHaveLength(10);
  const manifest = await (
    await context.request.get(`${origin}/pos/manifest.webmanifest`)
  ).json();
  expect(manifest).toMatchObject({
    id: "/pos/index.html",
    scope: "/pos/",
    display: "standalone",
  });
  expect(manifest.icons.some((i: any) => i.purpose === "maskable")).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  expect(
    await page
      .locator(".product-tiles img")
      .first()
      .evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      ),
  ).toBe(true);
  await page.getByLabel("Scan barcode or search books").fill("PWA-0");
  await page.getByLabel("Scan barcode or search books").press("Enter");
  await page.getByLabel("USD received", { exact: true }).fill("5");
  await page
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await expect.poll(async () => (await saved(page)).sales.length).toBe(1);
  expect((await saved(page)).sales[0].acknowledged).toBe(false);
});

test("offers install from a browser gesture and provides manual help when the prompt is unavailable", async ({
  page,
}) => {
  await page.goto(`${origin}/pos/index.html`);
  await expect(
    page.getByRole("heading", { name: "Install Shop POS" }),
  ).toBeVisible();
  await expect(page.getByText(/Already selling in this browser/)).toBeVisible();
  await page
    .getByText("How to install on your device", { exact: true })
    .click();
  const guide = page.getByRole("region", {
    name: "Install Shop POS",
    exact: true,
  });
  for (const [device, step] of [
    ["iPhone — Safari", "Page Menu"],
    ["iPad — Safari", "View More"],
    ["Android phone or tablet — Chrome", "Install and create shortcut"],
    ["Computer — Chrome", "Cast, save, and share"],
    ["Computer — Microsoft Edge", "More tools"],
    ["Mac — Safari", "macOS Sonoma 14"],
  ]) {
    await guide.getByText(device, { exact: true }).click();
    await expect(guide.getByText(new RegExp(step)).first()).toBeVisible();
    const panel = guide.getByText(device, { exact: true }).locator("..");
    await expect(panel.locator("ol > li")).not.toHaveCount(0);
    await expect(panel.getByRole("link")).toHaveAttribute("rel", "noreferrer");
    await guide.getByText(device, { exact: true }).click();
  }
  await expect(
    guide.getByText(/Prepare again inside the installed app/),
  ).toBeVisible();
  await guide
    .getByText("Can’t find the install option?", { exact: true })
    .click();
  await expect(
    guide.getByText(/outside private or incognito mode/),
  ).toBeVisible();
  await expect(guide.getByText(/Do not clear storage/)).toBeVisible();
  await guide
    .getByText("Can’t find the install option?", { exact: true })
    .click();
  await mkdir(".local/pos-pwa/install-help", { recursive: true });
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await guide.getByText("iPhone — Safari", { exact: true }).click();
    await expect(
      guide.getByRole("link", { name: "Apple iPhone installation help" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await guide.screenshot({
      path: `.local/pos-pwa/install-help/guide-${width}.png`,
    });
    await guide.getByText("iPhone — Safari", { exact: true }).click();
  }
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: async () => {
        (window as any).installRequested = true;
      },
      userChoice: Promise.resolve({ outcome: "dismissed" }),
    });
    window.dispatchEvent(event);
  });
  await page
    .getByRole("button", { name: "Install Shop POS", exact: true })
    .click();
  expect(await page.evaluate(() => (window as any).installRequested)).toBe(
    true,
  );
  await expect(
    page.getByRole("button", { name: "Install Shop POS", exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(
    page.getByRole("heading", { name: "Shop POS app installed" }),
  ).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.context().setOffline(true);
  try {
    await page.reload();
    const help = page.getByText("How to install on your device", {
      exact: true,
    });
    await help.focus();
    await page.keyboard.press("Enter");
    await page
      .getByText("Android phone or tablet — Chrome", { exact: true })
      .click();
    await expect(page.getByText(/Install and create shortcut/)).toBeVisible();
    await expect(
      page.getByText(/Prepare again inside the installed app/),
    ).toBeVisible();
  } finally {
    await page.context().setOffline(false);
  }
});

test("failed shell installation cannot claim readiness; retry recovers and failed refresh retains the old catalog", async ({
  page,
}) => {
  failShell = true;
  await page.goto(`${origin}/pos/index.html`);
  await page
    .getByRole("button", { name: "Prepare this POS", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("installation failed");
  expect((await saved(page)).catalog).toBeUndefined();
  await expect(page.getByLabel("Scan barcode or search books")).toHaveCount(0);
  failShell = false;
  // Retry in the same window without clearing any IndexedDB.
  await page
    .getByRole("button", { name: "Prepare this POS", exact: true })
    .click();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  const original = (await saved(page)).catalog.id;
  failCatalog = true;
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByRole("button", { name: "Refresh this POS", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("connection interrupted");
  expect((await saved(page)).catalog.id).toBe(original);
  const originalDevice = (await saved(page)).device;
  await page
    .getByRole("button", { name: "Sign in as someone else", exact: true })
    .click();
  await page
    .getByLabel("Staff email", { exact: true })
    .fill("pwa-other@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page
    .getByRole("button", { name: "Sign in & prepare offline", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Refresh this POS",
      exact: true,
    }),
  ).toBeEnabled();
  expect((await saved(page)).catalog.id).toBe(original);
  expect((await saved(page)).device).toBe(originalDevice);
});

test("an update waits for all POS windows, preserves unsent sales, and cleans only obsolete shell caches", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  await prepare(first);
  const second = await context.newPage();
  await second.goto(`${origin}/pos/index.html`);
  await expect(second.getByLabel("Scan barcode or search books")).toBeVisible();
  await context.setOffline(true);
  await first.getByLabel("Scan barcode or search books").fill("PWA-0");
  await first.getByLabel("Scan barcode or search books").press("Enter");
  await first.getByLabel("USD received", { exact: true }).fill("5");
  await first
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await expect.poll(async () => (await saved(first)).sales.length).toBe(1);
  const old = await saved(first);
  await context.setOffline(false);
  version = "v2";
  await first.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg!.update();
  });
  await expect(first.getByText(/A POS update is ready/)).toBeVisible();
  await expect(second.getByText(/A POS update is ready/)).toBeVisible();
  expect(await first.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}pwa-test-v1`,
  );
  await first.close();
  expect(
    await second.evaluate(() =>
      navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting),
    ),
  ).toBe(true);
  await second.close();
  const reopened = await context.newPage();
  await reopened.goto(`${origin}/pos/index.html`);
  expect(await reopened.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}pwa-test-v1`,
  );
  expect(await reopened.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}pwa-test-v2`,
  );
  expect(await reopened.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}media`,
  );
  expect((await saved(reopened)).sales).toEqual(old.sales);
  version = "v3";
  await reopened.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect(
    reopened.getByRole("region", { name: "POS update available", exact: true }),
  ).toBeVisible();
  await reopened.close();
  const third = await context.newPage();
  await third.goto(`${origin}/pos/index.html`);
  await expect(third.getByLabel("Scan barcode or search books")).toBeVisible();
  const cachesAfter = await third.evaluate(() => caches.keys());
  expect(cachesAfter).not.toContain(`${posCachePrefix}pwa-test-v1`);
  expect(cachesAfter).toContain(`${posCachePrefix}pwa-test-v2`);
  expect(cachesAfter).toContain(`${posCachePrefix}pwa-test-v3`);
  expect((await saved(third)).sales).toEqual(old.sales);
  await context.setOffline(true);
  await third.goto(`${origin}/pos/`);
  await expect(third.getByLabel("Scan barcode or search books")).toBeVisible();
  await context.close();
});

test("an installed POS reopens its saved draft while additional app windows stay separate", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  const first = await context.newPage();
  await prepare(first);
  await first.getByLabel("Scan barcode or search books").fill("PWA-0");
  await first.getByLabel("Scan barcode or search books").press("Enter");
  await expect.poll(async () => (await saved(first)).cart?.length).toBe(1);
  const original = await saved(first);
  const second = await context.newPage();
  await second.goto(`${origin}/pos/index.html`);
  await expect(second.getByLabel("Scan barcode or search books")).toBeVisible();
  await expect(
    second.getByRole("button", { name: "Remove PWA-0", exact: true }),
  ).toHaveCount(0);
  await first.close();
  await context.setOffline(true);
  const reopened = await context.newPage();
  await reopened.goto(`${origin}/pos/index.html`);
  await expect(
    reopened.getByRole("button", { name: "Remove PWA-0", exact: true }),
  ).toBeVisible();
  expect((await saved(reopened)).cart).toEqual(original.cart);
  expect((await saved(second)).cart || []).toEqual([]);
  await context.close();
});

test("a recovery file dropped on Setup is restored, and other files are explained", async ({
  page,
}) => {
  await prepare(page);
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  const zone = page.locator(".pos-restore .ui-dropzone");
  await expect(zone).toContainText("Drag a recovery file here, or choose it");
  await dropFiles(zone.locator(".ui-dropzone-body"), [
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
  ]);
  await expect(zone.getByRole("alert")).toContainText(
    "Choose a recovery file (.json).",
  );
  await dropFiles(zone.locator(".ui-dropzone-body"), [
    {
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    },
  ]);
  await expect(page.getByRole("alert").first()).toContainText(
    "“broken.json” is not a recovery file",
  );
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  // This till's own export restores without changing anything.
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export recovery file", exact: true })
    .click();
  const exported = await readFile((await (await download).path())!);
  await dropFiles(zone.locator(".ui-dropzone-body"), [
    {
      name: brandFilename("recovery.json"),
      mimeType: "application/json",
      buffer: exported,
    },
  ]);
  await expect(
    page
      .locator(".pos-restore")
      .getByRole("status")
      .filter({
        hasText: `Restored “${brandFilename("recovery.json")}”.`,
      }),
  ).toBeVisible();
  await page
    .locator(".setup")
    .screenshot({ path: ".local/pos-pwa/screens/restore-dropzone.png" });
});

test("expired online sign-in keeps an offline sale durable and offers sign-in in Setup", async ({
  page,
  context,
}) => {
  await prepare(page);
  await context.setOffline(true);
  await page.getByLabel("Scan barcode or search books").fill("PWA-0");
  await page.getByLabel("Scan barcode or search books").press("Enter");
  await page.getByLabel("USD received", { exact: true }).fill("5");
  await page
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await expect.poll(async () => (await saved(page)).sales.length).toBe(1);
  const before = await saved(page);
  await page
    .locator(".receipt-overlay")
    .getByRole("button", { name: "Back to till", exact: true })
    .click();
  expiredSignIn = true;
  const lateIdentity = page.waitForResponse((r) =>
    r.url().endsWith("/api/users/me"),
  );
  await context.setOffline(false);
  await expect(page.getByRole("alert")).toContainText(
    "Open Setup to sign in again",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Saved sales remain on this device",
  );
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await (await lateIdentity).finished();
  await expect(page.getByLabel("Staff email", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Refresh this POS", exact: true }),
  ).toHaveCount(0);
  expect((await saved(page)).sales).toEqual(before.sales);
  expect((await saved(page)).catalog.id).toBe(before.catalog.id);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  expect((await saved(page)).sales).toEqual(before.sales);
});

test("staff can apply a verified downloaded update offline after holding the sale, preserving receipts and held carts", async ({
  page,
  context,
}) => {
  await prepare(page);
  await context.setOffline(true);
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await scan.press("Enter");
  await page.getByLabel("USD received", { exact: true }).fill("5");
  await page
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await page.getByRole("button", { name: "Back to till", exact: true }).click();
  await expect.poll(async () => (await saved(page)).sales.length).toBe(1);
  await scan.fill("PWA-1");
  await scan.press("Enter");
  await context.setOffline(false);
  version = "v2";
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByRole("button", { name: "Check for updates", exact: true })
    .click();
  const notice = page.getByRole("region", {
    name: "POS update available",
    exact: true,
  });
  await expect(
    notice.getByRole("button", { name: "Reload POS", exact: true }),
  ).toBeEnabled();
  await expect(notice).toContainText("Your current cart");
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await notice.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await notice.screenshot({
      path: `.local/pos-pwa/screens/update-${width}.png`,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Sell", exact: true }).click();
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(
    notice.getByRole("button", { name: "Reload POS", exact: true }),
  ).toBeEnabled();
  const before = await saved(page);
  expect(before.held).toHaveLength(1);
  const workspace = await page.evaluate(({ posWorkspaceKey }) =>
    sessionStorage.getItem(posWorkspaceKey), { posWorkspaceKey },
  );
  await context.setOffline(true);
  await notice.getByRole("button", { name: "Reload POS", exact: true }).click();
  await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
    "content",
    "pwa-test-v2",
  );
  await expect(scan).toBeVisible();
  const after = await saved(page);
  expect(after.sales).toEqual(before.sales);
  expect(after.held).toEqual(before.held);
  expect(after.device).toBe(before.device);
  expect(after.cart).toEqual([]);
  expect(
    await page.evaluate(({ posWorkspaceKey }) => sessionStorage.getItem(posWorkspaceKey), { posWorkspaceKey }),
  ).toBe(workspace);
  expect(await page.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}pwa-test-v1`,
  );
  const oldAsset = releaseFor("v1").assets.find(
    (asset: { path: string }) => asset.path === "/pos/app.js",
  );
  const previousIntegrity = await page.evaluate(async (url: string) => {
    const bytes = await (await fetch(url)).arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return "sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash)));
  }, oldAsset.url);
  expect(previousIntegrity).toBe(oldAsset.integrity);
});

test("update activation refuses another live or legacy POS window and succeeds only after they close", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  await prepare(first);
  const second = await context.newPage();
  await second.goto(`${origin}/pos/index.html`);
  await expect(second.getByLabel("Scan barcode or search books")).toBeVisible();
  version = "v2";
  await first.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  const notice = first.getByRole("region", {
    name: "POS update available",
    exact: true,
  });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Reload POS", exact: true }).click();
  await expect(notice).toContainText("Another POS window");
  await Promise.all([
    first.waitForEvent("framenavigated", {
      predicate: (frame) => frame === first.mainFrame(),
    }),
    notice
      .getByRole("button", { name: "Reload this window", exact: true })
      .click(),
  ]);
  await expect(first.getByLabel("Scan barcode or search books")).toBeVisible();
  await expect(first.locator('meta[name="pos-build"]')).toHaveAttribute(
    "content",
    "pwa-test-v1",
  );
  const requestActivation = () =>
    first.evaluate(async () => {
      const reg = (await navigator.serviceWorker.getRegistration())!;
      const channel = new MessageChannel();
      const result = new Promise(
        (resolve) =>
          (channel.port1.onmessage = (e) => {
            channel.port1.close();
            resolve(e.data);
          }),
      );
      reg.waiting!.postMessage(
        { type: "POS_ACTIVATE_UPDATE", buildId: "pwa-test-v2" },
        [channel.port2],
      );
      return result;
    });
  expect(await requestActivation()).toMatchObject({ accepted: false });
  await second.close();
  const legacy = await context.newPage();
  await legacy.goto(`${origin}/pos/uncoordinated.html`);
  await notice.getByRole("button", { name: "Reload POS", exact: true }).click();
  await expect(notice).toContainText("Another POS window");
  expect(await first.evaluate(() => caches.keys())).toContain(
    `${posCachePrefix}pwa-test-v1`,
  );
  await legacy.close();
  await notice.getByRole("button", { name: "Reload POS", exact: true }).click();
  await expect(first.locator('meta[name="pos-build"]')).toHaveAttribute(
    "content",
    "pwa-test-v2",
  );
  await expect(first.getByLabel("Scan barcode or search books")).toBeVisible();
  await context.close();
});

test("a corrupt HTTP-200 release cannot replace the offline shell, and a later retry recovers", async ({
  page,
}) => {
  await prepare(page);
  const before = await saved(page);
  version = "v2";
  corruptShell = true;
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByRole("button", { name: "Check for updates", exact: true })
    .click();
  const updates = page.getByRole("region", {
    name: "POS app updates",
    exact: true,
  });
  await expect(updates.getByRole("status")).toContainText("could not finish");
  expect(
    await page.evaluate(() =>
      navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting),
    ),
  ).toBe(false);
  expect(await page.evaluate(() => caches.keys())).not.toContain(
    `${posCachePrefix}pwa-test-v2`,
  );
  expect((await saved(page)).catalog).toEqual(before.catalog);
  corruptShell = false;
  await page
    .getByRole("button", { name: "Check for updates", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "POS update available", exact: true }),
  ).toBeVisible();
});

test("visible periodic checks discover an update without a reload or loss of the current cart", async ({
  page,
}) => {
  await page.clock.install();
  await prepare(page);
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await scan.press("Enter");
  const before = await saved(page);
  version = "v2";
  await page.clock.fastForward(5 * 60000);
  const notice = page.getByRole("region", {
    name: "POS update available",
    exact: true,
  });
  await expect(notice).toBeVisible();
  await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
    "content",
    "pwa-test-v1",
  );
  expect((await saved(page)).cart).toEqual(before.cart);
  await expect(
    notice.getByRole("button", { name: "Reload POS", exact: true }),
  ).toBeEnabled();
});

test("a network page from another release cannot open a prepared financial workspace", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const old = await context.newPage();
  await prepare(old);
  version = "v2";
  const mixed = await context.newPage();
  await mixed.goto(`${origin}/pos/new-entry.html`);
  await expect(mixed.getByRole("alert")).toContainText("different POS version");
  await expect(mixed.getByLabel("Scan barcode or search books")).toHaveCount(0);
  await expect(old.getByLabel("Scan barcode or search books")).toBeVisible();
  await context.close();
});

test("a nonresponsive active worker cannot claim that its version is current", async ({
  page,
}) => {
  await prepare(page);
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  const check = page.getByRole("button", {
    name: "Check for updates",
    exact: true,
  });
  await expect(check).toBeEnabled();
  await page.evaluate(() => {
    const original = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function (
      message: any,
      ...ports: any[]
    ) {
      if (message?.type === "POS_CHECK_SHELL") return;
      return (original as any).call(this, message, ...ports);
    };
  });
  await check.click();
  await expect(
    page
      .getByRole("region", { name: "POS app updates", exact: true })
      .getByRole("status"),
  ).toContainText("could not be verified");
});

test("rollback to a previously cached release preserves data and retains its actual predecessor", async ({
  page,
  context,
}) => {
  await prepare(page);
  const original = await saved(page);
  async function apply(next: string) {
    version = next;
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration())!.update();
    });
    const notice = page.getByRole("region", {
      name: "POS update available",
      exact: true,
    });
    await expect(notice).toBeVisible();
    await notice
      .getByRole("button", { name: "Reload POS", exact: true })
      .click();
    await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
      "content",
      `pwa-test-${next}`,
    );
    await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
  }
  await apply("v2");
  await apply("v1");
  let names = await page.evaluate(() => caches.keys());
  expect(names).toContain(`${posCachePrefix}pwa-test-v2`);
  expect(names).toContain(`${posCachePrefix}pwa-test-v1`);
  await apply("v3");
  names = await page.evaluate(() => caches.keys());
  expect(names).toContain(`${posCachePrefix}pwa-test-v1`);
  expect(names).toContain(`${posCachePrefix}pwa-test-v3`);
  expect(names).not.toContain(`${posCachePrefix}pwa-test-v2`);
  const after = await saved(page);
  expect(after.device).toBe(original.device);
  expect(after.sales).toEqual(original.sales);
  expect(after.catalog).toEqual(original.catalog);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
});

test("WebKit touch POS applies an online idle update without re-preparing or losing its authorization", async () => {
  const browser = await webkit.launch();
  const context = await browser.newContext({
    viewport: { width: 834, height: 1194 },
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await prepare(page);
    const before = await saved(page);
    version = "v2";
    await page.getByRole("button", { name: "Setup", exact: true }).click();
    await page
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    const notice = page.getByRole("region", {
      name: "POS update available",
      exact: true,
    });
    await expect(notice).toBeVisible();
    await notice
      .getByRole("button", { name: "Reload POS", exact: true })
      .click();
    await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
      "content",
      "pwa-test-v2",
    );
    await expect(page.getByLabel("Scan barcode or search books")).toBeVisible();
    const after = await saved(page);
    expect(after.device).toBe(before.device);
    expect(after.catalog).toEqual(before.catalog);
    expect(after.sales).toEqual(before.sales);
  } finally {
    await context.close();
    await browser.close();
  }
});

async function expireAccess(page: Page) {
  await page.evaluate(
    ({ posDatabase, posWorkspaceKey }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(posDatabase, 1);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("meta", "readwrite");
          const key = `workspace:${sessionStorage.getItem(posWorkspaceKey)}:catalog`;
          const request = tx.objectStore("meta").get(key);
          request!.onsuccess = () => {
            const snapshot = request!.result;
            snapshot.policy.expiresAt = new Date(
              Date.now() - 1000,
            ).toISOString();
            tx.objectStore("meta").put(snapshot, key);
            tx.objectStore("meta").put(snapshot, "catalog");
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }), { posDatabase, posWorkspaceKey },
  );
}

test("reload applies an update with the live cart, customer and cash inputs intact", async ({
  page,
  context,
}) => {
  await prepare(page);
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await scan.press("Enter");
  await page.getByLabel("USD received", { exact: true }).fill("5");
  await page.getByLabel("KHR received", { exact: true }).fill("4200");
  await page.getByLabel("Name", { exact: true }).fill("Reload customer");
  await page.getByLabel("Name", { exact: true }).press("Escape");
  const before = await saved(page);
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByRole("region", { name: "POS app updates", exact: true })
    .getByRole("button", { name: "Reload POS", exact: true })
    .click();
  await expect(scan).toBeVisible();
  await expect(page.getByLabel("USD received", { exact: true })).toHaveValue(
    "5",
  );
  expect((await saved(page)).cart).toEqual(before.cart);
  version = "v2";
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  const notice = page.getByRole("region", {
    name: "POS update available",
    exact: true,
  });
  await expect(notice).toBeVisible();
  await context.setOffline(true);
  await notice.getByRole("button", { name: "Reload POS", exact: true }).click();
  await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
    "content",
    "pwa-test-v2",
  );
  await expect(scan).toBeVisible();
  await expect(page.getByLabel("USD received", { exact: true })).toHaveValue(
    "5",
  );
  await expect(page.getByLabel("KHR received", { exact: true })).toHaveValue(
    "4200",
  );
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Reload customer",
  );
  const after = await saved(page);
  expect(after.cart).toEqual(before.cart);
  expect(after.device).toEqual(before.device);
  expect(after.sales).toEqual(before.sales);
});

test("expired access renews online without leaving the sale and failed renewal has a direct retry", async ({
  page,
}) => {
  await prepare(page);
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await scan.press("Enter");
  const before = await saved(page);
  await expireAccess(page);
  failCatalog = true;
  await page.reload();
  const recovery = page.getByRole("region", {
    name: "POS connection recovery",
  });
  await expect(
    recovery.getByRole("button", { name: "Reconnect POS", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("alert")).toContainText(
    "Catalog connection interrupted",
  );
  const failedRequests = catalogRequests;
  await page.waitForTimeout(300);
  expect(catalogRequests).toBe(failedRequests);
  await expect(scan).toBeEnabled();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await recovery.screenshot({
      path: `.local/pos-pwa/screens/recovery-${width}.png`,
    });
  }
  failCatalog = false;
  await recovery
    .getByRole("button", { name: "Reconnect POS", exact: true })
    .click();
  await expect(recovery).toHaveCount(0);
  await expect(scan).toBeVisible();
  const after = await saved(page);
  expect(after.catalog.id).not.toBe(before.catalog.id);
  expect(after.device).toBe(before.device);
  expect(after.cart).toEqual(before.cart);
  expect(after.sales).toEqual(before.sales);
  // A fresh launch with expired access takes the automatic success path too.
  await expireAccess(page);
  await page.reload();
  await expect
    .poll(async () => (await saved(page)).catalog.id)
    .not.toBe(after.catalog.id);
  await expect(recovery).toHaveCount(0);
});

test("offline expired access leaves the cart and receipts usable and reconnect leads straight to sign-in", async ({
  page,
  context,
}) => {
  await prepare(page);
  await expireAccess(page);
  await context.setOffline(true);
  await page.reload();
  const scan = page.getByLabel("Scan barcode or search books");
  await expect(scan).toBeEnabled();
  await scan.fill("PWA-1");
  await scan.press("Enter");
  await expect(
    page.getByRole("button", { name: "Complete cash sale", exact: true }),
  ).toBeDisabled();
  const before = await saved(page);
  await page.getByRole("button", { name: "Receipts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved receipts", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".connection")).toContainText("Offline");
  noStaffSession = true;
  const signInCheck = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/users/me",
  );
  await context.setOffline(false);
  await expect(page.locator(".connection")).toContainText("Online");
  expect(await (await signInCheck).json()).toEqual({ user: null });
  const recovery = page.getByRole("region", {
    name: "POS connection recovery",
  });
  await recovery
    .getByRole("button", { name: "Reconnect POS", exact: true })
    .click();
  await expect(page.getByLabel("Staff email", { exact: true })).toBeFocused();
  await page
    .getByLabel("Staff email", { exact: true })
    .fill("cashier@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("private-test-password");
  await page
    .getByRole("button", { name: "Sign in & prepare offline", exact: true })
    .click();
  await expect(recovery).toHaveCount(0);
  await expect(scan).toBeVisible();
  expect((await saved(page)).cart).toEqual(before.cart);
  expect((await saved(page)).device).toBe(before.device);
});

test("access renews when it expires during an open online shift, preserving the current view", async ({
  page,
}) => {
  nextCatalogDuration = 5000;
  await prepare(page);
  const before = await saved(page);
  await page.getByRole("button", { name: "Receipts", exact: true }).click();
  await expect
    .poll(async () => (await saved(page)).catalog.id, { timeout: 12000 })
    .not.toBe(before.catalog.id);
  await expect(
    page.getByRole("heading", { name: "Saved receipts", exact: true }),
  ).toBeVisible();
  expect(catalogRequests).toBe(2);
  expect((await saved(page)).device).toBe(before.device);
});

test("a clock ahead of the server gets a retryable explanation rather than endless renewal", async ({
  page,
}) => {
  await page.clock.install();
  await prepare(page);
  await page.clock.fastForward(2 * 86400000);
  await expect(page.getByRole("alert")).toContainText("date and time");
  await expect(
    page.getByRole("button", { name: "Reconnect POS", exact: true }),
  ).toBeEnabled();
  const requests = catalogRequests;
  await page.clock.fastForward(60000);
  expect(catalogRequests).toBe(requests);
  expect(requests).toBe(2);
});

test("cashier applies percentage or dollar discounts with a preview, then completes the saved offline sale", async ({
  page,
  context,
}) => {
  staffRole = "cashier";
  await prepare(page);
  await page.getByLabel("Scan barcode or search books").fill("PWA-0");
  await page.getByLabel("Scan barcode or search books").press("Enter");
  const discount = page.getByRole("region", {
    name: "Order discount",
    exact: true,
  });
  await discount
    .getByRole("button", { name: "Add discount", exact: true })
    .click();
  await discount.getByRole("button", { name: "10%", exact: true }).click();
  await discount
    .getByRole("button", { name: "Bulk purchase", exact: true })
    .click();
  await expect(discount).toContainText("Save $0.35 on books · New total $3.15");
  await expect(
    page.getByRole("button", { name: "Complete cash sale", exact: true }),
  ).toBeDisabled();
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    if (width < 701)
      await page.getByRole("button", { name: /^Current sale \(/ }).click();
    await discount.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if (!process.env.POS_SKIP_VISUAL_CAPTURE)
      await discount.screenshot({
        path: `.local/pos-pwa/screens/discount-editor-${width}.png`,
      });
  }
  await discount
    .getByRole("button", { name: "Apply discount", exact: true })
    .click();
  await expect(discount).toContainText(
    "10% off · −$0.35 on books · Bulk purchase",
  );
  await discount
    .getByRole("button", { name: "Edit discount", exact: true })
    .click();
  await discount.getByRole("button", { name: "$ off", exact: true }).click();
  await discount.getByLabel("Dollars off (USD)").fill("4.00");
  await expect(discount).toContainText("cannot exceed");
  await expect(
    discount.getByRole("button", { name: "Apply discount", exact: true }),
  ).toBeDisabled();
  await discount.getByLabel("Dollars off (USD)").fill("1.25");
  await discount
    .getByRole("button", { name: "Damaged copy", exact: true })
    .click();
  await expect(discount).toContainText("New total $2.25");
  await discount
    .getByRole("button", { name: "Apply discount", exact: true })
    .click();
  await discount
    .getByRole("button", { name: "Remove discount", exact: true })
    .click();
  await expect(
    discount.getByRole("button", { name: "Add discount", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".sale-total")).toContainText("$3.50");
  await discount
    .getByRole("button", { name: "Add discount", exact: true })
    .click();
  await discount.getByRole("button", { name: "$ off", exact: true }).click();
  await discount.getByLabel("Dollars off (USD)").fill("1.25");
  await discount
    .getByRole("button", { name: "Customer discount", exact: true })
    .click();
  await discount
    .getByRole("button", { name: "Apply discount", exact: true })
    .click();
  // The success summary appears only after the strict local commit completes.
  await expect(discount).toContainText("$1.25 off");
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: /^Current sale \(/ }).click();
  await expect(discount).toContainText("$1.25 off");
  await page.getByLabel("USD received", { exact: true }).fill("5");
  await page
    .getByRole("button", { name: "Complete cash sale", exact: true })
    .click();
  await expect.poll(async () => (await saved(page)).sales.length).toBe(1);
  const sale = (await saved(page)).sales[0].sale;
  expect(sale.discount).toEqual({
    type: "fixed",
    amount: 125,
    reason: "Customer discount",
  });
  expect(sale.quote.discount).toBe(125);
  expect(sale.quote.total).toBe(225);
});

test("cashier discounts disabled explains manager sign-in without allowing an offline privilege change", async ({
  page,
  context,
}) => {
  staffRole = "cashier";
  cashierDiscountsEnabled = false;
  await prepare(page);
  const scan = page.getByLabel("Scan barcode or search books");
  await scan.fill("PWA-0");
  await scan.press("Enter");
  const discount = page.getByRole("region", {
    name: "Order discount",
    exact: true,
  });
  await expect(discount).toContainText("manager or admin needs to sign in");
  await expect(
    discount.getByRole("button", { name: "Add discount", exact: true }),
  ).toHaveCount(0);
  const before = await saved(page);
  await discount
    .getByRole("button", { name: "Manager sign-in", exact: true })
    .click();
  await expect(page.getByLabel("Staff email", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Sell", exact: true }).click();
  await context.setOffline(true);
  await expect(
    discount.getByRole("button", { name: "Manager sign-in", exact: true }),
  ).toBeDisabled();
  expect((await saved(page)).cart).toEqual(before.cart);
});

for (const [name, engine] of [
  ["Chromium", chromium],
  ["WebKit", webkit],
] as const) {
  for (const fallback of [false, true]) {
    test.describe(`${name} ${fallback ? "fallback" : "native"} scanner guard`, () => {
      async function inTill(run: (page: Page) => Promise<void>) {
        const browser = await engine.launch();
        const context = await browser.newContext({
          viewport: { width: 1180, height: 820 },
        });
        try {
          if (fallback) await disableNativePosOverlays(context);
          const page = await context.newPage();
          await run(page);
        } finally {
          await context.close();
          await browser.close();
        }
      }

      test("blocks scan suffixes in pickers, discount and online checkout", async () => {
        await inTill(async (page) => {
          await prepare(page);
          await page.clock.install();
          const notice = page
            .getByRole("status")
            .filter({ hasText: scannerNotice });
          const scan = page.getByLabel("Scan barcode or search books");
          const quantity = page.getByRole("spinbutton", {
            name: "Quantity for PWA-9",
          });
          await scan.focus();
          await sendPosScan(page, { enter: false });
          await expect(scan).toHaveValue(scannerBarcode);
          expect((await saved(page)).cart ?? []).toEqual([]);
          await scan.press("Tab");
          await expect(scan).not.toBeFocused();
          await expect(scan).toHaveValue(scannerBarcode);
          await scan.clear();
          await scan.focus();
          for (let copy = 0; copy < 2; copy++) {
            await page.keyboard.type(scannerBarcode);
            await page.keyboard.press("Enter");
          }
          await expect(quantity).toHaveValue("2");
          await expect(notice).toHaveCount(0);

          const price = page.getByRole("combobox", { name: "Price for PWA-9" });
          await price.press("Enter");
          const highest = page.getByRole("option", {
            name: "$5.00",
            exact: true,
          });
          await expect(page.getByRole("listbox")).toBeVisible();
          for (const sequence of [
            ...displacedScans,
            { code: scannerBarcode.slice(0, 5), suffix: "Space" as const },
          ]) {
            await page.keyboard.press("End");
            await expect(highest).toHaveAttribute("data-highlighted", "");
            await sendPosScan(page, sequence);
            await expect(notice).toBeVisible();
            await expect(price).toContainText("$3.50");
            expect((await saved(page)).cart[0].chosenPrice).toBe(350);
            await expect(page.getByRole("listbox")).toBeVisible();
          }
          await page.keyboard.press("ArrowUp");
          await page.keyboard.press("Enter");
          await expect(price).toContainText("$4.00");
          await price.press("Enter");
          await page.keyboard.press("Home");
          await page.keyboard.press("Escape");
          await expect(price).toBeFocused();
          await expect(price).toContainText("$4.00");

          const change = page.getByRole("combobox", {
            name: "Change currency",
          });
          await change.press("Enter");
          for (const sequence of displacedScans) {
            await page.keyboard.press("End");
            await expect(
              page.getByRole("option", { name: "KHR", exact: true }),
            ).toHaveAttribute("data-highlighted", "");
            await sendPosScan(page, sequence);
            await expect(change).toContainText("USD");
            await expect(page.getByRole("listbox")).toBeVisible();
          }
          // SDK typeahead and ordinary keyboard confirmation still work.
          await page.keyboard.press("Home");
          await expect(
            page.getByRole("option", { name: "USD", exact: true }),
          ).toHaveAttribute("data-highlighted", "");
          await page.keyboard.type("KHR", { delay: humanKeyDelay });
          await expect(
            page.getByRole("option", { name: "KHR", exact: true }),
          ).toHaveAttribute("data-highlighted", "");
          await page.keyboard.press("Enter");
          await expect(change).toContainText("KHR");

          const discount = page.getByRole("region", { name: "Order discount" });
          await discount.getByRole("button", { name: "Add discount" }).click();
          await discount
            .getByRole("button", { name: "10%", exact: true })
            .click();
          await discount.getByRole("button", { name: "Bulk purchase" }).click();
          const apply = discount.getByRole("button", {
            name: "Apply discount",
            exact: true,
          });
          await apply.focus();
          for (const sequence of [{ code: "1234567" }, ...displacedScans]) {
            await sendPosScan(page, sequence);
            await expect(apply).toBeEnabled();
            await expect(discount.getByLabel("Percentage off")).toHaveValue(
              "10",
            );
            await expect(
              discount.getByRole("button", { name: "Edit discount" }),
            ).toHaveCount(0);
          }
          const amount = discount.getByLabel("Percentage off");
          const correctionStart = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(correctionStart + 1_000));
          try {
            await amount.selectText();
            await page.keyboard.type("000010");
            await expect(amount).toHaveValue("000010");
            expect((await saved(page)).discount).toBeUndefined();
            await amount.selectText();
            await page.clock.runFor(humanKeyDelay);
            for (const key of "12.5") {
              await page.keyboard.type(key);
              await page.clock.runFor(humanKeyDelay);
            }
            await page.clock.runFor(240);
            // Enter arrives 565 ms after the last scan digit.
            await amount.press("Enter");
            await expect(discount).toContainText("12.5% off");
          } finally {
            await page.clock.resume();
          }
          await expect(
            discount.getByRole("button", { name: "Edit discount" }),
          ).toBeFocused();

          const riel = page.getByLabel("KHR received", { exact: true });
          await riel.focus();
          await page.keyboard.type("12345678", { delay: humanKeyDelay });
          await riel.press("Tab");
          await expect(riel).toHaveValue("12345678");
          await riel.clear();

          const tender = page.getByLabel("USD received", { exact: true });
          await tender.pressSequentially("10", { delay: humanKeyDelay });
          await expect(tender).toHaveValue("10");
          for (const sequence of displacedScans) {
            await tender.selectText();
            await sendPosScan(page, sequence);
            await expect(tender).toHaveValue(sequence.code ?? scannerBarcode);
            expect((await saved(page)).sales).toHaveLength(0);
          }
          await tender.fill("10");
          const complete = page.getByRole("button", {
            name: "Complete cash sale",
            exact: true,
          });
          await complete.focus();
          for (const sequence of [
            ...displacedScans,
            { code: "1".repeat(60), enterDelay: 120 },
            { suffix: "Space" as const },
          ]) {
            await sendPosScan(page, sequence);
            await expect(complete).toBeEnabled();
            expect((await saved(page)).sales).toHaveLength(0);
            expect((await saved(page)).cart).toEqual([
              { productId: "book-9", quantity: 2, chosenPrice: 400 },
            ]);
          }
          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          try {
            await page.keyboard.type(scannerBarcode);
            await page.keyboard.press("Enter");
            await page.clock.runFor(250);
            await page.keyboard.press("Enter");
            expect((await saved(page)).sales).toHaveLength(0);
            await page.clock.runFor(251);
            await page.keyboard.press("Enter");
            await expect(page.locator(".sales-receipt")).toBeVisible();
          } finally {
            await page.clock.resume();
          }
          expect((await saved(page)).sales).toHaveLength(1);
        });
      });

      test("a missing blocked Space release expires and is cleared by the next keydown", async () => {
        await inTill(async (page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          await scan.press("Enter");
          const tender = page.getByLabel("USD received", { exact: true });
          await tender.fill("10");
          const complete = page.getByRole("button", {
            name: "Complete cash sale",
            exact: true,
          });
          await expect(complete).toBeEnabled();
          await page.clock.install();
          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          try {
            for (const interveningKey of [true, false]) {
              await complete.focus();
              await page.keyboard.type(scannerBarcode);
              await page.clock.runFor(8);
              // A synthetic down lets us omit keyup without leaving Playwright
              // in a state where the next physical Space is an auto-repeat.
              const denied = await complete.evaluate(
                (button) =>
                  !button.dispatchEvent(
                    new KeyboardEvent("keydown", {
                      key: " ",
                      bubbles: true,
                      cancelable: true,
                    }),
                  ),
              );
              expect(denied).toBe(true);
              await tender.focus();
              if (interveningKey) await tender.press("Escape");
              else await page.clock.runFor(700);
              const releaseAllowed = await tender.evaluate((field) =>
                field.dispatchEvent(
                  new KeyboardEvent("keyup", {
                    key: " ",
                    bubbles: true,
                    cancelable: true,
                  }),
                ),
              );
              expect(releaseAllowed).toBe(true);
              await page.clock.runFor(501);
            }
            await complete.focus();
            await page.keyboard.type(scannerBarcode);
            await page.clock.runFor(8);
            await complete.dispatchEvent("keydown", {
              key: " ",
              bubbles: true,
              cancelable: true,
            });
            await page.clock.runFor(700);
            await page.keyboard.press("Space");
            await expect(page.locator(".sales-receipt")).toBeVisible();
          } finally {
            await page.clock.resume();
          }
          expect((await saved(page)).sales).toHaveLength(1);
        });
      });

      test("Tab and Shift+Tab cannot blur a displaced quantity or lead Enter into the scan box", async () => {
        await inTill(async (page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          const backOffice = page.getByRole("link", { name: "Back office" });
          await backOffice.focus();
          await page.clock.install();
          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          try {
            await page.keyboard.type("000010");
            await page.keyboard.press("Tab");
            await expect(backOffice).toBeFocused();
            await page.keyboard.press("Enter");
            expect((await saved(page)).cart ?? []).toEqual([]);
            await expect(scan).toHaveValue(scannerBarcode);
            await page.clock.runFor(501);
            await scan.press("Enter");

            const quantity = page.getByRole("spinbutton", {
              name: "Quantity for PWA-9",
            });
            await expect(quantity).toHaveValue("1");
            await quantity.selectText();
            for (const [index, key] of [...scannerBarcode].entries()) {
              await page.keyboard.type(key);
              if (index < 3) {
                const partial = scannerBarcode.slice(0, index + 1);
                await expect(quantity).toHaveAttribute(
                  "aria-valuenow",
                  partial,
                );
              }
              await page.clock.runFor(8);
            }
            for (const key of ["Tab", "Shift+Tab"]) {
              await page.keyboard.press(key);
              await expect(quantity).toBeFocused();
              await expect(quantity).toHaveValue(scannerBarcode);
              expect((await saved(page)).cart[0].quantity).toBe(978);
            }
            await page.clock.runFor(501);
            await page.keyboard.press("Tab");
            await expect(quantity).not.toBeFocused();
            await expect(quantity).toHaveValue("1000");
            await expect
              .poll(async () => (await saved(page)).cart[0].quantity)
              .toBe(1000);
          } finally {
            await page.clock.resume();
          }
        });
      });

      test("keeps scanner text and both sides of a Tab-split scan without submitting", async () => {
        await inTill(async (page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          await scan.press("Enter");
          const customerName = page.getByRole("combobox", {
            name: "Name",
            exact: true,
          });
          const phone = page.getByRole("textbox", { name: "Phone" });
          const email = page.getByRole("textbox", { name: "Email" });
          const organization = page.getByRole("textbox", {
            name: "Church / organization",
          });
          await page.clock.install();
          const notice = page
            .getByRole("status")
            .filter({ hasText: scannerNotice });

          await customerName.pressSequentially("Reader", {
            delay: humanKeyDelay,
          });
          await expect(
            page.getByRole("option", { name: /Reader Example/ }),
          ).toBeVisible();
          await customerName.press("ArrowDown");
          await customerName.press("ControlOrMeta+a");
          await sendPosScan(page);
          await expect(customerName).toHaveValue(scannerBarcode);
          await expect(
            page.getByText("Linked customer: Reader Example"),
          ).toHaveCount(0);

          await phone.pressSequentially("0123456789", { delay: humanKeyDelay });
          await phone.press("Enter");
          await expect(phone).toHaveValue("0123456789");
          await email.pressSequentially("reader@example.test", {
            delay: humanKeyDelay,
          });
          await expect(email).toHaveValue("reader@example.test");
          await email.press("ControlOrMeta+a");
          await sendPosScan(page);
          await expect(email).toHaveValue(scannerBarcode);

          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          try {
            await phone.selectText();
            await page.keyboard.type(scannerBarcode.slice(0, 2));
            await page.clock.runFor(8);
            await page.keyboard.press("Tab");
            await expect(organization).toBeFocused();
            await page.clock.runFor(102);
            await page.keyboard.type(scannerBarcode.slice(2));
            await page.clock.runFor(8);
            await page.keyboard.press("Enter");
            await expect(phone).toHaveValue(scannerBarcode.slice(0, 2));
            await expect(organization).toHaveValue(scannerBarcode.slice(2));
            await expect(notice).toBeVisible();

            await page.clock.runFor(501);
            await customerName.clear();
            for (const key of "Samira") {
              await page.keyboard.type(key);
              await page.clock.runFor(30);
            }
            await page.clock.runFor(160);
            await expect(customerName).toHaveValue("Samira");
          } finally {
            await page.clock.resume();
          }
          const draft = await saved(page);
          expect(draft.sales).toHaveLength(0);
          await expect
            .poll(async () => (await saved(page)).customer.name)
            .toBe("Samira");
        });
      });

      test("matches main before a quantity scan's Enter and only blocks its suffix", async () => {
        async function quantityScan(page: Page, guarded: boolean) {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          const quantity = page.getByRole("spinbutton", {
            name: "Quantity for PWA-9",
          });
          await scan.focus();
          for (let copies = 1; copies <= 2; copies++) {
            await page.keyboard.type(scannerBarcode);
            await page.keyboard.press("Enter");
            await expect(quantity).toHaveValue(String(copies));
          }
          await page
            .getByRole("button", { name: "Decrease Quantity for PWA-9" })
            .click();
          await expect(quantity).toHaveValue("1");
          await expect(quantity).toHaveAttribute("aria-valuenow", "1");
          await page.clock.install();
          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          await quantity.selectText();

          for (const [index, key] of [...scannerBarcode].entries()) {
            await page.keyboard.type(key);
            // Observe each in-range edit after its ordinary IndexedDB save,
            // while keeping the keyboard timing independent of disk speed.
            if (index < 3) {
              const partial = scannerBarcode.slice(0, index + 1);
              await expect(quantity).toHaveAttribute("aria-valuenow", partial);
            }
            await page.clock.runFor(8);
          }
          const before = {
            text: await quantity.inputValue(),
            announced: await quantity.getAttribute("aria-valuenow"),
            saved: (await saved(page)).cart[0].quantity,
          };
          expect(before).toEqual({
            text: scannerBarcode,
            announced: "978",
            saved: 978,
          });
          await page.keyboard.press("Enter");
          await expect(quantity).toHaveValue(guarded ? scannerBarcode : "1000");
          await expect
            .poll(async () => (await saved(page)).cart[0].quantity)
            .toBe(guarded ? 978 : 1000);
          await expect(page.locator(".sales-receipt")).toHaveCount(0);
          return before;
        }

        let main: Awaited<ReturnType<typeof quantityScan>> | undefined;
        if (predecessor) {
          version = "previous-build";
          await inTill(async (page) => {
            main = await quantityScan(page, false);
          });
          version = "v1";
        }
        await inTill(async (page) => {
          const current = await quantityScan(page, true);
          if (main) expect(current).toEqual(main);
        });
      });

      test("keeps fast keypad typing, held keys and the main quantity interactions", async () => {
        const editQuantity = async (page: Page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          await scan.press("Enter");
          const quantity = page.getByRole("spinbutton", {
            name: "Quantity for PWA-9",
          });
          const observed: number[] = [];
          const check = async (value: number) => {
            await expect(quantity).toHaveValue(String(value));
            await expect
              .poll(async () => (await saved(page)).cart[0].quantity)
              .toBe(value);
            observed.push(value);
          };
          await quantity.selectText();
          await page.keyboard.type("6", { delay: humanKeyDelay });
          await check(6);
          await quantity.press("ArrowUp");
          await check(7);
          await quantity.press("ArrowDown");
          await check(6);
          await page
            .getByRole("button", { name: "Increase Quantity for PWA-9" })
            .click();
          await check(7);
          await page
            .getByRole("button", { name: "Decrease Quantity for PWA-9" })
            .click();
          await check(6);
          await quantity.fill("3");
          await quantity.press("Tab");
          await check(3);
          await quantity.fill("8");
          await quantity.press("Enter");
          await check(8);
          return observed;
        };

        let main: number[] | undefined;
        if (predecessor) {
          version = "previous-build";
          await inTill(async (page) => {
            main = await editQuantity(page);
          });
          version = "v1";
        }
        await inTill(async (page) => {
          expect(await editQuantity(page)).toEqual(
            main ?? [6, 7, 6, 7, 6, 3, 8],
          );
          await page.clock.install();
          const now = await page.evaluate(() => Date.now());
          await page.clock.pauseAt(new Date(now + 1_000));
          const quantity = page.getByRole("spinbutton", {
            name: "Quantity for PWA-9",
          });
          await quantity.selectText();
          let keypadDraft = "";
          for (const digit of "1000") {
            await page.keyboard.press("Shift+Numpad" + digit);
            keypadDraft += digit;
            await expect(quantity).toHaveAttribute(
              "aria-valuenow",
              keypadDraft,
            );
            await page.clock.runFor(30);
          }
          await quantity.press("NumpadEnter");
          await expect(quantity).toHaveValue("1000");
          await expect
            .poll(async () => (await saved(page)).cart[0].quantity)
            .toBe(1000);
          const phone = page.getByRole("textbox", { name: "Phone" });
          await phone.fill("20");
          await phone.press("End");
          for (let press = 0; press < 7; press++) {
            if (press) await page.clock.runFor(25);
            await page.keyboard.down("5");
          }
          await page.keyboard.up("5");
          await page.clock.runFor(160);
          await expect(phone).toHaveValue("205555555");
          await expect(
            page
              .getByRole("status")
              .filter({ hasText: /Barcode scanned outside/ }),
          ).toHaveCount(0);
        });
      });

      test("blocks session opening and leaves scanned text in opening cash", async () => {
        await inTill(async (page) => {
          tillManagementEnabled = true;
          await page.goto(`${origin}/pos/index.html`);
          await page.getByRole("button", { name: "Prepare this POS" }).click();
          const amount = page.getByLabel("Opening USD");
          const open = page.getByRole("button", { name: "Open session" });
          await expect(open).toBeEnabled();
          await amount.fill("3.50");
          await page.clock.install();
          for (const sequence of displacedScans) {
            await amount.focus();
            await amount.evaluate((field: HTMLInputElement) => field.select());
            await sendPosScan(page, sequence);
            await expect(amount).toHaveValue(sequence.code ?? scannerBarcode);
            expect(sessionOpens).toBe(0);
            await open.focus();
            await sendPosScan(page, sequence);
            await expect(open).toBeEnabled();
            expect(sessionOpens).toBe(0);
          }
          await amount.fill("3.50");
          await open.press("Enter");
          await expect(
            page.getByLabel("Scan barcode or search books"),
          ).toBeVisible();
          expect(sessionOpens).toBe(1);
          await page
            .getByRole("button", { name: "Setup", exact: true })
            .click();
          const backOffice = page.getByRole("link", {
            name: "Close cash session in back office",
          });
          await backOffice.focus();
          await sendPosScan(page, { enterDelay: 400 });
          await expect(backOffice).toBeFocused();
          await expect(page).toHaveURL(`${origin}/pos/index.html`);
        });
      });

      test("never saves a cash sale offline from an off-field scan", async () => {
        await inTill(async (page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          await scan.press("Enter");
          await expect(
            page.getByRole("spinbutton", { name: "Quantity for PWA-9" }),
          ).toHaveValue("1");
          await page.reload();
          await expect(
            page.getByRole("spinbutton", { name: "Quantity for PWA-9" }),
          ).toHaveValue("1");
          await page.context().setOffline(true);
          await page.getByLabel("USD received", { exact: true }).fill("10");
          await page.clock.install();
          const complete = page.getByRole("button", {
            name: "Complete cash sale",
            exact: true,
          });
          await complete.focus();
          for (const sequence of displacedScans) {
            await sendPosScan(page, sequence);
            await expect(complete).toBeEnabled();
            expect((await saved(page)).sales).toHaveLength(0);
            expect((await saved(page)).cart[0].quantity).toBe(1);
          }
          await complete.press("Enter");
          await expect(page.locator(".sales-receipt")).toBeVisible();
          expect((await saved(page)).sales).toHaveLength(1);
        });
      });

      test("notifies the cashier during a pending bank save", async () => {
        await inTill(async (page) => {
          let releaseBank!: () => void;
          bankGate = new Promise<void>((resolve) => {
            releaseBank = resolve;
          });
          try {
            await prepare(page);
            const scan = page.getByLabel("Scan barcode or search books");
            await scan.fill(scannerBarcode);
            await scan.press("Enter");
            const bank = page.getByRole("button", {
              name: "ABA Pay / KHQR (online)",
              exact: true,
            });
            await bank.click();
            await expect.poll(() => bankOrders).toBe(1);
            await expect(bank).toBeDisabled();
            await page.clock.install();
            const sync = page.getByRole("button", { name: /^Sync/ });
            await sync.focus();
            await sendPosScan(page);
            await expect(bank).toBeDisabled();
            await expect(
              page.getByRole("status").filter({ hasText: scannerNotice }),
            ).toBeVisible();
            expect(bankOrders).toBe(1);
            releaseBank();
            await expect(
              page.getByText(
                "Bank order saved. Verify payment before handover.",
              ),
            ).toBeVisible();
            expect(bankOrders).toBe(1);
          } finally {
            releaseBank();
          }
        });
      });

      test("guards held cart, setup, queue and receipt controls", async () => {
        await inTill(async (page) => {
          await prepare(page);
          const scan = page.getByLabel("Scan barcode or search books");
          await scan.fill(scannerBarcode);
          await scan.press("Enter");
          await page.getByRole("button", { name: "Hold", exact: true }).click();
          await page.getByText("Held carts (1)", { exact: true }).click();
          const resume = page.getByRole("button", { name: /^Cart .* · 1 books$/ });
          await resume.focus();
          await page.clock.install();
          await sendPosScan(page, { splitAfter: 6 });
          await expect(resume).toBeEnabled();
          expect((await saved(page)).held).toHaveLength(1);
          await resume.click();
          await expect(page.getByRole("spinbutton", { name: "Quantity for PWA-9" })).toHaveValue("1");

          await page.getByRole("button", { name: "Setup", exact: true }).click();
          const refresh = page.getByRole("button", { name: "Refresh this POS", exact: true });
          const prepared = catalogRequests;
          await refresh.focus();
          await sendPosScan(page, { enterDelay: 400 });
          await expect(refresh).toBeEnabled();
          expect(catalogRequests).toBe(prepared);

          await page.getByRole("button", { name: "Sell", exact: true }).click();
          await page.getByLabel("USD received", { exact: true }).fill("10");
          await page.getByRole("button", { name: "Complete cash sale", exact: true }).click();
          await expect(page.locator(".sales-receipt")).toBeVisible();
          await page.getByRole("button", { name: "Back to till", exact: true }).click();
          await page.getByRole("button", { name: /^Sync/ }).click();
          const receipt = page.getByRole("button", { name: "Receipt", exact: true });
          await receipt.focus();
          await sendPosScan(page);
          await expect(receipt).toBeEnabled();
          await expect(page.locator(".sales-receipt")).toHaveCount(0);
          await page.getByRole("button", { name: "Receipts", exact: true }).click();
          const savedReceipt = page.getByRole("button", { name: /^POS-/ });
          await savedReceipt.focus();
          await sendPosScan(page, { code: `]C1${scannerBarcode}+` });
          await expect(savedReceipt).toBeEnabled();
          await expect(page.locator(".sales-receipt")).toHaveCount(0);
          await savedReceipt.click();
          await expect(page.locator(".sales-receipt")).toBeVisible();
        });
      });
    });
  }
}

for (const [name, engine] of [
  ["Chromium", chromium],
  ["WebKit", webkit],
] as const) {
  test(`${name} fallback keeps scanner input separate from popup selection and saves a single cash sale`, async () => {
    const browser = await engine.launch();
    const context = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 1180, height: 820 },
    });
    try {
      await disableNativePosOverlays(context);
      const page = await context.newPage();
      await prepare(page);
      expect(
        await page.evaluate(() => ({
          popover: "popover" in HTMLElement.prototype,
          showPopover: "showPopover" in HTMLElement.prototype,
          anchor: CSS.supports("anchor-name: --a"),
        })),
      ).toEqual({ popover: false, showPopover: false, anchor: false });
      const scan = page.getByLabel("Scan barcode or search books");
      const barcode = "9789999999991";
      async function sendScan(value: string) {
        await page.keyboard.type(value, { delay: 2 });
        await page.keyboard.press("Enter");
      }
      await scan.focus();
      await sendScan(barcode);
      await expect
        .poll(async () => (await saved(page)).cart)
        .toEqual([{ productId: "book-9", quantity: 1, chosenPrice: 350 }]);
      await sendScan("9780000000000");
      await expect(page.getByRole("alert")).toContainText("Barcode not found");
      await scan.fill("");
      await sendScan(barcode);
      await expect
        .poll(async () => (await saved(page)).cart)
        .toEqual([{ productId: "book-9", quantity: 2, chosenPrice: 350 }]);
      await expect(page.locator(".sale-line")).toHaveCount(1);

      const change = page.getByRole("combobox", {
        name: "Change currency",
        exact: true,
      });
      const price = page.getByRole("combobox", {
        name: "Price for PWA-9",
        exact: true,
      });
      const khr = page.getByRole("option", { name: "KHR", exact: true });
      const sale = page.getByRole("button", {
        name: "Complete cash sale",
        exact: true,
      });
      for (const [width, height] of [
        [1180, 820],
        [820, 1180],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height });
        if (width === 390)
          await page.getByRole("button", { name: /^Current sale \(/ }).tap();
        for (const [trigger, option, control] of [
          [
            price,
            page.getByRole("option", { name: "$4.00", exact: true }),
            "price",
          ],
          [change, khr, "change"],
        ] as const) {
          await trigger.scrollIntoViewIfNeeded();
          const scroll = () =>
            page.evaluate(() => [
              scrollY,
              document.querySelector("main")?.scrollTop,
              document.querySelector(".sale-panel")?.scrollTop,
            ]);
          const before = await scroll();
          await trigger.tap();
          await expectPosPopupInViewport(option);
          await expect(page.getByRole("listbox")).not.toHaveAttribute(
            "popover",
            /.+/,
          );
          await expect(page.getByRole("listbox")).toHaveCSS(
            "position",
            "fixed",
          );
          await page.screenshot({
            path: `.impeccable/review/ui-sdk-till/after/${name.toLowerCase()}-fallback-${control}-${width}x${height}.png`,
            animations: "disabled",
          });
          await page.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
          await expect(trigger).toHaveAttribute("aria-expanded", "false");
          expect(await scroll()).toEqual(before);
        }
      }
      await page.clock.install();
      await price.press("Enter");
      await expect(page.getByRole("listbox")).toBeVisible();
      await sendPosScan(page);
      await expect(sale).toBeVisible();
      await expect(page.locator(".sales-receipt")).toHaveCount(0);
      expect((await saved(page)).cart[0].quantity).toBe(2);

      await expect(price).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(price).toHaveAttribute("aria-expanded", "false");

      const usd = page.getByLabel("USD received", { exact: true });
      await usd.fill("");
      await usd.focus();
      await sendPosScan(page);
      await expect(usd).toHaveValue(barcode);
      expect((await saved(page)).cart[0].quantity).toBe(2);
      expect((await saved(page)).sales).toHaveLength(0);

      const discount = page.getByRole("region", {
        name: "Order discount",
        exact: true,
      });
      await discount
        .getByRole("button", { name: "Add discount", exact: true })
        .tap();
      await discount.getByRole("button", { name: "10%", exact: true }).tap();
      await discount
        .getByRole("button", { name: "Bulk purchase", exact: true })
        .tap();
      await discount
        .getByRole("button", { name: "Apply discount", exact: true })
        .click({ clickCount: 2 });
      await expect(discount).toContainText("10% off · −$0.70");
      await context.setOffline(true);
      await usd.fill("10");
      await sale.click({ clickCount: 2 });
      await expect(page.locator(".sales-receipt")).toBeVisible();
      const complete = (await saved(page)).sales;
      expect(complete).toHaveLength(1);
      expect(complete[0].sale.quote.total).toBe(630);
      // WebKit's simulated offline mode rejects reloads even for a cached shell.
      // The receipt journey uses Chromium for a disconnected cold navigation.
      if (name === "WebKit") await context.setOffline(false);
      await page.reload();
      expect((await saved(page)).sales).toEqual(complete);
    } finally {
      await context.close();
      await browser.close();
    }
  });
}

test("the published predecessor and current build exchange a parked cart and unsent receipt in both directions", async ({
  browser,
}) => {
  test.skip(
    !predecessor,
    "Set POS_PREDECESSOR_DIR to an archived public/pos build",
  );
  version = "previous-build";
  const context = await browser.newContext();
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
    });
    const first = await context.newPage();
    const url = `${origin}/pos/index.html`;
    const requestOrigins: string[] = [];
    context.on("request", (request) =>
      requestOrigins.push(new URL(request.url()).origin),
    );
    await prepare(first);
    await expect(first.locator('meta[name="pos-build"]')).toHaveAttribute(
      "content",
      releaseFor(version).buildId,
    );
    await first.close();
    await context.setOffline(true);
    const page = await context.newPage();
    await page.goto(url);
    const scan = page.getByLabel("Scan barcode or search books");
    await expect(scan).toBeEnabled();
    await scan.pressSequentially("9789999999991", { delay: 2 });
    await scan.press("Enter");
    await page.getByLabel("USD received", { exact: true }).fill("5");
    await page
      .getByRole("button", { name: "Complete cash sale", exact: true })
      .click();
    const receipt = page.getByRole("article", { name: "Printable receipt" });
    await expect(receipt).toBeVisible();
    const markup = await receipt.evaluate((el) => el.outerHTML);
    await page
      .getByRole("button", { name: "Back to till", exact: true })
      .click();
    await scan.pressSequentially("PWA-1", { delay: 2 });
    await scan.press("Enter");
    await page.getByRole("button", { name: "Hold", exact: true }).click();
    const before = await saved(page);
    expect(before.held).toHaveLength(1);
    expect(before.sales).toHaveLength(1);
    expect(before.sales[0].acknowledged).toBe(false);

    for (const next of ["current-build", "previous-build"]) {
      const previousId = releaseFor(version).buildId;
      version = next;
      const build = releaseFor(version);
      expect(build.buildId).not.toBe(previousId);
      await context.setOffline(false);
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())!.update();
      });
      const notice = page.getByRole("region", {
        name: "POS update available",
        exact: true,
      });
      await expect(
        notice.getByRole("button", { name: "Reload POS", exact: true }),
      ).toBeEnabled();
      await context.setOffline(true);
      await notice
        .getByRole("button", { name: "Reload POS", exact: true })
        .click();
      await expect(page.locator('meta[name="pos-build"]')).toHaveAttribute(
        "content",
        build.buildId,
      );
      await expect(scan).toBeEnabled();
      const cached = await page.evaluate(
        async ({ value: id, posCachePrefix }) =>
          (await (await caches.open(posCachePrefix + id)).keys()).map(
            (request) => new URL(request.url).pathname,
          ),
        { value: build.buildId, posCachePrefix },
      );
      expect(cached).toEqual(
        expect.arrayContaining(build.assets.map((a: { url: string }) => a.url)),
      );
      expect(await page.evaluate(() => caches.keys())).toContain(
        posCachePrefix + previousId,
      );
      const restored = await saved(page);
      expect(JSON.stringify(restored.sales)).toBe(JSON.stringify(before.sales));
      expect(restored).toMatchObject({
        sales: before.sales,
        held: before.held,
        device: before.device,
        catalog: before.catalog,
      });
      await page.getByRole("button", { name: "Receipts", exact: true }).click();
      await page.locator(".receipt-row").click();
      await expect(receipt).toBeVisible();
      expect(await receipt.evaluate((el) => el.outerHTML)).toBe(markup);
      await page
        .getByRole("button", { name: "Back to till", exact: true })
        .click();
    }
    expect([...new Set(requestOrigins)]).toEqual([origin]);
  } finally {
    await context.close();
  }
});
