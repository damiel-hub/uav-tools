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

let compass = false, asked = false, turned = false; // turned: the compass has given a direction
function face(h) { // a little smoothing, the short way round
  heading = heading === null ? h : (heading + (((h - heading) % 360 + 540) % 360 - 180) * 0.35 + 360) % 360;
  if (headUp && me) { view.r = -heading * RAD; [view.x, view.y] = me.at; }
  draw(); turnDial();
}
let headUp = false;               // the map turns with the phone, so what lies ahead is at the top
function setHeadUp(on) { headUp = on; $('gps').innerHTML = icon(on ? 'ahead' : 'me'); $('gps').setAttribute('aria-label', on ? 'The map turns with the phone. Tap for north at the top' : 'My location'); }
function facing(e) { // where the phone points, flat in the hand as well as held upright: its top edge and its back taken together
  if (Number.isFinite(e.webkitCompassHeading)) return e.webkitCompassAccuracy < 0 ? null : e.webkitCompassHeading;
  if (!e.absolute || e.alpha === null) return null;
  const [a, b, g] = [e.alpha, e.beta || 0, e.gamma || 0].map(v => v * RAD), { sin, cos } = Math;
  return Math.atan2(-cos(b) * sin(a) - cos(a) * sin(g) - cos(g) * sin(a) * sin(b), cos(a) * cos(b) - sin(a) * sin(g) + cos(a) * cos(g) * sin(b)) / RAD;
}
function startCompass() {
  if (compass) return;
  compass = true;
  let last = 0;
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', e => {
    const h = facing(e);
    if (h === null || !me || Date.now() - last < 60) return;
    last = Date.now(); turned = true; face((h + (screen.orientation?.angle || 0) + 360) % 360);
  });
}
function askCompass() { // an iPhone only asks while something is being tapped, so not when the app has started by itself
  if (asked || watchId === null || !window.DeviceOrientationEvent?.requestPermission) return;
  asked = true;
  DeviceOrientationEvent.requestPermission().then(r => { if (r !== 'granted') { gpsNote = ''; say([], '', 'The direction of the phone stays off, because Motion &amp; Orientation was not allowed. Close the app and open it again to be asked once more.'); } }).catch(() => { asked = false; });
}
document.addEventListener('click', e => { if (!e.target.closest('label,input,select')) askCompass(); }); // its question would keep the list of files from opening

let dialNorth = false;            // the dial in the Points tab points north, not to the point
try { dialNorth = localStorage.getItem('uav-dial') === 'north'; } catch { /* private window */ }
function turnDial() {
  const s = $('dial'); if (!s || !me || !target) return;
  const h = heading ?? 0; s.querySelector('.ring').setAttribute('transform', `rotate(${-h} 36 36)`); s.querySelector('.hand').setAttribute('transform', `rotate(${(dialNorth ? 0 : bearing(me.at, target.at).deg) - h} 36 36)`);
}
const dial = () => `<button type="button" class="dial" data-dial aria-label="${dialNorth ? 'Points north. Tap to point to the point' : 'Points to the point. Tap to point north'}"><svg id="dial" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="33" fill="#fff" stroke="#b9bec3" stroke-width="2"/><g class="ring"><path d="M36 3v5M69 36h-5M36 69v-5M3 36h5" stroke="#565b61" stroke-width="2"/><text x="36" y="18" text-anchor="middle" font-size="11" font-weight="700" fill="#c0151b">N</text></g><g class="hand">${dialNorth ? '<path d="M36 19l7 17H29z" fill="#c0151b"/><path d="M36 53l7-17H29z" fill="#a9afb6"/>' : '<path d="M36 13l13 37-13-8-13 8z" fill="currentColor"/>'}</g></svg><span>${dialNorth ? 'North' : 'To the point'}</span></button>`;
function startGps() {
  if (!isSecureContext || !navigator.geolocation) { gpsNote = 'Location does not work this way. Open the app from its https address or its icon.'; return show(); }
  gpsNote = 'Finding your location. Without a network the first fix can take a few minutes.';
  startCompass(); turned = false;
  watchId = navigator.geolocation.watchPosition(p => {
    const c = p.coords, first = !me;
    adopt(c.longitude, c.latitude);
    const at = proj.fromLonLat(c.longitude, c.latitude);
    me = { at, acc: c.accuracy, alt: phoneHeight(c, at), altAcc: c.altitudeAccuracy }; gpsNote = '';
    if (!turned && Number.isFinite(c.heading) && c.speed > 0.7) heading = c.heading; // no compass: while walking, the way you go
    if (first && (wanted || inMap(me.at))) toMe();
    if (follow) [view.x, view.y] = me.at;
    show(); draw();
  }, e => {
    gpsNote = e.code !== 1 ? 'No location yet. Check that Location is switched on, and move to an open place.' : `Location is not allowed. Allow it for ${apple ? 'this app under Settings, Privacy & Security, Location Services' : 'this site in the browser settings'}, then tap the arrow on the map again.`;
    if (e.code === 1) stopGps();
    show();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  show();
}
let wanted = false;               // the location button was pressed, so the map goes there even when it is far from the blocks
function toMe() { if (!me) return false; follow = true; view.s = Math.max(view.s, canvas.width / 500); [view.x, view.y] = me.at; draw(); return true; } // the map around the phone
function stopGps() { if (headUp) { setHeadUp(false); turnTo(0); } if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null; me = null; follow = false; heading = null; recent = []; draw(); }

// ---------- heights and controller ----------

let allOpen = false;              // the full table of numbers is unfolded
const here = () => spotAt ? { at: spotAt } : me;
function showHeights() {
  $('gps').setAttribute('aria-pressed', follow);
  const p = here(), z = p && heightAt(...p.at), n = p && geoidAt(...p.at), dem = p && z !== null && n !== null ? z + n : null, around = me && !spotAt && dem !== null ? groundWithin(me.at, Math.min(60, me.acc)) : null, poor = me && !spotAt && me.acc > 30, own = me && !spotAt ? phoneEh() : null;
  $('here').innerHTML = !p ? `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see the height where you stand.')}</p>` : `<div class="head"><h2>${spotAt ? 'Tapped place' : 'Where you stand'}</h2>${spotAt ? btn('Back to me', 'data-mine') : `<span class="acc ${me.acc > 30 ? 'no' : me.acc > 12 ? 'warn' : 'ok'}">±${me.acc.toFixed(0)} m</span>`}</div>
    <div class="tiles"><div><b>${dem === null ? '–' : `${dem.toFixed(1)}<small> m</small>`}</b><span>DEM + geoid</span></div>${spotAt ? '' : `<div${own !== null && dem !== null && Math.abs(own - dem) > 15 ? ' class="warn"' : ''}><b>${own === null ? '–' : `${own.toFixed(1)}<small> m</small>`}</b><span>Phone GPS${own !== null && seaLevel ? ' + geoid' : ''}${own !== null && me.altAcc ? ` ±${me.altAcc.toFixed(0)}` : ''}</span></div>`}</div>
    <p class="mut">Ellipsoidal heights (EH)${dem === null ? G ? '. Outside the terrain of the package' : '. The first one needs the field package' : `${around && around[1] - around[0] >= 1 ? `. ${(around[0] + n).toFixed(0)}-${(around[1] + n).toFixed(0)} m within the GPS error` : ''}${own === null ? '' : `. The phone is ${Math.abs(own - dem).toFixed(1)} m ${own >= dem ? 'higher' : 'lower'}`}`}${poor ? me.acc > 500 ? '. Only an approximate location is allowed: switch on Precise Location' : '. Wait in an open place for a better fix' : ''}</p>
    <dl>${z === null ? '' : `<dt>OH</dt><dd>${z.toFixed(1)} m&nbsp;<span class="mut">(EH − ${n.toFixed(2)})</span></dd>`}${copyRow('WGS84', latLon(p.at, 7))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...p.at), 1))}${copyRow(esc(proj.name), metres(p.at, 1))}</dl>`;

  controllerCard(here());
}
function controllerCard(p) {
  const byPhone = $('from').value === 'gps', aside = byPhone && spotAt && me; // the phone only measures where it is, so then that is the takeoff point, whatever was tapped
  if (byPhone && me) p = me;
  const z = p && heightAt(...p.at), n = p && geoidAt(...p.at), dem = p && z !== null && n !== null ? z + n : null, own = byPhone && me ? phoneEh() : null;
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
  if (P === null || P === undefined) return bad({ dem: 'No terrain here. Use the phone height or type one in.', gps: me ? 'This phone gives no height yet. Wait in an open place.' : 'Tap the arrow on the map first, so the phone can measure its height.', own: 'Type the height of the takeoff point.' }[$('from').value]);
  let way;
  try { way = highestBetween(b.polys.map(q => q[0]), p.at); } catch (e) { return bad(`${b.name}: ${e.message}`); }
  const top = way.z + (geoidAt(...way.at) ?? 0), c = controller(b.h + nb, b.target + nb, P, top, clear, b.set?.rth), asl = aslAt(...middle(b), b.h), gap = me && (byPhone || !spotAt) && dem !== null && $('from').value !== 'dem' ? Math.abs(P - dem) : 0;
  c.climb = Math.max(c.climb, c.need); // an altitude that was set by hand in the planner may be too low from here
  if (c.alt <= 0) return bad(`${b.name} is flown at ${(b.h + nb).toFixed(1)} m, below this takeoff point.`);
  const p4 = b.drone === 'p4', big = (v, unit, name) => `<div><b>${v}${unit ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`;
  $('set').innerHTML = `${aside ? '<p class="mut">Taking off where you stand, not at the tapped place.</p>' : ''}${b.ok === false ? '<p class="bad">The planner found problems with this block. Do not fly it as it is.</p>' : ''}${gap > 15 ? `<p class="bad">This is ${gap.toFixed(0)} m away from the DEM height. ${Math.abs(gap - Math.abs(n)) < 6 ? 'It looks like a height above sea level (OH): EH is wanted.' : 'Check it before you use it.'}</p>` : ''}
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
  $('where').innerHTML = !me ? `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see how far each point is.')}</p>` : `<span class="mut">${esc(at.text)}${far ? ', off the map' : ''}</span>${btn('Stop location', 'data-stop')}`;
  const b = me && target && bearing(me.at, target.at), z = target && heightAt(...target.at), n = target && geoidAt(...target.at);
  $('target').hidden = !target; $('pbox').hidden = !points.length;
  if (target) $('target').innerHTML = `<div class="head"><h2>${esc(target.name)}</h2><span class="mut">${esc(blocks.filter(b => contains(b, target.at)).map(b => b.name).join(', ') || 'outside every block')}</span></div>${b ? `<div id="way"><div class="big">${distText(b.dist)}</div><div><strong>${b.text}</strong> ${b.deg.toFixed(0)}°</div>${dial()}</div>${b.dist < me.acc ? '<p><strong>Look around for it now.</strong> You are within the GPS error.</p>' : ''}` : ''}
    <dl>${copyRow('WGS84', latLon(target.at))}${copyRow(esc(proj.name), metres(target.at))}${target.eh !== undefined ? `<dt>Measured</dt><dd>EH ${target.eh.toFixed(3)} m${target.from ? ` (column “${esc(target.from)}”)` : ''}</dd>` : z === null ? '' : `<dt>Ground</dt><dd>EH ${(z + n).toFixed(1)} m</dd>`}</dl>
    <div class="row">${btn(target.start ? 'Convert' : 'Convert or use as base station', 'data-base')}</div>`;
  turnDial();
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
page.turns = true;
let scaled = '';
function showScale() { // always there once the map has a place, also without a package
  const on = !!proj && !!(extent() || me || conv || layers.some(([l, on]) => on && l === 'sat')), k = view.s / dpr(), nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].filter(m => m * k < 110).pop() || 2, up = $('readout').hidden ? 26 : 26 + $('readout').offsetHeight + 7;
  const text = `${nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}${view.r ? '' : ' ↑ N'}`, now = [on, text, (nice * k).toFixed(1), up].join();
  if (now === scaled) return;
  scaled = now; $('scale').hidden = !on; $('scale').style.setProperty('--up', `${up}px`); $('scale').innerHTML = `<i style="width:${(nice * k).toFixed(1)}px"></i><span>${text}</span>`;
}
page.twisted = () => { if (headUp) setHeadUp(false); };
page.moved = () => { follow = false; if (headUp) setHeadUp(false); $('gps').setAttribute('aria-pressed', false); };
page.pivot = () => follow ? me.at : null;
page.paint = u => {
  const inside = me ? blocks.filter(b => contains(b, me.at)) : [];
  drawBase();
  drawBlocks(picked ? [...inside, picked] : inside);
  if (me && target) dashed(me.at, target.at);
  const shown = !$('p-conv').hidden && points.includes(conv); drawPoints(shown ? conv : target); drawConv(!shown);
  if (spotAt) { spot(spotAt, 7, '#fff', '#111'); const [x, y] = scr(spotAt); label('Here', x, y - 13 * u); }
  if (me) {
    spot(me.at, me.acc * view.s / u, 'rgba(26,115,232,.18)', 'rgba(26,115,232,.6)', 1);
    if (heading !== null) { // the blue beam is where the phone points, fading out
      const [x, y] = scr(me.at), a = (heading - 90) * RAD + view.r, R = 64 * u, g = ctx.createRadialGradient(x, y, 6 * u, x, y, R);
      g.addColorStop(0, 'rgba(26,115,232,.85)'); g.addColorStop(1, 'rgba(26,115,232,0)');
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R, a - 0.52, a + 0.52); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
      ctx.beginPath(); for (const [d, w] of [[19, 0], [11, 0.55], [11, -0.55]]) ctx.lineTo(x + Math.cos(a + w) * d * u, y + Math.sin(a + w) * d * u); // and a small tip on the dot, to be seen on any ground
      ctx.closePath(); ctx.fillStyle = '#1a73e8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * u; ctx.fill(); ctx.stroke();
    }
    spot(me.at, 8, '#1a73e8', '#fff', 3);
  }
  showScale();
  $('north').hidden = !view.r; if (view.r) $('north').firstElementChild.style.transform = `rotate(${view.r}rad)`;
};

// ---------- layers ----------

const LAYERS = { photo: 'Orthophoto', sat: 'Satellite', dem: 'Terrain (DEM)' };
let layers = [['photo', true], ['sat', false], ['dem', true]]; // the first one lies on top
try { const l = JSON.parse(localStorage.getItem('uav-layers')); if (l?.length === 3 && l.every(([k]) => LAYERS[k]) && new Set(l.map(([k]) => k)).size === 3) layers = l; } catch { /* nothing kept yet */ }
const has = k => k === 'photo' ? !!photos : k === 'dem' ? !!G : true;
function showLayers() {
  $('layers').innerHTML = layers.map(([k, on], i) => `<div class="lay"><label><input type="checkbox" data-lay="${k}"${on ? ' checked' : ''}><span>${LAYERS[k]}${k === 'sat' ? '<small>needs a network</small>' : has(k) ? '' : '<small>not in the package</small>'}</span></label>${btn(icon('up'), `class="ib" data-up="${i}" aria-label="Move ${LAYERS[k]} up"${i ? '' : ' disabled'}`)}${btn(icon('down'), `class="ib" data-up="${i + 1}" aria-label="Move ${LAYERS[k]} down"${i < 2 ? '' : ' disabled'}`)}</div>`).join('') + '<p class="mut">The first one lies on top.</p>';
}
function somewhere() { // satellite pictures alone: begin with a map of the country, not in the sea
  if (!extent() && !me && !conv && proj && layers.some(([l, on]) => on && l === 'sat') && Math.hypot(view.x, view.y) < 1) { [view.x, view.y] = proj.fromLonLat(120.95, 23.7); view.s = Math.min(canvas.width / 260e3, canvas.height / 420e3); }
}
function layersChanged() { somewhere(); try { localStorage.setItem('uav-layers', JSON.stringify(layers)); } catch { /* private window */ } showLayers(); draw(); }
function openLayers(on) { $('layers').hidden = !on; $('laybtn').setAttribute('aria-expanded', on); if (on) showLayers(); }

const SOURCES = [ // the first one that covers the middle of the map
  { in: (lon, lat) => lon > 118 && lon < 122.3 && lat > 21.7 && lat < 26.5, max: 19, name: '© NLSC, Taiwan', url: (z, x, y) => `https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/${z}/${y}/${x}` },
  { in: () => true, max: 18, name: '© Esri, Maxar, Earthstar Geographics', url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` },
];
const seen = new Map(); // pictures by address, the ones used last at the end
function tile(url, fetchIt) {
  let t = seen.get(url);
  if (t && !(t.failed && fetchIt && Date.now() - t.failed > 15000)) { seen.delete(url); seen.set(url, t); return t.ok ? t.img : null; }
  if (!fetchIt || navigator.onLine === false) return null;
  t = { img: new Image(), ok: false }; seen.set(url, t);
  t.img.onload = () => { t.ok = true; draw(); }; t.img.onerror = () => { t.failed = Date.now(); }; t.img.referrerPolicy = 'no-referrer'; t.img.src = url;
  return null;
}
function drawSatellite() {
  const W = canvas.width, H = canvas.height, at = (px, py) => proj.toLonLat(...unscr(px, py)), [lon, lat] = at(W / 2, H / 2), src = SOURCES.find(s => s.in(lon, lat));
  const z = Math.max(3, Math.min(src.max, Math.round(Math.log2(156543.034 * Math.cos(lat * RAD) * view.s) - 0.3))), n = 2 ** z;
  const X = l => (l + 180) / 360 * n, Y = l => (1 - Math.asinh(Math.tan(l * RAD)) / Math.PI) / 2 * n, L = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD, corner = (x, y) => { return scr(proj.fromLonLat(x / n * 360 - 180, L(y))); };
  const c = [at(0, 0), at(W, 0), at(0, H), at(W, H)], xs = c.map(p => X(p[0])), ys = c.map(p => Y(p[1])), x0 = Math.floor(Math.min(...xs)), x1 = Math.floor(Math.max(...xs)), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(n - 1, Math.floor(Math.max(...ys)));
  if (!Number.isFinite(x0 + x1 + y0 + y1) || (x1 - x0 + 1) * (y1 - y0 + 1) > 150) return;
  let any = false;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let img = tile(src.url(z, x, y), true), k = 0;
    while (!img && k < 4 && z - k > 3) { k++; img = tile(src.url(z - k, x >> k, y >> k), false); } // while it loads, a part of a coarser one
    if (!img) continue;
    const q = 256 >> k, m = z < 9 ? 8 : z < 12 ? 4 : 1, e = 1 / m; any = true; // far out a picture covers so much ground that it bends: draw it in pieces, or there are gaps
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const p = corner(x + i * e, y + j * e), r = corner(x + (i + 1) * e, y + j * e), d = corner(x + i * e, y + (j + 1) * e), w = 256 * e;
      ctx.setTransform((r[0] - p[0]) / w, (r[1] - p[1]) / w, (d[0] - p[0]) / w, (d[1] - p[1]) / w, p[0], p[1]);
      ctx.drawImage(img, (x - (x >> k << k) + i * e) * q, (y - (y >> k << k) + j * e) * q, q * e, q * e, 0, 0, w + 0.6, w + 0.6);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const url of seen.keys()) { if (seen.size <= 220) break; seen.delete(url); }
  if (any) return src.name;
}
page.base = () => {
  ctx.fillStyle = '#dfe2e4'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.imageSmoothingEnabled = true;
  let credit = '';
  for (const [k, on] of [...layers].reverse()) if (on && has(k)) { if (k === 'dem') hillshade(0); else if (k === 'photo') drawPhotos(); else if (proj) credit = drawSatellite() || ''; }
  ctx.imageSmoothingEnabled = false; $('credit').hidden = !credit; $('credit').textContent = credit;
};
$('north').addEventListener('click', () => { if (headUp) setHeadUp(false); turnTo(0); });
$('laybtn').addEventListener('click', () => openLayers($('layers').hidden));
$('layers').addEventListener('change', e => { const l = layers.find(([k]) => k === e.target.dataset.lay); if (l) { l[1] = e.target.checked; layersChanged(); } });
$('layers').addEventListener('click', e => { const b = e.target.closest('[data-up]'); if (!b) return; const i = +b.dataset.up; [layers[i - 1], layers[i]] = [layers[i], layers[i - 1]]; layersChanged(); });
canvas.addEventListener('pointerdown', () => openLayers(false));
addEventListener('online', draw);

// ---------- the panel slides down and up ----------

const upright = matchMedia('(orientation:portrait)'), sheet = { open: 0.58, now: 0.58 }; // now: share of the screen; 0 is only the tabs
const low = () => $('grip').offsetHeight + $('panel').querySelector('header').offsetHeight + (parseFloat(getComputedStyle($('panel')).paddingBottom) || 0) - 14; // the panel reaches 14 px over the map
function setSheet(px, glide) { document.body.classList.toggle('glide', !!glide); document.body.style.setProperty('--sheet', `${Math.round(px)}px`); }
function snap(share) { sheet.now = share; setSheet(share ? innerHeight * share : low(), true); document.body.classList.toggle('low', !share); $('scroll').inert = !share; }
let pull = null;
$('panel').addEventListener('touchstart', e => { pull = !upright.matches || e.touches.length > 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, h: sheet.now ? innerHeight * sheet.now : low(), body: !!e.target.closest('#scroll'), on: false, last: [] }; }, { passive: true });
$('panel').addEventListener('touchmove', e => {
  if (!pull) return;
  const f = e.touches[0], dy = f.clientY - pull.y;
  if (!pull.on) { // in the text a pull only counts from its very top, downwards; anything else scrolls
    if (Math.abs(dy) < 14 && Math.abs(f.clientX - pull.x) < 14) return; // a finger that taps slips a little
    if (Math.abs(f.clientX - pull.x) > Math.abs(dy) || pull.body && (dy < 0 || $('scroll').scrollTop > 0)) { pull = null; return; }
    pull.on = true; pull.y = f.clientY;
  }
  if (e.cancelable) e.preventDefault();
  pull.last.push([f.clientY, e.timeStamp]); if (pull.last.length > 5) pull.last.shift();
  pull.to = Math.max(low(), Math.min(innerHeight * 0.88, pull.h - (f.clientY - pull.y))); setSheet(pull.to);
}, { passive: false });
for (const type of ['touchend', 'touchcancel']) $('panel').addEventListener(type, e => {
  const p = pull; pull = null; if (!p?.on || p.to === undefined) return;
  if (e.cancelable) e.preventDefault(); // no tap on what was under the finger
  const [a, b] = [p.last[0], p.last.at(-1)], v = b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : 0, stops = [0, 0.58, 0.88], share = p.to / innerHeight, near = stops.reduce((s, t) => Math.abs((t || low() / innerHeight) - share) < Math.abs((s || low() / innerHeight) - share) ? t : s);
  const from = stops.indexOf(sheet.now); snap(Math.abs(v) > 0.4 ? (v > 0 ? share < 0.58 ? 0 : 0.58 : share > 0.58 ? 0.88 : 0.58) : near === sheet.now && Math.abs(p.to - p.h) > 70 ? stops[Math.max(0, Math.min(2, from + (p.to < p.h ? -1 : 1)))] : near); // a flick goes on to the next stop
});
$('grip').addEventListener('click', () => snap(sheet.now ? 0 : 0.58));
document.querySelector('nav').addEventListener('click', () => { if (!sheet.now) snap(0.58); });
addEventListener('resize', () => { if (upright.matches) snap(sheet.now); else $('scroll').inert = false; });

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
  showLayers(); say(problems, '', remarks.map(esc).join('<br>')); show(); if (!added || !me || !inMap(me.at) || !toMe()) fit(r.blocks.length ? r.blocks : null);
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
$('target').addEventListener('click', e => { if (e.target.closest('[data-dial]')) { dialNorth = !dialNorth; try { localStorage.setItem('uav-dial', dialNorth ? 'north' : ''); } catch { /* private window */ } return show(); } if ('base' in e.target.dataset) { conv = target; showConvert(); openTab('conv'); } });
$('where').addEventListener('click', e => { if ('stop' in e.target.dataset) { stopGps(); show(); } });
$('here').addEventListener('click', e => { if ('mine' in e.target.dataset) { spotAt = null; show(); draw(); } });
$('gps').addEventListener('click', () => {
  const again = follow && me && !spotAt; spotAt = null; wanted = true;
  if (watchId === null) startGps();
  else if (again && headUp) { setHeadUp(false); turnTo(0); }
  else if (again && heading !== null) { setHeadUp(true); turnTo(-heading * RAD); } // pressed again: the map turns with the phone
  else if (me) toMe();
  show();
});
$('cme').addEventListener('click', () => { if (me) { conv = { at: me.at }; showConvert(); } else { if (watchId === null) startGps(); $('nout').textContent = gpsNote; } });
$('big').addEventListener('click', () => { const on = document.body.classList.toggle('full'); $('big').setAttribute('aria-pressed', on); $('big').setAttribute('aria-label', on ? 'Show the panel again' : 'Map on the whole screen'); });
$('block').addEventListener('change', () => { picked = blocks.filter(b => b.h !== undefined)[$('block').value]; $('block').blur(); show(); fit([picked]); });
$('set').addEventListener('toggle', e => { allOpen = e.target.open; }, true);
$('from').addEventListener('change', () => { if ($('from').value === 'gps') { spotAt = null; if (watchId === null) startGps(); } show(); draw(); }); $('own').addEventListener('input', show);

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
  showConvert(); say(problems); show(); fit(); somewhere(); draw();
  keepOffline();
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') startGps(); } catch { /* older Safari cannot say; the button still works */ }
})();
