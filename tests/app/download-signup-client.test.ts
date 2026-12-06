import { afterEach, expect, it, vi } from "vitest";
import { signup } from "../../src/lib/download-signup";
afterEach(() => vi.unstubAllGlobals());
it.each(["<html>gateway</html>", "{}", '{"ok":true}'])(
  "does not confirm an unreadable/incomplete signup acknowledgment: %s",
  async (body) => {
    const fetch = vi.fn().mockResolvedValue(new Response(body));
    vi.stubGlobal("fetch", fetch);
    await expect(signup({ id: "retain-this-id" })).rejects.toThrow(
      /could not be confirmed/,
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0][1].body).id).toBe("retain-this-id");
  },
);
it("returns a confirmed signup without changing newsletter consent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ ok: true, newsletter: false })),
  );
  expect(await signup({ id: "retain-this-id" })).toEqual({
    ok: true,
    newsletter: false,
  });
});
