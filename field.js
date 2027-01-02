'use strict';
// The field app: offline map, where am I, heights at this spot, numbers for the controller, finding points.
const apple = 'standalone' in navigator; // Safari on iPhone and iPad
let me = null, watchId = null, follow = false, gpsNote = ''; // me: {at, acc, alt, altAcc}; alt is the height exactly as the phone gives it
let heading = null;                // where the phone points, 0 is north
let chosen = null;                  // the one thing that is selected: {at, name, p: the point it is, rough: only tapped, so without needless decimals, eh, note}. Its ✕ lets go of it
let startAt = 'me';                // where the drone takes off: 'me', or 'place' for the selected place
let source = 'gps';                // of the takeoff height: 'gps', the phone, or 'dem'. Only where I stand there is a choice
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
let faced = null;                 // the direction that is on the screen
function face(h) { // a little smoothing, the short way round
  heading = heading === null ? h : (heading + (((h - heading) % 360 + 540) % 360 - 180) * 0.35 + 360) % 360;
  if (faced !== null && Math.abs(((heading - faced) % 360 + 540) % 360 - 180) < 2) return; // a hand is never quite still, and nobody sees two degrees. Every picture takes power
  faced = heading; turnDial();
  if (headUp && me && !scene.on) { view.r = -heading * RAD; [view.x, view.y] = me.at; draw(); } else placeMe();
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
    if (!me || Date.now() - last < 60) return;
    const h = facing(e); if (h === null) return;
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
  startCompass(); turned = false; watch(); show();
}
let askedAt = 0, rightTime = false; // askedAt: when the phone was asked last. rightTime: the times on the positions go by the clock of this phone
const watch = () => { askedAt = Date.now(); watchId = navigator.geolocation.watchPosition(found, lost, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 }); };
document.addEventListener('visibilitychange', () => { if (watchId === null) return; navigator.geolocation.clearWatch(watchId); if (!document.hidden) watch(); }); // the satellites take power, so only while somebody looks
function found(p) { // where the phone is, about once a second
  const c = p.coords, first = !me;
  adopt(c.longitude, c.latitude);
  const at = proj.fromLonLat(c.longitude, c.latitude), got = Date.now(), age = got - p.timestamp; if (Math.abs(age) < 5000) rightTime = true;
  me = { at, acc: c.accuracy, alt: phoneHeight(c, at), altAcc: c.altitudeAccuracy, time: p.timestamp, got, old: rightTime && age > 1e4 }; gpsNote = ''; // old: measured some time ago, and only handed out now
  if (draft?.live) better();
  if (!turned && Number.isFinite(c.heading) && c.speed > 0.7) heading = c.heading; // no compass: while walking, the way you go
  if (first && (wanted || inMap(me.at))) toMe();
  show(true);
  if (first || hasMoved()) { if (follow) [view.x, view.y] = me.at; draw(); } else placeMe();
}
function lost(e) {
  gpsNote = e.code !== 1 ? 'No location yet. Check that Location is switched on, and move to an open place.' : `Location is not allowed. Allow it for ${apple ? 'this app under Settings, Privacy & Security, Location Services' : 'this site in the browser settings'}, then tap the arrow on the map again.`;
  if (e.code === 1) stopGps();
  if (draft?.live && !me) { if (e.code === 1) draft.busy = draft.go = false; showForm(); }
  show();
}
let shownMe = null;               // where the map shows me: {at, acc, in: the blocks around me}
const blocksAt = at => blocks.filter(b => contains(b, at)).map(b => b.name).join();
const hasMoved = () => !shownMe || pixels(shownMe.at, me.at) >= 1 || Math.abs(shownMe.acc - me.acc) * view.s / dpr() >= 2 || shownMe.in !== blocksAt(me.at); // enough to be seen. A phone that lies still wanders by a few decimetres all the time
let wanted = false;               // the location button was pressed, so the map goes there even when it is far from the blocks
function toMe() { if (!me) return false; if (page.solid) { fitBox(grow([...me.at, ...me.at], 120)); return true; } follow = true; view.s = Math.max(view.s, canvas.width / 500); [view.x, view.y] = me.at; draw(); return true; } // the map around the phone
function stopGps() { if (headUp) { setHeadUp(false); turnTo(0); } if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null; me = null; follow = false; heading = faced = shownMe = null; recent = []; draw(); }

// ---------- heights and controller ----------

let allOpen = false;              // the full table of numbers is unfolded
const put = (el, html) => { if (el.put !== html) el.innerHTML = el.put = html; }; // only when something changed, or a button would be replaced under a finger every second
const figure = (value, unit, name, look = '') => `<div${look && ` class="${look}"`}><b>${value}${unit && value !== '–' ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`;
const demEh = at => { const z = heightAt(...at), n = geoidAt(...at); return z === null || n === null ? null : z + n; };
const coords = (at, exact) => `<dl>${copyRow('WGS84', latLon(at, exact ? 9 : 7))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...at), exact ? 4 : 1))}${copyRow(esc(proj.name), metres(at, exact ? 3 : 1))}</dl>`; // the coordinates of a place, the same everywhere
function heightRows(at, sign, name, eh) { // a height that is written down, as EH and OH, to be copied
  const n = geoidAt(...at); if (eh === null || n === null) return '';
  return [['EH', eh], ['OH', eh - n]].map(([k, v]) => `<dt>${icon(sign)}${name} ${k}</dt><dd class="copy">${v.toFixed(3)} m${btn(icon('copy'), `data-copy="${v.toFixed(3)}" title="Copy" aria-label="Copy ${name} ${k}"`)}</dd>`).join('');
}
function four(at, dem, sat, name, k = 1, look = '') { // four heights: from the terrain and from satellites, each as EH and OH
  const n = geoidAt(...at), cell = (v, k, look) => `<div${look && ` class="${look}"`}>${v === null || n === null ? '<span class="mut">–</span>' : `${v.toFixed(k)}<small> m</small>`}</div>`, line = (i, name, v, k, look) => `<span class="src">${icon(i)}${name}</span>${cell(v, k, look)}${cell(v === null ? null : v - n, k, look)}`;
  return `<div class="four"><span></span><span>EH, ellipsoidal</span><span>OH, sea level</span>${line('terrain', 'DEM', dem, 1, '')}${line('sat', name, sat, k, look)}</div>`;
}
function showHere() { // only ever about where I stand
  if (!me) return put($('here'), `<p${gpsNote ? '' : ' class="mut"'}>${esc(gpsNote || 'Tap the arrow on the map to see the height where you stand.')}</p>`);
  const dem = demEh(me.at), n = geoidAt(...me.at), own = phoneEh(), around = dem === null ? null : groundWithin(me.at, Math.min(60, me.acc)), gap = own === null || dem === null ? 0 : own - dem;
  const notes = [dem === null && (G ? 'Outside the terrain of the package' : 'The first height needs the field package'), around && around[1] - around[0] >= 1 && `${(around[0] + n).toFixed(0)}-${(around[1] + n).toFixed(0)} m within the GPS error`, own !== null && dem !== null && `The phone is ${Math.abs(gap).toFixed(1)} m ${gap >= 0 ? 'higher' : 'lower'}`, me.acc > 500 ? 'Only an approximate location is allowed: switch on Precise Location' : me.acc > 30 && 'Wait in an open place for a better fix'].filter(Boolean);
  put($('here'), `<h2>Current location</h2>
    ${four(me.at, dem, own, `GPS${own !== null && me.altAcc ? ` ±${me.altAcc.toFixed(0)}` : ''}`, 1, Math.abs(gap) > 15 ? 'warn' : '')}
    ${notes.length ? `<p class="mut">${notes.join('. ')}</p>` : ''}${coords(me.at)}`);
}
const flyable = () => blocks.filter(b => b.h !== undefined);
function showFlight() {
  flightNow = null;
  const list = flyable(), there = !!chosen && (!me || startAt === 'place'), p = there ? chosen : me, spotNow = there ? chosen : 'me';
  if (list.length && p) {
    if (heightOf !== spotNow) { heightOf = spotNow; source = there ? 'dem' : 'gps'; } // the phone only measures where it is
    if (!list.includes(picked)) { // it stands out on the map, whatever tab is open
      const start = list.filter(b => b.takeoff).map(b => ({ b, ...bearing(p.at, b.takeoff), off: contains(b, p.at) ? 0 : toEdge(b, p.at).dist })).sort((a, b) => a.dist - b.dist || a.off - b.off)[0]; // several blocks can share a takeoff point: then the one you are in
      picked = (start?.dist < 100 && start.b) || list.find(b => contains(b, p.at)) || [...list].sort((a, b) => toEdge(a, p.at).dist - toEdge(b, p.at).dist)[0];
    }
  }
  if (card || $('p-fly').hidden) return; // the numbers only while they can be seen
  $('rc').hidden = !list.length || !p; $('nofly').hidden = !$('rc').hidden;
  if (!$('nofly').hidden) $('nofly').textContent = !list.length ? 'The numbers for the controller come with the field package from the planner.' : gpsNote || 'Tap the arrow on the map, or tap the place where the drone takes off.';
  if ($('rc').hidden) return;
  put($('startat'), `<div class="f">Take off from</div>${me && chosen ? `<div class="seg" role="group" aria-label="Take off from">${btn('Current location', `data-from="me" aria-pressed="${!there}"`)}${btn(esc(chosen.name), `data-from="place" aria-pressed="${there}"`)}</div>` : `<strong>${there ? esc(chosen.name) : 'Current location'}</strong>`}`);
  const n = geoidAt(...p.at), dem = demEh(p.at), kept = there ? chosen.eh ?? chosen.p?.mark?.high ?? null : null, own = kept ?? (me ? phoneEh() : null), gap = own === null || dem === null ? null : own - dem;
  put($('height'), takeoffHeight(there, dem, own, gap, n, kept));
  const names = list.map(b => `${b.group || ''}\t${b.name}`).join('\n');
  if ($('block').dataset.names !== names) { $('block').dataset.names = names; const pick = l => l.map(b => `<option value="${list.indexOf(b)}">${esc(b.name)}</option>`).join(''), g = blockGroups(list); $('block').innerHTML = g ? g.map(g => `<optgroup label="${esc(g.label)}">${pick(g.list)}</optgroup>`).join('') : pick(list); }
  if (document.activeElement !== $('block')) $('block').value = list.indexOf(picked);
  const b = picked, nb = geoidAt(...middle(b)) ?? 0, P = source === 'gps' ? own : dem, bad = text => put($('set'), `<p class="bad">${esc(text)}</p>`);
  if (P === null || P === undefined) return bad(source === 'gps' ? !me ? 'Tap the arrow on the map first, so the phone can measure its height, or choose DEM.' : 'This phone gives no height yet. Wait in an open place, or choose DEM.' : there ? 'No terrain here. Choose GPS, or another place.' : 'No terrain here. Choose GPS.');
  let way;
  try { way = highestBetween(b.polys.map(q => q[0]), p.at); } catch (e) { return bad(`${b.name}: ${e.message}`); }
  const top = way.z + (geoidAt(...way.at) ?? 0), c = controller(b.h + nb, b.target + nb, P, top, clearOf(b), b.set?.rth), asl = aslAt(...middle(b), b.h);
  c.climb = Math.max(c.climb, c.need); // an altitude that was set by hand in the planner may be too low from here
  const under = c.alt <= 0; if (under && (b.heights !== 'asl' || b.drone === 'p4')) return bad(`${b.name} is flown at ${(b.h + nb).toFixed(1)} m, below this takeoff point. In ALT mode that is a height below zero, which has not been tried on the controller. Use ASL mode, or take off lower down.`);
  const p4 = b.drone === 'p4';
  put($('set'), `${under ? `<p><strong>The flight is ${Math.abs(c.alt)} m below the takeoff point.</strong> The drone climbs to ${c.climb} m first, flies over, and then goes down. On the way home it climbs again.</p>` : ''}${b.ok === false ? '<p class="bad">There are problems with this block. Do not fly it as it is.</p>' : ''}
    ${b.takeoff ? (s => `<p>${esc(s.dist < 15 ? 'This is the planned takeoff point.' : `Planned takeoff point: ${distText(s.dist)} to the ${s.text}.`)}</p>`)(bearing(p.at, b.takeoff)) : ''}
    <div class="tiles">${p4 ? figure(c.alt, 'm', 'Height') + figure(signed(c.offset), 'm', 'Relative Altitude') + figure(c.climb, 'm', 'RTH altitude') : figure(c.climb, 'm', 'Safe Takeoff and RTH') + figure(asl.toFixed(0), 'm', 'ASL in the air') + figure(`&gt; ${c.climb}`, 'm', 'Max Altitude') + figure(b.gsd.toFixed(2), 'cm', 'Ortho GSD')}</div>
    <p class="mut">${p4 || !b.heights ? 'Another takeoff point needs new numbers.' : b.heights === 'asl' ? 'At another takeoff point, only Safe Takeoff and RTH Altitude change.' : 'At another takeoff point, type all of these numbers again.'}</p>
    <details${allOpen ? ' open' : ''}><summary>All numbers</summary>${controllerTable(b.drone, c, asl, b.above)}
      <table class="set"><tbody>${[['RTK height in the air (EH)', `${(b.h + nb).toFixed(0)} m`], ['Highest ground on the way', `${top.toFixed(0)} m`], ['Flight height − takeoff', `${(b.h + nb).toFixed(1)} − ${P.toFixed(1)}`]].map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></details>`);
  flightNow = { b, at: p.at, P, c, from: source === 'gps' && there && chosen.eh !== undefined ? 'gnss' : source };
}
function takeoffHeight(there, dem, own, gap, n, kept) { // where the height of the takeoff point comes from. kept: a height that was saved with the selected point. The difference may show that the ground has changed
  const m = v => v === null ? '–' : `${v.toFixed(1)} m`, gnss = there && chosen.eh !== undefined, name = gnss ? 'GNSS' : 'GPS', one = (k, i, name, v) => btn(`${icon(i)} ${name} ${m(v)}`, `data-source="${k}" aria-pressed="${source === k}"`), far = Math.abs(gap ?? 0), err = gnss ? 2 : Math.max(5, 2 * (kept === null && me?.altAcc || 5)), way = gap >= 0 ? 'higher' : 'lower';
  const live = there && kept === null, away = live && me ? bearing(me.at, chosen.at).dist : 0; // the phone measures where it is, not at the place that was tapped
  const note = own === null ? '' : live && away > Math.max(15, me.acc) ? source === 'gps' ? `<p class="bad">GPS is the height where you stand, ${distText(away)} from there. Choose it only when both are equally high.</p>` : ''
    : gap === null ? '' : far <= err ? `<p class="mut">${name} is ${far.toFixed(1)} m ${way}, which its error explains.</p>`
    : `<p class="bad">${name} is ${far.toFixed(0)} m ${way} than the DEM. ${Math.abs(far - Math.abs(n)) < 6 && far > 15 ? gnss ? 'That is about the geoid height, so EH and OH may be mixed up.' : 'That is about the geoid height, so this phone may give the other kind of height. Choose DEM.' : gnss ? 'The ground may have changed since the DEM was made.' : 'Either the fix is poor, or the ground has changed since the DEM was made. Look at the height on the drone before you choose.'}</p>`;
  return `<div class="f">Takeoff height (EH)</div><div class="seg" role="group" aria-label="Takeoff height from">${one('gps', 'sat', name, own)}${one('dem', 'terrain', 'DEM', dem)}</div>${note}`;
}

// ---------- the selected place, points ----------

const drop = name => btn(icon('close'), `data-drop aria-label="Let go of ${esc(name)}"`);
function showPlace() { // the page of what is selected
  if (!chosen && !zone) return setCard(false);
  const what = chosen?.p || zone, b = me && (zone ? toEdge(zone, me.at) : bearing(me.at, chosen.at)), name = (chosen || zone).name;
  if (shaping) put($('cardhead'), `<h2>${icon('edit')}${shaping.old ? 'Edit' : 'New block'}</h2>${btn('Cancel', 'data-cancel')}${btn('Save', `data-save class="main"${shaping.b !== shaping.old && shaping.why ? ' disabled' : ''}`)}`);
  else put($('cardhead'), `<h2>${bare() ? esc(name) : `${icon('info')}Info`}</h2>${b && bare() && !(zone && contains(zone, me.at)) ? `<span>${esc(`${distText(b.dist)} ${b.text}`)}</span>` : ''}${what ? btn(icon('edit'), `data-pen aria-label="Edit ${esc(name)}"`) + btn(icon('more'), `data-more aria-label="What can be done with ${esc(name)}"`) : ''}${drop(name)}`);
  if (zone) return put($('place'), zonePage());
  const { at, eh, p, rough, note } = chosen, inside = blocks.filter(b => contains(b, at)), own = p && noteOf(p);
  put($('place'), `<h2>${esc(name)}</h2>${note ? `<p class="bad">${esc(note)}</p>` : ''}${own ? `<p>${esc(own)}</p>` : ''}
    ${b ? `<div id="way"><div class="big">${distText(b.dist)}</div><div><strong>${b.text}</strong> ${b.deg.toFixed(0)}°</div>${dial()}</div>${b.dist < me.acc ? '<p><strong>Look around for it now.</strong> You are within the GPS error.</p>' : ''}` : ''}
    ${(t => t.length ? `<p class="mut">${esc(t.join('. '))}</p>` : '')([p?.mark && `Saved ${when(p.mark.time)}`, p && editedAt(p) && `Edited ${when(editedAt(p))}`, p?.home && `Moved ${distText(bearing(proj.fromLonLat(...p.home.lonlat), at).dist)} from its place`, p?.from && `EH from the column “${p.from}”`].filter(Boolean))}
    ${coords(at, true).replace('</dl>', `${heightRows(at, 'terrain', 'DEM', demEh(at))}${heightRows(at, 'sat', eh === undefined ? 'GPS' : 'GNSS', eh ?? p?.mark?.high ?? null)}</dl>`)}
    ${flyable().length ? `<div class="row">${btn('Take off here', 'data-off')}${inside.map(b => b.h === undefined || b === picked ? '' : btn(`Fly ${esc(b.name)}`, `data-fly="${blocks.indexOf(b)}"`)).join('')}</div>` : ''}`);
  turnDial();
}
const heads = (...names) => names.map(n => `<span>${n}</span>`).join('');
// Groups of blocks and points, as in the planner. A group is known by 'b:' and its name for blocks, and by 'p:' and its key (core.js) for points.
const folded = new Set(), hidden = new Set(); // groups whose lines are put away, and groups that are not on the map; kept on this phone
for (const [k, set] of [['uav-folded', folded], ['uav-hidden', hidden]]) try { for (const id of JSON.parse(localStorage.getItem(k)) || []) set.add(id); } catch { /* private window */ }
const keepGroups = () => { try { localStorage.setItem('uav-folded', JSON.stringify([...folded])); localStorage.setItem('uav-hidden', JSON.stringify([...hidden])); } catch { /* private window */ } };
const firstName = p => p.id?.replace(/#\d+$/, '') || p.name; // a new name must not move a point to another group, so the letters of its first name count
const groupId = x => x.polys ? `b:${x.group || ''}` : x.start ? 'p:start' : x.mark && !x.group ? 'p:mark' : `p:${keyOf({ group: x.group, name: firstName(x) })}`;
page.hides = x => hidden.size > 0 && hidden.has(groupId(x)); page.seen = 0; // seen: changes with what is hidden, for the 3D view
const isNamed = id => /^(b:.|p:=)/.test(id), fixed = ['b:', 'p:start', 'p:mark']; // isNamed: by hand, not by the letters of the names. fixed: nothing can be put in these
function blockGroups(list) { // [{id, label, list}], those without a group last. null: there are no groups
  const names = [...new Set(list.map(b => b.group || ''))].sort((a, b) => !a - !b || a.localeCompare(b, 'en', { numeric: true }));
  return names.some(Boolean) ? names.map(n => ({ id: `b:${n}`, label: n || 'No group', list: list.filter(b => (b.group || '') === n) })) : null;
}
function gcpGroups(list) { // the same for the points, in the order of their first lines: the nearest group, or the one with the newest mark
  const labels = new Map([['p:start', 'Takeoff points'], ['p:mark', 'Marks']]), all = new Map();
  for (const g of pointGroups(list.filter(p => !fixed.includes(groupId(p))).map(p => ({ name: firstName(p), group: p.group })))) all.set(`p:${g.key}`, { id: `p:${g.key}`, label: g.label, list: [] });
  for (const p of list) { const id = groupId(p); if (!all.has(id)) all.set(id, { id, label: labels.get(id), list: [] }); all.get(id).list.push(p); }
  const at = new Map(list.map((p, i) => [p, i])), out = [...all.values()]; if (out.length < 2 && !isNamed(out[0]?.id)) return null;
  return me || ORDERS[orderNow()][0] !== 'Distance' ? out.sort((a, b) => at.get(a.list[0]) - at.get(b.list[0])) : out.sort((a, b) => fixed.indexOf(a.id) - fixed.indexOf(b.id));
}
const allShut = groups => !!groups && groups.every(g => folded.has(g.id)); // then only the names of the groups are left, and the head has nothing else to say
function foldGroup(id) { if (folded.has(id)) folded.delete(id); else folded.add(id); keepGroups(); show(); }
function seeGroup(id, on) { if (on) hidden.delete(id); else hidden.add(id); page.seen++; keepGroups(); show(); draw(); }
const places = p => [...((p.polys ? blockGroups(blocks) : gcpGroups(points)) || []).filter(g => !fixed.includes(g.id)), { id: 'new', label: 'New group' }, ...(p.group ? [{ id: '', label: p.mark ? 'Marks' : 'No group' }] : [])]; // where it can be put
function freeGroup() { const used = new Set([...blocks, ...points].map(q => q.group)); let i = 1; while (used.has(`Group ${i}`)) i++; return `Group ${i}`; } // it can be renamed afterwards
function setGroup(list, names) { // names: of the group of each one, '' for none
  list.forEach((q, i) => { q.group = names[i] || undefined; if (!q.file && !q.mark) { const all = q.polys ? zones : edits; all[q.id] = { ...all[q.id], group: { to: names[i] || '', was: q.given || '' } }; } }); // a group that is new in the package wins
  if (list.some(q => q.file)) keep(); if (list.some(q => q.mark)) keepMarks(); if (list[0].polys) keepZones(); else keepEdits();
  page.seen++;
}
function regroup(list, id) { // puts them in the group with this id, one of places()
  const g = places(list[0]).find(g => g.id === id), name = id === 'new' ? freeGroup() : id && g.label, all = id && id !== 'new' && !isNamed(id) ? [...new Set([...g.list, ...list])] : list, old = all.map(q => q.group); // a group by the letters of the names gets its name for good
  if (all !== list) sameGroup(id, `p:=${name}`);
  setGroup(all, all.map(() => name)); undo = () => { if (all !== list) sameGroup(`p:=${name}`, id); setGroup(all, old); };
  undoable(`${list[0].name} is in ${name || (list[0].mark ? 'Marks' : 'no group')} now.`); show(); draw();
}
function sameGroup(from, to) { for (const s of [folded, hidden]) if (s.delete(from)) s.add(to); keepGroups(); } // a group gets another name: what was set for it goes along
function renameGroup(g, name) {
  const id = g.list[0].polys ? `b:${name}` : `p:=${name}`, old = g.list.map(q => q.group); if (id === g.gid) return;
  sameGroup(g.gid, id); setGroup(g.list, old.map(() => name)); undo = () => { sameGroup(id, g.gid); setGroup(g.list, old); }; undoable(`${g.name} is now ${name}.`);
}
const GACTS = { name: ['edit', 'Rename', g => openForm({ g })], see: ['fit', 'Show on the map', g => { if (!isShown(g)) seeGroup(g.gid, true); fitBox(grow(join(g.list.map(q => q.box || [...q.at, ...q.at])), 60)); }], none: ['close', 'Ungroup', g => { const old = g.list.map(q => q.group); setGroup(g.list, old.map(() => '')); undo = () => setGroup(g.list, old); undoable(`${g.name} is no group any more.`); show(); draw(); }] };
const isShown = g => !hidden.has(g.gid);
let lifted = null;                 // the line that is carried to a group: {p, el, x, y, to, top}
function lift(p, el, t) { // the list makes room for the groups, so that all of them are near the finger
  shutMenu(); if (swiped) shutSwipe(); pull = null;
  const s = $('scroll'); lifted = { p, el, x: t.clientX, y: t.clientY, to: null, top: s.scrollTop };
  el.insertAdjacentHTML('beforeend', `<div class="drops">${places(p).map(g => `<div class="grp" data-to="${esc(g.id)}">${icon(g.id === 'new' ? 'plus' : g.id ? 'folder' : 'close')}<b>${esc(g.label)}</b>${g.list ? `<span>${g.list.length}</span>` : ''}</div>`).join('')}</div>`);
  el.classList.add('lifting'); $('carry').hidden = false;
  const box = s.getBoundingClientRect(), mine = el.getBoundingClientRect(); if (mine.bottom > box.bottom || mine.top < box.top) s.scrollTop += mine.top - box.top - 10;
  const go = () => { if (!lifted) return; const b = s.getBoundingClientRect(); s.scrollTop += lifted.y < b.top + 36 ? -7 : lifted.y > b.bottom - 36 ? 7 : 0; aim(); requestAnimationFrame(go); }; go();
}
function aim() {
  const { p, el, x, y } = lifted, over = document.elementFromPoint(x, y)?.closest('[data-to]'), to = over && el.contains(over) && over.dataset.to !== groupId(p) ? over : null, c = $('carry');
  lifted.to = to ? to.dataset.to : null; for (const g of el.querySelectorAll('[data-to]')) g.classList.toggle('drop', g === to);
  c.textContent = to ? `${p.name} → ${to.querySelector('b').textContent}` : p.name; c.style.left = `${Math.max(8, Math.min(innerWidth - c.offsetWidth - 8, x - c.offsetWidth / 2))}px`; c.style.top = `${Math.max(8, y - 62)}px`; // above the finger
}
function putDown(drop) {
  const { p, el, to, top } = lifted; lifted = null; el.querySelector('.drops').remove(); el.classList.remove('lifting'); $('carry').hidden = true; $('scroll').scrollTop = top;
  if (drop && to !== null) regroup([p], to);
}
function lines(el, list, tell, groups) { // the lines of a list; tell: item → [name, note, right, far right, stands out]. groups: [{id, label, list}], each under its name
  if (swipe) return; // not under a finger that slides a line
  el.items = list; el.groups = groups; if (swiped?.el === el && !list.includes(swiped.p)) swiped = null;
  const line = (p, i) => {
    const [name, note, a, b, on] = tell(p), open = swiped?.p === p;
    return `<div class="prow${on ? ' on' : ''}${open ? ' open' : ''}" role="listitem" data-i="${i}"${open ? ` style="${slid(swiped.side * ACTS_WIDE)}"` : ''}>${open ? acts(swiped.side) : ''}<button class="front" type="button"><b>${esc(name)}${note ? `<small>${esc(note)}</small>` : ''}</b><span>${a}</span><span>${b}</span></button></div>`;
  }, at = groups && new Map(list.map((p, i) => [p, i]));
  put(el, groups ? groups.map(g => { const shut = folded.has(g.id), off = hidden.has(g.id); return `<div class="grp${off ? ' off' : ''}" data-g="${esc(g.id)}"><button type="button" class="fold" aria-expanded="${!shut}"><b>${esc(g.label)}</b><span>${g.list.length}</span></button><label class="see"><input type="checkbox" data-see${off ? '' : ' checked'} aria-label="Show ${esc(g.label)} on the map"></label></div>${shut ? '' : `<div class="in">${g.list.map(p => line(p, at.get(p))).join('')}</div>`}`; }).join('') : list.map(line).join(''));
}
let onlyMarks = false;             // the list shows my marks only
const ORDERS = { near: ['Distance', '▲', 'far'], far: ['Distance', '▼', 'near'], new: ['Saved', '▼', 'old'], old: ['Saved', '▲', 'new'], name: ['Point', '▲', 'last'], last: ['Point', '▼', 'name'] }; // the orders of the list: the head that stands for it, its sign, and the other way round
const order = { all: 'near', marks: 'new' }; // all points and my marks each keep their own
try { const o = JSON.parse(localStorage.getItem('uav-order')); for (const k in order) if (ORDERS[o?.[k]]) order[k] = o[k]; } catch { /* nothing kept yet */ }
const orderKey = () => onlyMarks ? 'marks' : 'all', orderNow = () => order[orderKey()], savedAt = p => p.mark?.time ?? p.edited ?? null; // savedAt: when I made a mark, or changed a planned point
function inOrder(list) { // `points` itself is kept with the nearest first
  const by = orderNow(), way = by === 'new' || by === 'last' ? -1 : 1, head = ORDERS[by][0]; if (head === 'Distance') return by === 'far' && me ? [...list].reverse() : list;
  return [...list].sort(head === 'Point' ? (a, b) => way * byName(a, b) : (a, b) => (savedAt(a) === null) - (savedAt(b) === null) || way * (savedAt(a) - savedAt(b)) || byName(a, b)); // planned points have no time, so they come last
}
function sortBy(head) { // a tap on a head. On the one that counts already: the other way round
  const [now, , other] = ORDERS[orderNow()]; order[orderKey()] = now === head ? other : { Point: 'name', Distance: 'near', Saved: 'new' }[head];
  try { localStorage.setItem('uav-order', JSON.stringify(order)); } catch { /* private window */ } showList();
}
let typed = null;                  // the place that the coordinates in the search box stand for
function showList() {
  const q = $('q').value.trim(), mine = points.filter(p => p.mark || p.note || p.home), found = inOrder((onlyMarks &&= !!mine.length, onlyMarks ? mine : points).filter(p => p.name.toLowerCase().includes(q.toLowerCase())));
  $('which').hidden = !mine.length; $('shareall').hidden = !onlyMarks;
  for (const b of $('which').children) { b.setAttribute('aria-pressed', (b.dataset.which === 'marks') === onlyMarks); if (b.dataset.which === 'marks') b.textContent = `${mine.some(p => !p.mark) ? 'Marks, changes' : 'Marks'} (${mine.length})`; }
  typed = q && !found.length ? typedPlace(q) : null; if (typed) typed.name = 'Typed position';
  const list = typed ? [typed] : found, where = at => esc(blocks.filter(b => contains(b, at)).map(b => b.name).join(', ') || 'none');
  $('plist').hidden = !list.length; $('none').hidden = !!list.length;
  $('none').textContent = q ? 'No point has this name. For a place, type latitude and longitude, or E and N.' : 'No points yet. Add files with +, or type coordinates.';
  const groups = q || onlyMarks ? null : gcpGroups(list), shut = allShut(groups), timed = list.some(savedAt), [column, sign] = ORDERS[orderNow()], head = text => btn(`${text}${text === column ? ` ${sign}` : ''}`, `data-head="${text}" aria-pressed="${text === column}" aria-label="Sort by ${text === 'Saved' ? 'the time it was saved' : text === 'Point' ? 'name' : 'distance'}"`); // what was searched for is never put away. timed: there are marks, so the third column has their time, and the direction stands with the distance
  put($('phead'), typed || !list.length ? '' : shut ? heads(head('Point')) : heads(head('Point'), me ? head('Distance') : `${esc(proj.name)} E, N`, timed ? head('Saved') : me ? 'Direction' : 'Block'));
  lines($('plist'), list, p => { const d = me && bearing(me.at, p.at); return [p.name, noteOf(p), d ? `${distText(d.dist)}${timed ? ` ${d.text}` : ''}` : metres(p.at, 0), timed ? savedAt(p) ? when(savedAt(p)) : '' : d ? d.text : where(p.at), chosen && chosen.p === p]; }, groups);
}
function showCalc() { // conv is what was typed here; it has nothing to do with what is selected on the map
  const at = conv?.at, dem = at ? demEh(at) : null, n = at ? geoidAt(...at) : null, eh = $('eh').value.trim() === '' ? null : Number($('eh').value), gap = eh === null || dem === null ? 0 : Math.abs(eh - dem), lost = !at && $('cq').value.trim() && $('hits').hidden;
  $('savecalc').hidden = !at; $('usechosen').hidden = !elsewhere(); if (chosen) $('usechosen').textContent = `Use ${chosen.name}`;
  put($('cres'), at ? `${conv.note ? `<p class="bad">${esc(conv.note)}</p>` : ''}${gap > 15 ? `<p class="bad">${gap.toFixed(0)} m away from the DEM. ${Math.abs(gap - Math.abs(n)) < 6 ? 'EH and OH may be mixed up.' : 'Check the numbers.'}</p>` : ''}${coords(at, !conv.rough)}${dem === null ? '' : `<p class="mut">DEM here: EH ${dem.toFixed(1)} m, OH ${heightAt(...at).toFixed(1)} m</p>`}` : lost ? '<p class="bad">No point has this name. For a place, type latitude and longitude, or E and N.</p>' : '');
}
let ownHeight = false;             // a height was typed for the place in Convert
const elsewhere = () => !!chosen && !(conv && span(conv.at, chosen.at) < 0.01); // something else is selected on the map
function bringPlace() { // the selected place comes along to Convert, unless something was typed there
  if (elsewhere() && !ownHeight && (conv ? conv.tapped : !$('cq').value.trim())) setConv({ ...chosen, tapped: true });
}
function setConv(what, typing) { // a height that was typed for another place must not stay
  if (!typing) { $('cq').value = !what ? '' : what.p ? what.name : latLon(what.at, what.rough ? 7 : 9); $('hits').hidden = true; $('eh').value = $('oh').value = ''; }
  conv = what; ownHeight = false; showConvert(what?.eh === undefined);
  if (what && !what.tapped && inMap(what.at)) { page.moved(); [view.x, view.y] = what.at; } // the map stays still under a finger
  show(); draw();
}
function saveCalc() {
  const eh = $('eh').value.trim() === '' ? undefined : Number($('eh').value);
  if (conv) openForm({ place: { at: conv.at, name: conv.name, eh, rough: conv.rough }, mine: null, from: 'place', note: eh === undefined ? '' : `RTK base, antenna ${$('mast').value || 0} m` });
}
let untold = true;                 // the box was empty when typing began, so a height that is there already belongs to what is being typed
let offered = [];                  // the names below the box
function typeCalc() { // a name or coordinates, while they are being typed
  const bareName = s => s.toLowerCase().replace(/\s+/g, ''), q = bareName($('cq').value), named = q ? points.filter(p => bareName(p.name).includes(q)) : [], exact = named.find(p => bareName(p.name) === q), others = named.filter(p => p !== exact).slice(0, 8);
  const place = !exact && !named.length && q ? typedPlace($('cq').value) : null, what = exact ? asPlace(exact) : place && { ...place, name: 'Typed position' };
  offered = others; $('hits').hidden = !others.length; $('hits').innerHTML = others.map((p, i) => btn(esc(p.name), `data-i="${i}"`)).join('');
  if (!untold) $('eh').value = $('oh').value = '';
  setConv(what, true);
}
function showChip() { // on the map, so it is there with every tab, and with the panel down
  const inside = me ? blocks.filter(b => contains(b, me.at)) : [], next = me && !inside.length && blocks.map(b => ({ b, ...toEdge(b, me.at) })).sort((a, b) => a.dist - b.dist)[0], shown = chosen && (!card || !upright.matches && bare()), d = me && shown && bearing(me.at, chosen.at); // the page of the place has its name on top already
  const mine = me ? `${inside.length ? `In ${esc(inside.map(b => b.name).join(', '))} ` : next ? `${esc(`${next.b.name} is ${distText(next.dist)} ${next.text}`)} ` : ''}<span class="acc ${me.acc > 30 ? 'no' : me.acc > 12 ? 'warn' : 'ok'}">±${me.acc.toFixed(0)}&nbsp;m</span>` : watchId === null ? '' : 'Finding your location…';
  put($('chip'), `${shown ? `<div class="sel"><button type="button" data-open><span>${esc(chosen.name)}${d ? ':' : ''}</span>${d ? `<span>${esc(`${distText(d.dist)} ${d.text}`)}</span>` : ''}</button>${drop(chosen.name)}</div>` : ''}${mine && `<div>${mine}</div>`}`);
  $('chip').hidden = !shown && !mine; headroom = shaping ? 74 : $('chip').hidden ? 34 : shown ? 92 : 50;
}

// ---------- marks: places that were saved here. Planned points can get a name and a note, too ----------

const noteOf = p => p.mark ? p.mark.note : p.note;
const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), editedAt = p => p.mark ? p.mark.edited : p.edited;
let edits = {};                    // what was changed here on the points of the package, by p.id: {name, note, gone, group: {to, was: in the package}}
const full = () => say(['This phone has no room to keep the change. Share your marks before you close the app']);
const keepEdits = () => store.set('field:edits', edits).catch(full);
const keepMarks = () => store.set('field:marks', points.filter(p => p.mark).map(p => ({ name: p.name, lonlat: proj.toLonLat(...p.at), ...(p.eh === undefined ? {} : { eh: p.eh }), ...(p.group ? { group: p.group } : {}), mark: p.mark }))).catch(full);
function keepPoint(p, change) { if (p.polys) keepZone(p, change); else if (p.mark) keepMarks(); else if (p.file) keep(); else { edits[p.id] = { ...edits[p.id], ...change }; keepEdits(); } }
const spotKey = lonlat => lonlat.map(v => v.toFixed(7)).join();
const homeOfPoint = p => ({ lonlat: proj.toLonLat(...p.at), eh: p.eh, from: p.from }); // where a point was before it was moved, with its measured height
function relocate(p, to) { // a planned takeoff point takes its blocks along
  const was = p.at; Object.assign(p, to);
  if (p.start) for (const b of blocks) if (b.takeoff && b.takeoff[0] === was[0] && b.takeoff[1] === was[1]) swapBlock(b, { ...b, takeoff: [...p.at] });
}
function putPoint(p, to) { // moves a point, and keeps that
  relocate(p, to); sortedFrom = null; if (chosen?.p === p) chosen = asPlace(p);
  keepPoint(p, { edited: p.edited, place: p.home && { lonlat: proj.toLonLat(...p.at), was: spotKey(p.home.lonlat) } });
}
function goHome(p) { // back to the place it had in the package or file
  const old = { at: p.at, eh: p.eh, from: p.from, home: p.home, edited: p.edited };
  putPoint(p, { at: proj.fromLonLat(...p.home.lonlat), eh: p.home.eh, from: p.home.from, home: undefined, edited: Date.now() });
  undo = () => putPoint(p, old); undoable(`${p.name} is back in its place.`); fitBox(grow([...p.at, ...p.at], 80)); show(); draw();
}
function planned(list) { // the points of a package, with what was changed here
  const times = {};
  for (const p of list) { const n = times[p.name] = (times[p.name] || 0) + 1; p.id = n > 1 ? `${p.name}#${n}` : p.name; const e = edits[p.id]; p.given = p.group || ''; if (e?.group?.was === p.given) p.group = e.group.to || undefined; if (e?.name) p.name = e.name; if (e?.note) p.note = e.note; if (e?.edited) p.edited = e.edited; if (e?.place?.was === spotKey(proj.toLonLat(...p.at))) { p.home = homeOfPoint(p); relocate(p, { at: proj.fromLonLat(...e.place.lonlat), eh: undefined, from: undefined }); } }
  return list.filter(p => !edits[p.id]?.gone);
}
const bringBack = () => { for (const e of Object.values(edits)) delete e.gone; for (const z of Object.values(zones)) delete z.gone; undo = null; keepZones(); return keepEdits(); }; // with a package that is added again, deleted points are there again

let draft = null;                  // what the form is about: {p: the point to edit} or {place, mine, from: 'me' or 'place'}. live: the phone measures while the form is open. busy: a new position is on its way. fresh: it is there. go: Save was pressed meanwhile. since: when the pin was pressed
function record() { // the pin on the map: the place that was tapped, or else where I stand, which is measured now
  const place = chosen && !chosen.p ? chosen : null, by = me && chosen?.p && !chosen.p.mark && bearing(me.at, chosen.at).dist < Math.max(15, me.acc);
  if (watchId === null && !place) { wanted = true; startGps(); if (watchId === null) return news(gpsNote); }
  const live = watchId !== null; openForm({ place, mine: live && me ? mineNow() : null, live, since: Date.now(), from: place ? 'place' : 'me', note: by ? `At ${chosen.name}` : '' });
  if (live) measure();
}
function mineNow() { const high = phoneEh(); return { at: [...me.at], got: me.got, mark: { time: me.time, acc: me.acc, ...(high === null ? {} : { high }) } }; }
function measure() { // a phone that lies still sends no positions, so the last one grows old. It measures again when it is asked anew
  const d = draft; if (me && !me.old && Date.now() - me.got < 3000) { d.fresh = true; return; } // it comes every second anyway
  d.busy = true; clearTimeout(d.timer); d.timer = setTimeout(() => { if (draft === d) { d.busy = d.go = false; showForm(); } }, 15e3); // after that the old one is shown, with its age. A new one still takes its place
  if (Date.now() - askedAt > 5000) { navigator.geolocation.clearWatch(watchId); watch(); }
  showForm();
}
function better() { // while the form is open: the first new position counts, and after that a more exact one, unless I have walked away
  const d = draft, was = d.mine; if (me.old || me.time === was?.mark.time || d.fresh && (me.acc >= was.mark.acc || span(me.at, was.at) > was.mark.acc + me.acc)) return;
  d.mine = mineNow(); d.fresh = true; d.busy = false; clearTimeout(d.timer);
  const go = d.go; d.go = false; showForm(); if (go) saveForm();
}
function openForm(d) {
  draft = d; shutMenu(); $('fnote').parentElement.hidden = $('fwhere').hidden = !!d.g;
  if (d.g) { $('ftitle').textContent = 'Rename the group'; $('fname').value = d.g.name; $('ffrom').hidden = true; $('form').showModal(); return $('ftitle').focus(); }
  $('ftitle').textContent = d.p ? `Edit ${d.p.name}` : 'New mark';
  $('fname').value = d.p ? d.p.name : `Mark ${1 + Math.max(0, ...points.map(p => +(p.mark && p.name.match(/^Mark (\d+)$/)?.[1] || 0)))}`; $('fnote').value = d.p ? noteOf(d.p) || '' : d.note;
  showForm(); $('form').showModal(); $('ftitle').focus(); // the keyboard waits until a box is tapped
}
function showForm() {
  const { p, place, mine, from, live, busy, go, since } = draft, here = !p && from === 'me', none = here && (busy || !mine), at = none ? null : p ? p.at || middle(p) : here ? mine.at : place.at, late = here && mine ? (since - (rightTime ? mine.mark.time : mine.got)) / 1000 : 0, err = here && !none ? ` ±${mine.mark.acc.toFixed(0)}&nbsp;m` : '', two = !!place && !!live; // two: there is a choice
  $('ffrom').hidden = !two; if (place) $('ffrom').lastElementChild.textContent = place.name; $('fsave').disabled = !!go; $('fsave').textContent = go ? 'Measuring…' : 'Save';
  for (const b of $('ffrom').children) b.setAttribute('aria-pressed', b.dataset.from === from);
  $('fwhere').innerHTML = `${p || two ? '' : here ? `<strong>Current location</strong>${err}<br>` : `<strong>${esc(place.name)}</strong> `}${none ? busy ? 'Measuring…' : `<span class="bad">${esc(gpsNote || 'No position yet. Move to an open place.')}</span>` : p?.polys ? areaText(p.ha) : latLon(at, here || place?.eh === undefined ? 7 : 9)}${here || place?.eh === undefined ? '' : `<br>EH ${place.eh.toFixed(3)} m, OH ${(place.eh - (geoidAt(...at) ?? 0)).toFixed(3)} m`}${two ? err : ''}${!none && late > 30 ? `<br><span class="bad">The phone gave this position ${late > 90 ? `${Math.round(late / 60)} minutes` : `${Math.round(late)} seconds`} ago.</span>` : ''}`;
}
function shutForm() { draft = null; if ($('form').open) $('form').close(); }
function saveForm() {
  if (!draft) return;
  const { p: old, place, mine, from } = draft, name = $('fname').value.replace(/[,;\s"]+/g, ' ').trim(), note = $('fnote').value.trim(); // a comma would break the shared table
  if (!name) return $('fname').focus();
  if (draft.g) { renameGroup(draft.g, name); shutForm(); show(); return draw(); }
  if (!old && from === 'me' && (draft.busy || !mine)) { draft.go = true; if (!draft.busy) measure(); return showForm(); } // it is saved as soon as the position is there
  if (old) {
    const edited = name === old.name && note === (noteOf(old) || '') ? editedAt(old) : Date.now();
    old.name = name; if (old.mark) Object.assign(old.mark, { note, edited }); else Object.assign(old, { note, edited });
    keepPoint(old, { name, note, edited }); if (chosen?.p === old) { chosen.name = name; } if (old.polys) nameStarts();
  } else {
    const p = from === 'me' ? { name, at: mine.at, mark: { ...mine.mark, note } } : { name, at: [...place.at], ...(place.eh === undefined ? {} : { eh: place.eh }), mark: { time: Date.now(), note, ...(place.rough ? {} : { typed: true }) } };
    points = [p, ...points]; sortedFrom = null; keepMarks();
    if (from === 'place' && chosen === place) { const now = asPlace(p); if (heightOf === chosen) heightOf = now; chosen = conv = now; } // the same place, now with a name: heights that were typed for it stay
    news(`${name} saved.`);
  }
  shutForm(); show(); draw();
}

let undo = null;                   // brings back what was deleted or moved last
const undoable = text => say([], '', `${esc(text)}${btn('Undo', 'data-undo')}`);
function remove(p) {
  if (moving) endMove(false);
  const i = blocks.indexOf(p), b = !!p.polys;
  if (b) { blocks = blocks.filter(q => q !== p); if (picked === p) picked = null; if (scene.on) refreshRows(); } else points = points.filter(q => q !== p);
  if (b ? zone === p : chosen?.p === p) choose(null);
  keepPoint(p, { gone: true }); undo = () => { if (b) { blocks = blocks.toSpliced(i, 0, p); if (scene.on) refreshRows(); } else { points = [p, ...points]; sortedFrom = null; } keepPoint(p, { gone: false }); };
  undoable(`${p.name} deleted.`); show(); draw();
}
let moving = null;                 // the point that is being moved: {p, sheet}. The map slides under a cross that stays in the middle
function startMove(p) {
  if (chosen && chosen.p !== p) choose(null);
  moving = { p, sheet: sheet.now }; $('movebar').hidden = false; $('movename').textContent = `Slide the map to move ${p.name}`; document.body.classList.add('moving');
  if (upright.matches) snap(0);
  if (scene.on) scene.look(grow([...p.at, ...p.at], 60), true); else { page.moved(); [view.x, view.y] = p.at; view.s = Math.max(view.s, canvas.width / 400); }
  show(); draw();
}
function crossAt() { // the place under the cross; null in the sky
  if (!scene.on) return [view.x, view.y];
  const b = canvas.getBoundingClientRect(); return scene.aim({ clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 })?.at || null;
}
function endMove(save) {
  const { p, sheet: was } = moving, at = follow && me ? [...me.at] : crossAt(), old = { at: p.at, mark: p.mark, eh: p.eh, from: p.from, home: p.home, edited: p.edited }, high = follow && me ? phoneEh() : null;
  moving = null; $('movebar').hidden = true; document.body.classList.remove('moving');
  if (save && at && Math.hypot(at[0] - p.at[0], at[1] - p.at[1]) > 0.01) {
    putPoint(p, { at, eh: undefined, from: undefined, ...(p.mark ? { mark: { time: p.mark.time, edited: Date.now(), note: p.mark.note, ...(follow && me ? { acc: me.acc, ...(high === null ? {} : { high }) } : {}) } } : { home: p.home || homeOfPoint(p), edited: Date.now() }) }); // no longer where it was measured, so a measured height does not belong to it any more
    undo = () => putPoint(p, old); undoable(`${p.name} moved.${old.eh === undefined ? '' : ' Its measured height is gone.'}`);
  }
  if (upright.matches) snap(was);
  show(); draw();
}

const ACTS = { edit: ['edit', 'Edit', p => openForm({ p })], group: toGroup, move: ['move', 'Move', startMove], back: ['back', 'Back to its place', goHome], share: ['share', 'Share', p => sharePoint(p)], delete: ['trash', 'Delete', remove] };
const addHere = at => openForm({ place: { at, name: 'New point', rough: true }, mine: null, from: 'place', note: '' });
const HERE = { point: ['pin', 'Add a point', p => addHere(p.at)], block: ['shape', 'Add a block', p => editBlock(null, p.at)] }; // for a place with nothing there
const actsOf = p => p.here ? HERE : p.gid ? GACTS : p.polys ? ZACTS : ACTS;
const fits = (k, p, pen, at) => k === 'edit' ? !pen : k === 'point' ? at : k === 'block' ? canPlan() : k === 'back' ? p.home : k === 'group' ? p.polys || points.includes(p) && !p.start : k === 'name' ? !fixed.includes(p.gid) : k === 'none' ? isNamed(p.gid) : k !== 'shape' || canPlan();
let menuAt = null;                 // the place that was held, for what can be added there
let menuFor = null;
function openMenu(p, x, y, pen, at = null) { // pen: the pencil is right beside it, so it needs no Edit
  // everything that can be done with a point: by holding it, or with the three dots on its card
  menuFor = p; menuAt = at; draw(); const m = $('menu'), all = actsOf(p);
  m.innerHTML = `<strong>${p.here ? latLon(p.at, 6) : esc(p.name)}</strong>${Object.entries(all).filter(([k]) => fits(k, p, pen, at)).map(([k, [i, text]]) => btn(`${icon(i)}${text}`, `role="menuitem" data-do="${k}"`)).join('')}`;
  putMenu(x, y);
}
function openPlaces(p) { // instead of the menu that was there: the groups
  const m = $('menu'), { left, top } = m.style, now = groupId(p); menuFor = p;
  m.innerHTML = `<strong>Move ${esc(p.name)} to</strong>${places(p).map(g => btn(`${icon(g.id === 'new' ? 'plus' : g.id ? 'folder' : 'close')}${esc(g.label)}`, `role="menuitem" data-to="${esc(g.id)}"${g.id === now ? ' disabled' : ''}`)).join('')}`;
  m.hidden = false; m.style.left = left; m.style.top = `${Math.max(8, Math.min(parseFloat(top), innerHeight - m.offsetHeight - 8))}px`;
}
function putMenu(x, y) {
  const m = $('menu'); m.hidden = false; m.style.left = `${Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, x - m.offsetWidth / 2))}px`; m.style.top = `${Math.max(8, y + 14 + m.offsetHeight > innerHeight - 8 ? y - 14 - m.offsetHeight : y + 14)}px`;
}
function shutMenu() { if (menuFor?.here) draw(); menuFor = null; $('menu').hidden = true; }

let hold = 0, held1 = false;       // a finger that rests on a point; held1: it did, so lifting it is no tap
function startHold(find, x, y, at) { clearTimeout(hold); held1 = false; hold = setTimeout(() => { const p = find(); if (!p) return; held1 = true; navigator.vibrate?.(12); openMenu(p, x, y, false, at); }, 480); }
const endHold = () => clearTimeout(hold);

async function share(what, instead) { // the phone's own share menu; without one, instead() is done
  if (!navigator.share) return instead();
  try { await navigator.share(what); } catch (e) { if (e.name !== 'AbortError') instead(); }
}
function sharePoint(p) {
  const place = latLon(p.at, p.eh === undefined ? 7 : 9), text = [p.name, `${place}${p.mark?.acc === undefined ? '' : ` (±${p.mark.acc.toFixed(0)} m)`}`, p.eh !== undefined && `EH ${p.eh.toFixed(3)} m`, noteOf(p), `https://maps.google.com/?q=${place.replace(' ', '')}`].filter(Boolean).join('\n');
  share({ text }, () => { copy(text, document.createElement('button')); news('Copied. Paste it into a message.'); });
}
function shareMarks() { // a table that UAV Planner, UAV Field, QGIS and Excel can open. The phone's height is not called EH alone, or it would be read as a measured one
  const day = t => new Date(t).toLocaleString('sv-SE').slice(0, 16), rows = points.filter(p => p.mark || p.note || p.home).sort((a, b) => (a.mark?.time ?? Infinity) - (b.mark?.time ?? Infinity) || 0).map(p => { const [lon, lat] = proj.toLonLat(...p.at), m = p.mark; return [m ? p.name : `${p.name} (${p.home ? 'moved' : 'note'})`, lat.toFixed(7), lon.toFixed(7), m ? day(m.time) : '', !m ? p.home ? 'moved on the phone' : 'planned point' : m.acc !== undefined ? 'phone GPS' : m.typed ? 'typed' : 'map', m?.acc?.toFixed(0), Number.isFinite(m?.high) ? m.high.toFixed(1) : '', p.mark && p.eh !== undefined ? p.eh.toFixed(3) : '', noteOf(p)]; }); // with its own name, a noted point would take the place of the surveyed one where the table is opened
  const file = new File([csvText([['name', 'latitude', 'longitude', 'saved', 'position_from', 'accuracy_m', 'phone_EH_m', 'ellipsoidal_height_m', 'note'], ...rows])], `marks_${day(Date.now()).slice(0, 10)}.csv`, { type: 'text/csv' });
  deliver(file, '');
}

// ---------- the selected thing ----------

let card = false, listTop = 0;     // card: the page of the selected place lies over the tabs. listTop: how far the list was scrolled
function setCard(on) {
  if (on === card) return;
  if (!on) dropEdit();
  if (on) listTop = $('scroll').scrollTop;
  card = on; document.body.classList.toggle('paged', on); $('cardhead').hidden = $('p-place').hidden = !on; $('tabs').hidden = $('adder').hidden = on;
  $('scroll').scrollTop = on ? 0 : listTop;
}
page.tab = name => { setCard(false); if (name === 'calc') bringPlace(); show(); };

let sortedFrom = null;
const bare = () => upright.matches ? !sheet.now : document.body.classList.contains('full'); // the panel is put away
const seen = id => !card && !$(id).hidden && (!bare() || !!pull?.on); // this tab is on the screen
let listsFrom = null;             // where I stood when the lists were written
function show(tick) { // tick: nothing but a new position, about every second
  $('gps').setAttribute('aria-pressed', follow);
  if (me && (!sortedFrom || bearing(me.at, sortedFrom).dist > 30)) { sortedFrom = me.at; points = [...points].sort((a, b) => bearing(me.at, a.at).dist - bearing(me.at, b.at).dist); } // only after walking 30 m, or the list would jump under a finger
  $('solid').hidden = !canPlan(); if (card && !chosen && !zone) setCard(false);
  showFlight(); if (!card && !$('p-fly').hidden) { $('kmz').hidden = !flightNow || !canPlan(); $('kmz').textContent = `Save ${flightNow?.b.drone === 'p4' ? 'KML' : 'KMZ'} for the controller`; showFuel(); } if (scene.on) freshRows();
  if (seen('p-here')) { showHere(); showData(); } if (seen('p-calc')) showCalc(); // the other tabs are written when they are opened
  if (tick !== true || !listsFrom || span(listsFrom, me.at) >= 2) { listsFrom = me && me.at; if (seen('p-find')) showList(); if (seen('p-area')) showBlocks(); } // long lists, in which less than 2 m is only the unrest of the GPS
  if (card) showPlace(); showTune(); showShape(); showChip();
  if (chosen && bare() && !moving) readout(chosen.at); else $('readout').hidden = true; // the panel says the same
}
const asPlace = p => ({ at: p.at, name: p.name, eh: p.eh, p });
function choose(what) { // the only way to select something, or to let go of it with null
  if (moving) endMove(false); dropEdit();
  const tool = !card && !$('p-fly').hidden; // this one works with the place itself; everywhere else it gets its page
  chosen = what; zone = null; startAt = what && tool && !$('p-fly').hidden ? 'place' : 'me'; // in the Flight tab a tap is the takeoff place
  if (card) $('scroll').scrollTop = 0; setCard(!!what && !tool);
  show(); draw();
}
function goTo(what) { // from the list: the map shows it together with me
  $('q').value = ''; $('q').blur(); choose(what);
  const look = () => {
    if (chosen !== what) return;
    if (me && bearing(me.at, what.at).dist < 20000) fitBox(join([[...me.at, ...me.at], [...what.at, ...what.at]]));
    else if (page.solid) fitBox(grow([...what.at, ...what.at], 150)); else { page.moved(); [view.x, view.y] = what.at; view.s = Math.max(view.s, canvas.width / 900); draw(); }
  };
  if (upright.matches && sheet.now > 0.58) { snap(0.58); setTimeout(look, 280); } else look(); // first the map gets its room back
}

page.tap = (at, near, on) => { // on: the block that was hit in 3D
  if (held1) return show(); // the finger was held: that opened the menu
  if (moving) { if (scene.on) scene.look(grow([...at, ...at], 60), true); else { page.moved(); [view.x, view.y] = at; } show(); return draw(); }
  if (shaping) { shaping.sel = null; show(); return draw(); }
  if (!card && !$('p-calc').hidden) { // with Convert open, a tap is a position to convert; the same one again empties the box
    const same = conv && (near ? near === conv.p : pixels(conv.at, at) < 22);
    setConv(same ? null : { ...(near ? asPlace(near) : { at, name: 'Tapped place', rough: true }), tapped: true });
    if (!same && upright.matches && !sheet.now) snap(0.58);
    return;
  }
  if (chosen && (near ? near === chosen.p : pixels(chosen.at, at) < 22)) { // the same place once more: let go of it, or show its page when only the map knows about it
    if (card || bare() || !$('p-fly').hidden) return choose(null);
    setCard(true); return show();
  }
  if (!card && !$('p-fly').hidden && !near) { // in Flight, a block that is tapped is the one to fly; inside that block, or outside all of them, it is the takeoff place
    const inIt = b => b === on || contains(b, at), b = picked && inIt(picked) ? null : flyable().filter(b => inIt(b) && !page.hides(b)).sort((a, b) => a.ha - b.ha)[0];
    if (b) { picked = b; show(); return draw(); }
  }
  const b = !near && (card || $('p-fly').hidden) && (on || blocks.filter(b => contains(b, at) && (!page.hides(b) || b === zone)).sort((a, b) => a.ha - b.ha)[0]);
  if (b && b !== zone && !(chosen && !chosen.p && contains(b, chosen.at))) { openBlock(b, false); if (scene.on && bare() && upright.matches) snap(0.58); return; } // first the block; a tap in the block that is open means the place itself
  choose(near ? asPlace(near) : { at, name: 'Tapped place', rough: true });
};
page.turns = true;
const inSight = () => picked && (!page.hides(picked) || !card && !$('p-fly').hidden) ? picked : null; // the block to fly, which is chosen by itself: in a hidden group it is only seen with Flight open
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
function drawCross(x, y, u) {
  const r = 22 * u; dot(x, y, 8, '#d81b7a', '#fff', 3);
  for (const [w, c] of [[5, '#fff'], [2.5, '#111']]) { ctx.beginPath(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + a * r * 0.55, y + b * r * 0.55); ctx.lineTo(x + a * r * 1.5, y + b * r * 1.5); } ctx.lineWidth = w * u; ctx.strokeStyle = c; ctx.stroke(); }
}
function drawMe(g, x, y, u, a) { // the blue dot. a: where the phone points, clockwise from the top of the picture; null when nobody knows
  if (a !== null) { // the blue beam is where the phone points, fading out
    const R = 64 * u, fade = g.createRadialGradient(x, y, 6 * u, x, y, R); a -= Math.PI / 2;
    fade.addColorStop(0, 'rgba(26,115,232,.85)'); fade.addColorStop(1, 'rgba(26,115,232,0)');
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, R, a - 0.52, a + 0.52); g.closePath(); g.fillStyle = fade; g.fill();
    g.beginPath(); for (const [d, w] of [[19, 0], [11, 0.55], [11, -0.55]]) g.lineTo(x + Math.cos(a + w) * d * u, y + Math.sin(a + w) * d * u); // and a small tip on the dot, to be seen on any ground
    g.closePath(); g.fillStyle = '#1a73e8'; g.strokeStyle = '#fff'; g.lineWidth = 1.5 * u; g.fill(); g.stroke();
  }
  g.beginPath(); g.arc(x, y, 8 * u, 0, 7); g.fillStyle = '#1a73e8'; g.fill(); g.lineWidth = 3 * u; g.strokeStyle = '#fff'; g.stroke();
}
let mineOf = '';                  // what the small picture of me was drawn for
function placeMe() { // the dot and its beam are a small picture of their own on top of the map. When the phone turns, only that is turned: the map need not be drawn again 16 times a second
  const c = $('mine'), on = !!me && !scene.on && !moving, [x, y] = on ? scr(me.at) : [0, 0], u = dpr(), key = `${u} ${heading !== null}`;
  c.hidden = !on || x < -70 * u || y < -70 * u || x > canvas.width + 70 * u || y > canvas.height + 70 * u; if (c.hidden) return;
  if (key !== mineOf) { mineOf = key; c.width = c.height = 136 * u; drawMe(c.getContext('2d'), 68 * u, 68 * u, u, heading === null ? null : 0); }
  const turn = heading === null ? 0 : heading + view.r / RAD; c.style.transform = `translate(${(x / u).toFixed(2)}px,${(y / u).toFixed(2)}px) rotate(${turn.toFixed(1)}deg)`;
}
page.paint = u => {
  if (me) shownMe = { at: me.at, acc: me.acc, in: blocksAt(me.at) }; placeMe();
  if (scene.on) { showPhoto = layers.find(([k]) => k === 'photo')[1]; $('north').hidden = true; scene.paint(u); if (moving) drawCross(canvas.width / 2, canvas.height / 2, u); return; }
  const inside = me ? blocks.filter(b => contains(b, me.at) && !page.hides(b)) : [];
  drawBase();
  drawBlocks([...inside, ...[inSight(), zone, shaping?.b].filter(Boolean)]); paintZone(u);
  paintFlight(u);
  if (me && chosen && (card || $('p-fly').hidden)) dashed(me.at, chosen.at); // not in Flight: there the place is for the drone, not to walk to
  if (conv && !card && !$('p-calc').hidden) { spot(conv.at, 7, '#fff', '#111'); const [x, y] = scr(conv.at); label(conv.name, x, y - 13 * u); }
  drawPoints(chosen?.p);
  if (chosen && !chosen.p) { spot(chosen.at, 7, '#fff', '#111'); const [x, y] = scr(chosen.at); label(chosen.name, x, y - 13 * u); }
  if (me) { spot(me.at, me.acc * view.s / u, 'rgba(26,115,232,.18)', 'rgba(26,115,232,.6)', 1); if (moving) drawMe(ctx, ...scr(me.at), u, heading === null ? null : heading * RAD + view.r); } // while a point is moved, its cross lies on top of me
  if (menuFor?.here) spot(menuFor.at, 8, '#fff', '#111', 3);
  if (moving) {
    const at = [view.x, view.y]; dashed(moving.p.at, at); drawCross(...scr(at), u);
  }
  showScale();
  $('north').hidden = !view.r; if (view.r) $('north').firstElementChild.style.transform = `rotate(${view.r}rad)`;
};

// ---------- layers ----------

const LAYERS = { photo: 'Orthophoto', sat: 'Satellite', dem: 'Terrain (DEM)' };
let layers = [['photo', true], ['sat', false], ['dem', true]]; // the first one lies on top
try { const l = JSON.parse(localStorage.getItem('uav-layers')); if (l?.length === 3 && l.every(([k]) => LAYERS[k]) && new Set(l.map(([k]) => k)).size === 3) layers = l; } catch { /* nothing kept yet */ }
const has = k => k === 'photo' ? photos.length > 0 : k === 'dem' ? !!G : true;
function showLayers() {
  if (dragged.on) return; // not under a finger that moves a line
  $('layers').innerHTML = layers.map(([k, on], i) => `<div class="lay"><label><input type="checkbox" data-lay="${k}"${on ? ' checked' : ''}><span>${LAYERS[k]}${k === 'sat' ? '<small>needs a network</small>' : has(k) ? '' : '<small>not in the package</small>'}</span></label>${btn(icon('grip'), `class="ib grip" data-grip="${k}" aria-label="Move ${LAYERS[k]}: drag, or use the arrow keys"`)}</div>`).join('') + '<p class="mut">The first one lies on top.</p>';
}
function somewhere() { // satellite pictures alone: begin with a map of the country, not in the sea
  if (!extent() && !me && !chosen && proj && layers.some(([l, on]) => on && l === 'sat') && Math.hypot(view.x, view.y) < 1) { [view.x, view.y] = proj.fromLonLat(120.95, 23.7); view.s = Math.min(canvas.width / 260e3, canvas.height / 420e3); }
}
function layersChanged() { somewhere(); try { localStorage.setItem('uav-layers', JSON.stringify(layers)); } catch { /* private window */ } showLayers(); draw(); }
function openLayers(on) { $('layers').hidden = !on; $('laybtn').setAttribute('aria-expanded', on); if (on) showLayers(); }

page.base = () => {
  ctx.fillStyle = '#dfe2e4'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.imageSmoothingEnabled = true;
  let credit = '';
  for (const [k, on] of [...layers].reverse()) if (on && has(k)) { if (k === 'dem') hillshade(0); else if (k === 'photo') drawPhotos(); else if (proj) credit = drawSatellite() || ''; }
  ctx.imageSmoothingEnabled = false; $('credit').hidden = !credit; $('credit').textContent = credit;
};
$('north').addEventListener('click', () => { if (headUp) setHeadUp(false); turnTo(0); });
$('laybtn').addEventListener('click', () => openLayers($('layers').hidden));
$('layers').addEventListener('change', e => { const l = layers.find(([k]) => k === e.target.dataset.lay); if (l) { l[1] = e.target.checked; layersChanged(); } });
const dragged = dragRows($('layers'), (list, i, to) => { layers = moveIn(layers, i, to); layersChanged(); });
canvas.addEventListener('pointerdown', () => openLayers(false));
addEventListener('online', draw);

// ---------- the panel slides down and up ----------

const upright = matchMedia('(orientation:portrait)'), sheet = { open: 0.58, now: 0.58 }; // now: share of the screen; 0 is only the tabs
const low = () => $('grip').offsetHeight + $('panel').querySelector('header').offsetHeight + (parseFloat(getComputedStyle($('panel')).paddingBottom) || 0) - 14; // the panel reaches 14 px over the map
function setSheet(px, glide) { document.body.classList.toggle('glide', !!glide); document.body.style.setProperty('--sheet', `${Math.round(px)}px`); }
function snap(share) { const up = share && !sheet.now; sheet.now = share; setSheet(share ? innerHeight * share : low(), true); document.body.classList.toggle('low', !share); $('scroll').inert = !share; if (chosen || up) show(); if (chosen) draw(); }
let pull = null;
$('panel').addEventListener('touchstart', e => { pull = !upright.matches || e.touches.length > 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, h: sheet.now ? innerHeight * sheet.now : low(), body: !!e.target.closest('#scroll'), on: false, last: [] }; }, { passive: true });
$('panel').addEventListener('touchmove', e => {
  if (!pull) return;
  const f = e.touches[0], dy = f.clientY - pull.y;
  if (!pull.on) { // in the text a pull only counts from its very top, downwards; anything else scrolls
    if (Math.abs(dy) < 14 && Math.abs(f.clientX - pull.x) < 14) return; // a finger that taps slips a little
    if (Math.abs(f.clientX - pull.x) > Math.abs(dy) || pull.body && (dy < 0 || $('scroll').scrollTop > 0)) { pull = null; return; }
    pull.on = true; pull.y = f.clientY; if (!sheet.now) show(); // what comes into sight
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

const keep = () => store.set('field:extra', { crs: crsKey(proj), blocks: blocks.filter(b => b.file && b !== shaping?.b).map(b => [b.name, b.polys, b.file, { note: b.note, group: b.group, ...Object.fromEntries(PLANNED.map(k => [k, b[k]])) }]), points: points.filter(p => p.file) }).catch(() => problems.push('This phone has no room to keep the files, so add them again next time'));
function usePack(head) {
  dropEdit(); flat();
  clear = (head.clear ?? 30) + (head.margin ?? 0); opts = readOpts(head.options); packed = true; shadeOf = '';
  const extra = [blocks.filter(b => b.file), points.filter(p => p.file || p.mark)];
  blocks = [...packBlocks(head.blocks), ...extra[0]]; points = [...planned([...takeoffs().map(s => ({ name: takeoffName(s), at: s.at, start: true })), ...head.points]), ...extra[1]]; // the planned takeoff points are places to find, too
  nameBlocks();
  picked = zone = null; if (moving) endMove(false); chosen = null; setConv(null); startAt = 'me'; sortedFrom = null; undo = null;
}
const tell = text => say([], text);
let stored = false;                // the app itself is kept on this phone
let version = '', newer = false;   // when this version was put on the website, and whether a newer one is already stored here
const renew = btn('Update', 'data-renew class="main"');
let shownData = null;
function showData() { // what is on this phone, at the end of the first tab
  const marks = points.filter(p => p.mark).length, count = points.length - marks, any = packed || blocks.length || count; $('start').hidden = !!any; $('data').hidden = !any;
  let html = any ? `<span>${blocks.length} block${blocks.length === 1 ? '' : 's'}, ${count} point${count === 1 ? '' : 's'}${G || photos.length ? stored ? ', works offline' : '' : ', no offline map'}</span>${btn('Remove', 'data-clear class="push"')}` : stored ? '<span>The app is stored on this phone and opens without a network.</span>' : ''; if (!any && stored) $('data').hidden = false;
  if (version || newer) html += `<p class="mut ver">${newer ? 'A new version is ready.' : `Version ${version}`}</p>${newer ? renew : ''}`;
  if (html !== shownData && !(any && $('data').querySelector('[data-sure]'))) $('data').innerHTML = shownData = html; // not while the button waits for its second tap
}
let line = Promise.resolve();
const take = list => line = line.then(() => takeNow(list)).catch(e => say([e.message])); // files that are added while others are still being read wait for their turn
async function takeNow(list) {
  if (!list.length || !window.DecompressionStream) return;
  if (stored) $('offline').hidden = true;
  tell('Reading files…'); problems = [];
  const other = []; let added = false; // a package
  for (const f of list) {
    try {
      if (await isPack(f)) {
        const buf = await f.arrayBuffer(), before = proj, head = await openPack(buf);
        reproject(before); await bringBack(); usePack(head); added = true;
        await store.set('field:pack', buf).catch(() => problems.push('This phone has no room to keep the package. Free some space and add it again')); keepLand(buf);
      } else if (/\.tiff?$/i.test(f.name)) problems.push(`${f.name}: open GeoTIFFs in the planner on a computer, then add its field package here`);
      else other.push(f);
    } catch (e) { problems.push(`${f.name}: ${e.message}`); }
  }
  const r = await readFiles(await Promise.all(other.map(async f => ({ name: f.name, data: await f.arrayBuffer() }))));
  remarks = r.notes; problems.push(...r.errors, ...r.missions.map(m => `${m.file}: mission files are checked in the planner on a computer`));
  if (other.length && !r.blocks.length && !r.points.length && !problems.length) problems.push('Nothing to use in these files');
  const merge = (a, b) => [...a.filter(o => o.mark || !b.some(n => n.name === o.name || n.file === o.file)), ...b];
  if (canPlan()) for (const b of r.blocks) try { settle(b); } catch (e) { problems.push(`${b.name}: ${e.message}`); }
  blocks = merge(blocks, r.blocks); points = merge(points, r.points); sortedFrom = null; if (r.points.length) problems.push(...pointCheck(r.points)); if (chosen && !points.includes(chosen.p)) choose(null);
  await keep();
  showLayers(); say(problems, '', remarks.map(esc).join('<br>')); show(); if (!added || !me || !inMap(me.at) || !toMe()) fit(r.blocks.length ? r.blocks : null);
}
const keepLand = buf => setTimeout(() => { const land = landOf(buf); if (land) store.set('field:land', land).catch(() => {}); }, 1500); // unpacked, so that the app opens in a fraction of the time. Without room for it, it is unpacked every time
async function wipe() { // the marks stay: they were made here, and each has its own Delete
  if (moving) endMove(false); dropEdit(); flat(); await bringBack();
  opts = null; zone = null; G = null; GEO = null; photos = []; blocks = []; points = points.filter(p => p.mark); picked = chosen = null; setConv(null); startAt = 'me'; packed = false; hidden.clear(); keepGroups(); problems = []; anchor = null; shadeOf = '';
  for (const k of ['pack', 'land', 'extra']) await store.set(`field:${k}`, undefined);
  say([]); show(); draw();
}

// ---------- events ----------

$('files').addEventListener('change', async e => { const list = [...e.target.files]; e.target.value = ''; await take(list); });
$('status').addEventListener('click', e => { if (e.target.closest('[data-shut]')) hush(); else if (e.target.closest('[data-undo]') && undo) { const back = undo; undo = null; back(); hush(); show(); draw(); } });
document.addEventListener('click', e => { if (!e.target.closest('[data-renew]')) return; if (shaping && !endEdit(true)) return; location.reload(); });
$('data').addEventListener('click', e => {
  const b = e.target.closest('[data-clear]');
  if (!b) return;
  if (b.dataset.sure) return wipe();
  b.dataset.sure = 1; b.textContent = 'Tap again to remove all files'; // there is no undo here, and no second copy in the field
  setTimeout(() => { delete b.dataset.sure; b.textContent = 'Remove'; }, 4000);
});
$('q').addEventListener('input', showList); $('q').addEventListener('focus', () => { if (upright.matches) snap(0.88); }); // room above the keyboard
$('q').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const all = $('plist').querySelectorAll('.front'); if ($('q').value.trim() && all.length === 1) all[0].click(); else $('q').blur(); });
$('place').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('dial' in b.dataset) { dialNorth = !dialNorth; try { localStorage.setItem('uav-dial', dialNorth ? 'north' : ''); } catch { /* private window */ } return show(); }
  if (b.dataset.zone) { if (b.dataset.zone === 'fly') flyBlock(zone); else { const box = grow(zone.box, 60); toSolid(box); } return; }
  if ('off' in b.dataset) startAt = 'place'; else if (b.dataset.fly) picked = blocks[b.dataset.fly]; else return;
  openTab('fly'); show(); draw();
});
$('chip').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if ('drop' in b.dataset) return choose(null); setCard(true); document.body.classList.remove('full'); if (upright.matches && !sheet.now) snap(0.58); show(); });
$('startat').addEventListener('click', e => { const b = e.target.closest('[data-from]'); if (b) { startAt = b.dataset.from; show(); } }); // the height follows: the phone's own where I stand, the DEM elsewhere
$('cardhead').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) { if (upright.matches && !sheet.now) snap(0.58); } else if ('drop' in b.dataset) choose(null); else if ('save' in b.dataset) endEdit(true); else if ('cancel' in b.dataset) endEdit(false); else if ('pen' in b.dataset) { if (chosen?.p) openForm({ p: chosen.p }); else if (zone) editBlock(zone); } else if (chosen?.p || zone) { const r = b.getBoundingClientRect(); openMenu(chosen?.p || zone, r.right, r.bottom - 10, true); } });
$('which').addEventListener('click', e => { const b = e.target.closest('[data-which]'); if (b) { onlyMarks = b.dataset.which === 'marks'; showList(); } });
$('shareall').addEventListener('click', shareMarks); $('phead').addEventListener('click', e => { const b = e.target.closest('[data-head]'); if (b) sortBy(b.dataset.head); });
$('cq').addEventListener('focus', () => { untold = !conv; if (upright.matches) snap(0.88); }); $('cq').addEventListener('input', typeCalc);
$('cq').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const all = $('hits').hidden ? [] : $('hits').children; if (!conv && all.length === 1) all[0].click(); else $('cq').blur(); });
$('hits').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) setConv(asPlace(offered[b.dataset.i])); });
for (const id of ['eh', 'oh']) $(id).addEventListener('input', () => { ownHeight = $(id).value.trim() !== ''; showCalc(); });
$('usechosen').addEventListener('click', () => { if (chosen) setConv({ ...chosen, tapped: true }); });
$('savecalc').addEventListener('click', saveCalc);
$('gps').addEventListener('click', () => { // the selected place stays: this only moves the map
  const again = follow && me; wanted = true;
  if (watchId === null) startGps();
  else if (scene.on) toMe();
  else if (again && headUp) { setHeadUp(false); turnTo(0); }
  else if (again && heading !== null) { setHeadUp(true); turnTo(-heading * RAD); } // pressed again: the map turns with the phone
  else if (me) toMe();
  show();
});
$('big').addEventListener('click', () => { const on = document.body.classList.toggle('full'); $('big').setAttribute('aria-pressed', on); $('big').setAttribute('aria-label', on ? 'Show the panel again' : 'Map on the whole screen'); show(); });
$('block').addEventListener('change', () => { picked = blocks.filter(b => b.h !== undefined)[$('block').value]; $('block').blur(); show(); fit([picked]); });
$('toblock').addEventListener('click', () => { if (!picked) return; const at = flightNow?.at; if (at && toEdge(picked, at).dist < 6000) fitBox(join([picked.box, [...at, ...at]])); else fit([picked]); }); // with the way there and back
$('height').addEventListener('click', e => { const b = e.target.closest('[data-source]'); if (b) { source = b.dataset.source; show(); } });
$('set').addEventListener('toggle', e => { allOpen = e.target.open; }, true);

// ---------- the list: swipe a line for Edit and Delete ----------

const ACTS_WIDE = 84;              // of the button
let swiped = null, swipe = null;   // swiped: the open line {p, side, el}. swipe: the finger on the list
const acts = side => `<div class="acts" style="justify-content:${side < 0 ? 'flex-end' : 'flex-start'}">${side < 0 ? btn(icon('trash'), 'data-do="delete" aria-label="Delete"') : btn(icon('edit'), 'data-do="edit" aria-label="Edit"')}</div>`; // to the left: delete. To the right: edit
const slid = x => `--x:${x}px;--k:${x < 0 ? 1 + x / ACTS_WIDE : 1}`; // to the left the numbers fade and the name stays, so it is clear what will be deleted
function slide(row, x, glide) { row.classList.toggle('glide', !!glide); row.style = x ? slid(x) : ''; }
function shutSwipe() { if (!swiped) return; const row = swiped.el.querySelector('.prow.open'); swiped = null; if (row) { row.classList.remove('open'); slide(row, 0, true); } }
const headOf = (el, t) => { const id = t.closest('.grp')?.dataset.g, g = id && el.groups?.find(g => g.id === id); return g ? { gid: g.id, name: g.label, list: g.list } : null; };
function swipeList(el, open) {
el.addEventListener('touchstart', e => {
  endHold(); const row = e.target.closest('.prow'), p = row && el.items[row.dataset.i], t = e.touches[0], head = e.target.closest('.fold');
  if (lifted) return; held1 = false; if (head && e.touches.length === 1) startHold(() => headOf(el, head), t.clientX, t.clientY);
  if (e.touches.length > 1 || !p || e.target.closest('.acts')) { swipe = null; return; }
  if (swiped && swiped.p !== p) shutSwipe();
  swipe = points.includes(p) || p.polys ? { row, p, x: t.clientX, y: t.clientY, from: swiped ? swiped.side * ACTS_WIDE : 0, to: null, last: [] } : null; // a typed position is no point yet
  if (swipe) startHold(() => swipe && swipe.to === null ? p : null, t.clientX, t.clientY);
}, { passive: true });
el.addEventListener('touchmove', e => {
  if (!swipe) { if (held1 && e.cancelable) e.preventDefault(); else endHold(); return; }
  const t = e.touches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  if (held1 && swipe.to === null) { // held, and now pulled: to another group
    if (e.cancelable) e.preventDefault();
    if (lifted) { lifted.x = t.clientX; lifted.y = t.clientY; aim(); } else if (Math.hypot(dx, dy) > 12 && !swipe.p.start) lift(swipe.p, el, t);
    return;
  }
  if (Math.hypot(dx, dy) > 9) endHold();
  if (swipe.to === null) { if (Math.abs(dy) > 9 && Math.abs(dy) >= Math.abs(dx)) { swipe = null; return; } if (Math.abs(dx) < 10 || held1) return; swipe.x = t.clientX; swipe.to = swipe.from; }
  if (e.cancelable) e.preventDefault();
  const x = swipe.to = Math.max(-ACTS_WIDE, Math.min(ACTS_WIDE, swipe.from + t.clientX - swipe.x)), side = Math.sign(x);
  if (side && side !== swipe.side) { swipe.side = side; swipe.row.querySelector('.acts')?.remove(); swipe.row.insertAdjacentHTML('afterbegin', acts(side)); }
  swipe.last.push([t.clientX, e.timeStamp]); if (swipe.last.length > 5) swipe.last.shift();
  slide(swipe.row, x);
}, { passive: false });
for (const type of ['touchend', 'touchcancel']) el.addEventListener(type, e => {
  endHold(); const s = swipe; swipe = null;
  if (lifted) { if (e.cancelable) e.preventDefault(); return putDown(type === 'touchend'); }
  if (held1) { if (e.cancelable) e.preventDefault(); return; }
  if (!s || s.to === null) return;
  if (e.cancelable) e.preventDefault(); // no tap
  const [a, b] = [s.last[0], s.last.at(-1)], v = b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : 0, side = Math.sign(s.to), open = side && (Math.abs(v) > 0.3 ? Math.sign(v) === side : Math.abs(s.to) > ACTS_WIDE * 0.5);
  swiped = open ? { p: s.p, side, el } : null; s.row.classList.toggle('open', !!open); slide(s.row, open ? side * ACTS_WIDE : 0, true);
});
el.addEventListener('click', e => { // the whole line can be tapped
  const head = e.target.closest('.grp'); if (head) return swiped ? shutSwipe() : e.target.closest('.fold') ? foldGroup(head.dataset.g) : undefined;
  const row = e.target.closest('.prow'), p = row && el.items[row.dataset.i], act = e.target.closest('[data-do]'); if (!p) return;
  if (act) { swiped = null; show(); return actsOf(p)[act.dataset.do][2](p); }
  if (swiped) return shutSwipe();
  open(p);
});
el.addEventListener('change', e => { if (e.target.matches('[data-see]')) seeGroup(e.target.closest('.grp').dataset.g, e.target.checked); });
el.addEventListener('contextmenu', e => { e.preventDefault(); const p = el.items[e.target.closest('.prow')?.dataset.i] || headOf(el, e.target); if (e.pointerType === 'mouse' && p && p !== typed) openMenu(p, e.clientX, e.clientY); });
}
swipeList($('plist'), p => goTo(p === typed ? typed : asPlace(p))); swipeList($('blist'), b => openBlock(b));

// holding a point or a block on the map
const pointNear = at => { const p = points.filter(p => !page.hides(p) || p === chosen?.p).map(p => ({ p, d: pixels(p.at, at) })).sort((a, b) => a.d - b.d)[0]; return p?.d < 24 ? p.p : null; };
const thingAt = at => at && !shaping && (pointNear(at) || [zone, inSight(), ...blocks.filter(b => !page.hides(b))].find(b => b && contains(b, at)) || { here: true, at }), under = e => page.solid ? page.solid.aim(e)?.at : world(e);
let holdAt = null;
canvas.addEventListener('pointerdown', e => { shutMenu(); held1 = false; if (moving || shaping || e.button || !e.isPrimary) return endHold(); holdAt = [e.clientX, e.clientY]; const at = under(e); startHold(() => thingAt(at), e.clientX, e.clientY, at); });
canvas.addEventListener('pointermove', e => { if (holdAt && Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > 9) endHold(); });
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, endHold);
canvas.addEventListener('contextmenu', e => { e.preventDefault(); const p = e.pointerType === 'mouse' && !moving && !shaping && thingAt(under(e)); if (p) openMenu(p, e.clientX, e.clientY, false, under(e)); });

$('menu').addEventListener('click', e => { const b = e.target.closest('[data-do],[data-to]'), p = menuFor; if (!b || !p) return; const at = menuAt; shutMenu(); if (b.dataset.to !== undefined) return regroup([p], b.dataset.to); actsOf(p)[b.dataset.do][2](p, at); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('#menu')) shutMenu(); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape') shutMenu(); });
$('rec').addEventListener('click', record);
$('ffrom').addEventListener('click', e => { const b = e.target.closest('[data-from]'); if (b && draft) { draft.from = b.dataset.from; draft.go = false; showForm(); } });
$('fsave').addEventListener('click', saveForm); $('fcancel').addEventListener('click', shutForm); $('form').addEventListener('close', () => { draft = null; });
$('fname').addEventListener('focus', () => $('fname').select());
for (const id of ['fname', 'fnote']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') $(id).blur(); });
$('moveset').addEventListener('click', () => endMove(true)); $('movestop').addEventListener('click', () => endMove(false));

navigator.serviceWorker?.addEventListener('message', e => { if (e.data === 'newer' && !newer) { newer = true; if (ready) tellNewer(); } });
let ready = false;                 // everything that was kept here is open
function tellNewer() { showData(); if (!shaping && !moving && !$('status').textContent) say([], '', `A new version is ready.${renew}`); } // it waits under Here as well
let looked = Date.now();           // an app that is only brought back to the front is not opened anew, so it asks by itself
document.addEventListener('visibilitychange', () => { if (document.hidden || !navigator.onLine || Date.now() - looked < 6e5) return; looked = Date.now(); navigator.serviceWorker?.controller?.postMessage('look'); });
async function keepOffline() { // the first time it is opened from the home screen, the app is stored; after that it needs no network
  const note = text => { $('offline').textContent = text; $('offline').hidden = !text; };
  if (!location.protocol.startsWith('http') || !navigator.serviceWorker) return;
  if (apple && !navigator.standalone) return note('To use it without a network: tap Share, then Add to Home Screen, and open it once from there.'); // Safari and the home screen keep separate data
  try { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; navigator.storage?.persist?.(); stored = true; if (navigator.serviceWorker.controller) try { const t = new Date(await (await fetch('version')).text()); if (+t) version = when(t); } catch { /* the first time */ } showData(); if (!navigator.standalone && !matchMedia('(display-mode: standalone)').matches && !packed) note('For an icon, choose Add to Home screen in the browser menu.'); } catch { note('Not stored yet. Open it once more where there is a network.'); }
}

(async () => {
  if (!window.DecompressionStream) return say(['This phone is too old for the app. Update its system and browser']);
  const [[was, areas, buf, extra, land]] = await Promise.all([Promise.all(['edits', 'zones', 'pack', 'extra', 'land'].map(k => store.get(`field:${k}`))), loadEgm(EGM96)]); // the geoid comes before anything else: without it, EH and OH would look the same
  try {
    edits = was || {}; zones = areas || {};
    if (buf) { usePack(await openPack(buf, land)); if (G && G.z !== land?.z) keepLand(buf); }
    if (extra) { const from = crsFrom(extra.crs), go = p => sameCrs(from, proj) ? p : proj.fromLonLat(...from.toLonLat(...p)); if (!buf) proj = from; if (!anchor && extra.blocks[0]) anchor = proj.toLonLat(...extra.blocks[0][1][0][0][0]); blocks.push(...extra.blocks.map(([name, polys, file, more]) => ({ ...makeBlock(name, polys, from), ...more, file }))); points.push(...extra.points.map(p => ({ ...p, at: go(p.at) }))); }
  } catch (e) { problems.push(`The saved files could not be opened: ${e.message}`); }
  try { const marks = await store.get('field:marks') || []; if (marks.length) adopt(...marks[0].lonlat); points.push(...marks.map(({ lonlat, ...p }) => ({ ...p, at: proj.fromLonLat(...lonlat) }))); } catch (e) { problems.push(`The marks could not be opened: ${e.message}`); }
  showConvert(); say(problems); show(); fit(); somewhere(); draw();
  ready = true; if (newer) tellNewer(); keepOffline();
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') startGps(); } catch { /* older Safari cannot say; the button still works */ }
})();
