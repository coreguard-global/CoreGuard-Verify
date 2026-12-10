/* CoreGuard Verify service worker.
 *
 * The Pi Browser's proxy can serve a stale cached shell (for example a
 * shell from an earlier deploy that references bundle hashes that no
 * longer exist). This worker bypasses the HTTP cache for navigations
 * so the current shell is always fetched from the network.
 */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'reload' }).then(function (response) {
        return response;
      })
    );
  }
});
