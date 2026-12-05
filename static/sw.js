/**
 * sw.js — Service Worker (v10).
 * Статика: мгновенный Stale-While-Revalidate.
 * API (/api/...): всегда напрямую в сеть без кэширования SW,
 * чтобы расписание никогда не залипало на старой неделе!
 */

const CACHE_NAME = "schedule-v19";
const STATIC_ASSETS = [
  "/",
  "/static/index.html",
  "/static/style.css?v=19",
  "/static/app.js?v=19",
  "/static/manifest.json?v=19",
  "/static/icon-192.png?v=13",
  "/static/icon-512.png?v=13",
];

// Установка: кэшируем актуальную статику
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
});

// Активация: удаляем все старые кэши (v1..v9)
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // API-запросы НЕ перехватываем и НЕ кэшируем в Service Worker!
  // Иначе при долгом пробуждении Render SW отдавал старый кэш как свежий.
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Для статики и главной страницы: Stale-While-Revalidate
  if (
    event.request.method === "GET" &&
    (url.pathname === "/" ||
     url.pathname.startsWith("/static/") ||
     url.pathname.endsWith(".html") ||
     url.pathname.endsWith(".css") ||
     url.pathname.endsWith(".js") ||
     url.pathname.endsWith(".png"))
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(event.request).then((cachedResponse) => {
          const fetchPromise = fetch(event.request)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(event.request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => cachedResponse);

          return cachedResponse || fetchPromise;
        });
      })
    );
  }
});

// Обработка клика по системному уведомлению: открываем приложение
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && "focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(event.notification.data?.url || "/");
      }
    })
  );
});
