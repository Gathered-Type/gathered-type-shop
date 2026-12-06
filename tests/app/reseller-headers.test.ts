import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it } from "vitest";
import nextConfig from "../../next.config.mjs";

const base = "http://127.0.0.1:3210";
const id = "10000000-0000-4000-8000-000000000002";

it("enforces private cache and sandbox headers on reseller files through Next", async () => {
  for (const path of [
    `documents/${id}`,
    `deliveries/${id}/note.pdf`,
    `${id}/statement.pdf`,
    `${id}/holdings.csv`,
    `${id}/account.csv`,
  ]) {
    const { headers } = await unstable_getResponseFromNextConfig({
      url: `${base}/shop-api/resellers/${path}`,
      nextConfig,
    });
    expect(headers.get("Cache-Control")).toBe("private, no-store");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
  }
});

it("keeps the global security and cache policy for adjacent shop and POS routes", async () => {
  for (const [path, cache] of [
    ["/shop-api/resellers/documents", "no-store"],
    [`/shop-api/resellers/documents/${id}/read-sales-sheet`, "no-store"],
    ["/shop-api/other", "no-store"],
    ["/pos/index.html", "no-cache"],
    ["/en", null],
  ] as const) {
    const { headers } = await unstable_getResponseFromNextConfig({
      url: base + path,
      nextConfig,
    });
    expect(headers.get("Cache-Control")).toBe(cache);
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
    );
  }
});
