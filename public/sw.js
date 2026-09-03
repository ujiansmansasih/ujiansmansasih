const CACHE_VERSION = 'v4';
const STATIC_CACHE = `simutu-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `simutu-runtime-${CACHE_VERSION}`;
const RUNTIME_MAX_ENTRIES = 150;
const NETWORK_TIMEOUT_MS = 6000;

const PRECACHE_URLS = [
  '/',
  '/login',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon.png',
  '/icon-simutu.webp',
  '/icon-simutu.png',
  '/pwa-icons/icon-192x192.png',
  '/pwa-icons/icon-512x512.png',
  '/pwa-icons/icon-maskable-512x512.png',
  '/pwa-icons/apple-touch-icon-180x180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => Promise.resolve())
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimRuntimeCache() {
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    const keys = await cache.keys();
    if (keys.length <= RUNTIME_MAX_ENTRIES) return;

    const overflow = keys.length - RUNTIME_MAX_ENTRIES;
    for (let i = 0; i < overflow; i++) {
      await cache.delete(keys[i]);
    }
  } catch {}
}

async function fetchWithTimeout(request, timeoutMs = NETWORK_TIMEOUT_MS) {
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('network-timeout')), timeoutMs);
  });
  return Promise.race([fetch(request), timeoutPromise]);
}

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetchWithTimeout(request);
    if (response && response.status === 200) {
      cache.put(request, response.clone());
      trimRuntimeCache();
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await caches.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  const networkPromise = fetchWithTimeout(request)
    .then((response) => {
      if (response && response.status === 200) {
        cache.put(request, response.clone());
        trimRuntimeCache();
      }
      return response;
    })
    .catch(() => null);
  return cached || (await networkPromise) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Jangan pernah cache API untuk memastikan integritas data ujian & sinkronisasi realtime
  if (url.pathname.startsWith('/api/')) return;

  // Domain eksternal (kecuali fonts cdn / font awesome)
  if (url.origin !== self.location.origin) {
    if (
      url.hostname.includes('fonts.googleapis.com') ||
      url.hostname.includes('fonts.gstatic.com') ||
      url.hostname.includes('cdnjs.cloudflare.com') ||
      url.hostname.includes('cdn.jsdelivr.net')
    ) {
      event.respondWith(staleWhileRevalidate(request));
    }
    return;
  }

  // Next.js static assets & chunks: stale-while-revalidate untuk kecepatan maksimal
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // Pre-cached PWA icons & manifest
  if (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/favicon.ico' ||
    url.pathname.startsWith('/pwa-icons/') ||
    url.pathname === '/icon-simutu.webp' ||
    url.pathname === '/icon-simutu.png'
  ) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Static images, media & fonts
  if (['image', 'font', 'style', 'script'].includes(request.destination)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
