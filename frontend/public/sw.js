/* GSS Film Lab — Push + Tiered Safe Offline Service Worker (ADR-033 / ADR-049) */
/* Strictly honors Apple iOS userVisibleOnly: every push event calls showNotification(). */
/* Zero stale reads: bypasses non-GET, dynamic APIs, and any response with Cache-Control: no-store. */

const NAV_CACHE_NAME = "filmlab-nav-v1";
const NAV_CACHE_KEY = "/__pending_nav__";

const STATIC_CACHE = "filmlab-static-v1";
const MEDIA_CACHE = "filmlab-media-v1";
const PRINT_CACHE = "filmlab-print-v1";

const MAX_MEDIA_ENTRIES = 1500;
const MAX_PRINT_ENTRIES = 8;

const STATIC_PREFIXES = ["/assets/", "/canisters/", "/fonts/", "/icons/", "/engine/"];
const STATIC_EXACT = new Set(["/manifest.webmanifest", "/icon-canister.svg"]);
const DYNAMIC_API_PREFIXES = [
  "/api/v1/auth/",
  "/api/v1/modal/",
  "/api/v1/jobs/",
  "/api/v1/push/",
  "/api/v1/system/",
  "/api/v1/sync/",
];

const MEDIA_PATH_RE =
  /^\/api\/v1\/frames\/[^/]+\/(?:latent|contact|contact-baseline|test-strip\/[^/]+|ev-bracket\/[^/]+)$/;
const PRINT_PATH_RE = /^\/api\/v1\/frames\/[^/]+\/print$/;
const VAULT_THUMB_PATH = "/api/v1/vault/thumb";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  const keep = new Set([NAV_CACHE_NAME, STATIC_CACHE, MEDIA_CACHE, PRINT_CACHE]);
  event.waitUntil(
    (async () => {
      try {
        const names = await caches.keys();
        await Promise.all(
          names.map((name) => {
            if (
              (name.startsWith("filmlab-static-") ||
                name.startsWith("filmlab-media-") ||
                name.startsWith("filmlab-print-")) &&
              !keep.has(name)
            ) {
              return caches.delete(name);
            }
            return Promise.resolve(false);
          })
        );
      } catch {
        // Never fail activation if Cache Storage is restricted.
      }
      await self.clients.claim();
    })()
  );
});

function isCacheableResponse(res) {
  if (!res || !res.ok || res.type === "opaque") return false;
  const cc = (res.headers.get("Cache-Control") || "").toLowerCase();
  return !cc.includes("no-store");
}

function classifyRequest(request, url) {
  if (request.method !== "GET" || url.origin !== self.location.origin) {
    return "bypass";
  }
  const path = url.pathname;
  if (DYNAMIC_API_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return "bypass";
  }
  if (request.mode === "navigate" && !path.startsWith("/api/")) {
    return "navigate";
  }
  if (path === "/engine/engine-manifest.json") {
    return "manifest";
  }
  if (STATIC_EXACT.has(path) || STATIC_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return "static";
  }
  if (path === VAULT_THUMB_PATH && url.searchParams.has("v")) {
    return "media";
  }
  if (MEDIA_PATH_RE.test(path)) {
    if (
      url.searchParams.has("v") ||
      path.includes("/test-strip/") ||
      path.includes("/ev-bracket/")
    ) {
      return "media";
    }
    return "bypass";
  }
  if (PRINT_PATH_RE.test(path) && url.searchParams.has("v")) {
    return "print";
  }
  return "bypass";
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const toDelete = keys.slice(0, keys.length - maxEntries);
    await Promise.all(toDelete.map((req) => cache.delete(req)));
  } catch {
    // Best-effort LRU eviction.
  }
}

async function handleCacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const res = await fetch(request);
  if (isCacheableResponse(res)) {
    const clone = res.clone();
    await cache.put(request, clone).catch(() => {});
    if (maxEntries) {
      void trimCache(cacheName, maxEntries);
    }
  }
  return res;
}

async function fetchWithTimeout(request, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { ...(options || {}), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function handleNetworkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetchWithTimeout(request, { cache: "no-cache" }, 3000);
    if (isCacheableResponse(res)) {
      await cache.put(request, res.clone()).catch(() => {});
    }
    if (res.status >= 500) {
      const cached = await cache.match(request);
      if (cached) return cached;
    }
    return res;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response("Offline — manifest not cached.", { status: 503 });
  }
}

async function handleNavigate(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const res = await fetchWithTimeout(request, undefined, 2500);
    if (res.ok && isCacheableResponse(res)) {
      await Promise.all([
        cache.put("/index.html", res.clone()).catch(() => {}),
        cache.put("/", res.clone()).catch(() => {}),
      ]);
      return res;
    }
    if (res.status >= 500) {
      const fallback = (await cache.match("/index.html")) || (await cache.match("/"));
      if (fallback) return fallback;
    }
    return res;
  } catch {
    const fallback = (await cache.match("/index.html")) || (await cache.match("/"));
    if (fallback) return fallback;
    return new Response("Offline — Film Lab shell not cached yet.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }
  const kind = classifyRequest(event.request, url);
  if (kind === "bypass") return;

  if (kind === "navigate") {
    event.respondWith(handleNavigate(event.request));
    return;
  }
  if (kind === "manifest") {
    event.respondWith(handleNetworkFirst(event.request, STATIC_CACHE));
    return;
  }
  if (kind === "static") {
    event.respondWith(handleCacheFirst(event.request, STATIC_CACHE, 0));
    return;
  }
  if (kind === "media") {
    event.respondWith(handleCacheFirst(event.request, MEDIA_CACHE, MAX_MEDIA_ENTRIES));
    return;
  }
  if (kind === "print") {
    event.respondWith(handleCacheFirst(event.request, PRINT_CACHE, MAX_PRINT_ENTRIES));
  }
});

async function estimateCacheBucket(cacheName) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    let bytes = 0;
    for (const req of keys) {
      const res = await cache.match(req);
      if (!res) continue;
      const cl = Number(res.headers.get("Content-Length") || "0");
      if (Number.isFinite(cl) && cl > 0) {
        bytes += cl;
      }
    }
    return { count: keys.length, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

async function precacheUrls(urls, bucket) {
  const cacheName = bucket === "static" ? STATIC_CACHE : MEDIA_CACHE;
  const cache = await caches.open(cacheName);
  const unique = Array.from(
    new Set(
      (Array.isArray(urls) ? urls : []).filter(
        (u) => typeof u === "string" && u.length > 0 && !u.startsWith("data:") && !u.startsWith("blob:")
      )
    )
  );
  let cached = 0;
  let skipped = 0;
  let failed = 0;
  let idx = 0;

  async function worker() {
    while (idx < unique.length) {
      const rawUrl = unique[idx++];
      try {
        const resolved = new URL(rawUrl, self.location.origin);
        if (resolved.origin !== self.location.origin) {
          skipped += 1;
          continue;
        }
        const existing = await cache.match(resolved.href);
        if (existing) {
          skipped += 1;
          continue;
        }
        const res = await fetch(resolved.href, { credentials: "include" });
        if (isCacheableResponse(res)) {
          await cache.put(resolved.href, res);
          cached += 1;
        } else {
          skipped += 1;
        }
      } catch {
        failed += 1;
      }
    }
  }

  await Promise.all([worker(), worker(), worker(), worker()]);
  if (bucket !== "static") {
    await trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES);
  }
  return { ok: true, cached, skipped, failed, total: unique.length };
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  const reply = (msg) => {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(msg);
    }
  };

  if (data.type === "GET_CACHE_STATS") {
    event.waitUntil(
      (async () => {
        const [st, md, pr] = await Promise.all([
          estimateCacheBucket(STATIC_CACHE),
          estimateCacheBucket(MEDIA_CACHE),
          estimateCacheBucket(PRINT_CACHE),
        ]);
        reply({
          staticCount: st.count,
          staticBytes: st.bytes,
          mediaCount: md.count,
          mediaBytes: md.bytes,
          printCount: pr.count,
          printBytes: pr.bytes,
          estimatedBytes: st.bytes + md.bytes + pr.bytes,
        });
      })()
    );
    return;
  }

  if (data.type === "PRECACHE_URLS") {
    event.waitUntil(
      precacheUrls(data.urls || [], data.bucket === "static" ? "static" : "media").then(reply)
    );
    return;
  }

  if (data.type === "EVICT_URLS") {
    event.waitUntil(
      (async () => {
        const urls = Array.isArray(data.urls) ? data.urls : [];
        const [media, print] = await Promise.all([
          caches.open(MEDIA_CACHE),
          caches.open(PRINT_CACHE),
        ]);
        let removed = 0;
        for (const rawUrl of urls) {
          if (typeof rawUrl !== "string" || !rawUrl) continue;
          try {
            const href = new URL(rawUrl, self.location.origin).href;
            if (await media.delete(href)) removed += 1;
            if (await print.delete(href)) removed += 1;
          } catch {
            // Skip invalid URLs.
          }
        }
        reply({ ok: true, removed });
      })()
    );
    return;
  }

  if (data.type === "CLEAR_MEDIA_CACHE") {
    event.waitUntil(
      Promise.all([caches.delete(MEDIA_CACHE), caches.delete(PRINT_CACHE)]).then(() => {
        reply({ ok: true });
      })
    );
  }
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "Darkroom Update",
    body: "New update ready",
    tag: "filmlab-generic",
    url: "/",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === "string" ? parsed.body : payload.body,
          tag: typeof parsed.tag === "string" && parsed.tag ? parsed.tag : payload.tag,
          url: typeof parsed.url === "string" && parsed.url ? parsed.url : "/",
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // Keep default fallback copy to satisfy userVisibleOnly.
      }
    }
  }

  const options = {
    body: payload.body,
    tag: payload.tag,
    icon: "/icons/canister-192.png?v=2",
    badge: "/icons/canister-192.png?v=2",
    data: { url: payload.url },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  if (typeof event.preventDefault === "function") {
    event.preventDefault();
  }
  event.notification.close();
  const targetUrl =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  const absoluteUrl = new URL(targetUrl, self.location.origin).href;
  const navId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  event.waitUntil(
    (async () => {
      // Persist intent BEFORE focus/postMessage so iOS WebKit wakeup never loses the target URL.
      try {
        const cache = await caches.open(NAV_CACHE_NAME);
        await cache.put(
          NAV_CACHE_KEY,
          new Response(JSON.stringify({ id: navId, url: targetUrl, ts: Date.now() }), {
            headers: { "Content-Type": "application/json" },
          })
        );
      } catch {
        // Never block window focus/open if Cache Storage is unavailable.
      }

      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const sameOrigin = windowClients.filter((client) =>
        client.url.startsWith(self.location.origin)
      );
      sameOrigin.sort((a, b) => {
        const score = (c) =>
          (c.focused ? 2 : 0) + (c.visibilityState === "visible" ? 1 : 0);
        return score(b) - score(a);
      });

      const targetClient = sameOrigin[0];
      if (targetClient) {
        if ("focus" in targetClient) {
          await targetClient.focus().catch(() => {});
        }
        targetClient.postMessage({ type: "FILMLAB_NAVIGATE", id: navId, url: targetUrl });
        return;
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(absoluteUrl);
      }
    })()
  );
});
