import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { createPosRelease, integrity } from "../tools/pos-release.mjs";
const bytes = () =>
  new Map([
    [
      "/pos/index.html",
      Buffer.from(
        '<link href="__POS_CSS__" integrity="__POS_CSS_INTEGRITY__"><script src="__POS_JS__" integrity="__POS_JS_INTEGRITY__"></script>',
      ),
    ],
    ["/pos/app.js", Buffer.from('console.log("__POS_BUILD_ID__")')],
    ["/pos/app.css", Buffer.from('body{src:url("/fonts/khmer.ttf")}')],
    ["/fonts/khmer.ttf", Buffer.from("fixture font")],
    [
      "/pos/manifest.webmanifest",
      Buffer.from('{"start_url":"/pos/index.html"}'),
    ],
  ]);
const worker = 'const BUILD="__BUILD_ID__";const ASSETS=__SHELL_ASSETS__;';
test("deterministic shell files have content addresses and verifiable SRI, without mutable script/style URLs", () => {
  const release = createPosRelease(bytes(), worker, "server-v1");
  assert.deepEqual(release, createPosRelease(bytes(), worker, "server-v1"));
  assert.ok(!release.html.includes("__POS_"));
  assert.ok(!release.worker.includes("__SHELL_"));
  assert.ok(!release.html.includes('src="/pos/app.js"'));
  assert.ok(release.js.toString().includes(release.buildId));
  for (const asset of release.assets) {
    const body = release.output.get(asset.url);
    assert.equal(asset.integrity, integrity(body));
    assert.ok(
      asset.url.includes(createHash("sha256").update(body).digest("hex")),
    );
  }
  const font = release.assets.find((a) => a.path === "/fonts/khmer.ttf");
  assert.ok(release.css.toString().includes(font.url));
});
test("a web/API code change publishes a new POS worker while identical font bytes keep their immutable URL", () => {
  const before = createPosRelease(bytes(), worker, "server-v1");
  const after = createPosRelease(bytes(), worker, "server-v2");
  assert.notEqual(before.buildId, after.buildId);
  assert.notEqual(before.worker, after.worker);
  assert.notEqual(before.html, after.html);
  assert.equal(
    before.assets.find((a) => a.path === "/fonts/khmer.ttf").url,
    after.assets.find((a) => a.path === "/fonts/khmer.ttf").url,
  );
  const changed = bytes();
  changed.set("/fonts/khmer.ttf", Buffer.from("new font"));
  const next = createPosRelease(changed, worker, "server-v2");
  assert.notEqual(next.buildId, after.buildId);
  assert.notEqual(
    next.assets.find((a) => a.path === "/pos/app.css").url,
    after.assets.find((a) => a.path === "/pos/app.css").url,
  );
});
