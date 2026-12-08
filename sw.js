// Offline shell: cache the app files, always try the network first for them.
const C = 'telewish-v22';
const FILES = ['./', './index.html', './style.css', './main.js', './m3.js', './m3.css', './transfer.js', './sync.js', './video.js', './board.js', './app.js', './telewish.svg', './manifest.webmanifest', './fonts/plus-jakarta-sans-latin-wght-normal.woff2', './fonts/bagel-fat-one-latin-400-normal.woff2', './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'].concat(['send','receive','notification','mention','reaction','connect','disconnect','error','success','warning','toggle-on','toggle-off','copy','connecting'].map(n=>'./sounds/'+n+'.mp3'));
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(C).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
