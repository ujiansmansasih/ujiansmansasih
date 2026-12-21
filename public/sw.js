const CACHE_VERSION = 'v10';
const STATIC_CACHE = `simutu-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `simutu-runtime-${CACHE_VERSION}`;
const RUNTIME_MAX_ENTRIES = 180;
const NETWORK_TIMEOUT_MS = 6000;

// Precache hanya aset ringan statis; hindari precache halaman dinamis ('/', '/login')
// dan PNG besar agar instalasi SW pada 300+ perangkat serentak tidak memicu badai SSR/bandwidth.
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon-simutu.webp',
  '/pwa-icons/icon-192x192.png',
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

async function cacheFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetchWithTimeout(request);
    if (response && (response.status === 200 || response.type === 'opaque')) {
      cache.put(request, response.clone());
      trimRuntimeCache();
    }
    return response;
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Jangan pernah cache API untuk memastikan integritas data ujian & sinkronisasi realtime
  if (url.pathname.startsWith('/api/')) return;

  // Domain eksternal: aset publik immutable Supabase Storage (gambar soal/logo/bg) + CDN font/math
  if (url.origin !== self.location.origin) {
    if (
      url.hostname.endsWith('.supabase.co') &&
      url.pathname.startsWith('/storage/v1/object/public/')
    ) {
      event.respondWith(cacheFirst(request));
      return;
    }
    if (
      url.hostname.includes('fonts.gstatic.com') ||
      url.hostname.includes('cdnjs.cloudflare.com') ||
      url.hostname.includes('cdn.jsdelivr.net')
    ) {
      event.respondWith(cacheFirst(request));
      return;
    }
    if (url.hostname.includes('fonts.googleapis.com')) {
      event.respondWith(staleWhileRevalidate(request));
    }
    return;
  }

  // Next.js static assets & chunks: content-hashed immutable, gunakan cacheFirst untuk hemat CDN requests
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Pre-cached PWA icons & manifest
  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (
    url.pathname === '/favicon.ico' ||
    url.pathname === '/favicon.png' ||
    url.pathname.startsWith('/pwa-icons/') ||
    url.pathname === '/icon-simutu.webp' ||
    url.pathname === '/icon-simutu.png'
  ) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Static images, media & fonts: cacheFirst agar tidak re-fetch ke Vercel CDN setiap halaman dimuat
  if (['image', 'font', 'style', 'script'].includes(request.destination)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Navigasi halaman HTML: network-first agar konten terbaru tetap terjaga tanpa menumpuk request saat offline/fallback
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
  }
});
