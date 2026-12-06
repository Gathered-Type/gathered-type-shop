import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { serializeJsonLd } from "../../src/domain/structured-data";

test("authored product data cannot escape the rendered JSON-LD script", async ({
  page,
}) => {
  const data = {
    "@context": "https://schema.org",
    "@type": "Book",
    name: "សៀវភៅ <book>",
    description: "</script><script>globalThis.__auditMarker=1</script>",
    sku: "</ScRiPt><img src=x onerror=globalThis.__auditMarker=2>",
  };
  // This fixture needs no running shop, customer data, credentials or network.
  await page.setContent(
    renderToStaticMarkup(
      createElement("script", {
        type: "application/ld+json",
        dangerouslySetInnerHTML: { __html: serializeJsonLd(data) },
      }),
    ),
  );
  await expect(page.locator("script")).toHaveCount(1);
  await expect(page.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(globalThis, "__auditMarker"))).toBeUndefined();
  expect(
    JSON.parse((await page.locator("script").textContent()) || ""),
  ).toEqual(data);
});
