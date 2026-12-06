import { test, expect } from "@playwright/test";

test("deployed POS assets are versioned and only existing release files receive immutable caching", async ({
  request,
  baseURL,
}) => {
  expect(["localhost", "127.0.0.1"]).toContain(new URL(baseURL!).hostname);
  const metadata = await request.get("/pos/release.json");
  expect(metadata.ok()).toBe(true);
  expect(metadata.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  const release = await metadata.json();
  expect(release.buildId).toMatch(/^[a-f0-9]{24}$/);
  const shell = await request.get("/pos/index.html");
  expect(shell.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  const html = await shell.text();
  expect(html).toContain(release.buildId);
  for (const asset of release.assets) {
    expect(asset.url).toMatch(/^\/pos\/assets\/[^/]+\.[a-f0-9]{64}\.[a-z]+$/);
    const response = await request.head(asset.url);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("immutable");
    if (["/pos/app.js", "/pos/app.css"].includes(asset.path)) {
      expect(html).toContain(asset.url);
      expect(html).toContain(asset.integrity);
    }
  }
  const worker = await request.get("/pos/sw.js");
  expect(worker.ok()).toBe(true);
  expect(worker.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  expect(await worker.text()).toContain(release.buildId);
  const missing = await request.head(
    `/pos/assets/missing.${"0".repeat(64)}.js`,
  );
  expect(missing.status()).toBe(404);
  expect(missing.headers()["cache-control"]).not.toContain("immutable");
});
