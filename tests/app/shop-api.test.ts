import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../src/lib/shop-api";
afterEach(() => vi.unstubAllGlobals());
it("keeps a failed write unconfirmed and never automatically repeats it", async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", fetch);
  await expect(api("operations", { key: "keep-this-key" })).rejects.toThrow(
    "retry the same action",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("handles proxy error pages without exposing HTML or losing status", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("<html>gateway failed</html>", { status: 502 }),
      ),
  );
  await expect(api("staff")).rejects.toMatchObject({
    status: 502,
    message: expect.stringContaining("Check your connection"),
  });
});
it("keeps an unreadable successful write unconfirmed", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json")));
  await expect(api("operations", {})).rejects.toMatchObject({
    status: undefined,
    message: expect.stringContaining("could not be confirmed"),
  });
});
it("preserves actionable domain errors and validation status", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: "Stock changed. Review the latest count.", code: "stale" },
          { status: 409 },
        ),
      ),
  );
  await expect(api("operations", {})).rejects.toMatchObject({
    status: 409,
    code: "stale",
    message: "Stock changed. Review the latest count.",
  });
});
it("asks an open workspace to sign in again even when a 401 body is unreadable", async () => {
  const events = new EventTarget();
  const expired = vi.fn();
  events.addEventListener("shop-sign-in-required", expired);
  vi.stubGlobal("window", events);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("", { status: 401 })),
  );
  await expect(api("staff")).rejects.toMatchObject({ status: 401 });
  expect(expired).toHaveBeenCalledOnce();
});
it("forwards cancellation and does not report an aborted request as a connection failure", async () => {
  const controller = new AbortController();
  const aborted = new DOMException("Canceled", "AbortError");
  const fetch = vi.fn().mockImplementation(() => {
    controller.abort(aborted);
    throw aborted;
  });
  vi.stubGlobal("fetch", fetch);
  await expect(
    api("email-delivery", undefined, { signal: controller.signal }),
  ).rejects.toBe(aborted);
  expect(fetch).toHaveBeenCalledWith("/shop-api/email-delivery", {
    cache: "no-store",
    signal: controller.signal,
  });
});
it("ignores a stale unauthorized response after the settings section was closed", async () => {
  const events = new EventTarget();
  const expired = vi.fn();
  events.addEventListener("shop-sign-in-required", expired);
  vi.stubGlobal("window", events);
  const controller = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      status: 401,
      ok: false,
      json: async () => {
        controller.abort();
        return { error: "Sign in" };
      },
    }),
  );
  await expect(
    api("email-delivery", undefined, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(expired).not.toHaveBeenCalled();
});
it("keeps upload authorization failures actionable without changing the multipart body", async () => {
  const { requestJson } = await import("../../src/lib/shop-api");
  const events = new EventTarget(),
    expired = vi.fn();
  events.addEventListener("shop-sign-in-required", expired);
  vi.stubGlobal("window", events);
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response("not json", { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  const body = new FormData();
  body.set("file", "synthetic-upload");
  await expect(
    requestJson("/api/media", { method: "POST", body }),
  ).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledWith("/api/media", {
    cache: "no-store",
    method: "POST",
    body,
  });
  expect(expired).toHaveBeenCalledOnce();
});
it("preserves Payload validation errors on uploads", async () => {
  const { requestJson } = await import("../../src/lib/shop-api");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { errors: [{ message: "Choose a supported file." }] },
          { status: 400 },
        ),
      ),
  );
  await expect(
    requestJson("/api/media", { method: "POST" }),
  ).rejects.toMatchObject({ status: 400, message: "Choose a supported file." });
});
it("does not download an unauthorized export and preserves a successful CSV", async () => {
  const { requestBlob } = await import("../../src/lib/shop-api");
  const events = new EventTarget(),
    expired = vi.fn();
  events.addEventListener("shop-sign-in-required", expired);
  vi.stubGlobal("window", events);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("", { status: 401 })),
  );
  await expect(requestBlob("/shop-api/sales-export")).rejects.toMatchObject({
    status: 401,
  });
  expect(expired).toHaveBeenCalledOnce();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("sku,count\nBETA,1", {
          headers: { "Content-Type": "text/csv" },
        }),
      ),
  );
  expect(await (await requestBlob("/shop-api/sales-export")).text()).toBe(
    "sku,count\nBETA,1",
  );
});
it("retains private order headers without treating the read as a write", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "order" }));
  vi.stubGlobal("fetch", fetch);
  await api("orders/order", undefined, {
    headers: { "x-order-token": "synthetic-token" },
  });
  const options = fetch.mock.calls[0][1];
  expect(options.headers.get("x-order-token")).toBe("synthetic-token");
  expect(options.method).toBeUndefined();
});
