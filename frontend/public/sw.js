/* GSS Film Lab — Push-Only Service Worker (ZERO fetch caching) */
/* Strictly honors Apple iOS userVisibleOnly: every push event calls showNotification(). */

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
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
  event.notification.close();
  const targetUrl =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ("focus" in client && client.url.startsWith(self.location.origin)) {
            client.postMessage({ type: "FILMLAB_NAVIGATE", url: targetUrl });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
