// FlyPush service worker — handles push events and notification clicks
// Copy this file to your web app's root directory (must be served from /)

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "New notification", body: event.data.text(), id: "" };
  }

  const { title = "Notification", body = "", imageUrl, data = {}, id } = payload;

  const options = {
    body,
    icon: data.icon ?? "/favicon.ico",
    badge: data.badge ?? "/favicon.ico",
    image: imageUrl,
    data: { ...data, _fpId: id, _fpUrl: data.url ?? "/" },
    tag: id || undefined,
    renotify: !!id,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const url = event.notification.data?._fpUrl ?? "/";

  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        // Focus an existing tab with the same URL if possible
        for (const client of windowClients) {
          if (client.url === url && "focus" in client) {
            return client.focus();
          }
        }
        // Otherwise open a new tab
        if (clients.openWindow) {
          return clients.openWindow(url);
        }
      })
  );
});

// Keep service worker updated immediately
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});
