import { fixtureTime } from "./fixtures";
import { afterEach, expect, it, vi } from "vitest";
const { transaction, limit } = vi.hoisted(() => ({
  transaction: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("../../src/server/db", () => ({ pool: { query: vi.fn() }, transaction }));
vi.mock("../../src/server/rate-limit", () => ({ rateLimit: limit }));
import { GET } from "../../src/app/analytics-api/insights/route";
import {
  authorizeInsightsExport,
  insightsRange,
} from "../../src/server/insights-export";
const key = "test-only-insights-key-32-characters-long";
const url = "http://shop/analytics-api/insights";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it("fails closed when disabled and rejects missing, wrong and query-string keys before any DB access", async () => {
  vi.stubEnv("INSIGHTS_EXPORT_KEY", "");
  expect(() => authorizeInsightsExport(`Bearer ${key}`)).toThrow(/not connected/);
  expect((await GET(new Request(url))).status).toBe(503);
  vi.stubEnv("INSIGHTS_EXPORT_KEY", "too-short-to-enable");
  expect(
    (await GET(new Request(url, { headers: { authorization: "Bearer too-short-to-enable" } }))).status,
  ).toBe(503);
  vi.stubEnv("INSIGHTS_EXPORT_KEY", key);
  for (const header of [null, "Bearer wrong", "", key, `Basic ${key}`, `Bearer ${key}x`]) {
    const response = await GET(
      new Request(`${url}?key=${key}&token=${key}`, {
        headers: header ? { authorization: header } : {},
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain(key);
  }
  expect(transaction).not.toHaveBeenCalled();
  expect(limit).not.toHaveBeenCalled();
});
it("defaults to the last 30 business days and refuses malformed, reversed or oversized ranges", () => {
  // The shop has crossed midnight, so yesterday is the 19th.
  const now = new Date(fixtureTime("2026-11-20", "01:00:00"));
  expect(insightsRange(new URLSearchParams(), now)).toEqual({ from: "2026-10-21", to: "2026-11-19" });
  expect(insightsRange(new URLSearchParams({ from: "2026-11-01", to: "2026-11-05" }), now)).toEqual({ from: "2026-11-01", to: "2026-11-05" });
  for (const bad of [
    { from: "2026-13-01", to: "2026-11-05" },
    { from: "2026-11-05", to: "2026-11-01" },
    { from: "2026-01-01", to: "2026-11-01" },
    { from: "2026-11-01'; DROP TABLE shop.orders;--", to: "2026-11-05" },
    { to: "yesterday" },
  ])
    expect(() => insightsRange(new URLSearchParams(bad as Record<string, string>), now)).toThrow();
});
it("limits authorized calls, never caches answers and never discloses database errors", async () => {
  vi.stubEnv("INSIGHTS_EXPORT_KEY", key);
  const request = (query = "") => new Request(url + query, { headers: { authorization: `Bearer ${key}` } });
  transaction.mockResolvedValue(undefined);
  const ok = await GET(request("?from=2026-11-01&to=2026-11-02"));
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
  expect(limit).toHaveBeenCalledWith("insights-export", 30, 60);
  expect((await ok.json()).days).toHaveLength(2);
  expect((await GET(request("?from=2026-01-01&to=2026-11-01"))).status).toBe(400);
  transaction.mockRejectedValue(Error("postgres://secret"));
  const failed = await GET(request());
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain("secret");
});
it("answers 400, not 503, for dates that do not exist", async () => {
  vi.stubEnv("INSIGHTS_EXPORT_KEY", key);
  for (const query of ["?from=2026-13-01&to=2026-13-02", "?from=2026-02-30&to=2026-03-01", "?to=nonsense"]) {
    const response = await GET(new Request(url + query, { headers: { authorization: `Bearer ${key}` } }));
    expect(response.status).toBe(400);
  }
  expect(transaction).not.toHaveBeenCalled();
});
it("runs at most two exports at once and refuses the rest before taking a connection", async () => {
  vi.stubEnv("INSIGHTS_EXPORT_KEY", key);
  const request = () => new Request(url + "?from=2026-11-01&to=2026-11-02", { headers: { authorization: `Bearer ${key}` } });
  const release: (() => void)[] = [];
  transaction.mockImplementation(() => new Promise<void>((resolve) => release.push(resolve)));
  const first = GET(request());
  const second = GET(request());
  await vi.waitFor(() => expect(transaction).toHaveBeenCalledTimes(2));
  const third = await GET(request());
  expect(third.status).toBe(429);
  expect(third.headers.get("cache-control")).toBe("no-store");
  expect(transaction).toHaveBeenCalledTimes(2);
  release.forEach((done) => done());
  expect((await first).status).toBe(200);
  expect((await second).status).toBe(200);
  // A slot is free again once an export finishes, including after a failure.
  transaction.mockRejectedValueOnce(Error("boom"));
  expect((await GET(request())).status).toBe(503);
  transaction.mockResolvedValue(undefined);
  expect((await GET(request())).status).toBe(200);
});
