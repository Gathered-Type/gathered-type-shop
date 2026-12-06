import { createHash } from "node:crypto";
import { basename, extname } from "node:path";

const digest = (bytes) => createHash("sha256").update(bytes).digest();
export const integrity = (bytes) =>
  `sha256-${digest(bytes).toString("base64")}`;

/** One immutable, verified shell. Source templates never become build output. */
export function createPosRelease(
  files,
  workerTemplate,
  applicationHash,
  version,
) {
  const hash = createHash("sha256")
    .update(applicationHash)
    .update(workerTemplate);
  for (const [path, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b)))
    hash.update(path).update(bytes);
  const buildId = version || hash.digest("hex").slice(0, 24);
  const assets = [],
    output = new Map();
  function add(path, bytes) {
    bytes = Buffer.from(bytes);
    const extension = extname(path);
    const stem = basename(path, extension);
    const url = `/pos/assets/${stem}.${digest(bytes).toString("hex")}${extension}`;
    output.set(url, bytes);
    const asset = { path, url, integrity: integrity(bytes) };
    assets.push(asset);
    return asset;
  }
  for (const [path, bytes] of files)
    if (!["/pos/index.html", "/pos/app.js", "/pos/app.css"].includes(path))
      add(path, bytes);
  const js = add(
    "/pos/app.js",
    files.get("/pos/app.js").toString().replaceAll("__POS_BUILD_ID__", buildId),
  );
  let css = files.get("/pos/app.css").toString();
  for (const asset of assets.filter((a) => a.path.startsWith("/fonts/")))
    css = css.replaceAll(asset.path, asset.url);
  const stylesheet = add("/pos/app.css", css);
  const html = files
    .get("/pos/index.html")
    .toString()
    .replaceAll("__POS_BUILD_ID__", buildId)
    .replaceAll("__POS_JS__", js.url)
    .replaceAll("__POS_CSS__", stylesheet.url)
    .replaceAll("__POS_JS_INTEGRITY__", js.integrity)
    .replaceAll("__POS_CSS_INTEGRITY__", stylesheet.integrity);
  add("/pos/index.html", html);
  const worker = workerTemplate
    .replaceAll("__BUILD_ID__", buildId)
    .replace("__SHELL_ASSETS__", JSON.stringify(assets));
  return {
    buildId,
    assets,
    output,
    html,
    worker,
    js: output.get(js.url),
    css: output.get(stylesheet.url),
  };
}
