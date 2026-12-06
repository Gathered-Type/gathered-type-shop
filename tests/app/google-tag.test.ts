const sampleId = "G-EXAMPLETEST";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
const mocks = vi.hoisted(() => ({ settings: vi.fn(), ignored: vi.fn() }));
vi.mock("../../src/server/analytics", () => ({
  analyticsSettings: mocks.settings,
  ignoredAnalytics: mocks.ignored,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_ENV", "local");
  mocks.settings.mockReset().mockResolvedValue({ enabled: true });
  mocks.ignored.mockReset().mockResolvedValue(false);
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  vi.stubGlobal("navigator", { doNotTrack: "0", globalPrivacyControl: false });
  const storage = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) || null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    };
  };
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("initializes the supplied property once and lets Google handle pageviews without duplicate manual events", async () => {
  const { updateGoogleTag, googleTagUrl } =
    await import("../../src/lib/google-tag");
  expect(googleTagUrl(sampleId)).toBe(
    "https://www.googletagmanager.com/gtag/js?id=G-EXAMPLETEST",
  );
  for (const path of [
    "/en",
    "/km",
    "/en/product/a-book",
    "/en/category/art",
    "/en/cart",
    "/km/checkout",
    "/en/pages/about",
  ])
    expect(updateGoogleTag(sampleId, true, path)).toBe(true);
  const target = window as unknown as Record<string, any>;
  const commands = target.dataLayer.map((args: IArguments) => Array.from(args));
  expect(commands).toHaveLength(2);
  expect(commands[0][0]).toBe("js");
  expect(commands[1]).toEqual([
    "config",
    sampleId,
    { allow_google_signals: false, allow_ad_personalization_signals: false },
  ]);
  expect(target[`ga-disable-${sampleId}`]).toBe(false);
});

it("never initializes on staff, POS, admin, APIs, preferences, unknown or private order routes", async () => {
  const { updateGoogleTag } = await import("../../src/lib/google-tag");
  for (const path of [
    "/staff",
    "/staff/analytics",
    "/pos",
    "/pos/index.html",
    "/admin",
    "/api/users",
    "/shop-api/orders",
    "/en/orders",
    "/km/orders/private-id",
    "/en/analytics-preferences",
    "/en/unknown",
  ])
    expect(updateGoogleTag(sampleId, true, path)).toBe(false);
  expect(
    (window as unknown as Record<string, unknown>).dataLayer,
  ).toBeUndefined();
});

it("disables an already-loaded tag on private navigation, pause or opt-out and can resume safely", async () => {
  const { updateGoogleTag } =
    await import("../../src/lib/google-tag");
  const { setAnalyticsPreference } =
    await import("../../src/lib/analytics-client");
  updateGoogleTag(sampleId, true, "/en");
  const target = window as unknown as Record<string, any>;
  for (const path of ["/staff", "/en/orders/private-id", "/pos/index.html"]) {
    expect(updateGoogleTag(sampleId, true, path)).toBe(false);
    expect(target[`ga-disable-${sampleId}`]).toBe(true);
    expect(updateGoogleTag(sampleId, true, "/en")).toBe(true);
  }
  expect(updateGoogleTag(sampleId, false, "/en")).toBe(false);
  setAnalyticsPreference(false);
  expect(updateGoogleTag(sampleId, true, "/en")).toBe(false);
  setAnalyticsPreference(true);
  expect(updateGoogleTag(sampleId, true, "/km")).toBe(true);
  expect(target.dataLayer).toHaveLength(2);
});

it("honors DNT, GPC and failed preference storage before loading a Google script", async () => {
  const { updateGoogleTag } = await import("../../src/lib/google-tag");
  for (const navigator of [
    { doNotTrack: "1" },
    { globalPrivacyControl: true },
  ]) {
    vi.stubGlobal("navigator", navigator);
    expect(updateGoogleTag(sampleId, true, "/en")).toBe(false);
  }
  vi.stubGlobal("navigator", { doNotTrack: "0" });
  vi.spyOn(localStorage, "getItem").mockImplementation(() => {
    throw Error("blocked");
  });
  expect(updateGoogleTag(sampleId, true, "/en")).toBe(false);
  expect(
    (window as unknown as Record<string, unknown>).dataLayer,
  ).toBeUndefined();
});

it("keeps beta/previews off and requires production collection eligibility", async () => {
  const { GoogleTag } = await import("../../src/components/google-tag");
  for (const env of ["local", "beta", "preview", ""]) {
    vi.stubEnv("APP_ENV", env);
    expect(await GoogleTag()).toBeNull();
  }
  expect(mocks.settings).not.toHaveBeenCalled();
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("GOOGLE_TAG_ID", "");
  expect(await GoogleTag()).toBeNull();
  vi.stubEnv("GOOGLE_TAG_ID", sampleId);
  expect(await GoogleTag()).not.toBeNull();
  mocks.settings.mockResolvedValue({ enabled: false });
  expect(await GoogleTag()).toBeNull();
  mocks.settings.mockResolvedValue({ enabled: true });
  mocks.ignored.mockResolvedValue(true);
  expect(await GoogleTag()).toBeNull();
  mocks.settings.mockRejectedValue(Error("unavailable"));
  expect(await GoogleTag()).toBeNull();
});
