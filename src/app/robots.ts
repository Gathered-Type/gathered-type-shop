import { shopOrigins } from "@/server/storefront-urls";
import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  return process.env.APP_ENV === "production"
    ? {
        rules: {
          userAgent: "*",
          allow: ["/en", "/km"],
          disallow: [
            "/admin",
            "/staff",
            "/api",
            "/shop-api",
            "/pos",
            "/en/orders",
            "/km/orders",
          ],
        },
        sitemap: `${shopOrigins().km}/sitemap.xml`,
      }
    : { rules: { userAgent: "*", disallow: "/" } };
}
