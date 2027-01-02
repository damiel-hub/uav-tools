'use strict';
// Blocks on the phone: their list and page, changing an outline, the mission file, and the 3D view. The sums are the planner's own (core.js, mission.js).

let opts = null;                   // settings that came with the package: drone, overlaps, safe distance...
let zone = null;                   // the block whose page is open
let zones = {};                    // what was changed here on the blocks of the package, by .id: {name, note, gone, shape, group: {to, was: in the package}}
let rows = [], checks = [], shown = null; // for the 3D view: every block, with its flight as far as that is known, and no mission files
const STANDARD = { drone: 'm3e', side: '80', front: '80', gsd: '5', air: '', heights: 'asl' };
function readOpts(o) { const f = { ...STANDARD, ...o }; return { ...f, side: +f.side, front: +f.front, gsd: +f.gsd, clear, air: +f.air || DRONES[f.drone].air }; }
const optsOf = b => optionsOf(opts, b), clearOf = b => b.clear ?? (opts ? optsOf(b).clear : clear);
const canPlan = () => !!opts && !!G;

// ---------- flights ----------

const flights = new WeakMap();
function known(b) { const f = flights.get(b); return f?.G === G ? f : null; }
function flightOf(b) { // lines, time and battery of a block; throws when it cannot be flown at all
  let f = known(b);
  if (!f) { f = { G }; try { f.r = addMission(plan(b, optsOf(b)), optsOf(b)); } catch (e) { f.why = e.message; } flights.set(b, f); }
  if (f.why) throw new Error(f.why);
  return f.r;
}
const PLANNED = ['h', 'target', 'above', 'gsd', 'drone', 'side', 'heights', 'ok', 'kept', 'told', 'height', 'front', 'speed', 'dir', 'clear', 'rev']; // what the Flight tab needs, the same as in a package
function settle(b) { // works out the height of a block that has none yet
  const r = flightOf(b);
  if (b.height === undefined) b.kept = r.h + r.n;
  return Object.assign(b, { h: r.h, target: r.target, above: r.above, gsd: r.gsd, drone: r.drone, side: r.side, heights: optsOf(b).heights, ok: !r.unseen.length && !r.route.outside && !r.near && (r.checking || r.ok) });
}
const faults = r => whyNot(r).filter(t => t !== NO_START); // the place is chosen under Flight
const batteries = t => t.flights > 1 && Number.isFinite(t.flights) ? `${t.flights} batteries` : ''; // it can be flown, but somebody has to come back for a new one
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
    n.id = k > 1 ? `${b.name}#${k}` : b.name; n.given = n.group || ''; const mark = set => `${outlineKey(b.polys)} ${JSON.stringify([b.h, b.own, b.side, set])}`; n.was = mark({ ...b.set, group: undefined }); // another group is no other plan
    const s = zones[n.id]?.shape; return s && [n.was, mark(b.set), outlineKey(b.polys)].includes(s.was) ? { ...n, ...makeBlock(n.name, s.polys, DEG), ...s.got } : n;
  });
}
function nameBlocks() { // after the takeoff points have got their names, which they keep in `edits`
  for (const b of blocks) { const z = !b.file && zones[b.id]; if (z?.name) b.name = z.name; if (z?.note) b.note = z.note; if (z?.group?.was === b.given && !b.file) b.group = z.group.to || undefined; }
  blocks = blocks.filter(b => b.file || !zones[b.id]?.gone); nameStarts();
}
function nameStarts() { const all = takeoffs(); for (const p of points) if (p.start && !edits[p.id]?.name) { const s = all.find(s => s.at[0] === p.at[0] && s.at[1] === p.at[1]); if (s) p.name = takeoffName(s); } }
function swapBlock(old, b) { blocks = blocks.map(x => x === old ? b : x); if (picked === old) picked = b; if (zone === old) zone = b; if (rows.length && scene.on) refreshRows(); }

// ---------- list and page ----------

function showBlocks() {
  $('newblock').hidden = !canPlan(); $('noblock').hidden = !!blocks.length;
  const groups = blockGroups(blocks); put($('bhead'), !blocks.length ? '' : allShut(groups) ? heads('Block') : heads('Block', me ? 'Distance' : 'Area', me ? 'Direction' : ''));
  lines($('blist'), blocks, b => { const inside = me && contains(b, me.at), d = me && !inside && toEdge(b, me.at); return [b.name, b.note, inside ? 'You are in it' : d ? distText(d.dist) : areaText(b.ha), d ? d.text : '', b === zone || b === picked]; }, groups);
}
function openBlock(b, look = true) {
  choose(null); zone = b; setCard(true); show(); draw();
  if (look) { if (upright.matches && sheet.now > 0.58) { snap(0.58); setTimeout(() => fit([b]), 280); } else fit([b]); }
  if (canPlan() && !known(b)) setTimeout(() => { try { flightOf(b); } catch { /* the page says why */ } if (scene.on) refreshRows(); if (zone === b) { show(); draw(); } }, 60); // the page first, its lines a moment later
}
function blockFacts(b, r, n) { // what is known about a block, as a list like that of a point
  const high = b.h === undefined ? '' : [['EH', b.h + n], ['OH', b.h]].map(([k, v]) => `<dt>Flight height ${k}</dt><dd class="copy">${v.toFixed(1)} m${btn(icon('copy'), `data-copy="${v.toFixed(1)}" title="Copy" aria-label="Copy flight height ${k}"`)}</dd>`).join(''), row = ([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`;
  const craft = DRONES[b.drone || opts?.drone]?.name;
  return `<dl class="facts">${high}${[...(craft ? [['Drone', craft]] : []), ...(b.group ? [['Group', b.group]] : []), ['Area', areaText(b.ha)], ...(b.gsd ? [['Ortho GSD', `${b.gsd.toFixed(2)} cm`]] : []), ...(r ? [['Safe distance', `${optsOf(b).clear} m`], ['Side, front overlap', `${r.side}%, ${r.front}%`], ['Speed', `${r.speed} m/s`], ['Line direction', `${Math.round(r.route.dir)}°`], ['Photos', String(r.route.photos)], ['In the air', `${r.trip.open ? '≥ ' : ''}${r.trip.minutes.toFixed(1)} min`], ['Battery', `${powerOf(r)}%`]] : [])].map(row).join('')}</dl>${r?.trip.open ? '<p class="mut">Time and battery without the way there and back. Flight counts them from your takeoff point.</p>' : ''}`;
}
function zonePage() {
  const b = zone, f = known(b), r = f?.r, n = geoidAt(...middle(b)) ?? 0, inside = me && contains(b, me.at), d = me && !inside && toEdge(b, me.at), coarse = r && r.h > r.hi + 0.05, bad = f?.why ? [f.why] : r ? faults(r) : b.ok === false ? ['the planner found problems'] : [];
  if (shaping) return `<h2>Result</h2>${coarse ? `<p class="mut">Photos of the lowest ground: ${r.gsdLow.toFixed(1)} cm, coarser than the ${opts.gsd} cm wanted.</p>` : ''}<dl class="facts">${[...(b.h === undefined ? [] : [['Flight height OH', `${b.h.toFixed(1)} m`]]), ...(b.gsd ? [['Ortho GSD', `${b.gsd.toFixed(2)} cm`]] : []), ...(r ? [['Photos', r.route.photos], ['In the air', `${r.trip.open ? '≥ ' : ''}${r.trip.minutes.toFixed(1)} min`]] : [])].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`; // the rest stands in the boxes above, and on the map
  return `<h2>${esc(b.name)}</h2>${b.note ? `<p>${esc(b.note)}</p>` : ''}
    ${inside ? '<p><strong>You are in this block.</strong></p>' : d ? `<div id="way"><div class="big">${distText(d.dist)}</div><div><strong>${d.text}</strong> ${d.deg.toFixed(0)}°</div></div>` : ''}
    ${bad.length ? `<p class="bad">Not ready: ${esc(bad.join(', and '))}.</p>` : ''}
    ${r && batteries(r.trip) ? `<p class="warn care">Needs ${batteries(r.trip)}.</p>` : ''}
    ${coarse ? `<p class="mut">Photos of the lowest ground: ${r.gsdLow.toFixed(1)} cm, coarser than the ${opts.gsd} cm wanted.</p>` : ''}
    ${blockFacts(b, r, n)}
    ${`<div class="row">${b.h === undefined ? '' : btn('Fly this block', 'data-zone="fly" class="main"')}${canPlan() && !scene.on ? btn('3D view', 'data-zone="solid"') : ''}</div>`}`;
}
const toGroup = ['folder', 'Move to group', p => openPlaces(p)];
const ZACTS = { point: ['pin', 'Add a point here', (b, at) => addHere(at)], edit: ['edit', 'Edit', b => editBlock(b)], group: toGroup, share: ['share', 'Share as KML', b => shareZone(b)], delete: ['trash', 'Delete', b => remove(b)] };
function flyBlock(b) { picked = b; zone = null; openTab('fly'); show(); fit([b]); }

// ---------- height, overlap, speed ----------

const DIALS = { clear: ['Safe distance', 'from ground and walls, m', 5, () => clearOf(zone), () => [0, 100]], height: ['Flight height', 'EH, m', 1, r => (r.h + r.n).toFixed(1), () => [-400, 9000]], side: ['Side overlap', '%', 5, r => r.side, () => [1, 95]], front: ['Front overlap', '%', 5, r => r.front, () => [1, 95]], speed: ['Speed', 'm/s', 0.5, r => r.speed, () => [1, DRONES[optsOf(zone).drone].most]], dir: ['Line direction', '°', 5, r => Math.round(r.route.dir), () => [0, 179]] };
let shaping = null;                // the block that is being changed: {old: as it was, or null for a new one, b: as it is now, r: its flight, craft: another drone was chosen just now, why: what is wrong, broken: the outline cannot be used, want: numbers that wait to be worked out, sel: the corner that was touched last, hand: the corner under the finger}
$('dials').innerHTML = Object.entries(DIALS).map(([k, [name, unit]]) => `<div class="turn"><label for="dial-${k}">${name} <small>${unit}</small></label>${btn(icon('minus'), `data-turn="${k}" data-by="-1" aria-label="Less: ${name}"`)}<input id="dial-${k}" data-dialkey="${k}" type="number" inputmode="decimal" step="any">${btn(icon('plus'), `data-turn="${k}" data-by="1" aria-label="More: ${name}"`)}</div>`).join('');
$('bdrone').innerHTML = Object.entries(DRONES).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('');
const freeBlock = () => { let i = 1; while (blocks.some(b => b.name === `Block ${i}`)) i++; return `Block ${i}`; };
function editBlock(old, at) { // name, outline and settings together. Without a block: a new one, a square in the middle of the map
  if (!canPlan()) return old ? openForm({ p: old }) : news('This needs a field package with terrain.');
  hush(); if (moving) endMove(false);
  let b = old;
  if (!old) { flat(); const s = Math.max(60, Math.min(150, Math.min(canvas.width, canvas.height) / view.s * 0.22)), [x, y] = at || [view.x, view.y]; try { b = { ...makeBlock(freeBlock(), [[[[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]]]], proj), file: 'drawn here' }; } catch (e) { return say([e.message]); } blocks = [...blocks, b]; }
  if (zone !== b) { choose(null); zone = b; setCard(true); }
  page.moved(); if (view.r) turnTo(0);
  shaping = { old, b, r: null, why: '', broken: '', want: {}, sel: null, hand: null, timer: 0 };
  $('bname').value = b.name; $('bnote').value = b.note || ''; document.body.classList.add('editing'); $('shapebar').hidden = false; $('scroll').scrollTop = 0;
  if (upright.matches && sheet.now !== 0.58) snap(0.58);
  judge(20); show(); if (!scene.on) setTimeout(() => { if (shaping) fitBox(grow(shaping.b.box, 20)); }, 280);
}
function editFlown() { // from the Flight tab, and back to it, with the same takeoff place
  if (!picked) return;
  const flight = { chosen, startAt, source, heightOf }; if (canPlan()) zone = null; editBlock(picked); if (shaping) shaping.flight = flight;
}
function showTune() {
  const s = shaping; $('tune').hidden = !s; if (!s) return;
  if (document.activeElement !== $('bdrone')) $('bdrone').value = s.want.drone || optsOf(s.b).drone;
  for (const [k, d] of Object.entries(DIALS)) { const box = $(`dial-${k}`), v = s.want[k] !== undefined ? s.want[k] : s.r ? d[3](s.r) : known(s.b)?.r ? d[3](known(s.b).r) : s.b[k] ?? box.value; if (box !== document.activeElement) box.value = v; }
}
const cleanName = t => t.replace(/[,;\s"]+/g, ' ').trim();
const renamed = () => cleanName($('bname').value) !== shaping.b.name || $('bnote').value.trim() !== (shaping.b.note || '');
function dropEdit() { // left without Save
  if (!shaping) return;
  const lost = !shaping.old || shaping.b !== shaping.old || renamed(); endEdit(false); if (lost) news('The changes were not saved.');
}
function tune(want) { // shown at once, on the map and in 3D; kept with Save
  Object.assign(shaping.want, want);
  if ('clear' in want) shaping.want.kept = shaping.want.told = undefined; // it decides what is suggested, so a height that was not set by hand follows it
  if (!shaping.timer) judge(130); // not put off while the finger still moves
  showTune();
}
function judge(wait) { clearTimeout(shaping.timer); shaping.timer = setTimeout(judgeNow, wait); }
function judgeNow() { // how the block would fly as it is now
  const s = shaping; if (!s) return;
  clearTimeout(s.timer); s.timer = 0; if (s.hand) return;
  if (Object.keys(s.want).length) { const b = { ...s.b, ...s.want }; s.want = {}; swapBlock(s.b, b); s.b = b; }
  s.r = null; s.why = s.broken;
  if (!s.why) try { if (s.b.polys.flat().some(crosses)) throw new Error('The outline crosses itself'); s.r = flightOf(s.b); if (s.craft && s.b.speed !== undefined && s.r.speed > s.r.fastest + 0.05) { const b = { ...s.b, speed: undefined }; swapBlock(s.b, b); s.b = b; s.r = flightOf(b); } if (s.b !== s.old) settle(s.b); } catch (e) { s.why = e.message; } // a speed that only the other drone could fly goes
  s.craft = false;
  if (scene.on) refreshRows();
  show(); draw();
}
function showShape() { // the line on the map: how it stands, and the corner that can be taken out
  const s = shaping; $('shapebar').hidden = !s; if (!s) return;
  const bad = s.why ? [s.why] : s.r ? faults(s.r) : []; const more = s.r ? batteries(s.r.trip) : ''; $('shapestate').className = bad.length ? 'bad' : more ? 'warn' : s.r ? '' : 'mut';
  $('shapestate').textContent = bad.length ? `${bad.join(', and ')}.`.replace(/^./, c => c.toUpperCase()) : s.r ? `${areaText(s.b.ha)}, EH ${(s.r.h + s.r.n).toFixed(0)} m, ${more || `battery ${powerOf(s.r)}%`}` : 'Working it out…';
  $('shapedrop').hidden = s.sel === null || s.b.polys.flat()[s.sel.r].length <= 4;
}
function endEdit(save) { // false when it cannot be saved
  if (save && (shaping.timer || !shaping.r)) judgeNow();
  const { old, b, r, why, timer, flight } = shaping, name = cleanName($('bname').value), note = $('bnote').value.trim(), changed = b !== old;
  if (save && !name) { $('bname').focus(); return false; }
  if (save && changed && (why || !r)) return false;
  const named = renamed(); clearTimeout(timer); shaping = null; document.body.classList.remove('editing'); $('shapebar').hidden = true; document.activeElement?.blur();
  let now = old;
  if (!save) { if (old) { if (changed) swapBlock(b, old); } else { blocks = blocks.filter(x => x !== b); if (picked === b) picked = null; zone = null; } }
  else if (changed || named) {
    now = { ...b, name, note }; swapBlock(b, now); if (changed) settle(now); // a new object, so Undo can bring the old one back
    const shape = zones[b.id]?.shape; keepZone(now, { name, note, ...(changed ? { shape: shapeOf(now) } : {}) }); nameStarts();
    undo = () => { if (old) { swapBlock(now, old); keepZone(old, { name: old.name, note: old.note, shape }); } else { blocks = blocks.filter(x => x !== now); if (zone === now) choose(null); if (picked === now) picked = null; keep(); } nameStarts(); };
    undoable(`${name} saved.${changed ? ` Flight height ${(now.h + r.n).toFixed(1)} m EH.` : ''}`);
  }
  if (!now) setCard(false);
  if (flight) { zone = null; setCard(false); ({ chosen, startAt, source, heightOf } = flight); }
  if (scene.on) refreshRows();
  show(); draw(); if (now && !known(now)) try { flightOf(now); if (scene.on) refreshRows(); show(); draw(); } catch { /* the page says why */ }
  return true;
}
$('dials').addEventListener('click', e => {
  const t = e.target.closest('[data-turn]'); if (!t) return;
  const k = t.dataset.turn, d = DIALS[k], v = Number($(`dial-${k}`).value) + t.dataset.by * d[2];
  document.activeElement?.blur(); tune({ [k]: dialValue(k, v) });
});
const dialValue = (k, v) => { const [lo, hi] = DIALS[k][4](); return k === 'dir' ? (v % 180 + 180) % 180 : +Math.max(lo, Math.min(hi, v)).toFixed(1); };
let pullOn = null;                 // a finger that slides over a number: {k, box, x, y, v, on}
$('dials').addEventListener('pointerdown', e => { const k = e.target.dataset.dialkey; pullOn = k && !e.button && e.isPrimary && e.target.value !== '' ? { k, box: e.target, x: e.clientX, y: e.clientY, v: +e.target.value, on: false } : null; });
$('dials').addEventListener('pointermove', e => {
  const p = pullOn; if (!p) return;
  const dx = e.clientX - p.x;
  if (!p.on) { if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - p.y)) return; p.on = true; p.x = e.clientX; p.box.setPointerCapture(e.pointerId); p.box.blur(); p.box.classList.add('pulled'); }
  const n = Math.trunc((e.clientX - p.x) / 9), v = dialValue(p.k, p.v + (n + Math.sign(n) * Math.max(0, Math.abs(n) - 12)) * (p.k === 'speed' ? 0.5 : 1)); // far out it goes twice as fast
  const r = p.box.getBoundingClientRect(), b = $('bubble'); b.hidden = false; b.textContent = v; b.style.left = `${Math.max(60, Math.min(innerWidth - 60, r.left + r.width / 2))}px`; b.style.top = `${r.top - 12}px`; // above the finger, which hides the number
  if (v !== p.last && v !== p.v || p.last !== undefined && v !== p.last) { p.last = v; tune({ [p.k]: v }); }
});
for (const type of ['pointerup', 'pointercancel']) $('dials').addEventListener(type, () => { if (pullOn?.on) { pullOn.box.classList.remove('pulled'); $('bubble').hidden = true; } pullOn = null; });
$('dials').addEventListener('change', e => { const k = e.target.dataset.dialkey, v = Number(e.target.value); if (!k) return; const [lo, hi] = DIALS[k][4](); if (e.target.value.trim() === '' || !(v >= lo && v <= hi)) return showTune(); tune({ [k]: v }); });
$('dials').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('bdrone').addEventListener('change', e => { const v = e.target.value; e.target.blur(); if (!shaping || v === optsOf(shaping.b).drone) return; shaping.craft = true; tune({ drone: v, ...(shaping.r?.held ? {} : { kept: undefined, told: undefined }) }); }); // another camera: a height that follows the suggestion goes on following it, as in the planner
$('tuneauto').addEventListener('click', () => tune({ clear: undefined, height: undefined, kept: undefined, told: undefined, side: opts.side, front: undefined, speed: undefined, dir: undefined }));
for (const id of ['bname', 'bnote']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') $(id).blur(); });

// ---------- changing an outline ----------

const reshaped = (b, polys) => Object.assign({ ...b }, makeBlock(b.name, polys, proj), { t: undefined, kept: undefined, told: undefined, h: undefined }); // the height follows the new outline, unless it was set by hand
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
  const live = { ...h.before, polys: h.polys }; blocks = blocks.map(b => b === shaping.b ? live : b); if (picked === shaping.b) picked = live; zone = shaping.b = live; shaping.r = null; draw();
};
page.drop = changed => {
  const h = shaping?.hand; if (!h) return;
  shaping.hand = null; shaping.sel = h.add && !changed ? null : { r: h.r, i: h.i };
  if (changed) outlineNow(h.polys); else { if (shaping.b !== h.before) { swapBlock(shaping.b, h.before); shaping.b = h.before; } judge(10); showShape(); }
  draw();
};
function outlineNow(polys) {
  let b; shaping.broken = '';
  try { b = reshaped(shaping.b, polys); } catch (e) { b = { ...shaping.b, polys }; shaping.broken = e.message; }
  shaping.r = null; swapBlock(shaping.b, b); shaping.b = b; judge(40); showShape();
}
function dropCorner() {
  const { sel, b } = shaping, polys = structuredClone(b.polys), ring = polys.flat()[sel.r];
  ring.splice(sel.i, 1); if (!sel.i) ring[ring.length - 1] = ring[0];
  shaping.sel = null; outlineNow(polys); draw();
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
let trip = null;                   // the flight from the takeoff point of the Flight tab: {b, at, G, r or why}. Worked out again for another block, or 10 m further on
function showFuel() {
  const f = flightNow; if (!f || !canPlan()) return put($('fuel'), '');
  if (trip?.b !== f.b || trip.G !== G || span(trip.at, f.at) > 10) {
    const t = trip = { b: f.b, at: [...f.at], G }; battery = null;
    setTimeout(() => { if (trip !== t) return; try { t.r = flightFrom(t.b, t.at); } catch (e) { t.why = e.message; } show(); draw(); }, 50);
  }
  if (!trip.r) return put($('fuel'), trip.why ? `<p class="bad">${esc(trip.why)}</p>` : '<p class="mut">Working out the battery…</p>');
  const r = trip.r; if (r.home && !r.home.error) { homeNow(r, f); }
  put($('fuel'), fuelBar(r) + bothWays(r));
}
function bothWays(r) { // the button stands out when the other way round is better
  const less = savedByReverse(r, optsOf(r.block)), better = less > 0;
  return `<button type="button" data-reverse${better ? ' class="better"' : ''}>${icon('swap')}Reverse the route${better ? `<b>saves ${less} s</b>` : ''}</button>`;
}
function reverseNow() {
  if (!trip?.r || !flightNow) return;
  const old = trip.b, b = { ...old, rev: !old.rev }; swapBlock(old, b); trip = { ...trip, b, r: turnedRound(trip.r, optsOf(trip.b)) };
  keepZone(b, { shape: shapeOf(b) }); show(); draw();
}
function flightFrom(b, at) { const o = optsOf(b), from = { ...b, takeoff: [...at] }, r = addMission(plan(from, o), o); b.t = from.t; if (r.home.error) throw new Error(r.home.error); return r; } // .t: what the terrain asks for does not depend on the takeoff point, so it is kept
function homeNow(r, { at, P, c }) { const n = geoidAt(...at) ?? 0; Object.assign(r.home, { z: P - n, n, alt: c.alt, offset: c.offset, need: c.need, climb: c.climb }); r.trip = tripOf(r, optsOf(r.block)); } // with the numbers that are on the screen
function fuelBar({ trip: t, route, block }) { // the same bar as in the planner
  if (!Number.isFinite(t.flights)) return '<p class="bad">This takeoff point is too far away for one battery.</p>';
  const more = batteries(t);
  return `<div class="tiles three">${figure(Math.max(1, Math.round(t.share * 100)), '%', 'Battery', more ? 'warn' : '')}${figure(t.minutes.toFixed(1), 'min', 'In the air')}${figure(route.photos, '', 'Photos')}</div>
    ${more ? `<p class="warn care">Needs ${more}.</p>` : ''}${powerBar(t, optsOf(block).air)}`;
}
async function missionNow() { // the mission file with exactly the numbers that are on the screen
  if (!flightNow) return;
  const flightThen = flightNow, { b, at, from } = flightThen, card = 'Copy it to the microSD card of the controller, then in Pilot 2: Flight Route, Import Route.';
  if (b.drone === 'p4') return deliver(kmlOf(b), 'Put it on the SD card of the controller, in the folder DJI/KML.');
  if (optsOf(b).heights === 'alt' && from === 'gps') return say(['In ALT mode the flight is measured from the takeoff point, so an error of the phone would lift or lower all of it. Choose DEM']);
  tell('Making the mission file…'); await new Promise(f => setTimeout(f, 30));
  try {
    const r = flightFrom(b, at);
    if (Math.abs(r.h - b.h) > 0.05) throw new Error(`this phone gets another flight height than the planner, ${(r.h - b.h).toFixed(1)} m apart. Make a new package`);
    homeNow(r, flightThen);
    const no = whyNot(r); if (no.length) throw new Error(no.join(', and '));
    const file = new File([await toKmz(r, optsOf(b))], `${routeName(b.name)}.kmz`, { type: 'application/vnd.google-earth.kmz' });
    hush(); await deliver(file, card);
  } catch (e) { say([`Not written. ${b.name}: ${e.message}`]); }
}

// ---------- 3D ----------

page.target = () => chosen?.p;     // the point that stands out
page.lead = () => shaping?.b || zone || inSight(); // the block that stands out
page.spots = () => [...(menuFor?.here ? [{ at: menuFor.at, name: '', look: [8, '#fff', '#111', 3] }] : []), ...(conv && !card && !$('p-calc').hidden ? [{ at: conv.at, name: conv.name, look: [7, '#fff', '#111'] }] : []), ...(chosen && !chosen.p ? [{ at: chosen.at, name: chosen.name, look: [7, '#fff', '#111'] }] : []), ...(me ? [{ at: me.at, name: '', look: [8, '#1a73e8', '#fff', 3] }] : [])];
function flightShown() { return !card && !moving && !shaping && !$('p-fly').hidden && flightNow && trip?.r && trip.b === flightNow.b ? trip.r : null; } // the flight of the Flight tab, while it is on the screen
let rowsFor = null;                // the flight that the 3D view was made with: {r, climb, at}
function freshRows() { // it is made again for another flight, or when the numbers from here have really changed: a phone that lies still gives another height every second
  const r = flightShown(), old = rowsFor, same = !r || !old ? !r === !old : r.block.name === old.r.block.name && !r.block.rev === !old.r.block.rev && Math.abs(r.home.climb - old.climb) < 3 && span(flightNow.at, old.at) < 5;
  if (same) return;
  rowsFor = r && { r, climb: r.home.climb, at: flightNow.at }; refreshRows();
}
function paintFlight(u) { // the whole flight from the takeoff point: there, the lines, and back. The drone flies both ways straight
  const r = flightShown(); if (!r) return;
  drawFlight(flightNow.at, r, u);
  if (!chosen || startAt === 'me') return;
  spot(flightNow.at, 8, '#111');
}
function refreshRows() {
  const now = flightShown();
  rows = blocks.filter(b => b.h !== undefined).flatMap(b => { if (now && b === flightNow.b) return [{ ...now, block: b, from: flightNow.at }]; const f = known(b); return f ? f.r ? [f.r] : [] : [plainOf(b)]; });
  if (!looking && rows.some(r => r.seen === false)) lookDown();
}
const plains = new WeakMap();
function plainOf(b) { // a block as the 3D view needs it while its page was never open: the outline at its height, and where that is too close to the ground. Its lines are worked out when it is tapped
  const { clear } = optsOf(b), old = plains.get(b); if (old?.G === G && old.h === b.h && old.clear === clear) return old;
  const [xa, ya, xb, yb] = b.box, C = G.cell, r = { plain: true, seen: false, G, clear, block: b, h: b.h, n: geoidAt(...middle(b)) ?? 0, near: 0, home: null, t: { X: xa, Y: yb, w: Math.ceil((xb - xa) / C), h: Math.ceil((yb - ya) / C) } };
  plains.set(b, r); return r;
}
let looking = false;
async function lookDown() { // the picture is there first; where such blocks are too close to the ground is added right after, a few at a time, so that it can be turned meanwhile
  looking = true; await new Promise(f => setTimeout(f, 60)); let from = performance.now(), red = false;
  for (let r; scene.on && (r = rows.find(r => r.seen === false));) {
    r.seen = true; let t = null; try { if (r.G === G) t = tooCloseAt(r.block, r.clear, r.h); } catch { /* it reaches beyond the terrain */ }
    if (t) { Object.assign(r, { t, close: t.close, near: t.near }); red = true; }
    if (performance.now() - from > 12) { await new Promise(f => setTimeout(f, 8)); from = performance.now(); }
  }
  looking = false; if (red && scene.on) { rows = [...rows]; draw(); }
}
let solidFrom = null;              // how high the panel was before the 3D view
function flat() { if (!scene.on) return; scene.close(); if (solidFrom && upright.matches && !sheet.now) snap(solidFrom); solidFrom = null; showPhoto = true; $('solid').textContent = '3D'; $('solid').setAttribute('aria-label', '3D view'); document.body.classList.remove('solid'); show(); draw(); }
let opening = false;
async function toSolid(box) {
  if (!canPlan() || opening) return;
  opening = true; page.moved(); if (view.r) view.r = 0;
  tell('Opening the 3D view…'); await new Promise(f => setTimeout(f, 20));
  const b = page.lead(); if (b?.h !== undefined) try { flightOf(b); } catch { /* left out */ } // the one that stands out comes with its lines
  hush(); opening = false;
  if (!scene.open(box)) return say([scene.why]);
  refreshRows(); scene.look(box);
  if (upright.matches) { solidFrom = sheet.now; snap(0); } // room for the picture
  $('solid').textContent = '2D'; $('solid').setAttribute('aria-label', 'Flat map'); document.body.classList.add('solid'); show(); draw();
}
function solidHere() { // the same part as on the flat map
  if (scene.on) return flat();
  const w = canvas.width / view.s * 0.3, h = canvas.height / view.s * 0.3, x = Math.min(G.x0 + G.w * G.cell, Math.max(G.x0, view.x)), y = Math.min(G.y1, Math.max(G.y1 - G.h * G.cell, view.y));
  toSolid([x - w, y - h, x + w, y + h]);
}
$('solid').addEventListener('click', solidHere);
$('newblock').addEventListener('click', () => editBlock(null)); $('editfly').addEventListener('click', editFlown);
$('shapedrop').addEventListener('click', dropCorner);
$('fuel').addEventListener('click', e => { const f = e.target.closest('[data-battery]'); if (e.target.closest('[data-reverse]')) reverseNow(); else if (f) { battery = battery === +f.dataset.battery ? null : +f.dataset.battery; showFuel(); draw(); } }); // a battery stands out, or all are shown again
$('kmz').addEventListener('click', missionNow);
