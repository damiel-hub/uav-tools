'use strict';
// The field app: offline map, where am I, heights at this spot, numbers for the controller, finding points.
const apple = 'standalone' in navigator; // Safari on iPhone and iPad
let me = null, watchId = null, follow = false, gpsNote = ''; // me: {at, acc, alt, altAcc}; alt is the height exactly as the phone gives it
let heading = null;                // where the phone points, 0 is north
let chosen = null;                  // the one thing that is selected: {at, name, p: the point it is, rough: only tapped, so without needless decimals, eh, note}. Its ✕ lets go of it
let startAt = 'me';                // where the drone takes off: 'me', or 'place' for the selected place
let heightOf = null;               // the takeoff place that the choice under Takeoff height from was made for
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

let dialNorth = false;            // the dial of the selected point points north, not to the point
try { dialNorth = localStorage.getItem('uav-dial') === 'north'; } catch { /* private window */ }
function turnDial() {
  const s = $('dial'); if (!s || !me || !chosen) return;
  const h = heading ?? 0; s.querySelector('.ring').setAttribute('transform', `rotate(${-h} 36 36)`); s.querySelector('.hand').setAttribute('transform', `rotate(${(dialNorth ? 0 : bearing(me.at, chosen.at).deg) - h} 36 36)`);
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
    me = { at, acc: c.accuracy, alt: phoneHeight(c, at), altAcc: c.altitudeAccuracy, time: p.timestamp }; gpsNote = '';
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
const put = (el, html) => { if (el.put !== html) el.innerHTML = el.put = html; }; // only when something changed, or a button would be replaced under a finger every second
const figure = (value, unit, name, look = '') => `<div${look && ` class="${look}"`}><b>${value}${unit && value !== '–' ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`;
const demEh = at => { const z = heightAt(...at), n = geoidAt(...at); return z === null || n === null ? null : z + n; };
function rows(at, eh, exact) { // the coordinates of a place, the same everywhere
  const n = geoidAt(...at);
  return `<dl>${eh === null || n === null ? '' : `<dt>OH</dt><dd>${(eh - n).toFixed(exact && chosen?.eh !== undefined ? 3 : 1)} m&nbsp;<span class="mut">(EH − ${n.toFixed(2)})</span></dd>`}${copyRow('WGS84', latLon(at, exact ? 9 : 7))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...at), exact ? 4 : 1))}${copyRow(esc(proj.name), metres(at, exact ? 3 : 1))}</dl>`;
}
function showHere() { // only ever about where I stand
  $('savehere').hidden = !me;
  if (!me) return put($('here'), `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see the height where you stand.')}</p>`);
  const dem = demEh(me.at), n = geoidAt(...me.at), own = phoneEh(), around = dem === null ? null : groundWithin(me.at, Math.min(60, me.acc)), gap = own === null || dem === null ? 0 : own - dem;
  const notes = [dem === null && (G ? 'Outside the terrain of the package' : 'The first height needs the field package'), around && around[1] - around[0] >= 1 && `${(around[0] + n).toFixed(0)}-${(around[1] + n).toFixed(0)} m within the GPS error`, own !== null && dem !== null && `The phone is ${Math.abs(gap).toFixed(1)} m ${gap >= 0 ? 'higher' : 'lower'}`, me.acc > 500 ? 'Only an approximate location is allowed: switch on Precise Location' : me.acc > 30 && 'Wait in an open place for a better fix'].filter(Boolean);
  put($('here'), `<h2>Where you stand</h2>
    <div class="tiles">${figure(dem === null ? '–' : dem.toFixed(1), 'm', 'EH, DEM')}${figure(own === null ? '–' : own.toFixed(1), 'm', `EH, phone${own !== null && me.altAcc ? ` ±${me.altAcc.toFixed(0)}` : ''}`, Math.abs(gap) > 15 ? 'warn' : '')}</div>
    ${notes.length ? `<p class="mut">${notes.join('. ')}</p>` : ''}${rows(me.at, dem)}`);
}
const flyable = () => blocks.filter(b => b.h !== undefined);
function showFlight() {
  const list = flyable(), there = !!chosen && (!me || startAt === 'place'), p = there ? chosen : me;
  $('rc').hidden = !list.length || !p; $('nofly').hidden = !$('rc').hidden;
  if (!$('nofly').hidden) $('nofly').textContent = !list.length ? 'The numbers for the controller come with the field package from the planner.' : gpsNote || 'Tap the arrow on the map, or tap the place where the drone takes off.';
  if ($('rc').hidden) return;
  put($('startat'), me && chosen ? `<div class="mut" style="font-size:14px">Take off from</div><div class="seg" role="group" aria-label="Take off from">${btn('Where you stand', `data-from="me" aria-pressed="${!there}"`)}${btn(esc(chosen.name), `data-from="place" aria-pressed="${there}"`)}</div>` : `<h2>Take off from ${there ? chosen.p ? esc(chosen.name) : `the ${chosen.name.toLowerCase()}` : 'where you stand'}</h2>`);
  const spotNow = there ? chosen : 'me';
  if (heightOf !== spotNow) { heightOf = spotNow; $('from').value = there ? 'dem' : 'gps'; $('own').value = ''; } // the phone only measures where it is; a height that was typed for another place must not stay
  const n = geoidAt(...p.at), dem = demEh(p.at), own = $('from').value === 'gps' && !there && me ? phoneEh() : null;
  const start = list.filter(b => b.takeoff).map(b => ({ b, ...bearing(p.at, b.takeoff), off: contains(b, p.at) ? 0 : toEdge(b, p.at).dist })).sort((a, b) => a.dist - b.dist || a.off - b.off)[0]; // several blocks can share a takeoff point: then the one you are in
  if (!list.includes(picked)) picked = (start?.dist < 100 && start.b) || list.find(b => contains(b, p.at)) || [...list].sort((a, b) => toEdge(a, p.at).dist - toEdge(b, p.at).dist)[0];
  const names = list.map(b => b.name).join('\n');
  if ($('block').dataset.names !== names) { $('block').dataset.names = names; $('block').innerHTML = list.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join(''); }
  if (document.activeElement !== $('block')) $('block').value = list.indexOf(picked);
  $('ownbox').hidden = $('from').value !== 'own';
  const b = picked, nb = geoidAt(...middle(b)) ?? 0, P = { dem, gps: own, own: $('own').value.trim() === '' ? null : Number($('own').value) }[$('from').value], bad = text => put($('set'), `<p class="bad">${esc(text)}</p>`);
  if (P === null || P === undefined) return bad({ dem: 'No terrain here. Choose another height above.', gps: me ? 'This phone gives no height yet. Wait in an open place, or choose DEM.' : 'Tap the arrow on the map first, so the phone can measure its height.', own: 'Type the height of the takeoff point.' }[$('from').value]);
  let way;
  try { way = highestBetween(b.polys.map(q => q[0]), p.at); } catch (e) { return bad(`${b.name}: ${e.message}`); }
  const top = way.z + (geoidAt(...way.at) ?? 0), c = controller(b.h + nb, b.target + nb, P, top, clear, b.set?.rth), asl = aslAt(...middle(b), b.h), gap = dem !== null && $('from').value !== 'dem' ? Math.abs(P - dem) : 0;
  c.climb = Math.max(c.climb, c.need); // an altitude that was set by hand in the planner may be too low from here
  if (c.alt <= 0) return bad(`${b.name} is flown at ${(b.h + nb).toFixed(1)} m, below this takeoff point.`);
  const p4 = b.drone === 'p4';
  put($('set'), `${b.ok === false ? '<p class="bad">The planner found problems with this block. Do not fly it as it is.</p>' : ''}${gap > 15 ? `<p class="bad">This is ${gap.toFixed(0)} m away from the DEM height. ${$('from').value === 'gps' ? 'Wait for a better fix, or choose DEM.' : Math.abs(gap - Math.abs(n)) < 6 ? 'It looks like a height above sea level (OH): EH is wanted.' : 'Check it before you use it.'}</p>` : ''}${$('from').value === 'dem' ? '' : `<p>Takeoff height ${P.toFixed(1)} m${dem === null ? '' : `, DEM ${dem.toFixed(1)} m`}</p>`}
    ${b.takeoff ? (s => `<p>${esc(s.dist < 15 ? 'This is the planned takeoff point.' : `Planned takeoff point: ${distText(s.dist)} to the ${s.text}.`)}</p>`)(bearing(p.at, b.takeoff)) : ''}
    <div class="tiles">${p4 ? figure(c.alt, 'm', 'Height') + figure(signed(c.offset), 'm', 'Relative Altitude') + figure(c.climb, 'm', 'RTH altitude') : figure(c.climb, 'm', 'Safe Takeoff and RTH') + figure(asl.toFixed(0), 'm', 'ASL in the air') + figure(`&gt; ${c.climb}`, 'm', 'Max Altitude') + figure(b.gsd.toFixed(2), 'cm', 'Ortho GSD')}</div>
    <p class="mut">${p4 || !b.heights ? 'Another takeoff point needs new numbers.' : b.heights === 'asl' ? 'At another takeoff point, only Safe Takeoff and RTH Altitude change.' : 'At another takeoff point, type all of these numbers again.'}</p>
    <details${allOpen ? ' open' : ''}><summary>All numbers</summary>${controllerTable(b.drone, c, asl, b.above)}
      <table class="set"><tbody>${[['RTK height in the air (EH)', `${(b.h + nb).toFixed(0)} m`], ['Highest ground on the way', `${top.toFixed(0)} m`], ['Flight height − takeoff', `${(b.h + nb).toFixed(1)} − ${P.toFixed(1)}`]].map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></details>`);
}

// ---------- the selected place, points ----------

const drop = name => btn(icon('close'), `data-drop aria-label="Let go of ${esc(name)}"`);
function showPlace() {
  $('place').hidden = !chosen; $('list').hidden = !!chosen; showMark();
  if (!chosen) return showList();
  const { at, name, eh, p, rough, note } = chosen, b = me && bearing(me.at, at), dem = demEh(at), inside = blocks.filter(b => contains(b, at));
  put($('place'), `<div class="head"><h2>${esc(name)}</h2><span class="mut">${esc(inside.map(b => b.name).join(', ') || 'outside every block')}</span>${drop(name)}</div>${note ? `<p class="bad">${esc(note)}</p>` : ''}${p?.mark ? `<p class="mut">${esc(markText(p))}</p>` : ''}
    ${b ? `<div id="way"><div class="big">${distText(b.dist)}</div><div><strong>${b.text}</strong> ${b.deg.toFixed(0)}°</div>${dial()}</div>${b.dist < me.acc ? '<p><strong>Look around for it now.</strong> You are within the GPS error.</p>' : ''}` : ''}
    <div class="tiles">${eh === undefined ? '' : figure(eh.toFixed(3), 'm', `EH, measured${p?.from ? ` (column “${esc(p.from)}”)` : ''}`)}${figure(dem === null ? '–' : dem.toFixed(1), 'm', 'EH, DEM')}</div>
    ${rows(at, eh ?? dem, !rough && !p?.mark)}
    <div class="row">${flyable().length ? btn('Take off here', 'data-off') + inside.map(b => b.h === undefined || b === picked ? '' : btn(`Fly ${esc(b.name)}`, `data-fly="${blocks.indexOf(b)}"`)).join('') : ''}${btn('Convert, RTK base', 'data-calc')}</div>`);
  turnDial();
}
let onlyMarks = false;             // the list shows my marks only
let typed = null;                  // the place that the coordinates in the search box stand for
function showList() {
  const q = $('q').value.trim(), mine = points.filter(p => p.mark), found = (onlyMarks &&= !!mine.length, onlyMarks ? mine : points).filter(p => p.name.toLowerCase().includes(q.toLowerCase()));
  $('which').hidden = !mine.length; $('shareall').hidden = !onlyMarks;
  for (const b of $('which').children) { b.setAttribute('aria-pressed', (b.dataset.which === 'marks') === onlyMarks); if (b.dataset.which === 'marks') b.textContent = `Marks (${mine.length})`; }
  typed = q && !found.length ? typedPlace(q) : null; if (typed) typed.name = 'Typed position';
  const list = typed ? [typed] : found, where = at => esc(blocks.filter(b => contains(b, at)).map(b => b.name).join(', ') || 'none');
  $('plist').hidden = !list.length; $('none').hidden = !!list.length;
  $('none').textContent = q ? 'No point has this name. For a place, type latitude and longitude, or E and N.' : 'No points yet. Add files with +, or type coordinates.';
  put($('plist'), `<thead><tr><th scope="col">Point</th><th scope="col">${me ? 'Distance' : `${esc(proj.name)} E, N`}</th><th scope="col">${me ? 'Direction' : 'Block'}</th></tr></thead><tbody>${list.map(p => {
    const d = me && bearing(me.at, p.at);
    return `<tr><td>${btn(esc(p.name), `data-i="${points.indexOf(p)}"`)}</td><td>${d ? distText(d.dist) : p.at.map(v => v.toFixed(0)).join(', ')}</td><td>${d ? d.text : where(p.at)}</td></tr>`;
  }).join('')}</tbody>`);
}
let calcFor = null;                // what the Convert tab was filled in for
function showCalc() {
  if (calcFor !== chosen) { calcFor = chosen; $('cq').value = !chosen ? '' : chosen.p ? chosen.name : latLon(chosen.at); $('hits').hidden = true; $('eh').value = $('oh').value = ''; showConvert(); } // a height that was typed for another place must not stay
  const at = chosen?.at, dem = at ? demEh(at) : null, lost = !at && $('cq').value.trim() && $('hits').hidden;
  put($('cres'), at ? `${chosen.note ? `<p class="bad">${esc(chosen.note)}</p>` : ''}<dl>${copyRow('WGS84', latLon(at))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...at)))}${copyRow(esc(proj.name), metres(at))}${dem === null ? '' : `<dt>DEM</dt><dd>EH ${dem.toFixed(1)} m, OH ${heightAt(...at).toFixed(1)} m</dd>`}</dl>` : lost ? '<p class="bad">No point has this name. For a place, type latitude and longitude, or E and N.</p>' : '');
}
let untold = true;                 // nothing was selected when typing began, so a height that is there already belongs to what is being typed
function typeCalc() { // a name or coordinates, while they are being typed
  const bareName = s => s.toLowerCase().replace(/\s+/g, ''), q = bareName($('cq').value), named = q ? points.filter(p => bareName(p.name).includes(q)) : [], exact = named.find(p => bareName(p.name) === q), others = named.filter(p => p !== exact).slice(0, 8);
  const place = !exact && !named.length && q ? typedPlace($('cq').value) : null, what = exact ? asPlace(exact) : place && { ...place, name: 'Typed position' };
  $('hits').hidden = !others.length; $('hits').innerHTML = others.map(p => btn(esc(p.name), `data-i="${points.indexOf(p)}"`)).join('');
  if (!untold) $('eh').value = $('oh').value = '';
  chosen = conv = calcFor = what; startAt = 'me'; showConvert(what?.eh === undefined);
  if (what && inMap(what.at)) { page.moved(); [view.x, view.y] = what.at; }
  show(); draw();
}
function showChip() { // on the map, so it is there with every tab, and with the panel down
  const inside = me ? blocks.filter(b => contains(b, me.at)) : [], next = me && !inside.length && blocks.map(b => ({ b, ...toEdge(b, me.at) })).sort((a, b) => a.dist - b.dist)[0], d = me && chosen && bearing(me.at, chosen.at);
  const mine = me ? `${inside.length ? `In ${esc(inside.map(b => b.name).join(', '))} ` : next ? `${esc(`${next.b.name} is ${distText(next.dist)} ${next.text}`)} ` : ''}<span class="acc ${me.acc > 30 ? 'no' : me.acc > 12 ? 'warn' : 'ok'}">±${me.acc.toFixed(0)}&nbsp;m</span>` : watchId === null ? '' : 'Finding your location…';
  put($('chip'), `${chosen ? `<div class="sel"><button type="button" data-open><span>${esc(chosen.name)}${d ? ':' : ''}</span>${d ? `<span>${esc(`${distText(d.dist)} ${d.text}`)}</span>` : ''}</button>${drop(chosen.name)}</div>` : ''}${mine && `<div>${mine}</div>`}`);
  $('chip').hidden = !chosen && !mine; headroom = $('chip').hidden ? 34 : chosen ? 92 : 50;
}

// ---------- marks: places that were saved here ----------

const markText = p => `Saved ${new Date(p.mark.time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${p.mark.acc === undefined ? ', picked on the map' : `, phone GPS ±${p.mark.acc.toFixed(0)} m${Number.isFinite(p.mark.high) ? `, phone EH ${p.mark.high.toFixed(1)} m` : ''}`}`;
const keepMarks = () => store.set('field:marks', points.filter(p => p.mark).map(p => ({ name: p.name, lonlat: proj.toLonLat(...p.at), mark: p.mark }))).catch(() => say(['The marks could not be kept on this phone. Share them before you close the app']));
let markOf = null;                 // the mark that is in the two boxes
function showMark() {
  const p = chosen?.p?.mark ? chosen.p : null;
  $('savemark').hidden = !chosen || !!chosen.p; $('mark').hidden = !p;
  if (p !== markOf) { markOf = p; $('mname').value = p?.name ?? ''; $('mnote').value = p?.mark.note ?? ''; calm(); }
}
function addMark(at, more) {
  const n = 1 + Math.max(0, ...points.map(p => +(p.mark && p.name.match(/^Mark (\d+)$/)?.[1] || 0))), p = { name: `Mark ${n}`, at: [...at], mark: { time: Date.now(), ...more } };
  points = [p, ...points]; sortedFrom = null; keepMarks(); choose(asPlace(p)); $('mark').scrollIntoView({ block: 'nearest' }); // ready for a name
}
let sure = 0;                      // Delete waits for its second tap
function calm() { clearTimeout(sure); sure = 0; $('mdel').textContent = 'Delete'; }
async function share(what, instead) { // the phone's own share menu; without one, instead() is done
  if (!navigator.share || what.files && !navigator.canShare?.(what)) return instead();
  try { await navigator.share(what); } catch (e) { if (e.name !== 'AbortError') instead(); }
}
function shareMark(p) {
  const place = latLon(p.at, 7), text = [p.name, `${place}${p.mark.acc === undefined ? '' : ` (±${p.mark.acc.toFixed(0)} m)`}`, p.mark.note, `https://maps.google.com/?q=${place.replace(' ', '')}`].filter(Boolean).join('\n');
  share({ text }, () => copy(text, $('mshare')));
}
function shareMarks() { // a table that UAV Planner, UAV Field, QGIS and Excel can open. The phone's height is not called EH alone, or it would be read as a measured one
  const day = t => new Date(t).toLocaleString('sv-SE').slice(0, 16), rows = points.filter(p => p.mark).sort((a, b) => a.mark.time - b.mark.time).map(p => { const [lon, lat] = proj.toLonLat(...p.at), m = p.mark; return [p.name, lat.toFixed(7), lon.toFixed(7), day(m.time), m.acc === undefined ? 'map' : 'phone GPS', m.acc?.toFixed(0), Number.isFinite(m.high) ? m.high.toFixed(1) : '', m.note]; });
  const file = new File([csvText([['name', 'latitude', 'longitude', 'saved', 'position_from', 'accuracy_m', 'phone_EH_m', 'note'], ...rows])], `marks_${day(Date.now()).slice(0, 10)}.csv`, { type: 'text/csv' });
  share({ files: [file] }, () => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3); news(`${file.name} is in your downloads.`); });
}

let sortedFrom = null;
const bare = () => upright.matches ? !sheet.now : document.body.classList.contains('full'); // the panel is put away
function show() {
  $('gps').setAttribute('aria-pressed', follow);
  if (me && (!sortedFrom || bearing(me.at, sortedFrom).dist > 30)) { sortedFrom = me.at; points = [...points].sort((a, b) => bearing(me.at, a.at).dist - bearing(me.at, b.at).dist); } // only after walking 30 m, or the list would jump under a finger
  showHere(); showFlight(); showPlace(); showCalc(); showChip(); showData();
  if (chosen && bare()) readout(chosen.at); else $('readout').hidden = true; // the panel says the same
}
const asPlace = p => ({ at: p.at, name: p.name, eh: p.eh, p });
function choose(what) { // the only way to select something, or to let go of it with null
  chosen = conv = what; startAt = what && !$('p-fly').hidden ? 'place' : 'me'; // in the Flight tab a tap is the takeoff place
  if (what && !$('p-here').hidden) openTab('find'); else if (!$('p-find').hidden) $('scroll').scrollTop = 0; // the card is read from its top
  show(); draw();
}
function goTo(what) { // from the list: the map shows it together with me
  $('q').value = ''; $('q').blur(); choose(what);
  const look = () => {
    if (chosen !== what) return;
    if (me && bearing(me.at, what.at).dist < 20000) fitBox(join([[...me.at, ...me.at], [...what.at, ...what.at]]));
    else { page.moved(); [view.x, view.y] = what.at; view.s = Math.max(view.s, canvas.width / 900); draw(); }
  };
  if (upright.matches && sheet.now > 0.58) { snap(0.58); setTimeout(look, 280); } else look(); // first the map gets its room back
}

page.tap = (at, near) => {
  if (chosen && (near ? near === chosen.p : pixels(chosen.at, at) < 22) && (bare() || $('p-here').hidden)) return choose(null); // the same place once more: let go of it
  choose(near ? asPlace(near) : { at, name: 'Tapped place', rough: true });
};
page.turns = true;
let scaled = '';
function showScale() { // always there once the map has a place, also without a package
  const on = !!proj && !!(extent() || me || chosen || layers.some(([l, on]) => on && l === 'sat')), k = view.s / dpr(), nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].filter(m => m * k < 110).pop() || 2, up = $('readout').hidden ? 26 : 26 + $('readout').offsetHeight + 7;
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
  if (me && chosen) dashed(me.at, chosen.at);
  drawPoints(chosen?.p);
  if (chosen && !chosen.p) { spot(chosen.at, 7, '#fff', '#111'); const [x, y] = scr(chosen.at); label(chosen.name, x, y - 13 * u); }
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
  if (!extent() && !me && !chosen && proj && layers.some(([l, on]) => on && l === 'sat') && Math.hypot(view.x, view.y) < 1) { [view.x, view.y] = proj.fromLonLat(120.95, 23.7); view.s = Math.min(canvas.width / 260e3, canvas.height / 420e3); }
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
function snap(share) { sheet.now = share; setSheet(share ? innerHeight * share : low(), true); document.body.classList.toggle('low', !share); $('scroll').inert = !share; if (chosen) { show(); draw(); } }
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
  const extra = [blocks.filter(b => b.file), points.filter(p => p.file || p.mark)];
  blocks = [...head.blocks.map(b => ({ ...makeBlock(b.name, b.polys, proj), ...b })), ...extra[0]]; points = [...takeoffs().map(s => ({ name: takeoffName(s), at: s.at, start: true })), ...head.points, ...extra[1]]; // the planned takeoff points are places to find, too
  picked = null; chosen = conv = null; startAt = 'me'; sortedFrom = null;
}
const tell = text => say([], text);
let stored = false;                // the app itself is kept on this phone
let shownData = null;
function showData() { // what is on this phone, at the end of the first tab
  const marks = points.filter(p => p.mark).length, count = points.length - marks, any = packed || blocks.length || count; $('start').hidden = !!any; $('data').hidden = !any;
  const html = any ? `<span>${blocks.length} block${blocks.length === 1 ? '' : 's'}, ${count} point${count === 1 ? '' : 's'}${G || photos ? stored ? ', works offline' : '' : ', no offline map'}</span>${btn('Remove', 'data-clear class="push"')}` : stored ? '<span>The app is stored on this phone and opens without a network.</span>' : ''; if (!any && stored) $('data').hidden = false;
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
  const merge = (a, b) => [...a.filter(o => o.mark || !b.some(n => n.name === o.name || n.file === o.file)), ...b];
  blocks = merge(blocks, r.blocks); points = merge(points, r.points); sortedFrom = null; if (chosen && !points.includes(chosen.p)) choose(null);
  await keep();
  showLayers(); say(problems, '', remarks.map(esc).join('<br>')); show(); if (!added || !me || !inMap(me.at) || !toMe()) fit(r.blocks.length ? r.blocks : null);
}
async function wipe() { // the marks stay: they were made here, and each has its own Delete
  G = null; GEO = null; photos = null; blocks = []; points = points.filter(p => p.mark); picked = chosen = conv = null; startAt = 'me'; packed = false; problems = []; anchor = null; shadeOf = '';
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
  b.dataset.sure = 1; b.textContent = 'Tap again to remove all files'; // there is no undo here, and no second copy in the field
  setTimeout(() => { delete b.dataset.sure; b.textContent = 'Remove'; }, 4000);
});
$('plist').addEventListener('click', e => { const b = e.target.closest('tr')?.querySelector('[data-i]'); if (b) goTo(typed || asPlace(points[b.dataset.i])); }); // the whole line can be tapped
$('q').addEventListener('input', showList); $('q').addEventListener('focus', () => { if (upright.matches) snap(0.88); }); // room above the keyboard
$('q').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const all = $('plist').querySelectorAll('[data-i]'); if ($('q').value.trim() && all.length === 1) all[0].click(); else $('q').blur(); });
$('place').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('drop' in b.dataset) return choose(null);
  if ('dial' in b.dataset) { dialNorth = !dialNorth; try { localStorage.setItem('uav-dial', dialNorth ? 'north' : ''); } catch { /* private window */ } return show(); }
  if ('calc' in b.dataset) return openTab('calc');
  if ('off' in b.dataset) startAt = 'place'; else if (b.dataset.fly) picked = blocks[b.dataset.fly]; else return;
  openTab('fly'); show(); draw();
});
$('chip').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if ('drop' in b.dataset) return choose(null); openTab('find'); document.body.classList.remove('full'); if (upright.matches && !sheet.now) snap(0.58); show(); });
$('startat').addEventListener('click', e => { const b = e.target.closest('[data-from]'); if (b) { startAt = b.dataset.from; show(); } }); // the height follows: the phone's own where I stand, the DEM elsewhere
$('savemark').addEventListener('click', () => { if (chosen && !chosen.p) addMark(chosen.at); });
$('savehere').addEventListener('click', () => {
  if (!me) return;
  const old = (Date.now() - me.time) / 1000, by = chosen?.p && !chosen.p.mark && bearing(me.at, chosen.at).dist < Math.max(15, me.acc) ? { note: `At ${chosen.name}` } : {}, high = phoneEh();
  addMark(me.at, { time: me.time, acc: me.acc, ...(high === null ? {} : { high }), ...by });
  if (old > 30) say([`The phone gave this position ${old > 90 ? `${Math.round(old / 60)} minutes` : `${Math.round(old)} seconds`} ago. Delete the mark if you have moved since`]);
});
$('mname').addEventListener('input', () => { const p = markOf, name = $('mname').value.replace(/[,;\s"]+/g, ' ').trim(); if (!p || !name) return; p.name = chosen.name = $('cq').value = name; keepMarks(); show(); draw(); }); // a comma would break the shared table
$('mname').addEventListener('change', () => { if (markOf) $('mname').value = markOf.name; });
$('mnote').addEventListener('input', () => { if (markOf) { markOf.mark.note = $('mnote').value.trim(); keepMarks(); } });
for (const id of ['mname', 'mnote']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') $(id).blur(); });
$('mshare').addEventListener('click', () => { if (markOf) shareMark(markOf); });
$('mdel').addEventListener('click', () => {
  if (!sure) { $('mdel').textContent = 'Tap again to delete'; sure = setTimeout(calm, 4000); return; }
  const p = markOf; calm(); points = points.filter(q => q !== p); keepMarks(); choose(null);
});
$('which').addEventListener('click', e => { const b = e.target.closest('[data-which]'); if (b) { onlyMarks = b.dataset.which === 'marks'; showList(); } });
$('shareall').addEventListener('click', shareMarks);
$('cq').addEventListener('focus', () => { untold = !chosen; if (upright.matches) snap(0.88); }); $('cq').addEventListener('input', typeCalc);
$('cq').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const all = $('hits').hidden ? [] : $('hits').children; if (!chosen && all.length === 1) all[0].click(); else $('cq').blur(); });
$('hits').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) goTo(asPlace(points[b.dataset.i])); });
$('gps').addEventListener('click', () => { // the selected place stays: this only moves the map
  const again = follow && me; wanted = true;
  if (watchId === null) startGps();
  else if (again && headUp) { setHeadUp(false); turnTo(0); }
  else if (again && heading !== null) { setHeadUp(true); turnTo(-heading * RAD); } // pressed again: the map turns with the phone
  else if (me) toMe();
  show();
});
$('big').addEventListener('click', () => { const on = document.body.classList.toggle('full'); $('big').setAttribute('aria-pressed', on); $('big').setAttribute('aria-label', on ? 'Show the panel again' : 'Map on the whole screen'); show(); });
$('block').addEventListener('change', () => { picked = blocks.filter(b => b.h !== undefined)[$('block').value]; $('block').blur(); show(); fit([picked]); });
$('set').addEventListener('toggle', e => { allOpen = e.target.open; }, true);
$('from').addEventListener('change', () => { if ($('from').value === 'gps') { startAt = 'me'; if (watchId === null) startGps(); } show(); draw(); }); $('own').addEventListener('input', show);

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
  try { const marks = await store.get('field:marks') || []; if (marks.length) adopt(...marks[0].lonlat); points.push(...marks.map(({ lonlat, ...p }) => ({ ...p, at: proj.fromLonLat(...lonlat) }))); } catch (e) { problems.push(`The marks could not be opened: ${e.message}`); }
  showConvert(); say(problems); show(); fit(); somewhere(); draw();
  keepOffline();
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') startGps(); } catch { /* older Safari cannot say; the button still works */ }
})();
