'use strict';
// The planner: loads the user's data, edits blocks, works out flight heights, checks mission files, makes the field package.
if (matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600 && location.hash !== '#planner') location.replace('field.html'); // on a phone, open the field app

let rows = [], fails = new Map(), opts = null, runId = 0; // results, blocks without a result and why, and the settings they were made with
let missions = [], shown = null;          // mission files, and the one drawn on the map
let tool = null, draft = [], tip = null;  // tool in use, positions clicked so far, mouse position
let hand = null;                          // vertex being dragged {from, live, ring, i}
let layers = [], demFiles = [], photoName = ''; // the DEMs as layers (see data.js), and their files as long as the page is open: they are needed again when a block lies outside the part that was read
let problems = [], remarks = [];
const past = [];                          // for undo: how things were before each step
let earlier = null;                       // work saved by a version that had other rules for the suggested height: {clear, lid}. Its heights are worked out once more and kept
// What was set for one block (OWN in core.js) is stored with it: .height, .side, .front, .dir, .speed, .takeoff. What is missing is worked out or comes from the settings

function save(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = s => s.replace(/[\\/:*?"<>|]/g, '_');
const tell = text => say([], text);

// ---------- data ----------

const keep = { // what is kept in this browser
  work: () => store.set('planner:work', { crs: crsKey(proj), blocks: blocks.map(b => [b.name, b.polys, b.file, b.height, b.takeoff, settingsOf(b)]), points, missions, photoName, titles, options: form() }),
  terrain: async (...names) => { for (const l of layers) if (names.includes(l.name)) await store.set(`planner:dem:${l.name}`, l.z); await store.set('planner:terrain', { list: layers.map(({ z, ...l }) => l) }); }, // names: layers with new heights
  geoid: () => store.set('planner:geoid', GEO ? { ...GEO, crs: crsKey(GEO.crs) } : undefined),
  photo: () => store.set('planner:photo', photos || undefined),
  wide: () => store.set('planner:wide', wides.length ? wides.map(({ src, ...g }) => g) : undefined),
};
const remember = () => keep.work().catch(() => {});
const settingsOf = b => ({ side: b.side, front: b.front, dir: b.dir, speed: b.speed, kept: b.kept, told: b.told, rth: b.rth });
const rebuilt = (name, polys, own) => carry(makeBlock(name, own.mine?.polys || polys, proj), own.mine ? { ...own, dir: own.mine.dir, told: undefined } : own); // a stored block. .mine: the user's own outline, where version 5 had put another one in its place that could miss some ground
const quietly = p => p.catch(() => problems.push('This browser has no room to keep the data, so add it again next time'));

async function restore() {
  const w = await store.get('planner:work');
  if (w?.crs) proj = crsFrom(w.crs);
  const g = await store.get('planner:geoid'), t = await store.get('planner:terrain'); if (g) GEO = { ...g, crs: crsFrom(g.crs) };
  photos = await store.get('planner:photo') || null; wides = (await store.get('planner:wide') || []).map(g => ({ ...g, src: new Uint8Array(g.z.length) }));
  if (t?.z) { layers = split(t); await keep.terrain(...layers.map(l => l.name)); } // kept by the first version, as one piece
  else layers = (await Promise.all((t?.list || []).map(async l => ({ ...l, z: await store.get(`planner:dem:${l.name}`) })))).filter(l => l.z?.length === l.w * l.h);
  if (w) {
    if (w.blocks[0]) anchor = proj.toLonLat(...w.blocks[0][1][0][0][0]);
    blocks = w.blocks.map(([name, polys, file, height, takeoff, own]) => rebuilt(name, polys, { file, height, ...own, takeoff: takeoff || w.takeoff?.at })); // the first version had one takeoff point for all blocks
    const back = w.blocks.filter(b => b[5]?.mine).length; if (back) first = remarks.push(`${back === 1 ? 'One outline that was' : `${back} outlines that were`} optimised with the last version ${back === 1 ? 'is yours again, because it' : 'are yours again, because they'} could miss some ground. Optimise all blocks now works another way`);
    if (w.options?.safe === undefined && w.options?.margin === undefined) earlier = { clear: +w.options?.clear || 30, lid: w.options?.approved ? undefined : LEGAL };
    points = w.points; missions = w.missions || []; photoName = w.photoName || ''; titles = w.titles || {}; setForm(w.options);
  }
  G = compose(layers, around()); setAnchor();
}

function around() { // the blocks, points and takeoff points, and AROUND metres more; null without any
  const spots = [...points.map(p => p.at), ...blocks.flatMap(b => b.takeoff ? [b.takeoff] : [])], list = [...blocks.map(b => b.box), ...spots.map(p => [...p, ...p])];
  return list.length ? grow(join(list), AROUND) : null;
}
function partOf(d) { // which part of a DEM to read: all of it when that is not too much, or else what lies around the blocks and under the other DEMs
  const near = around(), rest = layers.filter(l => l.name !== d.name).map(boxOf), base = near || rest.length ? join([...(near ? [near] : []), ...rest]) : null, own = outline(d);
  if (cellsIn(base ? join([base, own]) : own) <= MOST_CELLS) return own;
  if (base && cellsIn(base) <= MOST_CELLS) return base;
  if (!near) return null; // nothing planned yet: the overview is enough
  if (cellsIn(near) > MOST_CELLS) throw new Error('The blocks are too far apart to load in one go. Plan them in separate groups');
  return near;
}
const enough = d => { const l = layers.find(l => l.name === d.name), want = around() && common(around(), outline(d)); return !!l && (!want || within(want, boxOf(l), 5 * CELL)); }; // is everything around the blocks read
async function loadTerrain() { // reads what is missing
  const fresh = [];
  for (const d of demFiles) if (cellsIn(outline(d)) > MOST_CELLS && !wides.some(g => g.name === d.name)) try { wides.push(await readWide(d, tell)); shadeOf = ''; await quietly(keep.wide()); } catch (e) { problems.push(`${d.name}: ${e.message}`); }
  for (const d of [...demFiles].sort(rank)) if (!enough(d)) {
    try {
      const part = partOf(d); if (!part) continue;
      const l = await readLayer(d, part, tell), old = layers.find(l => l.name === d.name);
      if (l) { layers = [...layers.filter(l => l !== old), old ? { ...l, kind: old.kind, first: old.first } : l]; fresh.push(d.name); } else if (!old) { demFiles = demFiles.filter(f => f !== d); problems.push(`${d.name} has no data around your blocks`); }
    } catch (e) { problems.push(e.message); }
  }
  if (fresh.length) await relay(...fresh);
  return fresh;
}
async function relay(...fresh) { tell('Putting the terrain together…'); await new Promise(f => setTimeout(f)); G = compose(layers, around()); setAnchor(); shadeOf = ''; await quietly(keep.terrain(...fresh)); }

const KIND = { dem: 'terrain', geoid: 'a geoid model', photo: 'a photo' };
const count = (n, one, many = `${one}s`) => n ? [`${n} ${n === 1 ? one : many}`] : [];
const merge = (a, b) => [...a.filter(o => !b.some(n => n.name === o.name || n.file && n.file === o.file)), ...b]; // the same file or name again replaces the old one
const mergeBlocks = list => { const old = blocks; blocks = merge(blocks, list.map(b => { const o = old.find(o => o.name === b.name); return o ? carry(carry({ ...b }, o), b) : b; })).sort(byName); }; // what was set for the old block stays, also its flight height

async function take(list, want) { // want: the kind the user chose, or nothing
  if (!list.length || tooOld) return;
  tell('Reading files…'); problems = []; remarks = [];
  const rasters = [], other = [], added = [];
  let packs = 0, first = null;
  for (const f of list) {
    try {
      if (/\.tiff?$/i.test(f.name)) { const d = await identify(f, want); rasters.push(d); if (KIND[want] && d.use !== want) remarks.push(`${f.name} is ${KIND[d.use]}, not ${KIND[want]}, so it was added as ${KIND[d.use]}`); }
      else if (await isPack(f)) { if (!packs++) snapshot(); added.push(await usePack(f)); } else other.push(f);
    } catch (e) { problems.push(`${f.name}: ${e.message}`); }
  }
  const r = await readFiles(await Promise.all(other.map(async f => ({ name: f.name, data: await f.arrayBuffer() }))));
  problems.push(...r.errors); remarks.push(...r.notes);
  if (other.length && !rasters.length && !packs && !r.blocks.length && !r.points.length && !r.missions.length && !r.errors.length) problems.push('Nothing to use in these files. A shapefile needs at least its .shp and .prj');
  if (r.blocks.length || r.points.length || r.missions.length) {
    if (!packs) snapshot();
    mergeBlocks(r.blocks); points = merge(points, r.points); missions = merge(missions, r.missions); first = r.blocks[0];
    if (r.missions.length) shown = r.missions[0].name;
    added.push(...count(r.blocks.length, 'block'), ...count(r.points.length, 'point'), ...count(r.missions.length, 'mission file'));
  }
  const dems = rasters.filter(d => d.use === 'dem'), photo = rasters.filter(d => d.use === 'photo').pop(), geoid = rasters.filter(d => d.use === 'geoid').pop();
  try {
    if (geoid) { tell(`Reading ${geoid.name}…`); GEO = await readGeoid(geoid); await quietly(keep.geoid()); added.push(`${geoid.name} (geoid)`); if (layers.some(l => l.kind === 'eh')) await relay(); }
    if (dems.length) {
      const other = d => !dems.some(n => n.name === d.name); // the same name again replaces the old one
      demFiles = [...demFiles.filter(other), ...dems]; layers = layers.filter(other); wides = wides.filter(other);
      if (!layers.length) { const d = [...dems].sort(rank)[0], before = proj; proj = d.crs || localCrs(d.t.x0 + d.t.levels[0].w * d.t.res[0] / 2, d.t.y1 - d.t.levels[0].h * d.t.res[1] / 2); reproject(before); if (!sameCrs(before, proj)) wides = []; } // the first DEM decides the projection
    }
    const fresh = await loadTerrain();
    if (dems.length && !fresh.length) await relay();
    const close = [...layers].sort(rank).filter(l => l.res < 10);
    added.push(...dems.filter(d => fresh.includes(d.name) || wides.some(g => g.name === d.name)).map(d => `${d.name} (terrain)`));
    if (dems.some(d => wides.some(g => g.name === d.name))) remarks.push('It is large, so all of it is on the map as an overview, and in full detail only around your blocks. Right-click the map and draw a block to load the detail there');
    if (dems.length && close.length > 1) remarks.push(`Where the DEMs overlap, ${close[0].name} is used. Change that with Use first under Data`);
  } catch (e) { problems.push(e.message); }
  try { if (photo) { photos = await buildPhotos(photo, tell); photoName = photo.name; await quietly(keep.photo()); added.push(`${photo.name} (photo)`); } } catch (e) { problems.push(`${photo.name}: ${e.message}`); }
  picked = first && blocks.find(b => b.name === first.name) || blocks.find(b => b.name === picked?.name) || null;
  remember();
  await recompute(added.length ? `Added: ${added.join(', ')}` : '');
  fit(r.blocks.length ? blocks.filter(b => r.blocks.some(n => n.name === b.name)) : null);
}

async function usePack(f) { // adds what is in the package to what is already here
  const old = { G, GEO, photos, proj }, head = await openPack(await f.arrayBuffer()), now = Date.now(), parts = [G && 'terrain', GEO && 'geoid', photos && 'photo'].filter(Boolean);
  shadeOf = ''; reproject(old.proj);
  if (!GEO || old.GEO?.name === GEO.name) GEO = old.GEO || GEO; // the package only holds the part of the geoid around its area
  if (!sameCrs(old.proj, proj) && layers.length) { remarks.push('The package uses another map projection, so it replaced the earlier terrain'); layers = []; demFiles = []; wides = []; }
  const packed = G ? split(G) : [];
  for (const [i, l] of packed.entries()) { l.made ??= now - i; const mine = layers.find(m => m.name === l.name); layers = [...layers.filter(m => m !== mine), mine ? fuse(mine, l) : l]; } // packages of the first version do not say how old their DEMs are
  await relay(...packed.map(l => l.name));
  if (photos) photoName = photos.name; else photos = old.photos;
  if (!blocks.length) setForm(head.options);
  mergeBlocks(head.blocks.map(b => { const n = rebuilt(b.name, b.polys, { ...b.set, height: b.own, takeoff: b.takeoff }); if (n.height === undefined && b.h !== undefined) n.kept ??= b.h + (geoidAt(...middle(n)) ?? 0); return n; })); points = merge(points, head.points);
  setAnchor(); tell('Saving on this computer…');
  await quietly(Promise.all([keep.geoid(), keep.photo()]));
  return `${f.name} (${[...parts, ...count(head.blocks.length, 'block'), ...count(head.points.length, 'point')].join(', ')})`;
}

const VECTOR = '.shp,.prj,.dbf,.cpg,.kml,.kmz,.geojson,.json,.zip', ACCEPT = { dem: '.tif,.tiff', geoid: '.tif,.tiff', photo: '.tif,.tiff', blocks: VECTOR, points: `.csv,.txt,${VECTOR}`, missions: '.kmz', pack: '.fieldpack' };
function showData() {
  const part = (kind, title, text, body = '') => `<div class="part box"><div class="head"><h2>${title}</h2>${btn(kind === 'pack' ? 'Open' : 'Add', `data-add="${kind}" aria-label="${kind === 'pack' ? 'Open' : 'Add'}: ${title}"`)}</div>${body}${text ? `<p class="mut">${text}</p>` : ''}</div>`, line = (name, text, ...tools) => `<div class="data"><div><strong>${esc(name)}</strong>${text ? `<span class="mut">${esc(text)}</span>` : ''}</div><div class="row">${tools.join('')}</div></div>`, off = (attr, what) => btn('✕', `${attr} title="Remove" aria-label="Remove ${esc(what)}"`);
  const at = picked ? middle(picked) : blocks[0] ? middle(blocks[0]) : G && [G.x0 + G.w * G.cell / 2, G.y1 - G.h * G.cell / 2], own = at && GEO && inGrid(GEO, ...at), egm = at && inGrid(EGM, ...at);
  $('data').innerHTML = [
    part('dem', 'Terrain (DEM)', G ? `${(G.w * G.cell / 1000).toFixed(1)} × ${(G.h * G.cell / 1000).toFixed(1)}&nbsp;km, ${esc(proj.name)}.${G.dems.length > 1 ? ' The upper one is used first, the others fill its gaps.' : ''}` : 'GeoTIFF. Use the newest one you have: all heights come from it.',
      (G?.dems || []).map((d, i) => line(d.name, `${d.res} m cells${d.add ? `, ${d.add} m added for trees` : ''}${d.part ? ', part of it from a package' : ''}${wides.some(g => g.name === d.name) ? ', in detail only around your blocks' : ''}`,
        i ? btn('↑', `data-first="${esc(d.name)}" title="Use this one first" aria-label="Use ${esc(d.name)} first"`) : '', `<select data-kind="${esc(d.name)}" aria-label="Heights in ${esc(d.name)}"><option value="oh"${d.kind === 'eh' ? '' : ' selected'}>OH</option><option value="eh"${d.kind === 'eh' ? ' selected' : ''}>EH</option></select>`, off(`data-out="${esc(d.name)}"`, d.name))).join('') + wides.filter(g => !G?.dems.some(d => d.name === g.name)).map(g => line(g.name, 'overview only. Right-click the map and draw a block to load the detail', off(`data-out="${esc(g.name)}"`, g.name))).join('')),
    part('geoid', 'Geoid model', GEO ? own === null ? 'It does not cover your blocks, so EGM96 is used there.' : '' : `GeoTIFF. Without one, EGM96 is used${egm ? ` (${egm.toFixed(2)}&nbsp;m here)` : ''}, which is 1 to 2&nbsp;m off. For Taiwan: TWHyGEO2014.`, GEO ? line(GEO.name, own ? `${own.toFixed(2)} m at ${picked ? picked.name : 'your data'}. EGM96: ${egm.toFixed(2)} m` : '', off('data-drop="geoid"', GEO.name)) : ''),
    part('blocks', 'Flight blocks', blocks.length ? '' : 'Shapefile (its .shp, .prj and .dbf together), KML or GeoJSON.', blocks.length ? line(count(blocks.length, 'block')[0], '', off('data-drop="blocks"', 'all blocks')) : ''),
    part('photo', 'Orthophoto', photos ? '' : 'GeoTIFF, only for the map.', photos ? line(photoName || 'Photo', '', off('data-drop="photo"', 'the orthophoto')) : ''),
    part('points', 'GCPs and other points', points.length ? '' : 'CSV, shapefile or KML.', points.length ? line(count(points.length, 'point')[0], '', off('data-drop="points"', 'all points')) : ''),
    part('missions', 'Mission files', missions.length ? '' : 'KMZ from the controller or FlyPath, to check its lines.', missions.length ? line(count(missions.length, 'file')[0], '', off('data-drop="missions"', 'all mission files')) : ''),
    part('pack', 'Field package', 'Everything in one file. Blocks with the same name are replaced.'),
  ].join('');
}
$('data').addEventListener('click', async e => {
  const { add, first, out, drop } = e.target.dataset;
  if (add) { const one = $('one'); one.accept = ACCEPT[add]; one.dataset.want = add; one.value = ''; return one.click(); }
  if (!first && !out && !drop) return;
  problems = []; remarks = [];
  if (first) { const low = Math.min(0, ...layers.map(l => l.first || 0)) - 1; layers = layers.map(l => l.name === first ? { ...l, first: low } : l); await relay(); }
  if (out) { layers = layers.filter(l => l.name !== out); demFiles = demFiles.filter(d => d.name !== out); wides = wides.filter(g => g.name !== out); await quietly(keep.wide()); await store.set(`planner:dem:${out}`, undefined); await relay(); }
  if (drop === 'geoid') { GEO = null; await keep.geoid(); if (layers.some(l => l.kind === 'eh')) await relay(); }
  if (drop === 'photo') { photos = null; photoName = ''; await keep.photo(); }
  if (drop === 'blocks') { snapshot(); blocks = []; picked = null; }
  if (drop === 'points') { snapshot(); points = []; }
  if (drop === 'missions') { snapshot(); missions = []; shown = null; }
  remember(); recompute();
});
$('data').addEventListener('change', async e => {
  const { kind } = e.target.dataset, v = e.target.value;
  if (!kind) return;
  problems = []; remarks = [];
  layers = layers.map(l => l.name === kind ? { ...l, kind: v } : l);
  await relay(); recompute();
});

// ---------- planning ----------

const FORM = ['drone', 'side', 'front', 'gsd', 'safe', 'air', 'heights'], form = () => Object.fromEntries(FORM.map(id => [id, $(id).value]));
function setForm(o) {
  if (o?.clear > 0 && o.safe === undefined) o = { ...o, safe: +o.clear + (o.margin ?? 20) / 2 }; // earlier versions had two numbers: a distance in every direction, and metres added on top of the ground. In steep terrain, 30 and 20 m of those come to about 40 m of this one
  if (o) for (const id of FORM) if (o[id] !== undefined && o[id] !== '') $(id).value = o[id];
  if (!o?.air) $('air').value = DRONES[$('drone').value].air; // comes with the drone
}
function readOptions() {
  const f = form(), num = v => v.trim() === '' ? null : Number(v), o = { ...f, side: num(f.side), front: num(f.front), gsd: num(f.gsd), clear: num(f.safe), air: num(f.air) ?? DRONES[f.drone].air };
  if (!(o.side > 0 && o.side < 100) || !(o.front > 0 && o.front < 100)) return 'Overlaps must be between 1 and 99';
  if (!(o.gsd > 0)) return 'The coarsest detail must be more than 0';
  if (o.clear === null || !(o.clear >= 0 && o.clear <= 100)) return 'The safe distance must be between 0 and 100';
  if (!(o.air >= 5 && o.air <= 60)) return 'The battery time must be between 5 and 60 minutes';
  return o;
}
let first = false; // something was worked out once and has to be stored: the first height of a block, or what an older version had kept another way
const done = new WeakMap(); // results per block. A changed block is a new object, so only that one is worked out again
function planned(b, o) {
  const key = JSON.stringify(o), old = done.get(b);
  if (old && old.key === key && old.G === G && old.GEO === GEO) return old.r;
  const r = addMission(plan(b, o), o);
  if (b.height === undefined && b.kept === undefined) { b.kept = r.h + r.n; first = true; } // from now on this height stays, whatever new terrain suggests
  done.set(b, { key, G, GEO, r });
  return r;
}
const rowOf = b => rows.find(r => r.block === b);
function pointCheck() { // points measured with GNSS show whether the terrain is in the height system it is said to be in
  const all = points.filter(p => p.eh !== undefined).flatMap(p => { const z = heightAt(...p.at), n = geoidAt(...p.at); return z === null || n === null ? [] : [{ d: z + n - p.eh, n }]; }).sort((a, b) => a.d - b.d), m = all[all.length >> 1];
  return all.length > 2 && Math.abs(m.n) > 12 && Math.abs(Math.abs(m.d) - Math.abs(m.n)) < 5 ? [`At ${all.length} measured points the terrain is ${Math.abs(m.d).toFixed(1)} m ${m.d > 0 ? 'higher' : 'lower'} than measured. That is the geoid height, so the DEM or the points are in the other height system`] : [];
}
let asked = '';                   // around what the terrain was looked for last
async function recompute(added = '') {
  const id = ++runId, o = readOptions();
  if (typeof o === 'string') return say([o]);
  const want = demFiles.length && String(around()); // a block was drawn or moved to where the terrain has not been read yet
  if (want && want !== asked) { asked = want; if (around() && demFiles.some(d => !enough(d))) { await loadTerrain(); if (id !== runId) return; } }
  $('optsum').innerHTML = `Settings${[DRONES[o.drone].name, `${o.clear} m safe distance`, `${o.gsd} cm`, `${o.side}/${o.front}% overlap`].map(t => `<span>${esc(t)}</span>`).join('')}`;
  const good = [], failed = new Map(), errors = [...problems, ...(G?.odd || []), ...(G ? pointCheck() : [])], todo = G ? blocks.filter(b => b.t?.clear !== o.clear || b.t.of !== G) : [];
  if (!G && blocks.length) errors.push(wides.length ? `Add ${wides[0].name} once more to load the detail around your blocks` : 'Add a DEM to get flight heights');
  for (const b of G ? blocks : []) {
    if (todo.length > 1 && todo.includes(b)) { tell(`Working on ${b.name}, ${todo.indexOf(b) + 1} of ${todo.length}…`); await new Promise(f => setTimeout(f)); if (id !== runId) return; }
    if (earlier && b.height === undefined && b.kept === undefined) try { const r = plan(b, { ...o, ...earlier }); b.kept = r.h + r.n; first = true; } catch { /* then the suggestion of now is used */ }
    if (b.polys.flat().some(crosses)) errors.push(`${b.name}: the outline crosses itself. Pull the corners apart`);
    try { good.push(planned(b, o)); } catch (e) { failed.set(b, e.message); errors.push(`${b.name}: ${e.message}`); }
  }
  const blind = good.filter(r => r.unseen.length); if (blind.length) errors.push(`${nameList(blind)}: part of the terrain is missing in or next to ${blind.length > 1 ? 'these blocks' : 'the block'}, so walls beside it can go unseen. Add a DEM that covers more`);
  opts = o; rows = good; fails = failed;
  if (G) earlier = null;
  if (first) { first = false; remember(); }
  if (!blocks.includes(picked)) picked = rows[0]?.block || blocks[0] || null;
  say(errors, '', [added, ...remarks].map(t => typeof t === 'function' ? t() : t).filter(Boolean).map(esc).join('<br>'));
  checkAll(); show(); showData(); draw();
}

// ---------- the numbers of one block, and the table of all of them ----------

function setOwn(b, own, tag) { const n = { ...b, ...own }; change(blocks.map(x => x === b ? n : x), picked === b ? n : picked, tag); } // tag: changes of the same kind in quick succession are one step for undo
function setHeight(b, v, tag) { // v: ellipsoidal. Without a number the suggestion comes back
  const r = rowOf(b), next = Number.isFinite(v) ? v : undefined;
  if (next === undefined ? b.height === undefined && !r?.held : next === b.height || b.height === undefined && r && next === +(r.h + r.n).toFixed(1)) return show();
  setOwn(b, { height: next, kept: undefined, told: undefined }, tag);
}
const setTakeoff = (b, at) => setOwn(b, { takeoff: at });
function showHeld() { // heights that stay although something else is suggested by now
  const list = rows.filter(r => r.held), r = list.includes(rowOf(picked)) ? rowOf(picked) : list[0], E = (r, v) => (v + r.n).toFixed(1);
  $('held').hidden = !list.length;
  if (r) $('held').innerHTML = `<p><strong>${list.length > 1 ? `${list.length} heights kept.` : `${esc(r.name)}: height kept.`}</strong> Suggested now: ${E(r, r.best)} instead of ${E(r, r.h)}&nbsp;m${list.length > 1 ? ` for ${esc(r.name)}` : ''}</p>${btn('Use new', 'data-held="new" class="main"')}${btn('Keep', 'data-held="old"')}`;
}
$('held').addEventListener('click', e => { // for all of them; the round arrow at a height does it for one block
  const how = e.target.dataset.held, all = new Map(rows.filter(r => how && r.held).map(r => [r.block, { ...r.block, kept: undefined, told: undefined, ...(how === 'old' ? { height: +(r.h + r.n).toFixed(1) } : {}) }]));
  if (all.size) change(blocks.map(b => all.get(b) || b), all.get(picked) || picked);
});
const DIALS = { // the numbers that can be set for a block: label, unit, step of the arrow keys, step of the mouse wheel, explanation
  height: ['Flight height (EH)', 'm', 1, 1, ''], gsd: ['Photo detail', 'cm', 0.1, 0.1, 'Size of a pixel on the ground, average over the block. It belongs to the height: change one, and the other follows.'],
  side: ['Side overlap', '%', 1, 1], front: ['Front overlap', '%', 1, 1], dir: ['Direction', '°', 1, 5, 'Chosen for you: the shortest flight that keeps the safe distance.'], speed: ['Speed', 'm/s', 0.5, 0.5],
  rth: ['RTH altitude', 'm', 1, 1, ''], // its explanation is written when the block is known
};
function setDial(key, v) { // v undefined: back to the suggestion or the setting for all blocks
  const b = picked, tag = `${b.name} ${key}`, none = !Number.isFinite(v), between = (lo, hi) => Math.min(hi, Math.max(lo, v));
  if (key === 'height') return setHeight(b, v, tag);
  if (key === 'rth') { const h = rowOf(b)?.home; return !h || h.error ? show() : setOwn(b, { rth: none ? undefined : +(between(20, 1500) + h.z + h.n).toFixed(1) }, tag); } // kept as a height, so that it stays right when the takeoff point is moved
  if (key === 'gsd') { const r = rowOf(b); return none ? setHeight(b, undefined, tag) : r ? setHeight(b, +(b.t.avg + Math.max(0.1, v) / r.cm + r.n).toFixed(1), tag) : undefined; } // photo detail follows from the height, so it sets the height
  const next = none ? undefined : key === 'dir' ? (Math.round(v) % 360 + 360) % 360 : key === 'speed' ? between(1, DRONES[opts.drone].most) : between(1, 95);
  if (next === b[key]) return show();
  setOwn(b, { [key]: next }, tag);
}

let entered = null; // the field that was just filled in. A field with the cursor in it is left alone otherwise
function fill(input, text) { if (input !== document.activeElement || input === entered || input.value === input.dataset.was) { if (input.value !== text) input.value = text; input.dataset.was = text; } }
const tile = (value, unit, name, tip = '', kind = '') => `<div class="${kind}"${tip ? ` data-tip="${esc(tip)}"` : ''}><b>${value}${unit ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`; // a big number with its name
const SIGN = { ok: '✓', warn: '!', no: '✕', plain: '' };
const HEAD = [['Block'], ['Flight height EH (m)', 'Ellipsoidal height, which the drone flies by. The heights of your DEM (OH) plus the geoid height.'], ['Detail (cm)', 'Average over the block'], [`On ${ENOUGH}+ photos`, `Part of the block that is on ${ENOUGH} or more photos, with all flights that reach it. Pix4D's report calls that good.`], ['Photos'], ['Battery'], ['Takeoff']];
function showTable() { // the cells are changed in place, or a field would lose the cursor while someone types in it
  const t = $('table'), names = blocks.map(b => b.name).join('\n');
  $('all').hidden = !blocks.length;
  if (t.dataset.names !== names) {
    t.dataset.names = names;
    t.innerHTML = `<thead><tr>${HEAD.map(([h, tip]) => `<th scope="col"${tip ? ` data-tip="${esc(tip)}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${blocks.map((b, i) =>
      `<tr><td><span class="dot" data-tip="=checks" data-row="${i}"></span>${btn(esc(b.name), `data-i="${i}"`)}</td><td><div class="h"><input type="number" step="1" data-h="${i}" aria-label="Flight height of ${esc(b.name)}, ellipsoidal, in metres">${btn('↺', `data-auto="${i}" aria-label="Back to the suggested height of ${esc(b.name)}"`)}</div></td><td></td><td></td><td></td><td></td><td>${btn('', `data-t="${i}"`)}</td></tr>`).join('')}</tbody>`;
  }
  for (const [i, tr] of [...t.tBodies[0]?.rows || []].entries()) {
    const b = blocks[i], r = rowOf(b), [name, h, detail, share, photos, power, start] = tr.cells, [input, auto] = h.firstChild.children, typed = b.height !== undefined, text = r ? (r.h + r.n).toFixed(1) : typed ? b.height.toFixed(1) : '', z = b.takeoff && heightAt(...b.takeoff), state = r ? stateOf(r) : { kind: 'no', word: fails.get(b) || 'No result' };
    tr.className = `${b === picked ? 'on' : ''} ${typed ? 'typed' : ''} ${r?.held ? 'other' : ''}`;
    name.firstChild.className = `dot ${state.kind}`; name.firstChild.textContent = SIGN[state.kind]; name.lastChild.title = b.name; name.firstChild.setAttribute('aria-label', state.word);
    fill(input, text); input.disabled = !text; auto.title = r ? `Suggested: ${(r.best + r.n).toFixed(1)} m` : 'Back to the suggested height';
    detail.textContent = r ? r.detail.toFixed(1) : '–'; share.textContent = r ? percent(shareOf(r) * 100) : '–'; share.className = r && few(r) ? 'few' : ''; photos.textContent = r ? r.route.photos : '–';
    power.textContent = r ? shareText(r.trip) : '–'; power.className = r?.trip.flights > 1 ? 'bad' : r ? 'power' : ''; power.style.setProperty('--w', r ? `${Math.min(100, r.trip.share * 100).toFixed(0)}%` : 0);
    start.firstChild.textContent = !b.takeoff ? 'Set' : z === null ? 'no terrain' : '✓'; start.firstChild.disabled = !G; start.title = b.takeoff && z !== null ? `Takeoff at EH ${(z + (geoidAt(...b.takeoff) ?? 0)).toFixed(1)} m` : ''; start.firstChild.setAttribute('aria-label', `Takeoff point of ${b.name}: ${b.takeoff ? 'set' : 'set it on the map'}`);
  }
  const good = rows.filter(r => r.trip.flights < Infinity), sum = f => good.reduce((s, r) => s + f(r), 0), least = rows.some(r => r.trip.open) ? '≥&nbsp;' : '';
  $('sum').hidden = !rows.length; $('sum').innerHTML = tile(sum(r => r.trip.flights), '', sum(r => r.trip.flights) === 1 ? 'Flight' : 'Flights') + tile(least + sum(r => r.trip.minutes).toFixed(sum(r => r.trip.minutes) < 100 ? 1 : 0), 'min', 'In the air') + tile(sum(r => r.route.photos).toLocaleString('en'), '', 'Photos') + tile(least + sum(r => r.trip.share).toFixed(1), '', 'Batteries');
}
const shareText = t => !Number.isFinite(t.share) ? 'too far' : `${t.open ? '≥\u00a0' : ''}${Math.max(1, Math.round(t.share * 100))}%`;

function showScale(r) { // which heights work, as a bar with a slider on it
  const E = v => v + r.n, lo = E(r.lo), hi = E(r.hi), least = Math.min(lo, hi) - 25, most = Math.max(lo, hi) + 25, at = v => (v - least) / (most - least) * 100, [a, b] = [Math.min(lo, hi), Math.max(lo, hi)], slide = $('slide');
  slide.min = least.toFixed(1); slide.max = most.toFixed(1); slide.value = E(r.h).toFixed(1);
  const zone = (from, to, kind, text) => `<span class="${kind}" style="left:${from}%;width:${to - from}%">${to - from > 16 ? text : ''}</span>`;
  $('zones').innerHTML = zone(0, at(a), 'bad', 'too close') + (r.ok ? zone(at(a), at(b), 'yes', 'fine') : zone(at(a), at(b), 'both', 'too close and too coarse')) + zone(at(b), 100, 'bad', 'too coarse');
  $('ticks').innerHTML = `<span style="right:${100 - at(a)}%">${a.toFixed(1)}</span><span style="left:${at(b)}%">${b.toFixed(1)}</span>`;
  $('scale').dataset.tip = `Below ${lo.toFixed(1)} m the drone is closer than ${opts.clear} m to the ground or a wall. Above ${hi.toFixed(1)} m the photos of the lowest ground are coarser than ${opts.gsd} cm.`;
}
const FEW = 0.9; // a block with less of its area on enough photos gets a hint
function shareOf(r) { // how much of a block is on enough photos, with all flights that reach it. Worked out again when one of them changes
  const by = rows.filter(q => meets(q, r.block.box));
  if (r.by?.length !== by.length || by.some((q, i) => q !== r.by[i])) { r.by = by; r.share = shareOn(r.block, by); r.advice = undefined; }
  return r.share;
}
const few = r => shareOf(r) < FEW;
function moreOverlap(r) { // the side overlap that brings nine tenths of a block on enough photos. High up, a small block only has room for two lines, and closer lines cost it little battery
  if (r.advice !== undefined) return r.advice;
  r.advice = null;
  for (let side = 82; side <= 90 && !(r.advice?.share >= FEW); side += 2) if (side > r.side) try { const q = addMission(plan({ ...r.block, side }, opts), opts), share = shareOn(r.block, r.by.map(x => x === r ? q : x)); if (!q.near && share > (r.advice?.share ?? r.share)) r.advice = { side, share, trip: q.trip }; } catch { /* not at this height */ }
  return r.advice;
}
const PARTS = [['take', 'Photos', [2]], ['go', 'Way', [1, 3]], ['up', 'Takeoff, landing', [0, 4]]]; // the pieces of the battery bar: colour, name, and which of trip.parts they stand for
function closest(r) { // from the flight lines to the nearest ground or wall, up to 100 m. Worked out when it is asked for
  if (r.apart !== undefined) return r.apart;
  let best = 100; const P = r.route.pts;
  for (const p of P) best = Math.min(best, nearest(...p, r.h, best)); // the ends of the lines first: a small distance makes the rest quick
  for (let i = 1; i < P.length; i++) { const [a, b] = [P[i - 1], P[i]], n = Math.max(1, Math.ceil(span(a, b) / 4)); for (let k = 0; k <= n; k++) best = Math.min(best, nearest(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, r.h, best)); }
  return r.apart = best;
}
function checksOf(r, full) { // everything that is checked for a block: [ok | warn | no | plain, what, how it stands]. full: with the closest distance, which takes a moment for a large block
  const h = r.home, set = r.block.takeoff, c = full ? closest(r) : 100, later = 'needs a takeoff point';
  return [
    [r.near || r.route.outside || !r.checking && !r.ok ? 'no' : 'ok', 'Ground and walls', r.near ? `${areaText(r.near)} is closer than ${opts.clear} m` : r.route.outside ? 'the lines come too close outside the block' : `${c >= 100 ? '100 m or more' : `${Math.floor(c)} m`} away, at least ${opts.clear} m wanted`],
    [r.unseen.length ? 'no' : 'ok', 'Terrain', r.unseen.length ? r.unseen[0] : 'no gaps in or next to the block'],
    [r.h > r.hi + 0.05 ? 'warn' : 'ok', 'Photo detail', `${r.gsdLow.toFixed(1)} cm at the coarsest place, up to ${opts.gsd} cm wanted`],
    [few(r) ? 'warn' : 'ok', 'Photos per place', `${percent(shareOf(r) * 100)} of the block is on ${ENOUGH} or more, at least ${FEW * 100}% wanted`],
    [r.speed > r.fastest + 0.05 ? 'no' : 'ok', 'Speed', `${r.speed} m/s, up to ${(Math.floor(r.fastest * 2) / 2).toFixed(1)} m/s possible`],
    [r.trip.flights > 1 ? 'no' : set ? 'ok' : 'plain', 'Battery', r.trip.flights > 1 || set ? `${shareText(r.trip)} of one` : later],
    [!set ? 'plain' : h.error || h.climb < h.need ? 'no' : 'ok', 'RTH altitude', !set ? later : h.error || `${h.climb} m, at least ${h.need} m wanted`],
  ];
}
TIPS.checks = f => { const b = f.dataset.row === undefined ? picked : blocks[f.dataset.row], r = rowOf(b); return !r ? esc(fails.get(b) || '') : `<ul class="checks">${checksOf(r, true).map(([kind, what, text]) => `<li class="${kind}"><span><b>${what}:</b> ${esc(text)}</span></li>`).join('')}</ul><p>Not checked: power lines, radio contact, trees that the DEM does not show</p>`; };
function showPower(r) { // the numbers that matter, and one bar as long as a battery
  const { trip } = r, many = trip.flights > 1, near = trip.flights < Infinity, min = v => v.toFixed(1), left = opts.air * Math.max(1, trip.flights) - trip.minutes, pieces = PARTS.map(([kind, name, list]) => [kind, name, list.reduce((s, i) => s + trip.parts[i][1], 0) * (many && kind !== 'take' ? trip.flights : 1) / 60]);
  const list = checksOf(r), good = list.filter(c => c[0] === 'ok').length, worst = ['no', 'warn', 'plain'].find(k => list.some(c => c[0] === k)) || 'ok';
  $('power').innerHTML = `<div class="tiles three">${tile(near ? (trip.open ? '≥&nbsp;' : '') + trip.minutes.toFixed(1) : '–', 'min', 'In the air')}${tile(r.route.photos, '', 'Photos', 'As the controller counts them. The camera shoots by time, also in the turns: a faster flight takes a few more.')}<div class="${worst}" data-tip="=checks" tabindex="0" aria-label="${good} of ${list.length} checks passed"><b>${good}/${list.length}</b><span>Checks</span></div></div>
    <p class="bat${many ? ' no' : ''}"><strong data-tip="From takeoff to landing. One battery counts as ${opts.air} min in the air.${trip.open ? ' Set a takeoff point to count the way too.' : ''}">Battery ${shareText(trip)}</strong>${many && near ? ` ${trip.flights} flights` : ''}</p>${near ? `
    <div class="meter" aria-hidden="true">${pieces.map(([kind, , v]) => `<i class="${kind}" style="flex:${v.toFixed(3)}"></i>`).join('')}<i class="left" style="flex:${Math.max(0, left).toFixed(3)}"></i></div>
    <ul class="legend">${pieces.map(([kind, name, v]) => `<li class="${kind}">${name} <b>${trip.open && kind === 'go' ? '?' : min(v)}</b></li>`).join('')}<li class="left">Left <b>${trip.open ? '?' : min(left)}</b> min</li></ul>` : ''}`;
}
const wasteful = r => opts.drone !== 'p4' && !settled.has(r.block) && r.trip.parts[2][1] < r.trip.minutes * 30 && rows.some(q => q !== r && common(grow(q.block.box, NEXT_TO), r.block.box)); // less than half of the flight takes photos, and there is a neighbour
function stateOf(r, full) { // what matters most about a planned block: {kind, word, text, act: a button and what it does}. full: with the text
  const is = (kind, word, text = '', ...act) => ({ kind, word, text, act }), slow = (Math.floor(r.fastest * 2) / 2).toFixed(1);
  if (!r.checking && !r.ok) return is('no', 'No height fits', `Cut off the ${areaText(r.near)} in red, or allow ${((r.lo - r.t.bed) * r.cm).toFixed(1)} cm photos.`);
  if (r.near) return is('no', 'Too close', `${areaText(r.near)} is closer than ${opts.clear} m to the ground.`);
  if (r.route.outside) return is('no', 'Lines too close', 'Outside the block, the lines come too close to the ground. Turn them, or cut the block at its bend.');
  if (r.unseen.length) return is('no', 'Terrain missing', `${r.unseen[0]}.`);
  if (r.speed > r.fastest + 0.05) return is('no', 'Too fast', `The drone or its camera cannot follow at ${r.speed} m/s.`, `Fly ${slow} m/s`, `data-speed="${slow}"`);
  if (r.trip.flights === Infinity) return is('no', 'Too far away', 'One battery is not enough for the way there and home.');
  if (r.trip.flights > 1) return is('no', `${r.trip.flights} batteries`, `One battery is not enough. Cut it into ${r.trip.flights}.`, 'Cut in two', 'data-start="cut"');
  if (r.home?.error) return is('no', 'Move the takeoff', `${r.home.error}.`);
  if (r.home?.climb < r.home?.need) return is('no', 'RTH too low', `The way home needs ${r.home.need} m.`, `Use ${r.home.need} m`, `data-rth="${r.home.need}"`);
  if (r.h > r.hi + 0.05) return is('warn', 'Too coarse', `The lowest ground gets ${r.gsdLow.toFixed(1)} cm photos. The limit is ${opts.gsd} cm.`);
  if (few(r)) { const tip = full && moreOverlap(r); return is('warn', 'Few photos', tip ? `${tip.side}% side overlap gives ${percent(tip.share * 100)}, with ${shareText(tip.trip)} of a battery.` : 'Higher overlaps give more.', ...(tip ? [`Use ${tip.side}%`, `data-side="${tip.side}"`] : [])); }
  return r.block.takeoff ? is('ok', 'Ready') : is('plain', 'No takeoff point');
}
function showCard() {
  const b = picked, r = rowOf(b), fail = fails.get(b);
  $('card').hidden = !b || !r && !fail;
  if ($('card').hidden) return;
  const names = blocks.map(b => b.name).join('\n'), w = $('which');
  if (w.dataset.names !== names) { w.dataset.names = names; w.innerHTML = blocks.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join(''); }
  w.value = blocks.indexOf(b); $('ha').textContent = `${b.ha.toFixed(1)} ha`;
  const values = r ? { height: (r.h + r.n).toFixed(1), gsd: r.detail.toFixed(2), side: String(r.side), front: String(r.front), dir: String(r.route.dir), speed: String(r.speed), rth: r.home?.climb === undefined ? '' : String(r.home.climb) } : { height: b.height?.toFixed(1) ?? '' }, E = v => (v + r.n).toFixed(1), other = b.height !== undefined || !!r?.held;
  const own = { height: other, gsd: other, side: b.side !== undefined, front: b.front !== undefined, dir: b.dir !== undefined, speed: b.speed !== undefined, rth: b.rth !== undefined };
  for (const k in DIALS) { const box = $(`x-${k}`), input = $(`d-${k}`); box.classList.toggle('typed', !!own[k]); fill(input, values[k] ?? ''); input.disabled = !r && k !== 'height' || k === 'rth' && values.rth === ''; }
  const home0 = r?.home; document.querySelector('[for=d-rth]').dataset.tip = !home0 || home0.error ? 'Needs a takeoff point.' : `Above the takeoff point, also used as Safe Takeoff Altitude. Chosen for you: the flight height (${home0.alt} m), or ${opts.clear} m above the highest ground on the way (${home0.need} m), whichever is more.`;
  $('s-height').textContent = !r ? '' : `OH ${r.h.toFixed(1)}, suggested${other ? ` EH ${E(r.best)}` : ''}`; document.querySelector('[for=d-height]').dataset.tip = `EH is the ellipsoidal height, which the drone flies by. OH is the height above sea level, as in your DEM.${r ? ` EH = OH + geoid height, here ${r.n.toFixed(1)} m.` : ''} Turn the mouse wheel over any number to change it.`; $('s-gsd').textContent = r ? `average, coarsest ${r.gsdLow.toFixed(1)}` : '';
  for (const id of ['scale', 'power', 'more', 'flyone', 'home']) $(id).hidden = !r;
  const state = r ? stateOf(r, true) : { kind: 'no', word: 'No result', text: fail, act: [] };
  $('state').className = $('verdict').className = state.kind; $('state').textContent = state.word;
  $('verdict').hidden = !state.text; $('verdict').innerHTML = `<p>${esc(state.text)}</p>${state.act.length ? btn(...state.act) : ''}`;
  if (!r) return;
  showScale(r); showPower(r);
  const t = r.t, rough = G.dems.filter(d => d.add), p4 = opts.drone === 'p4', min = v => (v / 60).toFixed(1), [up, there, take, back, down] = r.trip.parts.map(p => min(p[1]));
  $('facts').innerHTML = [
    ['On the controller', `${r.gsd.toFixed(2)} cm, ${(r.route.length / 1000).toFixed(2)} km, ${min(r.route.pilot)} min, ${r.route.photos} photos`], ['Flight lines', `${r.route.lines}, ${r.route.spacing.toFixed(1)} m apart, a photo every ${r.route.interval.toFixed(1)} s`],
    ['Above ground', `${r.agl.map(v => Math.max(0, v).toFixed(0)).join('-')} m${r.agl[1] > LEGAL ? ', more than 400 ft' : ''}`], ['Side overlap', `${Math.max(0, r.overHigh).toFixed(0)}% over the highest ground${r.low >= 1 ? `, under ${LEAST}% on ${percent(r.low)} of the area` : ''}`],
    ['Target surface', `EH ${E(r.target)} m, ${r.above} m below the drone`], ['Ground', `EH ${E(t.bed)}-${E(t.top)} m, average ${E(t.avg)} m`], ['Minutes', `climb ${up}, ${b.takeoff ? `there ${there}, ` : ''}photos ${take}, ${b.takeoff ? `home ${back}, ` : ''}landing ${down}`],
    ['Terrain', t.share.map(([n, s]) => t.share.length > 1 ? `${n} ${percent(s * 100)}` : n).join(', ') + (rough.length && t.share.some(([n]) => rough.some(d => d.name === n)) ? `, ${TREES} m added for trees` : '')],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  $('flyone').textContent = p4 ? 'Save KML' : 'Save KMZ'; $('flyone').classList.toggle('main', p4 || state.kind === 'ok' || state.kind === 'warn' && !whyNot(r).length);
  const at = b.takeoff, z = at && heightAt(...at), home = r.home, mates = at ? blocks.filter(x => x !== b && x.takeoff && x.takeoff.every((v, i) => v === at[i])) : [];
  $('toff').textContent = !at ? 'not set' : z === null ? 'no terrain there' : `EH ${(z + (geoidAt(...at) ?? 0)).toFixed(1)} m`; $('mates').textContent = mates.length ? `shared with ${mates.length === 1 ? mates[0].name : `${mates.length} others`}` : '';
  $('settake').textContent = at ? 'Move' : 'Set on map'; $('settake').classList.toggle('main', !at); $('notoff').hidden = !at; $('toall').hidden = !at || mates.length === blocks.length - 1;
  $('ctrl').innerHTML = !home ? '' : home.error ? `<p class="bad">${esc(home.error)}</p>` : `${controllerTable(r.drone, home, aslAt(...middle(b), r.h), r.above)}
    <p class="mut">${esc(`Highest ground on the way: EH ${(home.way.z + (geoidAt(...home.way.at) ?? 0)).toFixed(0)} m. Max Altitude on the controller must be more than ${home.climb} m.`)}</p>`;
}

function show() {
  const empty = !blocks.length && !points.length && !G && !photos && !wides.length;
  if (!G) flat();
  $('welcome').hidden = !empty; $('save').hidden = empty; document.querySelector('header .btn').classList.toggle('main', empty);
  for (const [id, off] of [['csv', !rows.length], ['layer2', !rows.length], ['fly', !rows.length], ['pack', !blocks.length && !points.length], ['geo', !rows.some(r => r.near)], ['undo', !past.length], ['solid', !G]]) $(id).disabled = off;
  $('bestall').disabled = $('drone').value === 'p4' || rows.length < 2; $('bestall').textContent = busy ? 'Stop' : 'Optimise'; $('bestall').classList.toggle('main', rows.some(wasteful));
  $('besttip').dataset.tip = $('drone').value === 'p4' ? 'Not for the Phantom 4: its blocks are small so that it stays in sight.' : BEST;
  $('fly').textContent = $('drone').value === 'p4' ? 'Save all KML' : 'Save all KMZ';
  showCard(); showHeld(); showTable(); showPoints(); showKey();
  if (tool && !picked && !['new', 'gcp', 'move'].includes(tool) || tool === 'move' && !chosen) setTool(null); else showHint();
  entered = null;
}

// ---------- mission files ----------

let checks = [];
const checked = new WeakMap();
function checkAll() {
  checks = missions.map(m => {
    const mid = m.ring || m.path.map(p => p.at), c = [0, 1].map(k => mid.reduce((s, p) => s + p[k], 0) / mid.length), r = rows.find(r => r.name === m.name) || rows.find(r => contains(r.block, c)) || null, at = r?.block.takeoff, z = at ? heightAt(...at) : null, key = [opts.clear, r?.name, r?.h, r?.above, r?.drone, at, r?.home?.need].join(), old = checked.get(m);
    if (old && old.key === key && old.G === G && old.GEO === GEO) return Object.assign(old.c, { r });
    let c2;
    try { if (!G) throw new Error('Add a DEM to check this file'); c2 = { m, r, ...checkMission(m, { clear: opts.clear, plan: r, takeoff: z === null ? null : { at, z } }) }; } catch (e) { c2 = { m, r, error: e.message, notes: [e.message] }; }
    checked.set(m, { key, G, GEO, c: c2 });
    return c2;
  });
  $('missions').hidden = !missions.length;
  $('missions').innerHTML = !missions.length ? '' : `<h2>Mission files</h2><table><tbody>${checks.map((c, i) => `<tr${c.m.name === shown ? ' class="on"' : ''}><td>${btn(esc(c.m.name), `data-m="${i}"`)}</td><td${c.notes.length ? ' class="bad"' : ''}>${c.error ? 'not checked' : c.notes.length ? `${c.notes.length} problem${c.notes.length > 1 ? 's' : ''}` : 'OK'}</td></tr>`).join('')}</tbody></table>${(c => {
    if (!c) return '';
    const lines = c.error ? [] : [['Heights', c.how], ['Closest ground', `${c.close.toFixed(0)}${c.close >= Math.max(60, opts.clear + 10) ? ' m or more' : ' m'}`], ['Above ground', `${c.low.toFixed(0)}-${c.high.toFixed(0)} m`], ...(c.gap ? [['Between lines', `${c.gap.toFixed(1)} m${c.thin === null ? '' : `. ${percent(c.thin)} of the area gets less than ${LEAST}% side overlap`}`]] : []), ['Drone', c.m.drone || 'not a Mavic 3E or Matrice 4E'], ...(c.m.safe !== null ? [['Safe takeoff', `${c.m.safe} m in the file`]] : []), ['RTH altitude', c.m.rth !== null ? `${c.m.rth} m in the file` : 'not in the file. Set it on the controller']];
    return `<h2>${esc(c.m.name)}</h2>${c.notes.length ? `<ul class="bad">${c.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '<strong>The route keeps its distance from the ground</strong>'}<dl>${lines.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${c.raw ? '<p class="mut">This file still holds the height above the target surface. On the controller, set the heights shown for the block.</p>' : ''}<div class="row">${btn('Remove these files', 'data-nomission')}</div>`;
  })(checks.find(c => c.m.name === shown))}`;
}
$('missions').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if ('nomission' in b.dataset) { missions = []; shown = null; remember(); } else { shown = checks[b.dataset.m].m.name; const c = checks[b.dataset.m]; fitBox(join(c.m.path.map(p => [...p.at, ...p.at]))); }
  checkAll(); draw();
});

// ---------- editing blocks ----------

const HINT = { // the text, and what ends it
  edit: () => ['Drag a dot to move or add a corner. Right-click a white dot to delete it.', 'Done'], new: () => ['Click the corners. Click the first one again to finish.', 'Cancel'], cut: () => ['Click on one side of the block, then on the other.', 'Cancel'],
  merge: () => [`Click the block to merge with ${picked.name}.`, 'Done'], takeoff: () => [`Click where you will take off for ${picked.name}${blocks.some(b => b.takeoff) ? ', or a takeoff point that is there' : ''}.`, 'Cancel'],
  gcp: () => [`Click where ${nextName()} goes.`, 'Done'], move: () => [`Drag ${chosen?.name}, or click its new place.`, 'Cancel'], solid: () => ['Drag to turn, right-drag to move, scroll to zoom.'],
};
function showHint() { const t = tool || (scene.on ? 'solid' : null), [text, end] = t ? HINT[t]() : []; $('hint').hidden = !t; $('hint').innerHTML = t ? `<span>${esc(text)}</span>${end ? btn(end, 'data-done') : ''}` : ''; }
$('hint').addEventListener('click', e => { if ('done' in e.target.dataset) setTool(null); });
function setTool(t) {
  tool = t; draft = [];
  if (t) openTab(t === 'gcp' || t === 'move' ? 'gcps' : 'plan');
  if (t && !['takeoff', 'gcp', 'move'].includes(t)) flat(); // outlines are edited on the flat map
  $('settake').setAttribute('aria-pressed', t === 'takeoff'); $('gadd').setAttribute('aria-pressed', t === 'gcp');
  showHint();
  canvas.classList.toggle('pick', !!t && t !== 'edit');
  headroom = t ? 100 : 60;
  draw();
}
let lastTag = '', lastTime = 0;
function snapshot(tag = '') { const now = performance.now(), same = tag && tag === lastTag && now - lastTime < 1500; lastTag = tag; lastTime = now; if (!same) past.push({ blocks, points, missions, picked }); }
function change(next, pick, tag, note) { snapshot(tag); remarks = note ? [note] : []; blocks = next; picked = pick; remember(); recompute(); } // every edit goes through here, so it can be undone. note: what to say afterwards
function replace(old, list) { change(blocks.flatMap(b => b === old ? list : [b]), list[0] || null); }
function undo() {
  const p = past.pop();
  if (!p) return;
  ({ blocks, points, missions, picked } = p); chosen = null; problems = []; remarks = []; draft = []; lastTag = '';
  remember(); recompute();
}
function freeNames(base, n = 1) { const out = []; for (let i = 1; out.length < n; i++) if (!blocks.some(b => b.name === `${base}-${i}`)) out.push(`${base}-${i}`); return out; }

const handles = () => picked.polys.flat().flatMap((ring, r) => ring.slice(1).flatMap((q, i) => [{ r, i, at: ring[i] }, { r, i: i + 1, add: true, at: [(ring[i][0] + q[0]) / 2, (ring[i][1] + q[1]) / 2] }]));
function handleAt(at, only) { // a corner near the mouse, or else a small dot on an edge
  const near = handles().filter(h => pixels(h.at, at) < 11).sort((a, b) => !!a.add - !!b.add || pixels(a.at, at) - pixels(b.at, at))[0];
  return near && !(only && near.add) ? near : null;
}
page.grab = at => {
  if (tool === 'move' && chosen && pixels(chosen.at, at) < 16) { hand = { point: chosen, live: { ...chosen } }; points = points.map(p => p === chosen ? hand.live : p); chosen = hand.live; return true; }
  const h = tool === 'edit' && picked && handleAt(at);
  if (!h) return false;
  const polys = structuredClone(picked.polys), ring = polys.flat()[h.r];
  if (h.add) ring.splice(h.i, 0, h.at);
  hand = { from: picked, live: { ...picked, polys }, ring, i: h.i };
  blocks = blocks.map(b => b === picked ? hand.live : b); picked = hand.live;
  return true;
};
page.drag = at => { if (hand.point) { hand.live.at = at; return draw(); } hand.ring[hand.i] = at; if (!hand.i) hand.ring[hand.ring.length - 1] = at; draw(); }; // the first and last corner are the same one
page.drop = changed => {
  if (hand.point) { const { point, live } = hand; hand = null; points = points.map(p => p === live ? point : p); chosen = point; if (changed) { setTool(null); setPoint(point, { at: live.at }); } return draw(); }
  const { from, live } = hand;
  hand = null; blocks = blocks.map(b => b === live ? from : b); picked = from;
  if (changed) try { replace(from, [redrawn(from, live.polys)]); } catch (e) { say([`${from.name}: ${e.message}`]); }
  draw();
};
function dropCorner(h) {
  const polys = structuredClone(picked.polys), ring = polys.flat()[h.r];
  if (ring.length <= 4) return say([`${picked.name}: a block needs at least 3 corners`]);
  ring.splice(h.i, 1);
  if (!h.i) ring[ring.length - 1] = ring[0];
  replace(picked, [redrawn(picked, polys)]);
}
const copyText = async text => { await copy(text, document.createElement('button')); news(`Copied: ${text}`); };
const select = b => { if (b !== picked) { picked = b; show(); draw(); } };
function blockMenu(x, y, b, at) { // at: the place that was clicked on the map, if it was there
  select(b);
  openMenu(x, y, b.name, [
    ['Edit outline', () => setTool('edit')], ['Cut in two', () => setTool('cut')], ['Merge with…', () => setTool('merge'), { off: blocks.length < 2 }], ['Rename', () => askText(x, y, 'Name', b.name, v => replace(b, [{ ...b, name: blocks.some(q => q.name === v) ? freeNames(v)[0] : v }]))], null,
    at ? ['Take off here', () => setTakeoff(b, at)] : ['Set takeoff point', () => setTool('takeoff')], ...(at ? [['Add a GCP here', () => { openTab('gcps'); addPoint(at); }]] : [['Show on the map', () => fit([b])]]), null,
    ['Delete', () => { const i = blocks.indexOf(b), next = blocks.filter(q => q !== b); change(next, next[Math.min(i, next.length - 1)] || null); }, { bad: true }],
  ]);
}
function placeMenu(x, y, at) { // where there is no block and no point
  openMenu(x, y, '', [['Draw a block from here', () => { setTool('new'); draft = [at]; draw(); }], ['Add a GCP here', () => { openTab('gcps'); addPoint(at); }], ...(picked ? [[`Take off here for ${picked.name}`, () => setTakeoff(picked, at)]] : []), ['Copy coordinates', () => copyText(`${metres(at, 1)} (${proj.name}), ${latLon(at, 7)}`)]]);
}
function takeoffMenu(x, y, s) {
  const b = s.list.includes(picked) ? picked : s.list[0];
  openMenu(x, y, takeoffName(s), [['Move', () => { select(b); setTool('takeoff'); }, { off: s.list.length > 1 }], ['Use for all blocks', () => { const all = new Map(blocks.map(q => [q, { ...q, takeoff: s.at }])); change([...all.values()], all.get(picked)); }, { off: s.list.length === blocks.length }], null, ['Remove', () => { const all = new Map(s.list.map(q => [q, { ...q, takeoff: undefined }])); change(blocks.map(q => all.get(q) || q), all.get(picked) || picked); }, { bad: true }]]);
}
let rightAt = null; // where the right button went down: in 3D it also moves the map
canvas.addEventListener('pointerdown', e => { if (e.button === 2) rightAt = [e.clientX, e.clientY]; });
canvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  const { clientX: x, clientY: y } = e;
  if (rightAt && Math.hypot(x - rightAt[0], y - rightAt[1]) > 5) return;
  const corner = !scene.on && tool === 'edit' && picked && handleAt(world(e), true); if (corner) return dropCorner(corner);
  const hit = scene.on ? scene.aim(e) : { at: world(e) }; if (!hit) return;
  if (tool) setTool(null);
  const { at } = hit, near = (list, far) => list.map(q => [q, pixels(q.at, at)]).filter(q => q[1] < far).sort((a, b) => a[1] - b[1])[0]?.[0], p = near(points, 14), s = near(takeoffs(), 14), b = hit.block || (picked && contains(picked, at) ? picked : blocks.find(b => contains(b, at)));
  if (s) takeoffMenu(x, y, s); else if (p) pointMenu(x, y, p); else if (b) blockMenu(x, y, b, at); else placeMenu(x, y, at);
});
function redrawn(b, polys) { // the same block with another outline. Its height follows the suggestion again, unless it was set or kept
  const n = rebuilt(b.name, polys, b);
  if (!rowOf(b)?.held) n.kept = n.told = undefined;
  return n;
}
function finishDraft() {
  const ring = draft;
  if (ring.length < 3) return;
  setTool('edit');
  try { const b = makeBlock(freeNames('Block')[0], [[ring]], proj); change([...blocks, b], b); } catch (e) { say([`New block: ${e.message}`]); }
}
function cut(a, b) {
  const old = picked;
  try {
    if (old.polys.length > 1 || old.polys[0].length > 1) throw new Error('a block with holes or several parts cannot be cut this way');
    const names = freeNames(old.name, 2);
    replace(picked, splitRing(old.polys[0][0], a, b).map((ring, i) => carry(makeBlock(names[i], [[ring]], proj), { ...old, file: undefined, height: undefined, kept: undefined, told: undefined, dir: undefined })));
  } catch (e) { say([`${old.name}: ${e.message}`]); }
}
function mergeWith(b) { // the picked block and this one become one block
  const a = picked, was = [a, b].map(rowOf), name = `${a.name}+${b.name}`;
  let n; try { n = carry(makeBlock(blocks.some(x => x.name === name) ? freeNames(name)[0] : name, joined(a, b), proj), a); n.rth = higher(a.rth, b.rth); } catch (e) { return say([`${a.name} and ${b.name} cannot be merged: ${e.message}`]); }
  Object.assign(n, { file: undefined, kept: undefined, told: undefined, dir: undefined, height: a.height === b.height ? a.height : undefined, takeoff: a.takeoff || b.takeoff });
  change(blocks.flatMap(x => x === a ? [n] : x === b ? [] : [x]), n, '', () => { // said when the new block has been worked out
    const r = rowOf(n), two = was.every(w => w && Number.isFinite(w.trip.minutes)) && was.reduce((s, w) => s + w.trip.minutes, 0);
    return `${a.name} and ${b.name} are one block now${r && two && Number.isFinite(r.trip.minutes) ? `: ${r.trip.flights > 1 ? `${r.trip.flights} flights` : 'one flight'} of ${r.trip.minutes.toFixed(1)} min${r.trip.flights > 1 ? ' together' : ''} instead of two with ${two.toFixed(1)} min together` : ''}`;
  });
  setTool(blocks.length > 1 ? 'merge' : null);
}
let busy = false, halt = false, settled = new Set(); // settled: blocks for which nothing better is known
const BEST = `Fewer flights: puts neighbours together when one battery is enough and one height suits both. Every place in your outlines keeps the photos it needs. Undo brings your blocks back.`;
async function optimise() { // the same ground with fewer flights
  const was = rows, box = grow(join(was.map(r => r.block.box)), 200), cell = Math.max(4, Math.sqrt((box[2] - box[0]) * (box[3] - box[1]) / 4e5)), sum = l => l.reduce((s, r) => s + (r.trip.flights < Infinity ? r.trip.minutes : 0), 0).toFixed(1), ground = l => photoGrid(l, box, cell).n.reduce((s, v) => s + (v >= ENOUGH - 0.01), 0) * cell * cell / 1e4;
  busy = true; halt = false; setTool(null); show();
  let q, wrong; try { q = await fewerFlights(was, opts, async at => { tell(`Looking for blocks that go together: ${at}…`); await new Promise(f => setTimeout(f)); return halt; }); } catch (e) { wrong = e.message; }
  busy = false; problems = wrong ? [`The blocks could not be optimised: ${wrong}`] : []; remarks = [];
  if (wrong || was.some(r => !blocks.includes(r.block))) return recompute(); // or someone changed the blocks meanwhile
  const why = q.why.length > 1 ? `${q.why.slice(0, -1).join(', ')} or ${q.why[q.why.length - 1]}` : q.why[0], now = q.list.filter(r => !was.includes(r));
  settled = new Set(q.list.map(r => r.block));
  if (!now.length) { remarks = [`Nothing to put together${why ? `: ${why}` : ''}.`]; return recompute(); }
  const more = ground(q.list) - ground(was), gone = new Map(now.flatMap(n => n.from.map(r => [r.block, n]))), done = new Set();
  for (const n of now) if (blocks.some(b => b.name === n.name && !gone.has(b))) n.block.name = freeNames(n.name)[0];
  const moved = now.filter(r => r.moved).map(r => r.block);
  overlay = 'cover';
  change(blocks.flatMap(b => { const n = gone.get(b); if (!n) return [b]; if (done.has(n)) return []; done.add(n); return [n.block]; }), now[0].block, '', `${was.length} flights became ${q.list.length}: ${sum(q.list)}${was.some(r => r.trip.flights === Infinity) ? '' : ` instead of ${sum(was)}`} min${was.some(r => r.trip.open) ? ', without the way' : ''}${more >= 0.1 ? `, and ${more.toFixed(1)} ha more on ${ENOUGH}+ photos` : ''}.${moved.length ? ` One flight has one takeoff point, so look at where ${nameList(moved)} ${moved.length > 1 ? 'take' : 'takes'} off now.` : ''}${why ? ` The rest stays: ${why}.` : ''}`);
  fit(now.map(n => n.block));
}
page.tap = (at, near, on) => { // on: the block that was hit in the 3D view
  if (tool === 'move') { const p = chosen; setTool(null); return setPoint(p, { at }); }
  if (tool === 'gcp') return addPoint(at);
  if (!tool && near && !$('p-gcps').hidden) return choose(near);
  if (tool === 'takeoff') { const same = takeoffs().find(s => pixels(s.at, at) < 14); setTool(null); return setTakeoff(picked, same ? same.at : at); }
  if (tool === 'new') { if (draft.length > 2 && pixels(draft[0], at) < 12) return finishDraft(); draft.push(at); return draw(); }
  if (tool === 'cut') { draft.push(at); if (draft.length === 2) { const [a, b] = draft; setTool(null); cut(a, b); } return draw(); }
  const b = on || blocks.find(b => b !== picked && contains(b, at));
  if (tool === 'merge') return b && b !== picked ? mergeWith(b) : undefined;
  if (b && b !== picked) { picked = b; show(); draw(); }
};
page.hover = at => { tip = at; if (tool) draw(); };

// ---------- map ----------

function redLayer(r) { // cells too close to the ground, as a small picture that is stretched over the map
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = r.t.w; c.height = r.t.h;
  const img = g.createImageData(c.width, c.height), px = new Uint32Array(img.data.buffer);
  r.close.forEach((v, k) => { if (v) px[k] = 0xb42b25e0; });
  g.putImageData(img, 0, 0);
  return c;
}
let overlay = '', sheet = null; // overlay: what is shown in colour, 'cover' (how many photos see a place), 'fine' (size of a pixel there) or nothing. sheet: that as a picture of the part of the map that is on screen, and some more around it
const FINE = ['#3b4cc0', '#1fa3c9', '#3fae5a', '#f2cf1d', '#f07b1a', '#a3148f'], COVER = ['#f2a600', '#00b894']; // the last colour of FINE: coarser than allowed
const cmAt = up => up * DRONES[opts.drone].sensor / DRONES[opts.drone].px / DRONES[opts.drone].focal * 100;
function fineSteps() { // the classes of the photo detail end at the coarsest one allowed
  const hi = opts.gsd, lo = Math.min(...rows.map(r => Math.max(0, r.h - r.t.high) * r.cm)), step = [0.1, 0.2, 0.5, 1, 2].find(s => s >= (hi - lo) / 5) || 5;
  return { of: v => v > hi + 0.005 ? 5 : Math.max(0, 4 - Math.floor((hi - v) / step + 1e-9)), text: k => k === 5 ? `over ${hi.toFixed(1)}` : k ? `${(hi - (5 - k) * step).toFixed(1)}-${(hi - (4 - k) * step).toFixed(1)}` : `up to ${(hi - 4 * step).toFixed(1)}` };
}
function drawOverlay(u) {
  const half = [canvas.width, canvas.height].map(v => v / 2 / view.s), here = [view.x - half[0], view.y - half[1], view.x + half[0], view.y + half[1]], cell = 4 * u / view.s;
  if (sheet?.rows !== rows || sheet.kind !== overlay || sheet.G !== G || !within(here, sheet.box) || cell > sheet.cell * 2 || cell < sheet.cell / 2) {
    const box = grow(here, Math.max(...half) / 3), { w, h, n, up } = photoGrid(rows, box, cell), pic = document.createElement('canvas'), g = pic.getContext('2d'), steps = fineSteps(), colours = overlay === 'fine' ? FINE : COVER, seen = new Set(); pic.width = w; pic.height = h;
    const img = g.createImageData(w, h), px = new Uint32Array(img.data.buffer), ink = colours.map(c => (overlay === 'fine' ? 0xa6 : c === COVER[0] ? 0x90 : 0x78) * 2 ** 24 + parseInt(c.slice(5, 7) + c.slice(3, 5) + c.slice(1, 3), 16));
    n.forEach((v, k) => { if (v < 3) return; const c = overlay === 'fine' ? steps.of(cmAt(up[k])) : +(v >= ENOUGH - 0.01); px[k] = ink[c]; seen.add(c); }); g.putImageData(img, 0, 0);
    sheet = { rows, kind: overlay, G, box, cell, pic, w, h, n, up, seen, steps }; showKey();
  }
  ctx.drawImage(sheet.pic, sx(sheet.box[0]), sy(sheet.box[3]), sheet.w * sheet.cell * view.s, sheet.h * sheet.cell * view.s);
}
function sheetAt([x, y]) { // {n: photos, cm: size of a pixel} at a place, as shown in colour; null where there is nothing
  if (!overlay || !sheet) return null;
  const i = Math.floor((x - sheet.box[0]) / sheet.cell), j = Math.floor((sheet.box[3] - y) / sheet.cell), k = j * sheet.w + i;
  return i < 0 || j < 0 || i >= sheet.w || j >= sheet.h || sheet.n[k] < 1 ? null : { n: sheet.n[k], cm: cmAt(sheet.up[k]) };
}
page.value = at => { const q = sheetAt(at); return !q ? '' : `<strong>${overlay === 'fine' ? `${q.cm.toFixed(1)}&nbsp;cm` : `${Math.round(q.n)} photo${Math.round(q.n) === 1 ? '' : 's'}`}</strong>`; }; // for the box with the place under the mouse
function drawNumbers(u) { // the photo detail in figures, at even distances. They stand still when the map is moved
  const far = [5, 8, 12, 20, 30, 50, 75, 120, 200, 300, 500, 800, 1200, 2000, 3000, 5000].find(m => m * view.s > 54 * u) || 1e4, [a, b] = [view.x - canvas.width / 2 / view.s, view.y - canvas.height / 2 / view.s];
  for (let x = Math.ceil(a / far) * far; sx(x) < canvas.width; x += far) for (let y = Math.ceil(b / far) * far; sy(y) > 0; y += far) {
    const q = sheetAt([x, y]), [X, Y] = [sx(x), sy(y)];
    if (q && q.n >= 3 && blocks.some(b => contains(b, [x, y])) && !taken.some(t => t[0] < X + 14 * u && t[2] > X - 14 * u && t[1] < Y + 8 * u && t[3] > Y - 10 * u)) label(q.cm.toFixed(1), X, Y + 4 * u, 12.5);
  }
}
function showKey() { // what the lines and colours on the map mean, as far as they are on it
  const r = rowOf(picked), c = checks.find(c => c.m.name === shown), on = !scene.on && overlay, item = ([kind, text, colour]) => `<li class="${kind}"${colour ? ` style="--c:${colour}"` : ''}>${text}</li>`;
  for (const [id, kind] of [['cover', 'cover'], ['fine', 'fine']]) { $(id).disabled = !rows.length; $(id).setAttribute('aria-pressed', on === kind); }
  $('key').hidden = scene.on || !blocks.length; if ($('key').hidden) return;
  $('key').innerHTML = [['edge', 'Flight outline'], ...(r && !c ? [['line', 'Flight lines']] : []), ...(c ? [['mission', 'Lines of the mission file']] : []), ...(r?.block.takeoff && !c ? [['way', 'Way there and home']] : []), ...(rows.some(r => r.near) ? [['near', `Closer than ${opts.clear} m`]] : []),
    ...(on === 'cover' ? [['title', 'Photos per place'], ['', `${ENOUGH} or more`, COVER[1]], ['', '3 or 4', COVER[0]]] : on === 'fine' && sheet?.kind === 'fine' && sheet.seen.size ? [['title', 'Photo detail (cm)'], ...[...sheet.seen].sort().map(k => ['', sheet.steps.text(k), FINE[k]])] : [])].map(item).join('');
}
function drawMission(c, u) {
  const line = (pts, w, col) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))); ctx.lineWidth = w * u; ctx.strokeStyle = col; ctx.stroke(); }, at = c.m.path.map(p => p.at);
  ctx.lineJoin = 'round'; line(at, 4.5, '#fff'); line(at, 2.2, '#0a7d2c');
  for (const [a, b] of c.bad || []) line([a, b], 6, '#e0252b');
  spot(at[0], 6, '#0a7d2c'); label('Start', sx(at[0][0]), sy(at[0][1]) - 11 * u);
}
page.paint = u => {
  if (scene.on) return scene.paint(u);
  drawBase();
  if (overlay && rows.length) drawOverlay(u);
  for (const r of rows) if (r.near) ctx.drawImage(r.red ||= redLayer(r), sx(r.t.X), sy(r.t.Y), r.t.w * G.cell * view.s, r.t.h * G.cell * view.s);
  drawBlocks([picked]);
  const r = rows.find(r => r.block === picked), c = checks.find(c => c.m.name === shown);
  if (r?.near && (picked.box[2] - picked.box[0]) * view.s > 90 * u) { spot(r.t.at, 8, null, '#fff', 5); spot(r.t.at, 8, null, '#c0151b'); label('Worst spot', sx(r.t.at[0]), sy(r.t.at[1]) - 14 * u); }
  if (c) drawMission(c, u);
  drawPoints($('p-gcps').hidden ? null : chosen, !$('p-gcps').hidden);
  const w = !c && r?.route;
  if (w) {
    const line = (pts, wide, col) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))); ctx.lineJoin = 'round'; ctx.lineWidth = wide * u; ctx.strokeStyle = col; ctx.stroke(); };
    line(w.pts, 3.4, 'rgba(255,255,255,.85)'); line(w.pts, 1.5, '#0b4f94'); for (const s of w.pieces) line(s, 5, '#e0252b');
    if (picked.takeoff) { dashed(picked.takeoff, w.pts[0]); dashed(w.pts[w.pts.length - 1], picked.takeoff); }
    spot(w.pts[0], 5, '#0b4f94'); label('Start', sx(w.pts[0][0]), sy(w.pts[0][1]) - 10 * u);
  }
  for (const s of takeoffs()) { spot(s.at, s.list.includes(picked) ? 8 : 6, '#111'); label(takeoffName(s), sx(s.at[0]), sy(s.at[1]) - 13 * u); }
  if (overlay === 'fine' && rows.length) drawNumbers(u);
  drawConv();
  if (tool === 'edit' && picked) for (const h of handles()) h.add ? spot(h.at, 4, '#0b4f94', '#fff', 1.5) : spot(h.at, 7, '#fff', '#0b4f94', 3);
  if (draft.length) {
    const line = tip ? [...draft, tip] : draft;
    for (let i = 1; i < line.length; i++) dashed(line[i - 1], line[i]);
    for (const p of draft) spot(p, 6, '#fff', '#0b4f94', 3);
  }
  if (extent()) drawScale();
};

// ---------- events ----------

$('files').addEventListener('change', async e => { const list = [...e.target.files]; e.target.value = ''; await take(list); });
$('one').addEventListener('change', async e => { const list = [...e.target.files], want = e.target.dataset.want; e.target.value = ''; await take(list, want); });
for (const type of ['dragover', 'dragleave', 'drop']) document.addEventListener(type, e => {
  e.preventDefault(); document.body.classList.toggle('over', type === 'dragover');
  if (type !== 'drop') return;
  if ([...e.dataTransfer.items].some(i => i.webkitGetAsEntry?.()?.isDirectory)) return say(['Folders cannot be dropped. Open the folder, select the files in it and drop those']);
  take([...e.dataTransfer.files]);
});
let timer;
$('opts').addEventListener('input', e => {
  if (e.target.id === 'drone') $('air').value = DRONES[e.target.value].air;
  if (['drone', 'gsd', 'safe'].includes(e.target.id)) for (const r of rows) if (!r.held) r.block.kept = r.block.told = undefined; // these decide what is suggested: heights that follow the suggestion go on following it
  clearTimeout(timer); timer = setTimeout(() => { remember(); recompute(); }, 250);
});
$('air').addEventListener('change', () => { if ($('air').value === '') $('air').value = DRONES[$('drone').value].air; });
$('opts').addEventListener('submit', e => e.preventDefault());
const pick = (b, move = true) => { picked = b; show(); showHint(); if (move) fit([b]); else draw(); };
$('table').addEventListener('click', e => {
  const { i, auto, t } = e.target.closest('button')?.dataset || {}, b = blocks[i ?? auto ?? t];
  if (!b) return;
  if (auto) return setHeight(b);
  pick(b, !t);
  if (i) $('scroll').scrollTo({ top: 0, behavior: 'smooth' });
  if (t && !b.takeoff) setTool('takeoff');
  if (t) fitBox(b.takeoff ? join([b.box, [...b.takeoff, ...b.takeoff]]) : b.box);
});
$('table').addEventListener('focusin', e => { const b = blocks[e.target.dataset.h]; if (b && b !== picked) pick(b, false); });
$('which').addEventListener('change', e => pick(blocks[e.target.value]));
for (const [box, keys] of [['dials', ['height', 'gsd']], ['dials2', ['side', 'front', 'dir', 'speed', 'rth']]]) $(box).innerHTML = keys.map(k => [k, DIALS[k]]).map(([k, [label, unit, step, , tip]]) => `<div class="dial" id="x-${k}"><div class="cap"><label for="d-${k}"${tip !== undefined ? ` data-tip="${tip}"` : ''}>${label}</label>${btn('↺', `data-undial="${k}" aria-label="${label}: back to automatic" title="Back to automatic"`)}</div><div class="num"><input id="d-${k}" data-dial="${k}" type="number" step="${step}"><span>${unit}</span></div>${k === 'height' || k === 'gsd' ? `<p id="s-${k}"></p>` : ''}</div>`).join('');
function enter(f) { // a number was typed or turned, at the top or in the table
  const v = f.value.trim() === '' ? undefined : Number(f.value);
  entered = f;
  if (f.dataset.dial) setDial(f.dataset.dial, v); else if (f.dataset.h) { const b = blocks[f.dataset.h]; if (b !== picked) pick(b, false); setHeight(b, v, `${b.name} height`); }
}
$('scroll').addEventListener('change', e => { if (e.target.dataset.dial || e.target.dataset.h) enter(e.target); });

// The mouse wheel turns every number with the mouse on it, no click needed. Scrolling the page must not change a number that happens to come under the mouse: such a field only
// takes the wheel after the mouse itself has moved, and a turn that began as scrolling stays scrolling until the wheel has rested.
let over = null, turning = null, rolled = 0, lastTurn = 0, mouse = null, travel = Infinity; // over: the field that takes the wheel. turning: the field of this turn, or 'page'. travel: how far the mouse went since the page was scrolled
const aim = f => { if (f === over) return; over?.classList.remove('turn'); over = f; f?.classList.add('turn'); };
$('scroll').addEventListener('pointermove', e => {
  const far = mouse ? Math.hypot(e.screenX - mouse[0], e.screenY - mouse[1]) : 0; // 0: the page moved below the mouse
  if (mouse && !far) return;
  mouse = [e.screenX, e.screenY]; travel += far;
  if (travel > 8) aim(e.target.closest('input[type=number],input[type=range]'));
});
$('scroll').addEventListener('pointerleave', () => aim(null));
$('scroll').addEventListener('wheel', e => {
  if (e.ctrlKey) return; // zooms the page
  const now = performance.now(), f = over || (e.target === document.activeElement && e.target.matches('input[type=number],input[type=range]') ? e.target : null);
  if (now - lastTurn > 350 || turning !== 'page' && !turning?.isConnected) { turning = f && !f.disabled && (f.value !== '' || f.placeholder) ? f : 'page'; rolled = 0; }
  lastTurn = now;
  if (turning === 'page') { travel = 0; return aim(null); }
  e.preventDefault();
  const by = e.deltaY * (e.deltaMode ? 40 : 1);
  rolled = Math.sign(rolled) === Math.sign(by) ? rolled + by : by;
  if (Math.abs(rolled) < 40) return; // a mouse wheel gives 100 per notch, a touchpad many small ones
  turn(turning, rolled < 0 ? 1 : -1); rolled = 0;
}, { passive: false });
function turn(f, n) { // one step up or down
  const { dial, h, wheel } = f.dataset, step = dial ? DIALS[dial][3] : Number(wheel || f.step) || 1, v = Number(f.value === '' ? f.placeholder : f.value) + n * step, to = Math.min(f.max === '' ? Infinity : +f.max, Math.max(f.min === '' ? -Infinity : +f.min, v));
  f.value = +to.toFixed(4);
  if (f.id === 'slide') setHeight(picked, +f.value, `${picked.name} height`); else if (dial || h) enter(f); else f.dispatchEvent(new Event('input', { bubbles: true }));
}
$('slide').addEventListener('input', e => { if (picked) setHeight(picked, +e.target.value, `${picked.name} height`); });
$('card').addEventListener('click', e => { const { undial, side, speed, rth, start } = e.target.dataset; if (undial) setDial(undial); if (side) setDial('side', +side); if (speed) setDial('speed', +speed); if (rth) setDial('rth', +rth); if (start) setTool(start); });
$('go').addEventListener('click', () => { const at = picked.takeoff; fitBox(scene.on && at ? join([picked.box, [...at, ...at]]) : picked.box); });
function flat() { if (scene.on) { scene.close(); $('solid').textContent = '3D'; showHint(); showKey(); draw(); } } // back to the flat map
function toSolid(box) { setTool(null); if (scene.open(box)) { $('solid').textContent = '2D'; showHint(); showKey(); draw(); if (scene.why) { scene.why = ''; recompute(); } } else say([scene.why]); }
$('solid').addEventListener('click', () => { // the same part as on the flat map
  if (scene.on) return flat();
  const w = canvas.width / view.s * 0.3, h = canvas.height / view.s * 0.3, x = Math.min(G.x0 + G.w * G.cell, Math.max(G.x0, view.x)), y = Math.min(G.y1, Math.max(G.y1 - G.h * G.cell, view.y));
  toSolid([x - w, y - h, x + w, y + h]);
});
$('status').addEventListener('click', e => { if (e.target.closest('[data-shut]')) hush(); });
$('scroll').addEventListener('scroll', () => { $('tip').hidden = true; });
$('settake').addEventListener('click', () => setTool(tool === 'takeoff' ? null : 'takeoff')); $('draw').addEventListener('click', () => setTool(tool === 'new' ? null : 'new'));
$('bmenu').addEventListener('click', () => { const r = $('bmenu').getBoundingClientRect(); blockMenu(r.right - 150, r.bottom + 4, picked); });
$('table').addEventListener('contextmenu', e => { const tr = e.target.closest('tbody tr'); if (!tr || e.target.matches('input')) return; e.preventDefault(); blockMenu(e.clientX, e.clientY, blocks[tr.rowIndex - 1]); });
function slim(on) { document.body.classList.toggle('slim', on); $('slim').setAttribute('aria-expanded', !on); $('slim').dataset.tip = on ? 'Show the panel' : 'Hide the panel'; $('slim').setAttribute('aria-label', $('slim').dataset.tip); try { localStorage.setItem('uav-slim', on ? '1' : ''); } catch { /* private window */ } } // the panel can be put away
$('slim').addEventListener('click', () => slim(!document.body.classList.contains('slim')));
const NARROW = 360, MAPLEAST = 320; // px that the panel and the map keep
function widen(w) { // the width of the panel, null for the normal one. It is kept
  if (w === null) document.body.style.removeProperty('--side'); else document.body.style.setProperty('--side', `clamp(${NARROW}px,${Math.round(w)}px,calc(100vw - ${MAPLEAST}px))`);
  for (const [k, v] of [['now', $('panel').offsetWidth], ['min', NARROW], ['max', innerWidth - MAPLEAST]]) $('grip').setAttribute(`aria-value${k}`, v);
  try { if (w === null) localStorage.removeItem('uav-side'); else localStorage.setItem('uav-side', Math.round(w)); } catch { /* private window */ }
}
const wider = v => widen(Math.max(NARROW, Math.min(innerWidth - MAPLEAST, v)));
$('grip').addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); $('grip').focus({ preventScroll: true }); $('grip').setPointerCapture(e.pointerId); document.body.classList.add('wider'); });
$('grip').addEventListener('pointermove', e => { if ($('grip').hasPointerCapture(e.pointerId)) wider(e.clientX); });
$('grip').addEventListener('lostpointercapture', () => document.body.classList.remove('wider'));
$('grip').addEventListener('dblclick', () => widen(null));
$('grip').addEventListener('keydown', e => { const by = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (by) wider($('panel').offsetWidth + by); else if (e.key === 'Home') widen(null); else return; e.preventDefault(); });
$('notoff').addEventListener('click', () => setTakeoff(picked, undefined));
$('toall').addEventListener('click', () => { const at = picked.takeoff, all = new Map(blocks.map(b => [b, { ...b, takeoff: at }])); change([...all.values()], all.get(picked)); });
$('undo').addEventListener('click', undo);
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select')) return;
  if (e.key === 'Escape') setTool(null);
  if (e.key === 'Enter' && tool === 'new') { e.preventDefault(); finishDraft(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
});
$('zin').addEventListener('click', () => zoom(1.6)); $('zout').addEventListener('click', () => zoom(1 / 1.6));

$('pack').addEventListener('click', async () => {
  tell('Making the field package…');
  const all = [...blocks.map(b => b.box), ...[...points.map(p => p.at), ...takeoffs().map(s => s.at)].map(p => [...p, ...p])], day = new Date().toLocaleDateString('en-CA').replace(/-/g, '');
  const out = await makePack({ title: day, box: grow(join(all), 1000), clear: opts.clear, options: form(), points: points.map(({ name, at, eh }) => ({ name, at, eh })), blocks: blocks.map(b => { const r = rows.find(r => r.block === b); return { name: b.name, polys: b.polys, own: b.height, set: settingsOf(b), takeoff: b.takeoff, ...(r ? { h: r.h, target: r.target, above: r.above, gsd: r.gsd, drone: r.drone, side: r.side, heights: opts.heights, ok: !r.unseen.length && !r.route.outside && (r.checking ? !r.notes.length : r.ok) } : {}) }; }) });
  save(`field_${day}.fieldpack`, out);
  news(`Saved field_${day}.fieldpack (${(out.size / 1e6).toFixed(0)} MB). Send it to the phone.`);
});
async function fly(list) { // mission files, or KML for the Phantom 4, one per block
  const files = [], left = [], names = new Set(), p4 = opts.drone === 'p4';
  for (const r of list) {
    const no = p4 ? [] : whyNot(r);
    let name = p4 ? safeName(r.name) : routeName(r.name); for (let i = 2; names.has(name); i++) name = `${name.replace(/-\d+$/, '')}-${i}`;
    if (no.length) { left.push(`${r.name}: ${no.join(', and ')}`); continue; }
    try { files.push(p4 ? [`${name}.kml`, toKml(name, [{ ...r.block, h: r.h }]), 'application/vnd.google-earth.kml+xml'] : [`${name}.kmz`, new Blob([await toKmz(r, opts)], { type: 'application/vnd.google-earth.kmz' })]); names.add(name); } catch (e) { left.push(`${r.name}: ${e.message}`); }
  }
  for (const f of files) { save(...f); await new Promise(f => setTimeout(f, 200)); } // too many downloads at once and the browser drops some
  say(left.length ? left.map(t => `Not written. ${t}`) : [], '', !files.length ? '' : `Saved ${files.map(f => esc(f[0])).join(', ')}. ${p4 ? 'Put them on the SD card, in the folder DJI/KML.' : 'Copy to the microSD card, then on the controller: Flight Route, Import Route.'}`);
}
$('fly').addEventListener('click', () => fly(rows));
$('flyone').addEventListener('click', () => fly([rowOf(picked)]));
$('bestall').addEventListener('click', () => { if (busy) halt = true; else optimise(); });
for (const id of ['cover', 'fine']) $(id).addEventListener('click', () => { overlay = scene.on || overlay !== id ? id : ''; flat(); show(); draw(); }); // they are drawn on the flat map
$('layer2').addEventListener('click', () => save('blocks.geojson', toLayer(rows), 'application/geo+json'));
$('csv').addEventListener('click', () => save('flight_heights.csv', toCsv(rows, opts), 'text/csv'));
$('geo').addEventListener('click', () => save('too_close.geojson', toNearLayer(rows), 'application/geo+json'));

(async () => {
  if (tooOld) return say(['This browser is too old. Use a current Chrome, Edge or Safari']);
  $('drone').innerHTML = Object.entries(DRONES).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('');
  await loadEgm(EGM96);
  try { await restore(); } catch (e) { problems.push(`The saved work could not be opened: ${e.message}`); }
  shadeOf = '';
  if ($('air').value === '') $('air').value = DRONES[$('drone').value].air;
  try { slim(localStorage.getItem('uav-slim') === '1'); widen(+localStorage.getItem('uav-side') || null); } catch { slim(false); }
  setTool(null); showConvert();
  await recompute();
  fit();
  if (location.protocol.startsWith('http')) navigator.serviceWorker?.register('sw.js').catch(() => {}); // from then on it also opens without a network
})();
