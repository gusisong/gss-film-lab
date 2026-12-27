/* GSS Film Lab — Push-Only Service Worker (ADR-033 / ADR-051) */
/* Zero fetch interception & zero persistent media caching: Safari's native HTTP */
/* cache handles immutable assets and ?v=N images reliably without WebKit corruption. */
/* Strictly honors Apple iOS userVisibleOnly: every push event calls showNotification(). */

const NAV_CACHE_NAME = "filmlab-nav-v1";
const NAV_CACHE_KEY = "/__pending_nav__";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const names = await caches.keys();
        await Promise.all(
          names.map((name) => {
            if (
              name.startsWith("filmlab-static-") ||
              name.startsWith("filmlab-media-") ||
              name.startsWith("filmlab-print-")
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
