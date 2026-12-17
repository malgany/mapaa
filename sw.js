// Guarda o app para abrir offline e as fotos já vistas para carregar mais rápido.
const APP = 'mapaa-app-v8';
const TILES = 'mapaa-tiles-v1';
const MAX_TILES = 3000;
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP && k !== TILES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.hostname === 'geocg.campogrande.ms.gov.br') {
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) { c.put(e.request, res.clone()); if (Math.random() < 0.02) trimTiles(); }
      return res;
    })());
    return;
  }
  if (url.origin === location.origin) {
    // app: rede primeiro (pega atualizações), cache se estiver offline
    e.respondWith(
      fetch(e.request)
        .then((res) => { const copy = res.clone(); caches.open(APP).then((c) => c.put(e.request, copy)); return res; })
        .catch(() => caches.match(e.request)),
    );
  }
});
