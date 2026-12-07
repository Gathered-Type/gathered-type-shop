import { beforeEach, afterEach, it, expect, vi } from "vitest";
function storage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) || null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  vi.stubGlobal("location", { pathname: "/en", hostname: "shop.test" });
  vi.stubGlobal("innerWidth", 1200);
  vi.stubGlobal("navigator", {
    doNotTrack: "0",
    sendBeacon: vi.fn(() => true),
  });
  vi.stubGlobal("document", {
    referrer: "https://www.google.com/?private=secret@example.test",
    querySelector: () => null,
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("retries a bounded anonymous batch with the same IDs and never serializes referrer URLs", async () => {
  const c = await import("../../src/lib/analytics-client");
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetch);
  c.trackAnalytics("page_view");
  await c.flushAnalytics();
  const body = fetch.mock.calls[0][1].body;
  expect(body).not.toContain("secret");
  expect(body).not.toContain("google.com");
  expect(JSON.parse(body).events[0].source).toBe("search");
  await c.flushAnalytics();
  expect(fetch.mock.calls[1][1].body).toBe(body);
  expect(
    JSON.parse(sessionStorage.getItem("gathered-type-analytics-queue-v1") || "[]"),
  ).toHaveLength(0);
});
it("sends events queued while an earlier request is still in flight", async () => {
  const client = await import("../../src/lib/analytics-client");
  const first = Promise.withResolvers<Response>();
  const fetch = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);

  client.trackAnalytics("page_view");
  const sending = client.flushAnalytics();
  vi.stubGlobal("location", { pathname: "/en/checkout", hostname: "shop.test" });
  client.trackAnalytics("checkout_start");
  await vi.runOnlyPendingTimersAsync();
  expect(fetch).toHaveBeenCalledTimes(1);

  first.resolve(new Response(null, { status: 200 }));
  await sending;
  await vi.runOnlyPendingTimersAsync();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body).events).toEqual([
    expect.objectContaining({ kind: "checkout_start", page: "checkout" }),
  ]);
});
it("ignores private routes, privacy signals and opt-out without touching cart data", async () => {
  const c = await import("../../src/lib/analytics-client");
  localStorage.setItem("gathered-type-cart-v1", "private durable cart");
  for (const path of [
    "/staff",
    "/pos/index.html",
    "/admin",
    "/en/orders/private-token",
    "/en/analytics-preferences",
  ])
    expect(c.publicAnalyticsPage(path)).toBeNull();
  vi.stubGlobal("location", { pathname: "/en/orders/private-token" });
  c.trackAnalytics("page_view");
  expect(c.analyticsVisitId()).toBeNull();
  vi.stubGlobal("location", { pathname: "/en", hostname: "shop.test" });
  vi.stubGlobal("navigator", { doNotTrack: "1" });
  c.trackAnalytics("page_view");
  expect(c.analyticsVisitId()).toBeNull();
  vi.stubGlobal("navigator", { doNotTrack: "0" });
  c.trackAnalytics("page_view");
  expect(c.analyticsVisitId()).toBeTruthy();
  c.setAnalyticsPreference(false);
  expect(c.analyticsVisitId()).toBeNull();
  expect(localStorage.getItem("gathered-type-cart-v1")).toBe("private durable cart");
});
it("disables tracking immediately even when opt-out preference storage fails", async () => {
  const c = await import("../../src/lib/analytics-client");
  c.trackAnalytics("page_view");
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw Error("storage full");
  });
  expect(() => c.setAnalyticsPreference(false)).toThrow();
  expect(c.analyticsAllowed()).toBe(false);
  vi.resetModules();
  expect(
    (await import("../../src/lib/analytics-client")).analyticsAllowed(),
  ).toBe(false);
});
it("never passes a corrupt analytics identifier into an order request header", async () => {
  const c = await import("../../src/lib/analytics-client");
  sessionStorage.setItem(
    "gathered-type-analytics-visit-v1",
    JSON.stringify({
      id: "bad\nheader",
      lastSeen: Date.now(),
      started: Date.now(),
    }),
  );
  expect(c.analyticsVisitId()).toBeNull();
});
it("notifies loaded analytics tags even when clearing opt-out session data fails", async () => {
  const c = await import("../../src/lib/analytics-client");
  vi.spyOn(sessionStorage, "removeItem").mockImplementation(() => {
    throw Error("storage blocked");
  });
  expect(() => c.setAnalyticsPreference(false)).toThrow("storage blocked");
  expect(c.analyticsAllowed()).toBe(false);
  expect(window.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({ type: "shop-analytics-preference" }),
  );
});
