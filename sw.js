// Hält das Programm auf dem Handy bereit, damit es auch ohne Internet startet.
// Belege laufen hier nicht durch, sie liegen in der Datenbank des Browsers.
const V = 'belegmappe-6';
const KERN = ['./', 'index.html', 'lokal.js', 'sperre.js', 'manifest.json', 'symbol-192.png', 'symbol-512.png', 'symbol-voll-512.png', 'pdf-lib.min.js'];
const LESEN = ['deu.traineddata', 'pdf.min.mjs', 'pdf.worker.min.mjs',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm.js'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(V);
  await c.addAll(KERN.map(u => new Request(u, { cache: 'reload' })));
  await Promise.all(LESEN.map(u => c.add(u).catch(() => {})));
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('belegmappe-') && k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && u.hostname !== 'cdn.jsdelivr.net')) return;
  e.respondWith((async () => {
    const c = await caches.open(V), da = await c.match(e.request, { ignoreSearch: true, ignoreVary: true });
    const netz = () => fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!da) return netz();
    // Eigene Seiten im Hintergrund auffrischen, feste Bausteine nicht erneut laden
    if (u.origin === location.origin && !/traineddata|\.mjs|pdf-lib|\.png/.test(u.pathname)) e.waitUntil(netz().catch(() => {}));
    return da;
  })());
});
