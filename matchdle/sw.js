'use strict';

/* Matchdle's own service worker.
 *
 * It needs one: the app's worker is scoped to /app/ and can't reach here, and
 * the worker at the site root is a tombstone that unregisters itself.
 *
 * The cache name deliberately avoids the "flashcards-" prefix -- that root
 * tombstone deletes every cache starting with it, and would wipe this one.
 */

const CACHE = 'matchdle-v20';

const ASSETS = [
  './',
  './index.html',
  './matchdle.js',
  './prefs.js',
  './schedule.json',
  './facts.json',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-180.png',
  /* Borrowed from the site and the app, so the page is styled offline too. */
  '../site.css',
  '../app/styles.css',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('matchdle-') && k !== CACHE)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (typeof event.data === 'string' && event.data.startsWith('activate-')) self.skipWaiting();
});

/* Code and data prefer the network so a new puzzle or a fix lands promptly,
 * falling back to cache when offline. Flags are immutable, so they are cached
 * on first use rather than precaching 195 files nobody may ever see. */
function isFresh(url) {
  return url.pathname.endsWith('/') ||
         url.pathname.endsWith('.css') ||
         url.pathname.endsWith('.html') ||
         url.pathname.endsWith('.js') ||
         url.pathname.endsWith('.json');
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  /* The page borrows two stylesheets from outside its own folder; whichever
   * worker controls the page handles its subresources, so this one has to
   * take them. The icons are Matchdle's own now and live under /matchdle/. */
  const BORROWED = ['/site.css', '/app/styles.css'];
  const scoped = url.pathname.startsWith('/matchdle/') || BORROWED.includes(url.pathname);
  const isFlag = url.pathname.startsWith('/app/flags/');
  if (!scoped && !isFlag) return;

  if (isFlag) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    }).catch(() => fetch(request)));
    return;
  }

  if (isFresh(url)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE);
          cache.put(request, response.clone());
        }
        return response;
      } catch {
        const hit = await caches.match(request);
        if (hit) return hit;
        throw new Error('offline and not cached');
      }
    })());
    return;
  }

  event.respondWith(caches.match(request).then(hit => hit || fetch(request)));
});
