/* sw.js · berkas tampilan dibuka dari simpanan (langsung, juga tanpa internet), lalu diperbarui di latar.
   Permintaan ke Google Apps Script TIDAK pernah disimpan di sini. Naikkan VERSI setiap ada perubahan berkas. */
const VERSI = 'kp-1.0.0';
const ASET = ['./', 'index.html', 'manifest.json', 'css/sidebar.css?v=1.0.0', 'css/style.css?v=1.0.0', 'font/nunito.woff2', 'font/patrick-hand.woff2', 'font/caveat-brush.woff2', 'img/ikon.svg', 'img/ikon-192.png']
  .concat(['config', 'logika', 'ikon', 'inti', 'bagian', 'xlsx', 'sidebar', 'hal-keuangan', 'hal-planner', 'hal-rekap', 'hal-atur', 'app'].map((n) => 'js/' + n + '.js?v=1.0.0'));
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSI).then((c) => c.addAll(ASET.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('kp-') && n !== VERSI).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const kunci = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSI).then((c) => c.match(kunci).then((ada) => { const baru = fetch(e.request).then((r) => { if (r.ok) c.put(kunci, r.clone()); return r; }); if (ada) { baru.catch(() => {}); return ada; } return baru; })));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); const h = e.notification.data || ''; e.waitUntil(self.clients.matchAll({ type: 'window' }).then((a) => { if (a.length) { a[0].navigate(a[0].url.split('#')[0] + h); return a[0].focus(); } return self.clients.openWindow('./' + h); })); });
