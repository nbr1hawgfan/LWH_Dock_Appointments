/* Lets the dock app open with no signal. Keeps the app's own files only; loads and photos are kept by dock.js and photos.js.
   Same version number as the full app: raise it everywhere together (see README). */
const V = '4.6.0', CACHE = 'lwhdock-' + V, WAIT = 4000;
const SHELL = ['./', 'manifest.json', 'dock.css?v=' + V, 'dock.js?v=' + V, 'icon-192.png', '../assets/css/units.css?v=' + V, '../assets/css/photos.css?v=' + V, '../assets/js/units.js?v=' + V, '../assets/js/photos.js?v=' + V, '../assets/js/ask.js?v=' + V, '../assets/css/ask.css?v=' + V, '../assets/img/logo.png',
  ...['red-hat-display-latin-900-italic', 'inter-latin-400-normal', 'inter-latin-500-normal', 'inter-latin-700-normal'].map((f) => '../assets/fonts/' + f + '.woff2')];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lwhdock-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const r = e.request, page = r.mode === 'navigate';
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const box = await caches.open(CACHE), saved = await box.match(page ? './' : r);
    if (saved && !page) return saved;
    const net = fetch(r).then((x) => { if (x.ok && x.status === 200) box.put(page ? './' : r, x.clone()).catch(() => {}); return x; });
    if (!saved) return net;
    return Promise.race([net.then((x) => (x.ok ? x : saved)).catch(() => saved), new Promise((ok) => setTimeout(() => ok(saved), WAIT))]);
  })());
});
