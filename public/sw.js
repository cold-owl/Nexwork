/* Draftwork safe versioned service worker.
 * - Caches strictly public static shell assets and brand icons.
 * - NEVER caches /api/* requests, authenticated responses, private routes, learner records, or mutating calls.
 * - Serves /offline.html when a navigation request fails offline.
 * - Cleans up old caches on activation and supports explicit SKIP_WAITING updates.
 */
const CACHE_NAME = 'draftwork-shell-v3';
const OFFLINE_URL = '/offline.html';
const PRECACHE_ASSETS = [
  OFFLINE_URL,
  '/offline.css',
  '/offline.js',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
];

const PRIVATE_PATH_PREFIXES = [
  '/api/',
  '/admin',
  '/dashboard',
  '/wallet',
  '/settings',
  '/notifications',
  '/network',
  '/profile',
  '/assistant',
  '/projects/create',
  '/academy/mentor',
  '/verify-email',
  '/reset-password',
  '/forgot-password',
  '/login',
  '/register',
];

function isPrivateRequest(request, url) {
  if (request.headers.has('authorization')) return true;
  if (request.credentials === 'include' && url.pathname.startsWith('/api/')) return true;
  return PRIVATE_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivateRequest(request, url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL)),
    );
    return;
  }

  if (PRECACHE_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
  }
});
