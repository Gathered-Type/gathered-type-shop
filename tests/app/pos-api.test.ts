import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../src/pos/api";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("keeps an unreadable unauthorized sync response actionable and never repeats the batch", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response("<html>login</html>", { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  await expect(
    api("pos/sync", { events: [{ eventId: "retain-this-sale" }] }),
  ).rejects.toMatchObject({
    status: 401,
    message: expect.stringContaining("Open Setup to sign in again"),
  });
  expect(fetch).toHaveBeenCalledOnce();
});
it("keeps an unreadable accepted sync batch unconfirmed", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json")));
  await expect(api("pos/sync", { events: [] })).rejects.toMatchObject({
    status: undefined,
    message: expect.stringContaining("could not be confirmed"),
  });
});
it("retains stock conflict codes for the caller's saved bank intent", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: "Stock changed", code: "stock" },
          { status: 409 },
        ),
      ),
  );
  await expect(
    api("pos/order", { key: "same-bank-intent" }),
  ).rejects.toMatchObject({ status: 409, code: "stock" });
});
it("times out preparation with a useful retry message and no second request", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason));
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const result = expect(api("pos/catalog", undefined, 10)).rejects.toThrow(
    "Preparation request timed out",
  );
  await vi.advanceTimersByTimeAsync(10);
  await result;
  expect(fetch).toHaveBeenCalledOnce();
});
