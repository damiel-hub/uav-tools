// Keeps the whole app on the device, so it opens without a network.
// Every version has a cache of its own, and a page gets all its files from one of them: a new page with old programs would be a broken app.
const NAME = 'uav-tools', FILES = ['index.html', 'field.html', 'style.css', 'egm96.js', 'core.js', 'mission.js', 'geotiff.js', 'data.js', 'shape.js', 'catchment.js', 'map.js', 'menu.js', 'view3d.js', 'planner.js', 'gcps.js', 'pdf.js', 'pages.js', 'areas.js', 'field.js', 'manifest.json', 'icon.png'];
const ONE = location.hostname.endsWith('.github.io'); // GitHub writes all files of one version within a few seconds. For ten minutes after a change it may still hand out old ones, so each file is asked for under an address that is new to it

const get = async f => { const r = await fetch(`${f}?v=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) throw new Error(f); return r; };
const madeAt = r => r.headers.get('Last-Modified') || '', same = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 60e3; // same: these times belong to one version. Putting up another one takes longer than that
const versions = async () => (await caches.keys()).filter(n => n.startsWith(`${NAME} `)).sort().reverse();
async function newest() { // the newest version that is complete: 'version' is written last
  for (const n of await versions()) if (await caches.match('version', { cacheName: n })) return n;
  return null;
}
async function store() { // all files or none: a half-finished update in weak reception must never leave a broken app behind → true when there is a newer version than before
  const first = await get('sw.js'), made = madeAt(first), old = await newest(), text = async n => (await caches.match('version', { cacheName: n })).text();
  if (ONE && old && same(await text(old), made)) return false;
  const files = JSON.parse((await first.text()).match(/FILES = (\[.*?\])/)[1].replace(/'/g, '"')); // the list of the newest version, which may have more files than this one
  const fresh = await Promise.all(files.map(async f => { const r = await get(f); if (ONE && !same(madeAt(r), made)) throw new Error(`${f} is from another version`); return [f, await r.blob(), r.headers.get('Content-Type') || '']; }));
  const name = `${NAME} ${Date.now()}`, cache = await caches.open(name);
  await Promise.all(fresh.map(([f, body, type]) => cache.put(f, new Response(body, { headers: { 'Content-Type': type } }))));
  await cache.put('version', new Response(made));
  for (const n of await caches.keys()) if (n === NAME && old || n.startsWith(`${NAME} `) && n !== name && n !== old) await caches.delete(n); // the one before stays for pages that are open
  return ONE && !!old;
}
let busy = null;
const refresh = () => busy ||= store().finally(() => { busy = null; });
const look = () => refresh().then(async more => { if (more) for (const c of await clients.matchAll({ type: 'window' })) c.postMessage('newer'); }, () => {}); // for a newer version, in the background

self.addEventListener('install', e => e.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('message', e => { if (e.data === 'look') e.waitUntil(look()); });
const pages = new Map(); // the version that each open page began with
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), opens = e.request.mode === 'navigate';
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const from = !opens && pages.get(e.clientId) || await newest(); if (opens) pages.set(e.resultingClientId, from);
    return from && await caches.match(url.pathname.split('/').pop() || 'index.html', { cacheName: from }) || fetch(e.request);
  })());
  if (opens) e.waitUntil(look()); // what is found is used the next time
});
