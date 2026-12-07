// Network first, cache as fallback: updates show up at once, and the game still opens offline.
const CACHE = 'mag-v40';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/app.js', 'js/gen.js', 'js/state.js', 'js/github.js', 'js/match.js', 'js/matchday.js', 'js/league.js', 'js/training.js', 'js/club.js', 'js/chem.js', 'js/assistant.js',
  'data/races.json', 'data/traits.json', 'data/names.json', 'data/commentary.json', 'data/sprites.json', 'js/art.js', 'manifest.webmanifest', 'icons/icon-192.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
