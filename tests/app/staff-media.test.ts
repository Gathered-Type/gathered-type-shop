import { afterEach, expect, it, vi } from "vitest";
import { uploadMedia } from "../../src/lib/staff-media";
afterEach(() => vi.unstubAllGlobals());
it.each([null, { id: 1, disabled: true }])(
  "opens recovery for Payload's anonymous/disabled upload 403 (%j), without repeating the upload",
  async (user) => {
    const events = new EventTarget(),
      expired = vi.fn();
    events.addEventListener("shop-sign-in-required", expired);
    vi.stubGlobal("window", events);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { errors: [{ message: "Not allowed" }] },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(Response.json({ user }));
    vi.stubGlobal("fetch", fetch);
    await expect(uploadMedia("en", new FormData())).rejects.toMatchObject({
      status: 401,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe("/api/users/me");
    expect(expired).toHaveBeenCalledOnce();
  },
);
it("preserves a real role refusal without asking the reader to sign in again", async () => {
  const events = new EventTarget(),
    expired = vi.fn();
  events.addEventListener("shop-sign-in-required", expired);
  vi.stubGlobal("window", events);
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { errors: [{ message: "Not allowed" }] },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ user: { id: 1, role: "reader" } }),
      ),
  );
  await expect(uploadMedia("en", new FormData())).rejects.toMatchObject({
    status: 403,
    message: "Not allowed",
  });
  expect(expired).not.toHaveBeenCalled();
});
