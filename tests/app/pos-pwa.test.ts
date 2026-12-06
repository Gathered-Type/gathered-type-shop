import { afterEach, expect, it, vi } from "vitest";
import { cacheCovers } from "../../src/pos/pwa";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function environment(existing: string[] = []) {
  const entries = new Set(existing);
  const put = vi.fn(async (url: string) => {
    entries.add(url);
  });
  vi.stubGlobal("location", { origin: "https://shop.test" });
  vi.stubGlobal("caches", {
    open: async () => ({ match: async (url: string) => entries.has(url), put }),
  });
  return { entries, put };
}
it("deduplicates covers, reuses stored media and bounds downloads without caching private/API routes", async () => {
  const { put } = environment(["/legacy-media/saved.png"]);
  let active = 0,
    maximum = 0;
  const fetcher = vi.fn(async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return new Response("image");
  });
  vi.stubGlobal("fetch", fetcher);
  const urls = Array.from({ length: 9 }, (_, n) => `/legacy-media/${n}.png`);
  const progress = vi.fn();
  await cacheCovers(
    [
      ...urls,
      ...urls,
      "/legacy-media/saved.png",
      "/api/media/file/new.png",
      "/api/users/me",
      "/shop-api/staff",
      "https://elsewhere.test/legacy-media/a.png",
    ],
    new AbortController().signal,
    progress,
  );
  expect(maximum).toBe(4);
  expect(fetcher).toHaveBeenCalledTimes(10);
  expect(put).toHaveBeenCalledTimes(10);
  expect(progress).toHaveBeenLastCalledWith({
    done: 11,
    total: 11,
    unavailable: 0,
  });
  fetcher.mockClear();
  await cacheCovers(urls, new AbortController().signal, progress);
  expect(fetcher).not.toHaveBeenCalled();
});
it("reports failed covers, times out a hung transfer and stops on quota pressure", async () => {
  environment();
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url, { signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          ),
        ),
    ),
  );
  const progress = vi.fn();
  const pending = cacheCovers(
    ["/legacy-media/slow.png"],
    new AbortController().signal,
    progress,
  );
  await vi.advanceTimersByTimeAsync(6001);
  await pending;
  expect(progress).toHaveBeenLastCalledWith({
    done: 1,
    total: 1,
    unavailable: 1,
  });
  const { put } = environment();
  put.mockRejectedValue(new DOMException("Full", "QuotaExceededError"));
  const fetcher = vi.fn(async () => new Response("image"));
  vi.stubGlobal("fetch", fetcher);
  await cacheCovers(
    Array.from({ length: 30 }, (_, n) => `/legacy-media/${n}.png`),
    new AbortController().signal,
    progress,
  );
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(4);
  expect(progress).toHaveBeenLastCalledWith({
    done: 30,
    total: 30,
    unavailable: 30,
  });
});
it("cancels cover work when leaving or going offline", async () => {
  environment();
  const controller = new AbortController();
  const progress = vi.fn();
  const fetcher = vi.fn(async () => {
    controller.abort();
    throw new DOMException("Aborted", "AbortError");
  });
  vi.stubGlobal("fetch", fetcher);
  await cacheCovers(
    Array.from({ length: 10 }, (_, n) => `/legacy-media/${n}.png`),
    controller.signal,
    progress,
  );
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(4);
  expect(progress).not.toHaveBeenLastCalledWith(
    expect.objectContaining({ done: 10 }),
  );
});

it("does not infer offline readiness from another version's complete cache when the active shell is incomplete", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { isSecureContext: true });
  const otherCache = vi.fn(async () => ["gathered-type-pos-waiting-version"]);
  vi.stubGlobal("caches", { keys: otherCache });
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = {
        onmessage: null as null | ((event: { data: unknown }) => void),
        close() {},
      };
      port2 = { reply: (data: unknown) => this.port1.onmessage?.({ data }) };
    },
  );
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: async () => ({
        active: {
          state: "activated",
          postMessage: (_message: unknown, ports: any[]) =>
            ports[0].reply({ ready: false, done: 11, total: 12 }),
        },
      }),
    },
  });
  const { ensureOfflineShell } = await import("../../src/pos/pwa");
  const report = vi.fn();
  const checked = expect(ensureOfflineShell(report)).rejects.toThrow(
    "installation timed out",
  );
  await vi.advanceTimersByTimeAsync(46000);
  await checked;
  expect(report).toHaveBeenLastCalledWith(11, 12);
  expect(otherCache).not.toHaveBeenCalled();
});
