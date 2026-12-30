'use strict';
// Blocks on the phone: their list and page, changing an outline, the mission file, and the 3D view. The sums are the planner's own (core.js, mission.js).

let opts = null;                   // settings that came with the package: drone, overlaps, safe distance...
let zone = null;                   // the block whose page is open
let zones = {};                    // what was changed here on the blocks of the package, by .id: {name, note, gone, shape}
let rows = [], checks = [], shown = null; // for the 3D view: every block with its flight, and no mission files
const STANDARD = { drone: 'm3e', side: '80', front: '80', gsd: '5', air: '', heights: 'asl' };
function readOpts(o) { const f = { ...STANDARD, ...o }; return { ...f, side: +f.side, front: +f.front, gsd: +f.gsd, clear, air: +f.air || DRONES[f.drone].air }; }
const canPlan = () => !!opts && !!G;

// ---------- flights ----------

const flights = new WeakMap();
function known(b) { const f = flights.get(b); return f?.G === G ? f : null; }
function flightOf(b) { // lines, time and battery of a block; throws when it cannot be flown at all
  let f = known(b);
  if (!f) { f = { G }; try { f.r = addMission(plan(b, opts), opts); } catch (e) { f.why = e.message; } flights.set(b, f); }
  if (f.why) throw new Error(f.why);
  return f.r;
}
const PLANNED = ['h', 'target', 'above', 'gsd', 'drone', 'side', 'heights', 'ok', 'kept', 'told', 'height', 'front', 'speed', 'dir']; // what the Flight tab needs, the same as in a package
function settle(b) { // works out the height of a block that has none yet
  const r = flightOf(b);
  if (b.height === undefined) b.kept = r.h + r.n;
  return Object.assign(b, { h: r.h, target: r.target, above: r.above, gsd: r.gsd, drone: opts.drone, side: r.side, heights: opts.heights, ok: !r.unseen.length && !r.route.outside && !r.near && (r.checking || r.ok) });
}
const faults = r => [...whyNot(r).filter(t => t !== 'it has no takeoff point'), ...(r.trip.flights > 1 && Number.isFinite(r.trip.flights) ? [`it needs ${r.trip.flights} batteries`] : [])];
const powerOf = r => `${r.trip.open ? '≥ ' : ''}${Number.isFinite(r.trip.share) ? Math.max(1, Math.round(r.trip.share * 100)) : '–'}`;

// ---------- keeping them ----------

const lonLats = polys => polys.map(rings => rings.map(r => r.map(p => proj.toLonLat(...p).map(v => +v.toFixed(9)))));
const outlineKey = polys => polys.flat(2).map(p => p.map(v => v.toFixed(1)).join()).join(' ');
const keepZones = () => store.set('field:zones', zones).catch(full);
function keepZone(b, change) { if (b.file) return keep(); zones[b.id] = { ...zones[b.id], ...change }; keepZones(); }
const shapeOf = b => ({ was: b.was, polys: lonLats(b.polys), got: Object.fromEntries(PLANNED.map(k => [k, b[k]])) });
function packBlocks(list) { // the blocks of a package, with what was changed here. An outline or a setting that is new in the package wins
  const times = {};
  return list.map(b => {
    const n = { ...makeBlock(b.name, b.polys, proj), ...b, ...b.set, height: b.own }, k = times[b.name] = (times[b.name] || 0) + 1; n.polys = b.polys;
    if (n.height === undefined && b.h !== undefined) n.kept ??= b.h + (geoidAt(...middle(n)) ?? 0);
    n.id = k > 1 ? `${b.name}#${k}` : b.name; n.was = `${outlineKey(b.polys)} ${JSON.stringify([b.h, b.own, b.side, b.set])}`;
    const s = zones[n.id]?.shape; return s && (s.was === n.was || s.was === outlineKey(b.polys)) ? { ...n, ...makeBlock(n.name, s.polys, DEG), ...s.got } : n;
  });
}
function nameBlocks() { // after the takeoff points have got their names, which they keep in `edits`
  for (const b of blocks) { const z = !b.file && zones[b.id]; if (z?.name) b.name = z.name; if (z?.note) b.note = z.note; }
  blocks = blocks.filter(b => b.file || !zones[b.id]?.gone); nameStarts();
}
function nameStarts() { const all = takeoffs(); for (const p of points) if (p.start && !edits[p.id]?.name) { const s = all.find(s => s.at[0] === p.at[0] && s.at[1] === p.at[1]); if (s) p.name = takeoffName(s); } }
function swapBlock(old, b) { blocks = blocks.map(x => x === old ? b : x); if (picked === old) picked = b; if (zone === old) zone = b; if (rows.length && scene.on) refreshRows(); }

// ---------- list and page ----------

function showBlocks() {
  $('newblock').hidden = !canPlan(); $('noblock').hidden = !!blocks.length;
  lines($('blist'), blocks, b => { const inside = me && contains(b, me.at), d = me && !inside && toEdge(b, me.at); return [b.name, b.note, inside ? 'You are in it' : d ? distText(d.dist) : areaText(b.ha), d ? d.text : '', b === zone || b === picked]; });
}
function openBlock(b, look = true) {
  choose(null); zone = b; setCard(true); show(); draw();
  if (look) { if (upright.matches && sheet.now > 0.58) { snap(0.58); setTimeout(() => fit([b]), 280); } else fit([b]); }
  if (canPlan() && !known(b)) setTimeout(() => { try { flightOf(b); } catch { /* the page says why */ } if (zone === b) { show(); draw(); } }, 60); // the page first, its lines a moment later
}
function zonePage() {
  const b = zone, f = known(b), r = f?.r, n = geoidAt(...middle(b)) ?? 0, inside = me && contains(b, me.at), d = me && !inside && toEdge(b, me.at), coarse = r && r.h > r.hi + 0.05, bad = f?.why ? [f.why] : r ? faults(r) : b.ok === false ? ['the planner found problems'] : [];
  return `<h2>${esc(b.name)}</h2>${b.note ? `<p>${esc(b.note)}</p>` : ''}
    ${inside ? '<p><strong>You are in this block.</strong></p>' : d ? `<div id="way"><div class="big">${distText(d.dist)}</div><div><strong>${d.text}</strong> ${d.deg.toFixed(0)}°</div></div>` : ''}
    ${bad.length ? `<p class="bad">Not ready: ${esc(bad.join(', and '))}.</p>` : ''}
    ${coarse ? `<p class="mut">Photos of the lowest ground: ${r.gsdLow.toFixed(1)} cm, coarser than the ${opts.gsd} cm wanted.</p>` : ''}
    <div class="tiles">${b.h === undefined ? '' : figure((b.h + n).toFixed(1), 'm', 'Flight height, EH') + figure(b.h.toFixed(1), 'm', 'Flight height, OH')}${figure(areaText(b.ha).split(' ')[0], areaText(b.ha).split(' ')[1], 'Area')}${b.gsd ? figure(b.gsd.toFixed(1), 'cm', 'Ortho GSD') : ''}${r ? figure(powerOf(r), '%', `Battery, ${r.trip.open ? 'without the way there' : `${r.trip.minutes.toFixed(0)} min`}`) + figure(r.route.photos, '', 'Photos') : ''}</div>
    ${tuning ? '' : `<div class="row">${b.h === undefined ? '' : btn('Fly this block', 'data-zone="fly" class="main"')}${canPlan() ? btn('Edit outline', 'data-zone="shape"') + (scene.on ? '' : btn('3D view', 'data-zone="solid"')) : ''}</div>`}`;
}
const ZACTS = { edit: ['edit', 'Edit name, note', b => openForm({ p: b })], shape: ['shape', 'Edit outline', b => startShape(b)], share: ['share', 'Share as KML', b => shareZone(b)], delete: ['trash', 'Delete', b => remove(b)] };
function flyBlock(b) { picked = b; zone = null; openTab('fly'); show(); fit([b]); }

// ---------- height, overlap, speed ----------

const DIALS = { height: ['Flight height', 'EH, m', 1, r => (r.h + r.n).toFixed(1), () => [-400, 9000]], side: ['Side overlap', '%', 5, r => r.side, () => [1, 95]], front: ['Front overlap', '%', 5, r => r.front, () => [1, 95]], speed: ['Speed', 'm/s', 0.5, r => r.speed, () => [1, DRONES[opts.drone].most]], dir: ['Line direction', '°', 5, r => Math.round(r.route.dir), () => [0, 179]] };
let tuning = null;                 // {old: the block as it was, b: as it is shown now, want: what was changed}
$('dials').innerHTML = Object.entries(DIALS).map(([k, [name, unit]]) => `<div class="turn"><label for="dial-${k}">${name} <small>${unit}</small></label>${btn(icon('minus'), `data-turn="${k}" data-by="-1" aria-label="Less: ${name}"`)}<input id="dial-${k}" data-dialkey="${k}" type="number" inputmode="decimal" step="any">${btn(icon('plus'), `data-turn="${k}" data-by="1" aria-label="More: ${name}"`)}</div>`).join('');
function showTune() {
  const f = zone && known(zone); $('tune').hidden = !zone || !canPlan() || !f; if ($('tune').hidden) return;
  for (const [k, d] of Object.entries(DIALS)) { const box = $(`dial-${k}`), v = tuning && tuning.want[k] !== undefined ? tuning.want[k] : f.r ? d[3](f.r) : zone[k] ?? ''; if (box !== document.activeElement) box.value = v; }
  $('tunestop').hidden = $('tunesave').hidden = !tuning; $('tunesave').disabled = !!f.why; $('tunestate').hidden = !f.why; $('tunestate').textContent = f.why || '';
}
function tune(want) { // shown at once, on the map and in 3D; kept with Save
  tuning ||= { old: zone, b: zone, want: {} }; Object.assign(tuning.want, want);
  clearTimeout(tuning.timer); tuning.timer = setTimeout(tuneNow, 130); showTune();
}
function tuneNow() {
  clearTimeout(tuning.timer); tuning.timer = 0;
  const b = { ...tuning.old, ...tuning.want }, last = tuning.b;
  try { settle(b); } catch { /* the page says why */ }
  tuning.b = b; swapBlock(last, b); show(); draw();
}
function endTune(save) {
  if (tuning.timer) tuneNow();
  const { old, b } = tuning; if (save && known(b)?.why) return;
  tuning = null;
  if (save) {
    const shape = zones[b.id]?.shape; keepZone(b, { shape: shapeOf(b) });
    undo = () => { swapBlock(b, old); keepZone(old, { shape }); }; undoable(`${b.name} saved.`);
  } else swapBlock(b, old);
  show(); draw();
}
$('dials').addEventListener('click', e => {
  const t = e.target.closest('[data-turn]'); if (!t) return;
  const k = t.dataset.turn, d = DIALS[k], [lo, hi] = d[4](), v = Number($(`dial-${k}`).value) + t.dataset.by * d[2];
  document.activeElement?.blur(); tune({ [k]: k === 'dir' ? (v + 180) % 180 : +Math.max(lo, Math.min(hi, v)).toFixed(1) });
});
$('dials').addEventListener('change', e => { const k = e.target.dataset.dialkey, v = Number(e.target.value); if (!k) return; const [lo, hi] = DIALS[k][4](); if (e.target.value.trim() === '' || !(v >= lo && v <= hi)) return showTune(); tune({ [k]: v }); });
$('dials').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('tuneauto').addEventListener('click', () => tune({ height: undefined, kept: undefined, told: undefined, side: opts.side, front: undefined, speed: undefined, dir: undefined }));
$('tunesave').addEventListener('click', () => endTune(true)); $('tunestop').addEventListener('click', () => endTune(false));

// ---------- changing an outline ----------

let shaping = null;                // {old: the block as it was, b: as it is now, r: its flight, why: what is wrong, sel: the corner that was touched last, hand: the corner under the finger}
const freeBlock = () => { let i = 1; while (blocks.some(b => b.name === `Block ${i}`)) i++; return `Block ${i}`; };
const reshaped = (b, polys) => Object.assign({ ...b }, makeBlock(b.name, polys, proj), { t: undefined, kept: undefined, told: undefined, h: undefined }); // the height follows the new outline, unless it was set by hand
function startShape(old) { // without a block: a new one, a square in the middle of the map
  if (!canPlan()) return news('This needs a field package with terrain.');
  flat(); if (moving) endMove(false);
  let b = old;
  if (!old) { const s = Math.max(60, Math.min(canvas.width, canvas.height) / view.s * 0.28), [x, y] = [view.x, view.y]; try { b = { ...makeBlock(freeBlock(), [[[[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]]]], proj), file: 'drawn here' }; } catch (e) { return say([e.message]); } }
  choose(null); if (headUp) setHeadUp(false); if (view.r) turnTo(0);
  shaping = { old, b, r: null, why: '', sel: null, hand: null, sheet: sheet.now };
  if (!old) blocks = [...blocks, b];
  document.body.classList.add('moving'); $('shapebar').hidden = false; $('shapename').textContent = old ? old.name : `New block: ${b.name}`;
  if (upright.matches) snap(0);
  judge(); show(); setTimeout(() => { if (shaping) fitBox(grow(b.box, 20)); }, 260);
}
function judge() { // how the block would fly as it is drawn now
  const s = shaping, b = s.b; s.r = null; clearTimeout(s.timer); $('shapestate').className = 'mut'; if (!s.why) $('shapestate').textContent = 'Working it out…';
  s.timer = setTimeout(() => {
    if (shaping !== s) return;
    if (!s.why) try { if (b.polys.flat().some(crosses)) throw new Error('The outline crosses itself'); s.r = flightOf(b); } catch (e) { s.why = e.message; }
    const bad = s.why ? [s.why] : faults(s.r); $('shapestate').className = bad.length ? 'bad' : ''; $('shapesave').disabled = !!s.why;
    $('shapestate').textContent = bad.length ? `${bad.join(', and ')}.`.replace(/^./, c => c.toUpperCase()) : `${areaText(b.ha)}, EH ${(s.r.h + s.r.n).toFixed(0)} m, battery ${powerOf(s.r)}%`;
    draw();
  }, 40);
  $('shapedrop').hidden = s.sel === null || s.b.polys.flat()[s.sel.r].length <= 4;
}
const corners = b => b.polys.flat().flatMap((ring, r) => ring.slice(1).flatMap((q, i) => [{ r, i, at: ring[i] }, { r, i: i + 1, add: true, at: [(ring[i][0] + q[0]) / 2, (ring[i][1] + q[1]) / 2] }]));
page.grab = at => { // a corner under the finger, or the small dot on an edge, which becomes a corner
  if (!shaping) return false;
  const h = corners(shaping.b).map(h => ({ ...h, d: pixels(h.at, at) + (h.add ? 8 : 0) })).filter(h => h.d < 30).sort((a, b) => a.d - b.d)[0];
  if (!h) return false;
  const polys = structuredClone(shaping.b.polys), ring = polys.flat()[h.r]; if (h.add) ring.splice(h.i, 0, [...h.at]);
  shaping.hand = { ring, i: h.i, r: h.r, add: h.add, polys, before: shaping.b, off: [h.at[0] - at[0], h.at[1] - at[1]] }; // it keeps its distance from the finger, so it does not hide under it
  return true;
};
page.drag = at => {
  const h = shaping?.hand; if (!h) return;
  const p = [at[0] + h.off[0], at[1] + h.off[1]]; h.ring[h.i] = p; if (!h.i) h.ring[h.ring.length - 1] = p; // the first and last corner are the same one
  const live = { ...h.before, polys: h.polys }; blocks = blocks.map(b => b === shaping.b ? live : b); if (picked === shaping.b) picked = live; shaping.b = live; shaping.r = null; draw();
};
page.drop = changed => {
  const h = shaping?.hand; if (!h) return;
  shaping.hand = null; shaping.sel = h.add && !changed ? null : { r: h.r, i: h.i };
  if (changed) outlineNow(h.polys); else { if (shaping.b !== h.before) { swapBlock(shaping.b, h.before); shaping.b = h.before; } judge(); }
  draw();
};
function outlineNow(polys) {
  let b; shaping.why = '';
  try { b = reshaped(shaping.b, polys); } catch (e) { b = { ...shaping.b, polys }; shaping.why = e.message; }
  swapBlock(shaping.b, b); shaping.b = b; judge();
}
function dropCorner() {
  const { sel, b } = shaping, polys = structuredClone(b.polys), ring = polys.flat()[sel.r];
  ring.splice(sel.i, 1); if (!sel.i) ring[ring.length - 1] = ring[0];
  shaping.sel = null; outlineNow(polys); draw();
}
function endShape(save) {
  const { old, b, r, why, sheet: was, timer } = shaping; if (save && (why || !r)) return;
  clearTimeout(timer); shaping = null; document.body.classList.remove('moving'); $('shapebar').hidden = true;
  let now = old;
  if (!save || b === old) { if (old) { if (b !== old) swapBlock(b, old); } else blocks = blocks.filter(x => x !== b); }
  else {
    now = settle(b); const shape = zones[b.id]?.shape; keepZone(now, { shape: shapeOf(now) });
    undo = () => { if (old) swapBlock(now, old); else { blocks = blocks.filter(x => x !== now); if (zone === now) choose(null); } keepZone(now, { shape }); };
    undoable(`${now.name} saved. Flight height ${(now.h + r.n).toFixed(1)} m EH.`);
  }
  if (upright.matches) snap(was);
  if (now) { zone = now; setCard(true); }
  show(); draw(); if (now && !known(now)) openBlock(now, false);
}
function paintZone(u) { // the flight lines, red ground that is too close, and the corners while an outline is changed
  const r = shaping ? shaping.r : zone && known(zone)?.r;
  if (r?.near) { ctx.imageSmoothingEnabled = false; turned2d(() => ctx.drawImage(r.red ||= redLayer(r), sx(r.t.X), sy(r.t.Y), r.t.w * G.cell * view.s, r.t.h * G.cell * view.s)); }
  if (r) {
    const line = (pts, wide, col) => { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...scr(p)) : ctx.moveTo(...scr(p))); ctx.lineJoin = 'round'; ctx.lineWidth = wide * u; ctx.strokeStyle = col; ctx.stroke(); };
    line(r.route.pts, 3.2, 'rgba(255,255,255,.8)'); line(r.route.pts, 1.4, '#0b4f94'); for (const s of r.route.pieces) line(s, 5, '#e0252b');
  }
  if (shaping) { const s = shaping.sel; for (const h of corners(shaping.b)) if (h.add) spot(h.at, 5, '#0b4f94', '#fff', 2); else if (s && s.r === h.r && s.i === h.i) spot(h.at, 11, '#ffe14d', '#0b4f94', 3.5); else spot(h.at, 9, '#fff', '#0b4f94', 3.5); }
}

// ---------- files for the controller ----------

let flightNow = null;              // what the Flight tab shows: {b, at, P: height of the takeoff point (EH), c: the numbers, from}
async function deliver(file, hint) { // the share menu where it takes such a file (iPhone), or else the downloads
  const what = { files: [file] };
  if (navigator.share && navigator.canShare?.(what)) try { await navigator.share(what); return hint && news(hint); } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  news(`${file.name} is in your downloads.${hint ? ` ${hint}` : ''}`);
}
const kmlOf = b => new File([toKml(b.name, [{ ...b, h: b.h ?? 0 }])], `${routeName(b.name)}.kml`, { type: 'application/vnd.google-earth.kml+xml' });
const shareZone = b => deliver(kmlOf(b), '');
async function missionNow() { // the mission file with exactly the numbers that are on the screen
  if (!flightNow) return;
  const { b, at, P, c, from } = flightNow, card = 'Copy it to the microSD card of the controller, then in Pilot 2: Flight Route, Import Route.';
  if (b.drone === 'p4') return deliver(kmlOf(b), 'Put it on the SD card of the controller, in the folder DJI/KML.');
  if (opts.heights === 'alt' && from === 'gps') return say(['In ALT mode the flight is measured from the takeoff point, so an error of the phone would lift or lower all of it. Choose DEM']);
  tell('Making the mission file…'); await new Promise(f => setTimeout(f, 30));
  try {
    const r = addMission(plan({ ...b, takeoff: [...at] }, opts), opts), n = geoidAt(...at) ?? 0;
    if (Math.abs(r.h - b.h) > 0.05) throw new Error(`this phone gets another flight height than the planner, ${(r.h - b.h).toFixed(1)} m apart. Make a new package`);
    if (r.home.error) throw new Error(r.home.error);
    Object.assign(r.home, { z: P - n, n, alt: c.alt, offset: c.offset, need: c.need, climb: c.climb }); r.trip = tripOf(r, opts);
    const no = whyNot(r); if (no.length) throw new Error(no.join(', and '));
    const file = new File([await toKmz(r, opts)], `${routeName(b.name)}.kmz`, { type: 'application/vnd.google-earth.kmz' });
    hush(); await deliver(file, card);
  } catch (e) { say([`Not written. ${b.name}: ${e.message}`]); }
}

// ---------- 3D ----------

page.target = () => chosen?.p;     // the point that stands out
page.lead = () => shaping?.b || zone || picked; // the block that stands out
page.spots = () => [...(chosen && !chosen.p ? [{ at: chosen.at, name: chosen.name, look: [7, '#fff', '#111'] }] : []), ...(me ? [{ at: me.at, name: '', look: [8, '#1a73e8', '#fff', 3] }] : [])];
function refreshRows() { rows = blocks.filter(b => b.h !== undefined).flatMap(b => { try { return [flightOf(b)]; } catch { return []; } }); }
let solidFrom = null;              // how high the panel was before the 3D view
function flat() { if (!scene.on) return; scene.close(); if (solidFrom && upright.matches && !sheet.now) snap(solidFrom); solidFrom = null; showPhoto = true; $('solid').textContent = '3D'; $('solid').setAttribute('aria-label', '3D view'); document.body.classList.remove('solid'); show(); draw(); }
let opening = false;
async function toSolid(box) {
  if (!canPlan() || opening) return;
  opening = true; page.moved(); if (view.r) view.r = 0;
  for (const b of blocks) if (b.h !== undefined && !known(b)) { tell(`Working on ${b.name}…`); await new Promise(f => setTimeout(f, 20)); try { flightOf(b); } catch { /* left out */ } }
  tell('Opening the 3D view…'); await new Promise(f => setTimeout(f, 20)); refreshRows(); hush(); opening = false;
  if (!scene.open(box)) return say([scene.why]);
  if (upright.matches) { solidFrom = sheet.now; snap(0); } // room for the picture
  $('solid').textContent = '2D'; $('solid').setAttribute('aria-label', 'Flat map'); document.body.classList.add('solid'); show(); draw();
}
function solidHere() { // the same part as on the flat map
  if (scene.on) return flat();
  const w = canvas.width / view.s * 0.3, h = canvas.height / view.s * 0.3, x = Math.min(G.x0 + G.w * G.cell, Math.max(G.x0, view.x)), y = Math.min(G.y1, Math.max(G.y1 - G.h * G.cell, view.y));
  toSolid([x - w, y - h, x + w, y + h]);
}
$('solid').addEventListener('click', solidHere);
$('newblock').addEventListener('click', () => startShape(null));
$('shapesave').addEventListener('click', () => endShape(true)); $('shapestop').addEventListener('click', () => endShape(false)); $('shapedrop').addEventListener('click', dropCorner);
$('kmz').addEventListener('click', missionNow);
