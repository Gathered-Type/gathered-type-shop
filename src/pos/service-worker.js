const BUILD = "__BUILD_ID__";
const cachePrefix = "__POS_NAMESPACE__-pos-";
const mediaCache = cachePrefix + "media";
const CACHE = cachePrefix + BUILD;
const ASSETS = __SHELL_ASSETS__;
const PREVIOUS = "/pos/.previous-release";
const byPath = new Map(ASSETS.map((asset) => [asset.path, asset.url]));
async function activeRelease() {
  const active = self.registration.active;
  if (!active) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      resolve(undefined);
    }, 2000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(
        event.data?.buildId ? cachePrefix + event.data.buildId : undefined,
      );
    };
    active.postMessage({ type: "POS_CHECK_SHELL" }, [channel.port2]);
  });
}
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const existed = await caches.has(CACHE);
      const cache = await caches.open(CACHE);
      try {
        // Immutable URLs plus SRI reject mixed releases, redirects and bad proxy responses.
        await cache.addAll(
          ASSETS.map(
            (asset) =>
              new Request(asset.url, {
                integrity: asset.integrity,
                cache: "default",
                redirect: "error",
              }),
          ),
        );
        // Record the actual predecessor during install, including a rollback to
        // an already cached build. A required marker must commit before ready.
        await cache.put(
          PREVIOUS,
          new Response(JSON.stringify({ previous: await activeRelease() })),
        );
      } catch (error) {
        if (!existed) await caches.delete(CACHE);
        throw error;
      }
    })(),
  );
});
// Wait naturally unless the sole, idle POS explicitly requests activation.
// The page holds an exclusive browser lock until controllerchange and reload.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const marker = await cache.match(PREVIOUS);
      const { previous } = marker ? await marker.json() : {};
      // Unknown legacy revisions are preserved on first adoption. Once known,
      // keep the actual predecessor (not creation order) and newer staged caches.
      if (previous === null || typeof previous === "string") {
        const shells = (await caches.keys()).filter(
          (name) =>
            name.startsWith(cachePrefix) && name !== mediaCache,
        );
        const boundary = Math.max(
          shells.indexOf(CACHE),
          shells.indexOf(previous),
        );
        await Promise.all(
          shells
            .filter(
              (name, index) =>
                index <= boundary && name !== CACHE && name !== previous,
            )
            .map((name) => caches.delete(name)),
        );
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type === "POS_ACTIVATE_UPDATE" && event.ports[0]) {
    event.waitUntil(
      (async () => {
        const windows = (
          await self.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
          })
        ).filter((client) => new URL(client.url).pathname.startsWith("/pos/"));
        if (
          event.data.buildId !== BUILD ||
          windows.length !== 1 ||
          windows[0].id !== event.source?.id
        ) {
          event.ports[0].postMessage({
            accepted: false,
            code: "other-pos-window",
            error:
              "Another POS window is using this version. You can keep working here and update later.",
          });
          return;
        }
        const cache = await caches.open(CACHE);
        if (
          (
            await Promise.all(ASSETS.map((asset) => cache.match(asset.url)))
          ).some((value) => !value) ||
          !(await cache.match(PREVIOUS))
        ) {
          event.ports[0].postMessage({
            accepted: false,
            error:
              "The downloaded update is incomplete. Reconnect and check for updates again.",
          });
          return;
        }
        event.ports[0].postMessage({ accepted: true });
        await self.skipWaiting();
      })(),
    );
    return;
  }
  if (event.data?.type !== "POS_CHECK_SHELL" || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const found = await Promise.all(
        ASSETS.map((asset) => cache.match(asset.url)),
      );
      const total = ASSETS.length + 1;
      const done =
        found.filter(Boolean).length + Number(!!(await cache.match(PREVIOUS)));
      event.ports[0].postMessage({
        buildId: BUILD,
        ready: done === total,
        done,
        total,
      });
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== location.origin ||
    url.pathname.startsWith("/shop-api/") ||
    (url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/api/media/file/"))
  )
    return;
  // The registration script and release metadata must always reach the network.
  if (["/pos/sw.js", "/pos/release.json"].includes(url.pathname)) return;
  if (
    url.pathname.startsWith("/pos/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/api/media/file/") ||
    url.pathname.startsWith("/legacy-media/")
  ) {
    const path = url.pathname === "/pos/" ? "/pos/index.html" : url.pathname;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const own = await cache.match(byPath.get(path) || path, {
          ignoreVary: true,
        });
        if (own) return own;
        if (path.startsWith("/pos/assets/")) {
          // Only explicit immutable URLs can use another verified shell. This
          // also covers an old entry finishing its load across a rollback.
          for (const name of await caches.keys()) {
            if (
              !name.startsWith(cachePrefix) ||
              name === CACHE ||
              name === mediaCache
            )
              continue;
            const previous = await (
              await caches.open(name)
            ).match(path, { ignoreVary: true });
            if (previous) return previous;
          }
        }
        return (
          (await (
            await caches.open(mediaCache)
          ).match(path, { ignoreVary: true })) || fetch(event.request)
        );
      })(),
    );
  }
});
