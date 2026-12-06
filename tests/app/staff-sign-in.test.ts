import { afterEach, expect, it, vi } from "vitest";
import { signIn } from "../../src/components/staff-sign-in";
afterEach(() => vi.unstubAllGlobals());
it.each(["<html>proxy failure</html>", "{}", '{"user":null}'])(
  "gives a useful retry message for an unreadable accepted login: %s",
  async (body) => {
    const fetch = vi.fn().mockResolvedValue(new Response(body));
    vi.stubGlobal("fetch", fetch);
    await expect(
      signIn("staff@example.test", "test-password", undefined),
    ).rejects.toThrow("Sign-in could not be confirmed");
    expect(fetch).toHaveBeenCalledOnce();
  },
);
