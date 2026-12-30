// Keeps the whole app on the device, so it opens without a network.
const CACHE = 'uav-tools', FILES = ['index.html', 'field.html', 'style.css', 'egm96.js', 'core.js', 'mission.js', 'geotiff.js', 'data.js', 'shape.js', 'map.js', 'menu.js', 'view3d.js', 'planner.js', 'gcps.js', 'pdf.js', 'pages.js', 'areas.js', 'field.js', 'manifest.json', 'icon.png'];

const get = async f => { const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return r; };
async function refresh() { // all files or none: a half-finished update in weak reception must never leave a broken app behind
  const list = JSON.parse((await (await get('sw.js')).text()).match(/FILES = (\[.*?\])/)[1].replace(/'/g, '"')); // the list of the newest version, which may have more files than this one
  const fresh = await Promise.all(list.map(async f => { const r = await get(f); return [f, new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } })]; }));
  const cache = await caches.open(CACHE);
  await Promise.all(fresh.map(([f, r]) => cache.put(f, r)));
}
self.addEventListener('install', e => e.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.match(url.pathname.split('/').pop() || 'index.html', { cacheName: CACHE }).then(saved => saved || fetch(e.request)));
  if (e.request.mode === 'navigate') e.waitUntil(refresh().catch(() => {})); // look for a newer version in the background; it is used the next time
});
