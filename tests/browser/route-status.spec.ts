import brand from "../../src/server/installation.json" with { type: "json" };
import { expect, test } from "@playwright/test";

test("an empty shop serves both language routes and distinguishes missing documents", async ({
  request,
}) => {
  const defaultStorefront = "/" + brand.site.defaultLocale;
  const cases = [
    ["/", 307, defaultStorefront],
    ["/en", 200],
    ["/km", 200],
    ["/en/category/children", 200],
    ["/en/product/missing-loading-probe", 404],
    ["/km/pages/missing-loading-probe", 404],
    ["/en/missing/loading-probe", 404],
    ["/shop", 308, defaultStorefront],
    ["/thank-you", 307, "/"],
    ["/en/orders/00000000-0000-4000-8000-000000000001", 200],
  ] as const;

  for (const [path, status, location] of cases) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(status);
    expect(response.headers().location, path).toBe(location);
    await response.dispose();
  }
});
