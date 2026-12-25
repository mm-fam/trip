// Keeps the trip page's own files on this phone so it opens without internet.
// Trip details are never stored here: they come only from the private backend after the passcode.
const CACHE = 'trip-shell-v19';
const SHELL = ['./', 'index.html', 'app.js?v=19', 'styles.css?v=13', 'config.js?v=2', 'favicon.png?v=1', 'apple-touch-icon.png?v=1', 'icon-192.png', 'icon-512.png?v=1', 'icon-512.png', 'manifest.webmanifest?v=1'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // the backend is never cached
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const net = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))]);
      if (net && net.ok) cache.put(req, net.clone());
      return net;
    } catch (err) {
      return (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true })) ||
        (req.mode === 'navigate' ? (await cache.match('./')) || (await cache.match('index.html')) : Response.error());
    }
  })());
});
