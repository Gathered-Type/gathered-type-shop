import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { serializeJsonLd } from "../../src/domain/structured-data";

it.each(["name", "description", "sku"])(
  "keeps authored %s inside JSON-LD without changing the data",
  (field) => {
    const data = {
      "@type": "Book",
      name: "សៀវភៅ <book> & another title",
      [field]: "</ScRiPt><script>globalThis.__auditMarker=1</script>",
    };
    const serialized = serializeJsonLd(data);
    const html = renderToStaticMarkup(
      createElement("script", {
        type: "application/ld+json",
        dangerouslySetInnerHTML: { __html: serialized },
      }),
    );
    expect(JSON.parse(serialized)).toEqual(data);
    expect(serialized).not.toContain("<");
    expect(html.match(/<script\b/gi)).toHaveLength(1);
    expect(html.match(/<\/script\s*>/gi)).toHaveLength(1);
  },
);
