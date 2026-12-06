import { readFile, writeFile, readdir, mkdir, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createPosRelease } from "./pos-release.mjs";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import sharp from "sharp";
import { prepareSite } from "./prepare-site.mjs";
const brand = prepareSite();
const maskable = brand.pos.maskable || "/brand/pos-maskable-512.png";
const escapeHtml = (value) =>
  value.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
// Keep the existing mark inside the maskable icon's central safe area.
if (!brand.pos.maskable) await sharp({
  create: { width: 512, height: 512, channels: 4, background: "#202622" },
})
  .composite([
    {
      input: await sharp(`public${brand.icon}`)
        .resize(320, 320)
        .toBuffer(),
      gravity: "centre",
    },
  ])
  .png()
  .toFile("public/brand/pos-maskable-512.png");
await build({
  entryPoints: ["src/pos/app.tsx"],
  bundle: true,
  minify: true,
  sourcemap: false,
  outfile: "public/pos/app.js",
  target: ["chrome109", "safari16.4"],
  external: ["/fonts/*"],
  jsx: "automatic",
  plugins: [
    {
      name: "postcss-owns-styles",
      setup(b) {
        b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "css" }));
      },
    },
  ],
  define: {
    "process.env.NODE_ENV": '"production"',
    __POS_BUILD_ID__: '"__POS_BUILD_ID__"',
  },
});

const css = await postcss([tailwindcss()]).process(
  await readFile("src/pos/style.css", "utf8"),
  { from: "src/pos/style.css", to: "public/pos/app.css" },
);
await writeFile("public/pos/app.css", css.css);
// Include application source so a web/API deployment also publishes a POS release.
// Never fingerprint private settings, captures, media uploads or environment values.
const application = createHash("sha256");
async function fingerprint(dir) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) await fingerprint(path);
    else if (entry.isFile())
      application.update(path).update(await readFile(path));
  }
}
await fingerprint("src");
for (const path of [
  "package.json",
  "pnpm-lock.yaml",
  "next.config.mjs",
  "tools/build-pos.mjs",
  "tools/pos-release.mjs",
])
  application.update(path).update(await readFile(path));
const files = new Map();
for (const path of [
  "/pos/app.js",
  "/pos/app.css",
  "/fonts/montserrat.ttf",
  "/fonts/khmer.ttf",
  brand.logo,
  ...(brand.inverseLogo ? [brand.inverseLogo] : []),
  brand.icon,
  brand.pos.icon192,
  brand.pos.icon512,
  maskable,
])
  files.set(path, await readFile(`public${path}`));
const manifestPath = "/pos/manifest.webmanifest";
const manifestValues = {
  __POS_NAME__: brand.pos.name,
  __POS_SHORT_NAME__: brand.pos.shortName,
  __POS_ICON_192__: brand.pos.icon192,
  __POS_ICON_512__: brand.pos.icon512,
  __POS_MASKABLE__: maskable,
};
const manifest = (await readFile("src/pos/manifest.json", "utf8")).replace(
  /"(__POS_[A-Z_0-9]+__)"/g,
  (_, key) => JSON.stringify(manifestValues[key]),
);
JSON.parse(manifest);
files.set(manifestPath, Buffer.from(manifest));
const template = await readFile("src/pos/index.html", "utf8");
const htmlValues = {
  __POS_SHORT_NAME__: brand.pos.shortName,
  __POS_NAME__: brand.pos.name,
  __POS_ICON__: brand.pos.icon192,
};
files.set("/pos/index.html", Buffer.from(template.replace(
  /__POS_(SHORT_NAME|NAME|ICON)__/g,
  (token) => escapeHtml(htmlValues[token]),
)));
const release = createPosRelease(
  files,
  (await readFile("src/pos/service-worker.js", "utf8")).replace("__POS_NAMESPACE__", brand.site.namespace),
  application.digest("hex"),
);
// This directory contains generated shell files only, never uploaded product media.
await rm("public/pos/assets", { recursive: true, force: true });
await mkdir("public/pos/assets", { recursive: true });
for (const [url, bytes] of release.output)
  await writeFile(`public${url}`, bytes);
await Promise.all([
  writeFile(`public${manifestPath}`, files.get(manifestPath)),
  writeFile("public/pos/index.html", release.html),
  writeFile("public/pos/app.js", release.js),
  writeFile("public/pos/app.css", release.css),
  writeFile("public/pos/sw.js", release.worker),
  writeFile(
    "public/pos/release.json",
    JSON.stringify({ buildId: release.buildId, assets: release.assets }),
  ),
]);
