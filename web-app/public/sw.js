const STATIC_CACHE = 'dirs-static-v14';
const API_CACHE = 'dirs-api-v11';
const IMAGE_CACHE = 'dirs-images-v11';

const STATIC_ASSETS = [
  '/index.html',
  '/leaflet.css',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return Promise.allSettled(
        STATIC_ASSETS.map(url =>
          cache.add(url).catch(err => console.warn('SW cache skip:', url, err))
        )
      );
    }).catch((error) => {
      console.warn('SW install cache unavailable:', error);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) => Promise.all(
        cacheNames.map((name) => {
          if (name !== STATIC_CACHE && name !== API_CACHE && name !== IMAGE_CACHE) {
            return caches.delete(name);
          }
        })
      )),
      self.clients.claim()
    ]).catch((error) => {
      console.warn('SW activation cleanup failed:', error);
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // External requests (including the backend on Render) are never cached.
  if (!url.origin.includes(self.location.origin)) {
    event.respondWith(networkOnly(request));
    return;
  }

  if (url.pathname.includes('/api/')) {
    event.respondWith(networkFirstWithCache(request));
    return;
  }

  if (url.pathname === '/manifest.json') {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  if (request.destination === 'image' || url.pathname.match(/\.(jpg|jpeg|png|gif|svg|webp)$/)) {
    event.respondWith(networkFirst(request, IMAGE_CACHE));
    return;
  }

  if (url.pathname.match(/\.(css|js|woff2?|ttf|eot)$/)) {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  event.respondWith(networkOnly(request));
});

async function staleWhileRevalidate(request, cacheName) {
  const cached = await matchCached(request, cacheName);
  const networkPromise = fetch(request).then(async (response) => {
    if (response.ok) {
      await storeCached(request, response.clone(), cacheName);
    }
    return response;
  }).catch(() => cached || new Response('', { status: 408 }));

  if (cached) return cached;
  return networkPromise;
}

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cacheKey = request.mode === 'navigate' ? '/index.html' : request;
      await storeCached(cacheKey, response.clone(), cacheName);
      return response;
    }
    if (response.status >= 500) {
      const cachedResponse = await matchCached(cacheKey, cacheName);
      if (cachedResponse) return cachedResponse;
    }
    return response;
  } catch {
    const cacheKey = request.mode === 'navigate' ? '/index.html' : request;
    const cached = await matchCached(cacheKey, cacheName);
    if (cached) return cached;
    return new Response('', { status: 408 });
  }
}

async function matchCached(request, cacheName) {
  try {
    const cache = await caches.open(cacheName);
    return await cache.match(request);
  } catch (error) {
    console.warn('SW cache read failed:', cacheName, error);
    return undefined;
  }
}

async function storeCached(request, response, cacheName) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
  } catch (error) {
    console.warn('SW cache write failed:', cacheName, error);
  }
}

async function networkOnly(request) {
  try {
    return await fetch(request);
  } catch {
    const isApiRequest = new URL(request.url).pathname.includes('/api/');
    if (isApiRequest) {
      return new Response(JSON.stringify({
        error: 'Offline',
        message: 'The server could not be reached. Check your connection and try again.',
        offline: true
      }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response('Network unavailable', {
      status: 503,
      headers: { 'Content-Type': 'text/plain' }
    });
  }
}

async function networkFirstWithCache(request) {
  try {
    const response = await fetch(request);
    if (response.ok && request.method === 'GET') {
      await storeCached(request, response.clone(), API_CACHE);
    }
    return response;
  } catch {
    const cached = await matchCached(request, API_CACHE);
    if (cached) return cached;
    return new Response(JSON.stringify({
      error: 'Offline',
      message: 'You are offline.',
      offline: true
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'DIRS', {
      body: data.body || 'New update from DIRS',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: [200, 100, 200],
      tag: data.tag || 'dirs-notification',
      renotify: true,
      data: data.url || '/'
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
