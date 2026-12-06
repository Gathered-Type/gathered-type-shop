import { prepareSite } from "./tools/prepare-site.mjs";
import { readFile } from "node:fs/promises";
import { withPayload } from "@payloadcms/next/withPayload";
prepareSite();

export default withPayload({
  agentRules: false,
  output: "standalone",
  poweredByHeader: false,
  typescript: {
    ignoreBuildErrors: process.env.SHOP_TSRS_CHECKED === "1",
  },
  experimental: {
    cpus: 2,
    staticGenerationMaxConcurrency: 2,
  },
  serverExternalPackages: ["pg", "pdfkit", "fontkit"],
  outputFileTracingExcludes: {
    "/*": [
      "./.local/**/*",
      "./.private/**/*",
      "./.env",
      "./.env.*",
      "./.impeccable/**/*",
      "./.superdesign/**/*",
      "./.git/**/*",
      "./test-results/**/*",
      "./playwright-report/**/*",
      // Store photo packs and renderer: read at runtime from BOOKMOCK_DIR or
      // the app root, never bundled into the server output.
      "./mockups/**/*",
    ],
  },
  // ABA PayWay may still be set up with the WordPress plugin's pushback
  // address. Its callbacks reach the same handler, which accepts only signed ones.
  async rewrites() {
    return [
      {
        source: "/abapayway/pushback",
        destination: "/shop-api/payway/callback",
      },
    ];
  },
  async redirects() {
    return [
      // The WordPress payment return page; customers land on their language's shop.
      { source: "/thank-you", destination: "/", permanent: false },
      // Staff work in the shop workspace; Payload's own admin screens are not
      // used. Payload's API under /api is unaffected.
      { source: "/admin", destination: "/staff", permanent: false },
      { source: "/admin/:path*", destination: "/staff", permanent: false },
    ];
  },
  async headers() {
    // Cache only files present in this release. A missing hash on an older
    // rolling-deploy instance must not get a year-long immutable 404.
    let immutable = [];
    try {
      const release = JSON.parse(
        await readFile(
          new URL("./public/pos/release.json", import.meta.url),
          "utf8",
        ),
      );
      immutable = [...new Set(release.assets.map((asset) => asset.url))].map(
        (source) => ({
          source,
          headers: [
            {
              key: "Cache-Control",
              value: "public, max-age=31536000, immutable",
            },
          ],
        }),
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Other sites cannot frame the shop to trick clicks; the shop still
          // frames ABA PayWay and Cloudflare Turnstile.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
          },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          // Browsers ignore this over plain HTTP, so the local beta is unaffected.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
      {
        source: "/pos/:path*",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/pos/" },
        ],
      },
      ...immutable,
      {
        source: "/shop-api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      // Next applies the last matching configured header, including on route
      // responses. Private reseller artifacts need their own stricter policy.
      ...[
        "/shop-api/resellers/documents/:id([0-9a-fA-F-]{36})",
        "/shop-api/resellers/deliveries/:id([0-9a-fA-F-]{36})/note.pdf",
        "/shop-api/resellers/:id([0-9a-fA-F-]{36})/statement.pdf",
        "/shop-api/resellers/:id([0-9a-fA-F-]{36})/holdings.csv",
        "/shop-api/resellers/:id([0-9a-fA-F-]{36})/account.csv",
      ].map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; frame-ancestors 'none'; sandbox",
          },
        ],
      })),
    ];
  },
});
