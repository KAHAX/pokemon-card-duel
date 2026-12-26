// This worker is registered only when someone explicitly downloads the mobile edition.
importScripts('/install/resources.js');
const pack = self.DuelPack;
let active;
async function readActive() {
  const cache = await caches.open(pack.name);
  const meta = await pack.snapshot(cache);
  const routes = new Map(meta?.files.map(file => [file.url, file]));
  return { cache, meta, routes };
}
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => {
  if (e.data?.type !== 'activate-pack') return;
  active = readActive();
  e.waitUntil(active.then(state => e.ports[0]?.postMessage(state.meta?.version)));
});

async function serve(req, path) {
  active ||= readActive();
  const { cache, meta, routes } = await active;
  if (!meta) { active = null; return null; }
  if (path === '/__site_stamp.json') {
    return new Response(JSON.stringify({ stamp: meta.stamp }), { headers: { 'Content-Type': 'application/json' } });
  }
  const file = routes.get(pack.canonical(path));
  if (!file) return null;
  const local = await cache.match(pack.key(file));
  if (!local) return null;
  // iOS media elements request byte ranges, including a two-byte probe.
  return pack.ranged(local, req.headers.get('Range'));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.searchParams.has('pk_download')
    || url.pathname === '/mobile/resources.json' || url.pathname === '/sw.js') return;
  e.respondWith(serve(req, url.pathname).catch(() => { active = null; }).then(res => res || fetch(req)));
});
