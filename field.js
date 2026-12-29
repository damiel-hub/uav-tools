'use strict';
// The field app: offline map, where am I, heights at this spot, numbers for the controller, finding points.
const apple = 'standalone' in navigator; // Safari on iPhone and iPad
let me = null, watchId = null, follow = false, gpsNote = ''; // me: {at, acc, alt, altAcc}; alt is the height exactly as the phone gives it
let heading = null;                // where the phone points, 0 is north
let target = null;                 // the point to walk to
let spotAt = null;                 // a place tapped on the map, looked at instead of my location
let clear = 40, problems = [], remarks = [], packed = false;

// ---------- location ----------

let recent = [];                   // last heights from the phone; single ones jump around, so their middle value is shown
let seaLevel = apple;              // iPhones give height above sea level, Android phones ellipsoidal height
function phoneHeight(c, at) {
  if (c.altitude === null || c.altitude === undefined || !Number.isFinite(c.altitude)) return null;
  if (recent.length && Math.hypot(at[0] - recent[0].at[0], at[1] - recent[0].at[1]) > 15) recent = [];
  recent.push({ v: c.altitude, at }); if (recent.length > 15) recent.shift();
  const v = recent.map(r => r.v).sort((a, b) => a - b)[recent.length >> 1], n = geoidAt(...at) ?? 0, z = heightAt(...at);
  if (apple && z !== null && recent.length >= 15 && Math.abs(n) > 15) { // Apple plans to switch to ellipsoidal height. Follow it only when the terrain leaves no doubt
    const off = h => Math.abs(h - z);
    if (seaLevel && off(v - n) < 8 && off(v) > Math.abs(n) - 8) seaLevel = false; else if (!seaLevel && off(v) < 8 && off(v - n) > Math.abs(n) - 8) seaLevel = true;
  }
  return v;
}
const phoneEh = () => me.alt === null ? null : me.alt + (seaLevel ? geoidAt(...me.at) ?? 0 : 0); // the phone's own ellipsoidal height

let compass = false;
function startCompass() {
  if (compass) return;
  compass = true;
  let last = 0;
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', e => {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null);
    if (h === null || !me || Date.now() - last < 120) return;
    last = Date.now(); heading = (h + (screen.orientation?.angle || 0)) % 360; draw();
    const arrow = $('way')?.querySelector('svg'); if (arrow && target) arrow.style.transform = `rotate(${(bearing(me.at, target.at).deg - heading).toFixed(0)}deg)`;
  });
  window.DeviceOrientationEvent?.requestPermission?.().catch(() => {}); // an iPhone only asks while a button is being pressed
}
function startGps() {
  if (!isSecureContext || !navigator.geolocation) { gpsNote = 'Location does not work this way. Open the app from its https address or its icon.'; return show(); }
  gpsNote = 'Finding your location. Without a network the first fix can take a few minutes.';
  startCompass();
  watchId = navigator.geolocation.watchPosition(p => {
    const c = p.coords, first = !me;
    adopt(c.longitude, c.latitude);
    const at = proj.fromLonLat(c.longitude, c.latitude);
    me = { at, acc: c.accuracy, alt: phoneHeight(c, at), altAcc: c.altitudeAccuracy }; gpsNote = '';
    if (first) toMe();
    if (follow && inMap(me.at)) [view.x, view.y] = me.at;
    show(); draw();
  }, e => {
    gpsNote = e.code !== 1 ? 'No location yet. Check that Location is switched on, and move to an open place.' : `Location is not allowed. Allow it for ${apple ? 'this app under Settings, Privacy & Security, Location Services' : 'this site in the browser settings'}, then tap the arrow on the map again.`;
    if (e.code === 1) stopGps();
    show();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  show();
}
function toMe() { if (!me || !inMap(me.at)) return false; follow = true; view.s = Math.max(view.s, canvas.width / 500); [view.x, view.y] = me.at; draw(); return true; } // the map around the phone
function stopGps() { if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null; me = null; follow = false; heading = null; recent = []; draw(); }

// ---------- heights and controller ----------

let allOpen = false;              // the full table of numbers is unfolded
const here = () => spotAt ? { at: spotAt } : me;
function showHeights() {
  const p = here(), z = p && heightAt(...p.at), n = p && geoidAt(...p.at), dem = p && z !== null && n !== null ? z + n : null, around = me && !spotAt && dem !== null ? groundWithin(me.at, Math.min(60, me.acc)) : null, poor = me && !spotAt && me.acc > 30, own = me && !spotAt ? phoneEh() : null;
  $('here').innerHTML = !p ? `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see the height where you stand.')}</p>` : `<div class="head"><h2>${spotAt ? 'Tapped place' : 'Where you stand'}</h2>${spotAt ? btn('Back to me', 'data-mine') : `<span class="acc ${me.acc > 30 ? 'no' : me.acc > 12 ? 'warn' : 'ok'}">±${me.acc.toFixed(0)} m</span>`}</div>
    <div class="tiles"><div><b>${dem === null ? '–' : `${dem.toFixed(1)}<small> m</small>`}</b><span>DEM + geoid</span></div>${spotAt ? '' : `<div${own !== null && dem !== null && Math.abs(own - dem) > 15 ? ' class="warn"' : ''}><b>${own === null ? '–' : `${own.toFixed(1)}<small> m</small>`}</b><span>Phone GPS${own !== null && seaLevel ? ' + geoid' : ''}${own !== null && me.altAcc ? ` ±${me.altAcc.toFixed(0)}` : ''}</span></div>`}</div>
    <p class="mut">Ellipsoidal heights (EH)${dem === null ? G ? '. Outside the terrain of the package' : '. The first one needs the field package' : `${around && around[1] - around[0] >= 1 ? `. ${(around[0] + n).toFixed(0)}-${(around[1] + n).toFixed(0)} m within the GPS error` : ''}${own === null ? '' : `. The phone is ${Math.abs(own - dem).toFixed(1)} m ${own >= dem ? 'higher' : 'lower'}`}`}${poor ? me.acc > 500 ? '. Only an approximate location is allowed: switch on Precise Location' : '. Wait in an open place for a better fix' : ''}</p>
    <dl>${z === null ? '' : `<dt>OH</dt><dd>${z.toFixed(1)} m&nbsp;<span class="mut">(EH − ${n.toFixed(2)})</span></dd>`}${copyRow('WGS84', latLon(p.at, 7))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...p.at), 1))}${copyRow(esc(proj.name), metres(p.at, 1))}</dl>`;

  const list = blocks.filter(b => b.h !== undefined);
  $('rc').hidden = !list.length || !p;
  if ($('rc').hidden) return;
  const start = list.filter(b => b.takeoff).map(b => ({ b, ...bearing(p.at, b.takeoff), off: contains(b, p.at) ? 0 : toEdge(b, p.at).dist })).sort((a, b) => a.dist - b.dist || a.off - b.off)[0]; // several blocks can share a takeoff point: then the one you are in
  if (!list.includes(picked)) picked = (start?.dist < 100 && start.b) || list.find(b => contains(b, p.at)) || [...list].sort((a, b) => toEdge(a, p.at).dist - toEdge(b, p.at).dist)[0];
  const names = list.map(b => b.name).join('\n');
  if ($('block').dataset.names !== names) { $('block').dataset.names = names; $('block').innerHTML = list.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join(''); }
  if (document.activeElement !== $('block')) $('block').value = list.indexOf(picked);
  $('ownbox').hidden = $('from').value !== 'own';
  const b = picked, nb = geoidAt(...middle(b)) ?? 0, P = { dem, gps: own, own: $('own').value.trim() === '' ? null : Number($('own').value) }[$('from').value], bad = text => { $('set').innerHTML = `<p class="bad">${esc(text)}</p>`; };
  if (P === null || P === undefined) return bad({ dem: 'No terrain here. Use the phone height or type one in.', gps: spotAt ? 'The phone height only exists where you stand.' : 'This phone gives no height yet.', own: 'Type the height of the takeoff point.' }[$('from').value]);
  let way;
  try { way = highestBetween(b.polys.map(q => q[0]), p.at); } catch (e) { return bad(`${b.name}: ${e.message}`); }
  const top = way.z + (geoidAt(...way.at) ?? 0), c = controller(b.h + nb, b.target + nb, P, top, clear, b.set?.rth), asl = aslAt(...middle(b), b.h), gap = me && !spotAt && dem !== null && $('from').value !== 'dem' ? Math.abs(P - dem) : 0;
  c.climb = Math.max(c.climb, c.need); // an altitude that was set by hand in the planner may be too low from here
  if (c.alt <= 0) return bad(`${b.name} is flown at ${(b.h + nb).toFixed(1)} m, below this takeoff point.`);
  const p4 = b.drone === 'p4', big = (v, unit, name) => `<div><b>${v}${unit ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`;
  $('set').innerHTML = `${b.ok === false ? '<p class="bad">The planner found problems with this block. Do not fly it as it is.</p>' : ''}${gap > 15 ? `<p class="bad">This is ${gap.toFixed(0)} m away from the DEM height. ${Math.abs(gap - Math.abs(n)) < 6 ? 'It looks like a height above sea level (OH): EH is wanted.' : 'Check it before you use it.'}</p>` : ''}
    ${b.takeoff ? (s => `<p>${esc(s.dist < 15 ? 'This is the planned takeoff point.' : `Planned takeoff point: ${distText(s.dist)} to the ${s.text}.`)}</p>`)(bearing(p.at, b.takeoff)) : ''}
    <div class="tiles">${p4 ? big(c.alt, 'm', 'Height') + big(signed(c.offset), 'm', 'Relative Altitude') + big(c.climb, 'm', 'RTH altitude') : big(c.climb, 'm', 'Safe Takeoff and RTH') + big(asl.toFixed(0), 'm', 'ASL in the air')}${p4 ? '' : big(`&gt; ${c.climb}`, 'm', 'Max Altitude') + big(b.gsd.toFixed(2), 'cm', 'Ortho GSD')}</div>
    <p class="mut">${p4 || !b.heights ? 'Another takeoff point needs new numbers.' : b.heights === 'asl' ? 'At another takeoff point, only Safe Takeoff and RTH Altitude change.' : 'At another takeoff point, type all of these numbers again.'}</p>
    <details${allOpen ? ' open' : ''}><summary>All numbers</summary>${controllerTable(b.drone, c, asl, b.above)}
      <table class="set"><tbody>${[['RTK height in the air (EH)', `${(b.h + nb).toFixed(0)} m`], ['Highest ground on the way', `${top.toFixed(0)} m`], ['Flight height − takeoff', `${(b.h + nb).toFixed(1)} − ${P.toFixed(1)}`]].map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></details>`;
}

// ---------- where am I, points ----------

let sortedFrom = null;
function show() {
  showHeights();
  if (me && (!sortedFrom || bearing(me.at, sortedFrom).dist > 30)) { sortedFrom = me.at; points = [...points].sort((a, b) => bearing(me.at, a.at).dist - bearing(me.at, b.at).dist); } // only after walking 30 m, or the list would jump under a finger
  const at = me && whereIs(blocks, me.at), far = me && !inMap(me.at), off = me && me.acc > 30;
  $('gps').setAttribute('aria-pressed', !!me);
  $('where').innerHTML = !me ? `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see how far each point is.')}</p>` : `<span class="mut">${esc(at.text)}${far ? ', off the map' : ''}</span>${btn('Stop location', 'data-stop')}`;
  const b = me && target && bearing(me.at, target.at), z = target && heightAt(...target.at), n = target && geoidAt(...target.at);
  $('target').hidden = !target; $('pbox').hidden = !points.length;
  if (target) $('target').innerHTML = `<div class="head"><h2>${esc(target.name)}</h2><span class="mut">${esc(blocks.filter(b => contains(b, target.at)).map(b => b.name).join(', ') || 'outside every block')}</span></div>${b ? `<div id="way"><div class="big">${distText(b.dist)}</div><div><strong>${b.text}</strong> ${b.deg.toFixed(0)}°</div><svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${((b.deg - (heading ?? 0)) % 360).toFixed(0)}deg)"><path d="M12 2.5l7 17-7-4-7 4z" fill="currentColor"/></svg></div>${b.dist < me.acc ? '<p><strong>Look around for it now.</strong> You are within the GPS error.</p>' : ''}` : ''}
    <dl>${copyRow('WGS84', latLon(target.at))}${copyRow(esc(proj.name), metres(target.at))}${target.eh !== undefined ? `<dt>Measured</dt><dd>EH ${target.eh.toFixed(3)} m${target.from ? ` (column “${esc(target.from)}”)` : ''}</dd>` : z === null ? '' : `<dt>Ground</dt><dd>EH ${(z + n).toFixed(1)} m</dd>`}</dl>
    <div class="row">${btn(target.start ? 'Convert' : 'Convert or use as base station', 'data-base')}</div>`;
  $('plist').innerHTML = !points.length ? '' : `<thead><tr><th scope="col">Point</th><th scope="col">${me ? 'Distance' : `${esc(proj.name)} E, N`}</th><th scope="col">${me ? 'Direction' : 'Block'}</th></tr></thead><tbody>${points.map((p, i) => {
    const d = me && bearing(me.at, p.at);
    return `<tr${p === target ? ' class="on"' : ''}><td>${btn(esc(p.name), `data-i="${i}"`)}</td><td>${d ? distText(d.dist) : p.at.map(v => v.toFixed(0)).join(', ')}</td><td>${d ? d.text : esc(blocks.filter(b => contains(b, p.at)).map(b => b.name).join(', ') || 'none')}</td></tr>`;
  }).join('')}</tbody>`;
  $('chip').hidden = !me || !at.text; headroom = me ? 78 : 34; showData();
  if (me) $('chip').innerHTML = [b && `<strong>${esc(`${target.name}: ${distText(b.dist)} ${b.text}`)}</strong>`, `${esc(at.inside.length ? `In ${at.inside.map(b => b.name).join(', ')}` : 'Outside the blocks')}, <span class="${off ? 'bad' : ''}">±${me.acc.toFixed(0)}&nbsp;m</span>`].filter(Boolean).join('<br>');
}
function pickPoint(p) {
  target = p; openTab('find'); show();
  if (me && bearing(me.at, p.at).dist < 20000) fitBox(join([[...me.at, ...me.at], [...p.at, ...p.at]]));
  else { page.moved(); [view.x, view.y] = p.at; view.s = Math.max(view.s, canvas.width / 900); draw(); }
}

page.tap = (at, near) => {
  if (near) { target = near; openTab('find'); return show(); }
  const b = blocks.find(b => b !== picked && contains(b, at));
  if (b) picked = b;
  if (!$('p-here').hidden) spotAt = at;
  show(); draw();
};
page.moved = () => { follow = false; };
page.pivot = () => follow ? me.at : null;
page.paint = u => {
  const inside = me ? blocks.filter(b => contains(b, me.at)) : [];
  drawBase();
  drawBlocks(picked ? [...inside, picked] : inside);
  if (me && target) dashed(me.at, target.at);
  drawPoints(target);
  drawConv();
  if (spotAt) { spot(spotAt, 7, '#fff', '#111'); label('Here', sx(spotAt[0]), sy(spotAt[1]) - 13 * u); }
  if (me) {
    spot(me.at, me.acc * view.s / u, 'rgba(26,115,232,.18)', 'rgba(26,115,232,.6)', 1);
    if (heading !== null) { // the blue wedge is where the phone points; turn until it lies on the dashed line
      const [x, y] = [sx(me.at[0]), sy(me.at[1])], a = (heading - 90) * RAD;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 46 * u, a - 0.38, a + 0.38); ctx.closePath(); ctx.fillStyle = 'rgba(26,115,232,.55)'; ctx.fill();
    }
    spot(me.at, 8, '#1a73e8', '#fff', 3);
  }
  if (extent()) drawScale();
};

// ---------- files ----------

const keep = () => store.set('field:extra', { crs: crsKey(proj), blocks: blocks.filter(b => b.file).map(b => [b.name, b.polys, b.file]), points: points.filter(p => p.file) }).catch(() => problems.push('This phone has no room to keep the files, so add them again next time'));
function usePack(head) {
  clear = (head.clear ?? 30) + (head.margin ?? 0); packed = true; shadeOf = '';
  const extra = [blocks.filter(b => b.file), points.filter(p => p.file)];
  blocks = [...head.blocks.map(b => ({ ...makeBlock(b.name, b.polys, proj), ...b })), ...extra[0]]; points = [...takeoffs().map(s => ({ name: takeoffName(s), at: s.at, start: true })), ...head.points, ...extra[1]]; // the planned takeoff points are places to find, too
  picked = null; target = null; spotAt = null; sortedFrom = null;
}
const tell = text => say([], text);
let stored = false;                // the app itself is kept on this phone
let shownData = null;
function showData() { // what is on this phone, at the end of the first tab
  const any = packed || blocks.length || points.length; $('start').hidden = !!any; $('data').hidden = !any;
  const html = any ? `<span>${blocks.length} block${blocks.length === 1 ? '' : 's'}, ${points.length} point${points.length === 1 ? '' : 's'}${G || photos ? stored ? ', works offline' : '' : ', no offline map'}</span>${btn('Remove', 'data-clear class="push"')}` : stored ? '<span>The app is stored on this phone and opens without a network.</span>' : ''; if (!any && stored) $('data').hidden = false;
  if (html !== shownData && !(any && $('data').querySelector('[data-sure]'))) $('data').innerHTML = shownData = html; // not while the button waits for its second tap
}
async function take(list) {
  if (!list.length || !window.DecompressionStream) return;
  if (stored) $('offline').hidden = true;
  tell('Reading files…'); problems = [];
  const other = []; let added = false; // a package
  for (const f of list) {
    try {
      if (await isPack(f)) {
        const buf = await f.arrayBuffer(), before = proj, head = await openPack(buf);
        reproject(before); usePack(head); added = true;
        await store.set('field:pack', buf).catch(() => problems.push('This phone has no room to keep the package. Free some space and add it again'));
      } else if (/\.tiff?$/i.test(f.name)) problems.push(`${f.name}: open GeoTIFFs in the planner on a computer, then add its field package here`);
      else other.push(f);
    } catch (e) { problems.push(`${f.name}: ${e.message}`); }
  }
  const r = await readFiles(await Promise.all(other.map(async f => ({ name: f.name, data: await f.arrayBuffer() }))));
  remarks = r.notes; problems.push(...r.errors, ...r.missions.map(m => `${m.file}: mission files are checked in the planner on a computer`));
  if (other.length && !r.blocks.length && !r.points.length && !problems.length) problems.push('Nothing to use in these files');
  const merge = (a, b) => [...a.filter(o => !b.some(n => n.name === o.name || n.file === o.file)), ...b];
  blocks = merge(blocks, r.blocks); points = merge(points, r.points); sortedFrom = null; target = points.includes(target) ? target : null;
  await keep();
  say(problems, '', remarks.map(esc).join('<br>')); show(); if (!added || !toMe()) fit(r.blocks.length ? r.blocks : null);
}
async function wipe() {
  G = null; GEO = null; photos = null; blocks = []; points = []; picked = target = spotAt = null; packed = false; problems = []; anchor = null; shadeOf = '';
  await store.set('field:pack', undefined); await store.set('field:extra', undefined);
  say([]); show(); draw();
}

// ---------- events ----------

$('files').addEventListener('change', async e => { const list = [...e.target.files]; e.target.value = ''; await take(list); });
$('status').addEventListener('click', e => { if (e.target.closest('[data-shut]')) hush(); });
$('data').addEventListener('click', e => {
  const b = e.target.closest('[data-clear]');
  if (!b) return;
  if (b.dataset.sure) return wipe();
  b.dataset.sure = 1; b.textContent = 'Tap again to remove everything'; // there is no undo here, and no second copy in the field
  setTimeout(() => { delete b.dataset.sure; b.textContent = 'Remove'; }, 4000);
});
$('plist').addEventListener('click', e => { const b = e.target.closest('tr')?.querySelector('[data-i]'); if (b) pickPoint(points[b.dataset.i]); }); // the whole line can be tapped
$('target').addEventListener('click', e => { if ('base' in e.target.dataset) { conv = target; showConvert(); openTab('conv'); } });
$('where').addEventListener('click', e => { if ('stop' in e.target.dataset) { stopGps(); show(); } });
$('here').addEventListener('click', e => { if ('mine' in e.target.dataset) { spotAt = null; show(); draw(); } });
$('gps').addEventListener('click', () => {
  startCompass(); spotAt = null;
  if (me && inMap(me.at)) { follow = true; [view.x, view.y] = me.at; draw(); } else if (watchId === null) startGps();
  show();
});
$('cme').addEventListener('click', () => { if (me) { conv = { at: me.at }; showConvert(); } else { if (watchId === null) startGps(); $('nout').textContent = gpsNote; } });
$('big').addEventListener('click', () => { const on = document.body.classList.toggle('full'); $('big').setAttribute('aria-pressed', on); $('big').setAttribute('aria-label', on ? 'Show the panel again' : 'Map on the whole screen'); });
$('block').addEventListener('change', () => { picked = blocks.filter(b => b.h !== undefined)[$('block').value]; $('block').blur(); show(); fit([picked]); });
$('set').addEventListener('toggle', e => { allOpen = e.target.open; }, true);
$('from').addEventListener('change', show); $('own').addEventListener('input', show);

async function keepOffline() { // the first time it is opened from the home screen, the app is stored; after that it needs no network
  const note = text => { $('offline').textContent = text; $('offline').hidden = !text; };
  if (!location.protocol.startsWith('http') || !navigator.serviceWorker) return;
  if (apple && !navigator.standalone) return note('To use it without a network: tap Share, then Add to Home Screen, and open it once from there.'); // Safari and the home screen keep separate data
  try { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; navigator.storage?.persist?.(); stored = true; showData(); if (!navigator.standalone && !matchMedia('(display-mode: standalone)').matches && !packed) note('For an icon, choose Add to Home screen in the browser menu.'); } catch { note('Not stored yet. Open it once more where there is a network.'); }
}

(async () => {
  if (!window.DecompressionStream) return say(['This phone is too old for the app. Update its system and browser']);
  await loadEgm(EGM96);
  try {
    const buf = await store.get('field:pack'), extra = await store.get('field:extra');
    if (buf) usePack(await openPack(buf));
    if (extra) { const from = crsFrom(extra.crs), go = p => sameCrs(from, proj) ? p : proj.fromLonLat(...from.toLonLat(...p)); if (!buf) proj = from; if (!anchor && extra.blocks[0]) anchor = proj.toLonLat(...extra.blocks[0][1][0][0][0]); blocks.push(...extra.blocks.map(([name, polys, file]) => ({ ...makeBlock(name, polys, from), file }))); points.push(...extra.points.map(p => ({ ...p, at: go(p.at) }))); }
  } catch (e) { problems.push(`The saved files could not be opened: ${e.message}`); }
  showConvert(); say(problems); show(); fit();
  keepOffline();
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') startGps(); } catch { /* older Safari cannot say; the button still works */ }
})();
