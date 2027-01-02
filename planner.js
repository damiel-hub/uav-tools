'use strict';
// The planner: loads the user's data, edits blocks, works out flight heights, checks mission files, makes the field package.
if (matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600 && location.hash !== '#planner') location.replace('field.html'); // on a phone, open the field app

let rows = [], fails = new Map(), opts = null, runId = 0; // results, blocks without a result and why, and the settings they were made with
let missions = [], shown = null;          // mission files, and the one drawn on the map
let tool = null, draft = [], tip = null;  // tool in use, positions clicked so far, mouse position
let hand = null;                          // vertex being dragged {from, live, ring, i}
let layers = [], demFiles = []; // the DEMs as layers (see data.js), and their files as long as the page is open: they are needed again when a block lies outside the part that was read
let problems = [], remarks = [];
const past = [];                          // for undo: how things were before each step
let others = [];                          // blocks that are selected together with the picked one, with Shift
let shut = false;                         // the block was closed, so none is picked by itself
let usual = { drone: 'm3e', heights: 'asl' }; // what a new block gets: the last ones that were chosen
let earlier = null;                       // work saved by a version that had other rules for the suggested height: {clear, lid}. Its heights are worked out once more and kept
// What was set for one block (OWN in core.js) is stored with it: .height, .side, .front, .dir, .speed, .takeoff, .rev. What is missing is worked out or comes from the settings

function save(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = s => s.replace(/[\\/:*?"<>|]/g, '_');
const tell = text => say([], text);

// ---------- data ----------

const keep = { // what is kept in this browser
  work: () => store.set('planner:work', { crs: crsKey(proj), blocks: blocks.map(b => [b.name, b.polys, b.file, b.height, b.takeoff, settingsOf(b)]), points, missions, catchments, titles, sat, folded: [...folded], hidden: [...hidden], options: form() }),
  terrain: async (...names) => { for (const l of layers) if (names.includes(l.name)) await store.set(`planner:dem:${l.name}`, l.z); await store.set('planner:terrain', { list: layers.map(({ z, ...l }) => l) }); }, // names: layers with new heights
  geoid: () => store.set('planner:geoid', GEO ? { ...GEO, crs: crsKey(GEO.crs) } : undefined),
  photo: async (...names) => { for (const p of photos) if (names.includes(p.name)) await store.set(`planner:photo:${p.name}`, p); await store.set('planner:photos', photos.map(({ name, off }) => ({ name, off }))); }, // names: new photos
  wide: () => store.set('planner:wide', wides.length ? wides.map(({ src, ...g }) => g) : undefined),
};
const remember = () => keep.work().catch(() => {});
const settingsOf = b => ({ side: b.side, front: b.front, dir: b.dir, speed: b.speed, kept: b.kept, told: b.told, rth: b.rth, rev: b.rev, drone: b.drone, heights: b.heights, group: b.group });
const rebuilt = (name, polys, own) => carry(makeBlock(name, own.mine?.polys || polys, proj), own.mine ? { ...own, dir: own.mine.dir, told: undefined } : own); // a stored block. .mine: the user's own outline, where version 5 had put another one in its place that could miss some ground
const quietly = p => p.catch(() => problems.push('This browser has no room to keep the data, so add it again next time'));

async function restore() {
  const w = await store.get('planner:work');
  if (w?.crs) proj = crsFrom(w.crs);
  const g = await store.get('planner:geoid'), t = await store.get('planner:terrain'); if (g) GEO = { ...g, crs: crsFrom(g.crs) };
  photos = (await Promise.all((await store.get('planner:photos') || []).map(async l => { const p = await store.get(`planner:photo:${l.name}`); return p && { ...p, off: l.off }; }))).filter(Boolean);
  const single = await store.get('planner:photo'); if (single?.levels) { photos = [...photos, { ...single, name: single.name || 'Photo' }]; await keep.photo(photos[photos.length - 1].name); await store.set('planner:photo', undefined); } // there was only one before
  wides = (await store.get('planner:wide') || []).map(g => ({ ...g, src: new Uint8Array(g.z.length) }));
  if (t?.z) { layers = split(t); await keep.terrain(...layers.map(l => l.name)); } // kept by the first version, as one piece
  else layers = (await Promise.all((t?.list || []).map(async l => ({ ...l, z: await store.get(`planner:dem:${l.name}`) })))).filter(l => l.z?.length === l.w * l.h);
  if (w) {
    if (w.blocks[0]) anchor = proj.toLonLat(...w.blocks[0][1][0][0][0]);
    blocks = w.blocks.map(([name, polys, file, height, takeoff, own]) => rebuilt(name, polys, { file, height, ...own, takeoff: takeoff || w.takeoff?.at })); // the first version had one takeoff point for all blocks
    const back = w.blocks.filter(b => b[5]?.mine).length; if (back) first = remarks.push(`${back === 1 ? 'One outline that was' : `${back} outlines that were`} optimised with the last version ${back === 1 ? 'is yours again, because it' : 'are yours again, because they'} could miss some ground. Optimise all blocks now works another way`);
    if (w.options?.safe === undefined && w.options?.margin === undefined) earlier = { clear: +w.options?.clear || 30, lid: w.options?.approved ? undefined : LEGAL };
    points = w.points; missions = w.missions || []; catchments = w.catchments || []; Object.assign(sat, w.sat); for (const [set, list] of [[folded, w.folded], [hidden, w.hidden]]) for (const id of list || []) set.add(id); titles = w.titles || {}; setForm(w.options);
  }
  G = compose(layers, around()); setAnchor();
}

function around() { // the blocks, points and takeoff points, and AROUND metres more, and the catchments; null without any
  const spots = [...points.map(p => p.at), ...blocks.flatMap(b => b.takeoff ? [b.takeoff] : [])], list = [...blocks.map(b => b.box), ...spots.map(p => [...p, ...p])];
  const all = more => join([...(list.length ? [grow(join(list), AROUND)] : []), ...catchments.map(c => grow(c.box, c.open ? more : RIM))]);
  return !list.length && !catchments.length ? null : all(BEYOND.find(m => cellsIn(all(m)) <= MOST_CELLS) ?? RIM);
}
function unread() { // the DEMs that have more of a catchment than was read, and whose files are no longer at hand
  const slack = 5 * CELL, list = catchments.filter(c => !c.big); if (!list.length || !G) return [];
  const want = join(list.map(c => grow(c.box, c.open ? BEYOND[0] : RIM)));
  const g = boxOf(G), side = i => i < 2 ? want[i] < g[i] - slack : want[i] > g[i] + slack; // where the terrain is too short
  return layers.filter(l => !l.off && !demFiles.some(d => d.name === l.name)).filter(l => { const has = boxOf(l), all = l.whole || wides.filter(w => w.name === l.name).map(wideBox)[0], need = all && common(want, all); return all ? need && !within(need, has, slack) : [0, 1, 2, 3].some(i => side(i) && Math.abs(has[i] - g[i]) <= slack); }); // .whole: how far the file goes. Earlier versions did not keep that: then a DEM that ends just where all of the terrain ends was probably cut off there
}
function moveCatchments(old) { if (!catchments.length || sameCrs(old, proj)) return; const go = p => proj.fromLonLat(...old.toLonLat(...p)); catchments = catchments.map(c => { const rings = c.rings.map(r => r.map(go)), xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]); return { ...c, at: go(c.at), rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; }); }
function partOf(d) { // which part of a DEM to read: all of it when that is not too much, or else what lies around the blocks and under the other DEMs
  const near = around(), rest = layers.filter(l => l.name !== d.name).map(boxOf), base = near || rest.length ? join([...(near ? [near] : []), ...rest]) : null, own = outline(d);
  if (near && heavy(d) && common(near, own) && cellsIn(near) <= MOST_CELLS) return near;
  if (cellsIn(base ? join([base, own]) : own) <= MOST_CELLS) return own;
  if (base && cellsIn(base) <= MOST_CELLS) return base;
  if (!near) return null; // nothing planned yet: the overview is enough
  if (cellsIn(near) > MOST_CELLS) throw new Error(catchments.length ? 'The blocks and the catchment are too far apart to load in one go. Remove the catchment: right-click inside it' : 'The blocks are too far apart to load in one go. Plan them in separate groups');
  return near;
}
const enough = d => { const l = layers.find(l => l.name === d.name), want = around() && common(around(), outline(d)); return !!l && (!want || within(want, boxOf(l), 5 * CELL)); }; // is everything around the blocks read
const heavy = d => d.t.levels[0].w * d.t.levels[0].h > 6e8; // a very fine file takes minutes to read whole
let loading = null; // one at a time, or a DEM would be read twice when a block is drawn while it is being read
async function loadTerrain() { while (loading) await loading; loading = readMissing(); try { return await loading; } finally { loading = null; } }
async function readMissing() { // the parts of the DEMs that are needed and not there yet → the names of those that were read
  const fresh = [];
  for (const d of demFiles) if (cellsIn(outline(d)) > MOST_CELLS && !wides.some(g => g.name === d.name)) try { wides.push(await readWide(d, tell)); shadeOf = ''; await quietly(keep.wide()); } catch (e) { problems.push(`${d.name}: ${e.message}`); }
  for (const d of [...demFiles].sort(rank)) if (!enough(d)) {
    try {
      const part = partOf(d); if (!part) continue;
      const l = await readLayer(d, part, tell), old = layers.find(l => l.name === d.name);
      if (!demFiles.includes(d)) continue; // it was taken out meanwhile
      if (l) { l.whole = outline(d); const rest = layers.filter(l => l !== old), was = old || d.was; layers = was ? [...rest, { ...l, ...(old ? { kind: old.kind } : {}), first: was.first, off: was.off }] : slotIn(rest, l); fresh.push(d.name); } else if (!old) { demFiles = demFiles.filter(f => f !== d); problems.push(`${d.name} has no data around your blocks`); }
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

const waiting = []; let taking = null; // files that are added while others are still being read wait for their turn
function take(list, want) { // want: the kind the user chose, or nothing
  if (!list.length || tooOld) return;
  waiting.push([list, want]);
  return taking ||= (async () => { problems = []; const added = []; try { while (waiting.length) try { await takeOne(...waiting.shift(), added); } catch (e) { problems.push(e.message); await recompute(); } } finally { taking = null; } })();
}
async function takeOne(list, want, added) { // added: what came in so far, also from the files before
  tell('Reading files…'); remarks = [];
  const rasters = [], other = [];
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
  const dems = rasters.filter(d => d.use === 'dem'), shots = rasters.filter(d => d.use === 'photo'), geoid = rasters.filter(d => d.use === 'geoid').pop();
  try {
    if (geoid) { tell(`Reading ${geoid.name}…`); GEO = await readGeoid(geoid); await quietly(keep.geoid()); added.push(`${geoid.name} (geoid)`); if (layers.some(l => l.kind === 'eh')) await relay(); }
    if (dems.length) {
      const other = d => !dems.some(n => n.name === d.name); // the same name again replaces the old one
      for (const d of dems) d.was = layers.find(l => l.name === d.name); // it keeps its place in the list
      demFiles = [...demFiles.filter(other), ...dems]; layers = layers.filter(other); wides = wides.filter(other);
      if (!layers.length) { const d = [...dems].sort(rank)[0], before = proj; proj = d.crs || localCrs(d.t.x0 + d.t.levels[0].w * d.t.res[0] / 2, d.t.y1 - d.t.levels[0].h * d.t.res[1] / 2); reproject(before); if (!sameCrs(before, proj)) { wides = []; moveCatchments(before); } } // the first DEM decides the projection
    }
    const fresh = await loadTerrain();
    if (dems.length && !fresh.length) await relay();
    const close = [...layers].sort(rank).filter(l => l.res < 10);
    added.push(...dems.filter(d => fresh.includes(d.name) || wides.some(g => g.name === d.name)).map(d => `${d.name} (terrain)`));
    const bits = dems.filter(d => { const l = layers.find(l => l.name === d.name); return heavy(d) && l && !wides.some(g => g.name === d.name) && !within(outline(d), boxOf(l), 5 * CELL); }); if (bits.length) remarks.push(`${nameList(bits)}: very fine, so only the part around your blocks was read`);
    if (dems.some(d => wides.some(g => g.name === d.name))) remarks.push('It is large, so all of it is on the map as an overview, and in full detail only around your blocks. Right-click the map and draw a block to load the detail there');
    const guess = onlyAssumed(dems.map(d => d.name)); if (guess.length) remarks.push(`${nameList(guess)}: read as OH. The name does not say EH or OH, and there is nothing here to check it with. If it is EH, change that under Data`);
    if (dems.length && close.length > 1) remarks.push(`Where the DEMs overlap, ${close[0].name} is used, and the others fill its gaps. Drag them under Data to change that`);
  } catch (e) { problems.push(e.message); }
  for (const d of shots) try { // the newer survey lies on top. The same name again replaces the old one
    const p = await buildPhoto(d, tell), old = photos.findIndex(q => q.name === p.name), rest = photos.filter(q => q.name !== p.name), at = old >= 0 ? old : rest.findIndex(q => epoch(q) <= epoch(p));
    photos = [...rest]; photos.splice(at < 0 ? rest.length : at, 0, p); await quietly(keep.photo(p.name)); added.push(`${p.name} (photo)`);
  } catch (e) { problems.push(`${d.name}: ${e.message}`); }
  picked = first && blocks.find(b => b.name === first.name) || blocks.find(b => b.name === picked?.name) || null;
  remember();
  await recompute(added.length ? `Added: ${added.join(', ')}` : '');
  fit(r.blocks.length ? blocks.filter(b => r.blocks.some(n => n.name === b.name)) : null);
}

async function usePack(f) { // adds what is in the package to what is already here
  const old = { G, GEO, photos, proj }, head = await openPack(await f.arrayBuffer()), now = Date.now(), parts = [G && 'terrain', GEO && 'geoid', ...count(photos.length, 'photo')].filter(Boolean), shots = photos.map((p, i) => ({ ...p, name: p.name || `Photo ${i + 1}` }));
  shadeOf = ''; reproject(old.proj); moveCatchments(old.proj);
  if (!GEO || old.GEO?.name === GEO.name) GEO = old.GEO || GEO; // the package only holds the part of the geoid around its area
  if (!sameCrs(old.proj, proj) && layers.length) { remarks.push('The package uses another map projection, so it replaced the earlier terrain'); layers = []; demFiles = []; wides = []; }
  const packed = G ? split(G) : [];
  for (const [i, l] of packed.entries()) { l.made ??= now - i; const mine = layers.find(m => m.name === l.name); layers = [...layers.filter(m => m !== mine), mine ? fuse(mine, l) : l]; } // packages of the first version do not say how old their DEMs are
  await relay(...packed.map(l => l.name));
  photos = [...shots, ...old.photos.filter(p => !shots.some(q => q.name === p.name))];
  if (!blocks.length) setForm(head.options);
  for (const k in head.titles) titles[k] ||= head.titles[k];
  mergeBlocks(head.blocks.map(b => { const n = rebuilt(b.name, b.polys, { drone: b.drone || head.options?.drone, heights: b.heights || head.options?.heights, ...b.set, height: b.own, takeoff: b.takeoff }); if (n.height === undefined && b.h !== undefined) n.kept ??= b.h + (geoidAt(...middle(n)) ?? 0); return n; })); points = merge(points, head.points);
  setAnchor(); tell('Saving on this computer…');
  await quietly(Promise.all([keep.geoid(), keep.photo(...shots.map(p => p.name))]));
  return `${f.name} (${[...parts, ...count(head.blocks.length, 'block'), ...count(head.points.length, 'point')].join(', ')})`;
}

const pictures = () => { const out = [...photos]; out.splice(Math.min(sat.at, out.length), 0, sat); return out; }; // what lies on the terrain, the upper one first
const lays = (id, rows) => `<div class="lays" data-list="${id}">${rows.join('')}</div>`;
const layRow = (name, on, text, tools, key) => `<div class="data lay"><input type="checkbox" data-on="${key || ''}"${on ? ' checked' : ''} aria-label="Use ${esc(name)}"><div><strong>${esc(name)}</strong>${text ? `<span class="mut">${esc(text)}</span>` : ''}</div><div class="row">${tools}</div>${btn(icon('grip'), `class="grip" data-grip="${esc(name)}" title="Drag to change the order" aria-label="Move ${esc(name)}: drag, or use the arrow keys"`)}</div>`;
const dragData = dragRows($('data'), async (list, from, to) => {
  if (list.dataset.list === 'dem') { const order = moveIn([...layers].sort(rank), from, to); layers = order.map((l, i) => ({ ...l, first: i - order.length })); problems = []; remarks = []; await relay(); return recompute(); }
  const order = moveIn(pictures(), from, to); sat.at = order.indexOf(sat); if (sat.at === order.length - 1) sat.at = 999; photos = order.filter(p => p !== sat); await quietly(keep.photo()); remember(); showData(); draw();
});
const VECTOR = '.shp,.prj,.dbf,.cpg,.kml,.kmz,.geojson,.json,.zip', ACCEPT = { dem: '.tif,.tiff', geoid: '.tif,.tiff', photo: '.tif,.tiff', blocks: VECTOR, points: `.csv,.txt,${VECTOR}`, missions: '.kmz', pack: '.fieldpack' };
function showData() {
  if (dragData.on) return; // not under a row that is being moved
  const part = (kind, title, text, body = '') => `<div class="part box"><div class="head"><h2>${title}</h2>${btn(kind === 'pack' ? 'Open' : 'Add', `data-add="${kind}" aria-label="${kind === 'pack' ? 'Open' : 'Add'}: ${title}"`)}</div>${body}${text ? `<p class="mut">${text}</p>` : ''}</div>`, line = (name, text, ...tools) => `<div class="data"><div><strong>${esc(name)}</strong>${text ? `<span class="mut">${esc(text)}</span>` : ''}</div><div class="row">${tools.join('')}</div></div>`, off = (attr, what) => btn('✕', `${attr} title="Remove" aria-label="Remove ${esc(what)}"`);
  const at = picked ? middle(picked) : blocks[0] ? middle(blocks[0]) : G && [G.x0 + G.w * G.cell / 2, G.y1 - G.h * G.cell / 2], own = at && GEO && inGrid(GEO, ...at), egm = at && inGrid(EGM, ...at);
  $('data').innerHTML = [
    part('dem', 'Terrain (DEM)', G ? `${(G.w * G.cell / 1000).toFixed(1)} × ${(G.h * G.cell / 1000).toFixed(1)}&nbsp;km, ${esc(proj.name)}.${layers.length > 1 ? ' The upper one is used first, the others fill its gaps. Drag to change the order.' : ''}` : 'GeoTIFF. Use the newest one you have: all heights come from it.',
      lays('dem', [...layers].sort(rank).map(l => layRow(l.name, !l.off, `${[epochText(l), `${l.res} m cells`].filter(Boolean).join(', ')}${l.res >= 10 ? `, ${TREES} m added for trees` : ''}${l.part ? ', part of it from a package' : ''}${wides.some(g => g.name === l.name) ? ', in detail only around your blocks' : ''}`,
        `<select data-kind="${esc(l.name)}" aria-label="Heights in ${esc(l.name)}"><option value="oh"${l.kind === 'eh' ? '' : ' selected'}>OH</option><option value="eh"${l.kind === 'eh' ? ' selected' : ''}>EH</option></select>` + off(`data-out="${esc(l.name)}"`, l.name), `dem:${esc(l.name)}`))) + wides.filter(g => !layers.some(l => l.name === g.name)).map(g => line(g.name, 'overview only. Right-click the map and draw a block to load the detail', off(`data-out="${esc(g.name)}"`, g.name))).join('')),
    part('geoid', 'Geoid model', GEO ? own === null ? 'It does not cover your blocks, so EGM96 is used there.' : '' : `GeoTIFF. Without one, EGM96 is used${egm ? ` (${egm.toFixed(2)}&nbsp;m here)` : ''}, which is 1 to 2&nbsp;m off. For Taiwan: TWHyGEO2014.`, GEO ? line(GEO.name, own ? `${own.toFixed(2)} m at ${picked ? picked.name : 'your data'}. EGM96: ${egm.toFixed(2)} m` : '', off('data-drop="geoid"', GEO.name)) : ''),
    part('blocks', 'Flight blocks', blocks.length ? '' : 'Shapefile (its .shp, .prj and .dbf together), KML or GeoJSON.', blocks.length ? line(count(blocks.length, 'block')[0], '', off('data-drop="blocks"', 'all blocks')) : ''),
    part('photo', 'Orthophotos and satellite', `${photos.length ? '' : 'GeoTIFF, only for the map. '}${photos.length + sat.on > 1 ? 'The upper one lies on top. ' : ''}`, lays('photo', pictures().map(p => p === sat ? layRow('Satellite', sat.on, 'needs a network', '', 'sat') : layRow(p.name, !p.off, epochText(p), off(`data-drop="photo" data-name="${esc(p.name)}"`, p.name), `photo:${esc(p.name)}`)))),
    part('points', 'GCPs and other points', points.length ? '' : 'CSV, shapefile or KML.', points.length ? line(count(points.length, 'point')[0], '', off('data-drop="points"', 'all points')) : ''),
    part('missions', 'Mission files', missions.length ? '' : 'KMZ from the controller or FlyPath, to check its lines.', missions.length ? line(count(missions.length, 'file')[0], '', off('data-drop="missions"', 'all mission files')) : ''),
    part('pack', 'Field package', 'Everything in one file. Blocks with the same name are replaced.'),
  ].join('');
}
$('data').addEventListener('click', async e => {
  const { add, out, drop, name } = e.target.dataset;
  if (add) { const one = $('one'); one.accept = ACCEPT[add]; one.dataset.want = add; one.value = ''; return one.click(); }
  if (!out && !drop) return;
  problems = []; remarks = [];
  if (out) { layers = layers.filter(l => l.name !== out); demFiles = demFiles.filter(d => d.name !== out); wides = wides.filter(g => g.name !== out); await quietly(keep.wide()); await store.set(`planner:dem:${out}`, undefined); await relay(); }
  if (drop === 'geoid') { GEO = null; await keep.geoid(); if (layers.some(l => l.kind === 'eh')) await relay(); }
  if (drop === 'photo') { photos = photos.filter(p => p.name !== name); await store.set(`planner:photo:${name}`, undefined); await quietly(keep.photo()); }
  if (drop === 'blocks') { snapshot(); blocks = []; picked = null; }
  if (drop === 'points') { snapshot(); points = []; }
  if (drop === 'missions') { snapshot(); missions = []; shown = null; }
  remember(); recompute();
});
$('data').addEventListener('change', async e => {
  const { kind, on } = e.target.dataset, v = e.target.value;
  if (on === 'sat') { sat.on = e.target.checked; if (sat.on && !proj) { adopt(120.95, 23.7); [view.x, view.y] = proj.fromLonLat(120.95, 23.7); view.s = canvas.height / 420e3; } remember(); showData(); return draw(); }
  if (on?.startsWith('photo:')) { photos = photos.map(p => p.name === on.slice(6) ? { ...p, off: !e.target.checked } : p); await quietly(keep.photo()); showData(); return draw(); }
  if (!kind && !on) return;
  problems = []; remarks = [];
  if (on) { layers = layers.map(l => l.name === on.slice(4) ? { ...l, off: !e.target.checked } : l); await relay(); return recompute(); }
  layers = layers.map(l => l.name === kind ? { ...l, kind: v } : l);
  await relay(); recompute();
});

// ---------- planning ----------

const FORM = ['side', 'front', 'gsd']; // the fields under Settings, besides the two numbers of each drone
const EACH = { safe: ['Safe distance (m)', () => 40, 0, 100, 'Kept in every direction: from the ground below the drone and from the walls beside it. 40 m leaves room for trees that a DEM does not show. With a DEM from a recent drone survey, 30 m is enough.'], air: ['Battery time (min)', k => DRONES[k].air, 5, 60, 'Minutes in the air that one battery is counted for. Change it for cold or windy days.'] }; // the numbers of each drone: name, usual value, least, most, explanation
const form = () => { const of = id => Object.fromEntries(Object.keys(DRONES).map(k => [k, $(`${id}-${k}`).value])), airs = of('air'), safes = of('safe'); return { ...Object.fromEntries(FORM.map(id => [id, $(id).value])), ...usual, air: airs[usual.drone], safe: safes[usual.drone], airs, safes }; }; // .air and .safe: for apps that know only one drone
$('each').innerHTML = `<span></span>${Object.values(DRONES).map(d => `<strong>${d.name}</strong>`).join('')}${Object.entries(EACH).map(([id, [name, usually, min, max, tip]]) => `<span data-tip="${tip}">${name}</span>${Object.entries(DRONES).map(([k, d]) => `<input id="${id}-${k}" type="number" min="${min}" max="${max}" value="${usually(k)}" aria-label="${name}, ${d.name}">`).join('')}`).join('')}`;
$('drone').innerHTML = Object.entries(DRONES).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('');
function setForm(o) {
  if (!o) return;
  if (o.clear > 0 && o.safe === undefined) o = { ...o, safe: +o.clear + (o.margin ?? 20) / 2 }; // earlier versions had two numbers: a distance in every direction, and metres added on top of the ground. In steep terrain, 30 and 20 m of those come to about 40 m of this one
  for (const id of FORM) if (o[id] !== undefined && o[id] !== '') $(id).value = o[id];
  usual = { drone: DRONES[o.drone] ? o.drone : usual.drone, heights: o.heights || usual.heights };
  for (const k in DRONES) { // before, there was one battery time, for the one drone, and one safe distance for all of them
    $(`air-${k}`).value = o.airs?.[k] || !o.airs && k === o.drone && o.air || DRONES[k].air;
    $(`safe-${k}`).value = [o.safes?.[k], o.safe].find(v => v !== undefined && v !== '') ?? 40;
  }
}
function readOptions() {
  const f = form(), num = v => v.trim() === '' ? null : Number(v), all = (list, id) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, num(v) ?? EACH[id][1](k)])), airs = all(f.airs, 'air'), safes = all(f.safes, 'safe'), o = { ...f, side: num(f.side), front: num(f.front), gsd: num(f.gsd), airs, safes, air: airs[f.drone], clear: safes[f.drone] };
  if (!(o.side > 0 && o.side < 100) || !(o.front > 0 && o.front < 100)) return 'Overlaps must be between 1 and 99';
  if (!(o.gsd > 0)) return 'The coarsest detail must be more than 0';
  if (!Object.values(safes).every(v => v >= 0 && v <= 100)) return 'The safe distance must be between 0 and 100';
  if (!Object.values(airs).every(v => v >= 5 && v <= 60)) return 'The battery time must be between 5 and 60 minutes';
  return o;
}
let first = false; // something was worked out once and has to be stored: the first height of a block, or what an older version had kept another way
const done = new WeakMap(); // results per block. A changed block is a new object, so only that one is worked out again
function planned(b, all) { // .o: the settings that it was worked out with, among them the block's own drone and height mode
  const o = optionsOf(all, b);
  const key = JSON.stringify(o), old = done.get(b);
  if (old && old.key === key && old.G === G && old.GEO === GEO) return old.r;
  const r = addMission(plan(b, o), o);
  if (b.height === undefined && b.kept === undefined) { b.kept = r.h + r.n; first = true; } // from now on this height stays, whatever new terrain suggests
  r.o = o; done.set(b, { key, G, GEO, r });
  return r;
}
const rowOf = b => rows.find(r => r.block === b);
function onlyAssumed(names) { // of these DEMs, the ones that are read as OH although nothing tells: not their name, not another DEM that says it and lies at the same height, not measured points
  if (!G || G.odd?.length || points.filter(p => p.eh !== undefined && heightAt(...p.at) !== null).length > 2) return [];
  const sure = new Set(layers.map(l => l.name).filter(saysKind)); for (let more = true; more;) { more = false; for (const [a, b] of G.met || []) if (sure.has(a) !== sure.has(b)) { sure.add(a).add(b); more = true; } }
  return layers.filter(l => names.includes(l.name) && !l.off && !sure.has(l.name));
}
const seenIn = new WeakMap();     // the terrain in which a catchment was looked for last
let asked = '';                   // around what the terrain was looked for last
async function recompute(added = '') {
  const id = ++runId, o = readOptions();
  if (typeof o === 'string') return say([o]);
  const want = demFiles.length && String(around()); // a block was drawn or moved to where the terrain has not been read yet
  if (want && want !== asked) { asked = want; if (around() && demFiles.some(d => !enough(d))) { await loadTerrain(); if (id !== runId) return; } }
  const kept = layers.filter(l => !l.off), want2 = G && kept.length && around() && common(around(), join(kept.map(boxOf))); if (want2 && !within(want2, boxOf(G), 5 * CELL)) { await relay(); if (id !== runId) return; } // more was read earlier than is in use
  for (const c of catchments.filter(c => c.open && !c.big && seenIn.get(c) !== G)) { // the terrain went on, so the catchment may, too
    seenIn.set(c, G); const n = catchmentOf(c.at, c.near), put = x => { catchments = catchments.map(q => q.at === c.at ? x : q); }; if (!n || n.km2 <= c.km2 * 1.001) continue;
    put(n); seenIn.set(n, G); if (tooMuch()) { put({ ...c, big: true }); remarks.push(`The whole catchment is larger than fits in full detail, so only ${c.km2.toFixed(0)} km² of it are covered`); }
    remember(); return recompute(added);
  }
  for (const b of blocks) { b.drone ??= usual.drone; b.heights ??= usual.heights; }
  const apart = blocks.length ? blocks.map(b => optionsOf(o, b).clear) : [o.clear], [least, most] = [Math.min(...apart), Math.max(...apart)];
  $('optsum').innerHTML = `${icon('gear')}${esc(`${least === most ? least : `${least}-${most}`} m safe distance · ${o.gsd} cm · ${o.side}/${o.front}% overlap`)}`;
  const good = [], failed = new Map(), errors = [...problems, ...layers.filter(l => !l.full && !l.off && l.res < 0.9).map(l => `${l.name} was read by an earlier version, which skipped some of its values. Add the file once more, so that no treetop or edge of a cliff is missed`), ...(G?.odd || []), ...(G ? pointCheck(points) : [])], todo = G ? blocks.filter(b => b.t?.clear !== optionsOf(o, b).clear || b.t.of !== G) : [];
  const said = catchments.length && (added || remarks.length), short = said && catchments.some(c => c.open || !within(grow(c.box, RIM), boxOf(G || { x0: 0, y1: 0, w: 0, h: 0 }), 5 * CELL)) ? unread() : [], cut = said && !short.length && catchments.some(c => c.open && !c.big);
  const next = cut ? ['The terrain ends inside the catchment. Add a DEM that covers the rest, also a coarse one.'] : short.length ? [`The terrain does not cover the whole catchment yet. Add ${short.map(l => l.name).join(', ')} once more to load the rest.`] : !G && blocks.length && !waiting.length && !loading && !demFiles.length ? [wides.length ? `Add ${wides[0].name} once more to load the detail around your blocks.` : 'Now add a DEM to get flight heights.'] : []; // not a mistake, only the next step
  for (const b of G ? blocks : []) {
    if (todo.length > 1 && todo.includes(b)) { tell(`Working on ${b.name}, ${todo.indexOf(b) + 1} of ${todo.length}…`); await new Promise(f => setTimeout(f)); if (id !== runId) return; }
    if (earlier && b.height === undefined && b.kept === undefined) try { const r = plan(b, { ...optionsOf(o, b), ...earlier }); b.kept = r.h + r.n; first = true; } catch { /* then the suggestion of now is used */ }
    if (b.polys.flat().some(crosses)) errors.push(`${b.name}: the outline crosses itself. Pull the corners apart`);
    try { good.push(planned(b, o)); } catch (e) { failed.set(b, e.message); errors.push(`${b.name}: ${e.message}`); }
  }
  const blind = good.filter(r => r.unseen.length); if (blind.length) errors.push(`${nameList(blind)}: part of the terrain is missing in or next to ${blind.length > 1 ? 'these blocks' : 'the block'}, so walls beside it can go unseen. Add a DEM that covers more`);
  opts = o; rows = good; fails = failed;
  if (G) earlier = null;
  if (first) { first = false; remember(); }
  if (picked ? !blocks.includes(picked) : !shut) picked = rows[0]?.block || blocks[0] || null;
  others = others.filter(b => b !== picked && blocks.includes(b));
  if (waiting.length) tell('Reading files…'); else say(errors, '', [added, ...remarks, ...next].map(t => typeof t === 'function' ? t() : t).filter(Boolean).map(esc).join('<br>'));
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
const DIALS = { // the numbers that can be set for a block: label, unit, step, explanation
  height: ['Flight height (EH)', 'm', 1, ''], gsd: ['Photo detail', 'cm', 0.1, 'Size of a pixel on the ground, average over the block. It belongs to the height: change one, and the other follows.'],
  side: ['Side overlap', '%', 1], front: ['Front overlap', '%', 1], dir: ['Direction', '°', 1, 'Chosen for you: the shortest flight that keeps the safe distance.'], speed: ['Speed', 'm/s', 0.5, ''],
  rth: ['RTH altitude', 'm', 1, ''], // its explanation is written when the block is known
};
function setDial(key, v) { // v undefined: back to the suggestion or the setting for all blocks
  const b = picked, tag = `${b.name} ${key}`, none = !Number.isFinite(v), between = (lo, hi) => Math.min(hi, Math.max(lo, v));
  if (key === 'height') return setHeight(b, v, tag);
  if (key === 'rth') { const h = rowOf(b)?.home; return !h || h.error ? show() : setOwn(b, { rth: none ? undefined : +(between(20, 1500) + h.z + h.n).toFixed(1) }, tag); } // kept as a height, so that it stays right when the takeoff point is moved
  if (key === 'gsd') { const r = rowOf(b); return none ? setHeight(b, undefined, tag) : r ? setHeight(b, +(b.t.avg + Math.max(0.1, v) / r.cm + r.n).toFixed(1), tag) : undefined; } // photo detail follows from the height, so it sets the height
  const next = none ? undefined : key === 'dir' ? (Math.round(v) % 360 + 360) % 360 : key === 'speed' ? between(1, DRONES[b.drone].most) : between(1, 95);
  if (next === b[key]) return show();
  setOwn(b, { [key]: next }, tag);
}

let entered = null; // the field that was just filled in. A field with the cursor in it is left alone otherwise
function fill(input, text) { if (input !== document.activeElement || input === entered || input.value === input.dataset.was) { if (input.value !== text) input.value = text; input.dataset.was = text; } }
const tile = (value, unit, name, tip = '', kind = '') => `<div class="${kind}"${tip ? ` data-tip="${esc(tip)}"` : ''}><b>${value}${unit ? `<small> ${unit}</small>` : ''}</b><span>${name}</span></div>`; // a big number with its name
const SIGN = { ok: '✓', warn: '!', no: '✕', plain: '' };
// Groups: a name that blocks and GCPs can be given, for example of a river. In a table it stands above its rows, as in QGIS.
// A group is known by 'b:' and its name for blocks, and by 'p:' and its key (gcps.js) for GCPs.
const folded = new Set(), hidden = new Set(); // groups whose rows are put away, and groups that are not drawn on the map
const groupId = x => x.polys ? `b:${x.group || ''}` : `p:${keyOf(x)}`;
page.hides = x => hidden.size > 0 && hidden.has(groupId(x)); page.seen = 0; // seen: changes with what is hidden, for the 3D view
const gangs = () => [...new Set(blocks.map(b => b.group || ''))].sort((a, b) => !a - !b || a.localeCompare(b, 'en', { numeric: true })); // those without a group last
const members = name => blocks.filter(b => (b.group || '') === name);
const tree = () => gangs().map(name => ({ id: `b:${name}`, name, list: members(name) }));
const groupLine = ({ id, name, list }, span, rest = '', see = true) => `<tr class="grp" data-g="${esc(id)}"><td colspan="${span}"><div><button type="button" class="fold" aria-expanded="${!folded.has(id)}" aria-label="Show the rows of ${esc(name)}"></button>${see ? `<input type="checkbox" data-see${hidden.has(id) ? '' : ' checked'} title="Show on the map" aria-label="Show ${esc(name)} on the map">` : ''}<button type="button" class="gname" title="Double-click to rename">${esc(name)}</button><span class="mut">${list.length}</span></div></td>${rest}</tr>`;
const groupNames = () => [...new Set([...blocks, ...points].map(q => q.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const freeGroup = () => { const used = groupNames(); let i = 1; while (used.includes(`Group ${i}`)) i++; return `Group ${i}`; }; // it can be renamed afterwards
function groupItems(x, y, list, done) { // for a menu: a new group at once, and into one that is there, or out of it
  const names = groupNames().filter(n => !list.every(q => q.group === n)), out = list.some(q => q.group);
  return [['Group', () => done(freeGroup())], ...(names.length || out ? [['Move to group…', () => openMenu(x, y, 'Move to group', [...names.map(n => [n, () => done(n)]), ...(out ? [...(names.length ? [null] : []), ['No group', () => done('')]] : [])])]] : [])];
}
function groupBlocks(list, name) {
  const all = new Map(list.map(b => [b, { ...b, group: name || undefined }])), pick = all.get(picked) || picked; others = others.map(b => all.get(b) || b);
  change(blocks.map(b => all.get(b) || b), pick);
}
let clicked = []; // the row, or all rows of the group, that was clicked last without Shift: from there Shift goes on
function pickRows(e, items, order, now) { // a click in a list, as in QGIS → what is selected afterwards, the main one first. items: one row, or all rows of a group; order: every row, also of groups that are put away; now: what is selected
  if (e.shiftKey && now.length) { // everything from there to here, with whole groups at both ends
    const from = clicked.filter(x => order.includes(x)), at = [...(from.length ? from : now.slice(0, 1)), ...items].map(x => order.indexOf(x)), all = order.slice(Math.min(...at), Math.max(...at) + 1);
    return all.includes(now[0]) ? [now[0], ...all.filter(x => x !== now[0])] : all;
  }
  clicked = items; const on = items.every(x => now.includes(x));
  if (e.ctrlKey || e.metaKey) return on ? now.filter(x => !items.includes(x)) : [...now, ...items.filter(x => !now.includes(x))];
  return on && now.length === items.length ? [] : items; // the same once more: no longer
}
function setBlocks(list) { [picked = null, ...others] = list; shut = !picked; if (others.length && tool) setTool(null); show(); draw(); }
function inPlace(tr, act) { // what is above a table can grow or go away: the row stays where the mouse is
  const table = tr.closest('table').id, y = tr.getBoundingClientRect().top, key = tr.dataset.g === undefined ? `[data-b="${tr.dataset.b}"]` : `[data-g="${CSS.escape(tr.dataset.g)}"]`; act();
  const now = $(table).querySelector(key); if (now) $('scroll').scrollTop += now.getBoundingClientRect().top - y;
}
function foldOrSee(e) { // the arrow and the box of a group, in every table → true when it was one of them
  const id = e.target.closest('tr')?.dataset.g; if (id === undefined || !e.target.matches('.fold,[data-see]')) return false;
  const set = e.target.matches('.fold') ? folded : hidden; if (set.has(id)) set.delete(id); else set.add(id);
  if (set === hidden) page.seen++; remember(); showTable(); showPoints(); showExport(); draw(); return true;
}
function dragToGroup(table, itemsOf, done) { // a row is pulled onto a group, or onto one of the rows in it; below the table it belongs to no group ('')
  let d = null; const mark = id => { for (const r of table.querySelectorAll('.grp')) r.classList.toggle('drop', r.dataset.g === id); };
  const stop = () => { if (d?.on) { $('carry').hidden = true; document.body.classList.remove('carrying'); mark(null); } d = null; };
  table.addEventListener('pointerdown', e => { const tr = e.target.closest('tbody tr'), control = e.target.closest('input,select,button'); d = tr && tr.dataset.in !== undefined && (!control || control.matches('[data-i],[data-name]')) && !e.button && !e.shiftKey && !e.ctrlKey && !e.metaKey ? { tr, x: e.clientX, y: e.clientY, on: false, to: null } : null; });
  table.addEventListener('pointermove', e => {
    if (!d) return; if (!e.buttons) return stop();
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 || !table.querySelector('.grp')) return;
      d.on = true; d.items = itemsOf(d.tr); table.setPointerCapture(e.pointerId); document.body.classList.add('carrying'); d.name = d.items.length > 1 ? `${d.items.length} selected` : d.items[0].name; $('carry').hidden = false;
    }
    const c = $('carry'), box = table.parentElement.getBoundingClientRect(), all = $('panel').getBoundingClientRect(), end = Math.min(box.bottom, table.getBoundingClientRect().bottom), r = document.elementFromPoint(e.clientX, e.clientY)?.closest('tbody tr'); c.style.left = `${e.clientX + 12}px`; c.style.top = `${e.clientY + 8}px`;
    if (e.clientY < box.top + 34) table.parentElement.scrollTop -= 9; else if (e.clientY > box.bottom - 20) table.parentElement.scrollTop += 9; // on to rows that are not in sight
    d.to = r && table.contains(r) ? r.dataset.g ?? r.dataset.in : e.clientY > end && e.clientX > all.left && e.clientX < all.right && d.items.some(x => x.group) ? '' : null; if (d.to && d.items.every(x => groupId(x) === d.to)) d.to = null;
    mark(d.to); const to = d.to && table.querySelector(`.grp[data-g="${CSS.escape(d.to)}"] .gname`); c.textContent = d.to === null ? d.name : `${d.name} → ${to?.textContent || 'No group'}`;
  });
  table.addEventListener('pointerup', () => { const { on, to, items } = d || {}; stop(); if (on && to !== null) done(items, to); });
  table.addEventListener('pointercancel', stop);
}
function renameGroup(x, y, id) { const name = id.slice(2), list = members(name); askText(x, y, 'Group name', name, v => { for (const s of [folded, hidden]) if (s.delete(id)) s.add(`b:${v}`); groupBlocks(list, v); }); }
// ---------- several new names at once ----------

function numbered(first, n, taken) { // 'pt1' → pt1, pt2, pt3 …; '7.River' → 8.River …; 'Pt 01' → Pt 02 …; without a number it begins at 1. Names that others have are left out
  const m = first.match(/^(.*?)(\d+)(\D*)$/) || [0, first, '1', ''], wide = m[2][0] === '0' ? m[2].length : 1, out = [];
  for (let i = +m[2]; out.length < n; i++) { const name = m[1] + String(i).padStart(wide, '0') + m[3]; if (!taken.has(name)) out.push(name); }
  return out;
}
function renameAll(x, y, list, all, done) { // list: blocks or GCPs, in the order of the table; all: every one there is. The names are shown while the first one is typed
  const taken = new Set(all.filter(q => !list.includes(q)).map(q => q.name)), names = v => numbered(v.trim(), list.length, taken), note = () => {
    const v = $('poptext').value, now = v.trim() ? names(v) : [], lines = list.map((q, i) => `${q.name} → ${now[i]}`);
    $('popnote').innerText = !now.length ? '' : lines.length > 6 ? [...lines.slice(0, 4), '…', lines.at(-1)].join('\n') : lines.join('\n');
  };
  openPop(x, y, `<label class="f">New name of the first one<input id="poptext" autocomplete="off" value="${esc(list[0].name)}"></label><p id="popnote"></p>`, v => { if (!v.trim()) return; shutPop(); const now = names(v); done(new Map(list.map((q, i) => [q, { ...q, name: now[i] }]))); });
  $('poptext').addEventListener('input', note); note(); putBox($('pop'), x, y); $('poptext').focus(); $('poptext').select();
}
const renameBlocks = (x, y, list) => renameAll(x, y, list, blocks, all => { others = others.map(b => all.get(b) || b); change(blocks.map(b => all.get(b) || b), all.get(picked) || picked); });

// "Use for…": what is set for the block goes to all blocks, or to those of a group.
const targets = () => [['all', 'All blocks', blocks], ...gangs().filter(Boolean).map(n => [`b:${n}`, n, members(n)])]; // [value, name, blocks]
function showUseFor(id, same) { // same: has a block got it already
  const el = $(id), html = `<option value="" hidden>Use for…</option>${targets().map(([v, name, list]) => `<option value="${esc(v)}"${list.every(same) ? ' disabled' : ''}>${esc(name)} (${list.length})</option>`).join('')}`;
  el.hidden = blocks.every(same); if (el.was !== html) el.innerHTML = el.was = html; // not under an open list
}
const useFor = (id, use) => $(id).addEventListener('change', e => { const t = targets().find(t => t[0] === e.target.value); e.target.value = ''; if (t) use(t[2]); });
function groupTools(x, y, id) { // the menu of a group of blocks
  const name = id.slice(2), list = members(name), can = list.map(rowOf).filter(r => r && (r.drone === 'p4' || !whyNot(r).length));
  openMenu(x, y, name, [['Rename the group', () => renameGroup(x, y, id)], ['Rename the blocks…', () => renameBlocks(x, y, list)], ['Select all', () => { openTab('plan'); setBlocks(list); }], ['Show on the map', () => fit(list)], ['Save the mission files', () => fly(list.map(rowOf).filter(Boolean)), { off: !can.length }], null, ['Ungroup', () => groupBlocks(list, '')], ['Delete the blocks', () => change(blocks.filter(q => !list.includes(q)), null), { bad: true }]]);
}
const HEAD = [['Block', 'Groups: select rows, right-click, Group. Drag a row onto a group to put it there, or below the table to take it out.'], ['Flight height EH (m)', 'Ellipsoidal height, which the drone flies by. The heights of your DEM (OH) plus the geoid height.'], ['Detail (cm)', 'Average over the block'], [`On ${ENOUGH}+ photos`, `Part of the block that is on ${ENOUGH} or more photos, with all flights that reach it. Pix4D's report calls that good.`], ['Photos'], ['Battery'], ['Takeoff']];
let counted = []; // the planned blocks in the numbers above the table: all of them, or the selected ones
const SUMS = { flights: ['Flights', '', r => r.trip.flights, 'Flight'], minutes: ['In the air', 'min', r => r.trip.minutes], photos: ['Photos', '', r => r.route.photos], batteries: ['Batteries', '', r => r.trip.share] };
function sumOf(k, list) { // as text. A block whose takeoff point is too far away has no flight to count; without a takeoff point, the way is missing
  const good = list.filter(r => r.trip.flights < Infinity), v = good.reduce((s, r) => s + SUMS[k][2](r), 0), least = (k === 'minutes' || k === 'batteries') && good.some(r => r.trip.open) ? '≥&nbsp;' : '';
  return least + (k === 'flights' ? String(v) : k === 'photos' ? v.toLocaleString('en') : k === 'minutes' ? v.toFixed(v < 100 ? 1 : 0) : v.toFixed(1));
}
for (const k in SUMS) TIPS[k] = () => { // the same, drone by drone
  const [name, unit] = SUMS[k], kinds = Object.keys(DRONES).filter(d => counted.some(r => r.drone === d)), far = counted.filter(r => r.trip.flights === Infinity);
  return `<strong>${name} by drone</strong><dl class="by">${kinds.map(d => `<dt>${DRONES[d].name}</dt><dd>${sumOf(k, counted.filter(r => r.drone === d))}${unit ? ` ${unit}` : ''}</dd>`).join('')}</dl>${far.length ? `<p>Not counted: ${esc(nameList(far))}, too far from the takeoff point</p>` : ''}`;
};
function showTable() { // the cells are changed in place, or a field would lose the cursor while someone types in it
  const t = $('table'), all = tree(), names = all.map(g => `${g.id} ${folded.has(g.id)} ${g.list.map(b => `${blocks.indexOf(b)} ${b.name}`).join('\n')}`).join('\n');
  $('all').hidden = !blocks.length; t.classList.toggle('shut', all.length > 0 && all.every(g => g.name && folded.has(g.id)));
  if (t.dataset.names !== names) {
    t.dataset.names = names;
    t.innerHTML = `<thead><tr>${HEAD.map(([h, tip]) => `<th scope="col"${tip ? ` data-tip="${esc(tip)}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${all.map(g => (g.name ? groupLine(g, 4, '<td></td><td></td><td></td>') : '') + (g.name && folded.has(g.id) ? [] : g.list).map(b => [b, blocks.indexOf(b)]).map(([b, i]) =>
      `<tr data-b="${i}" data-in="${esc(g.id)}"${g.name ? ' class="in"' : ''}><td><span class="dot" data-tip="=checks" data-row="${i}"></span>${btn(esc(b.name), `data-i="${i}"`)}</td><td><div class="h"><input type="number" step="1" data-h="${i}" aria-label="Flight height of ${esc(b.name)}, ellipsoidal, in metres">${btn('↺', `data-auto="${i}" aria-label="Back to the suggested height of ${esc(b.name)}"`)}</div></td><td></td><td></td><td></td><td></td><td>${btn('', `data-t="${i}"`)}</td></tr>`).join('')).join('')}</tbody>`;
  }
  for (const tr of t.tBodies[0]?.rows || []) {
    if (tr.dataset.g !== undefined) { // a group: its photos and batteries together
      const list = members(tr.dataset.g.slice(2)), good = list.map(rowOf).filter(r => r?.trip.flights < Infinity), [, photos, power] = tr.cells, on = selection();
      tr.className = `grp${list.every(b => on.includes(b)) ? ' on' : ''}`; tr.querySelector('[data-see]').checked = !hidden.has(tr.dataset.g); photos.textContent = good.length ? good.reduce((s, r) => s + r.route.photos, 0) : ''; power.textContent = good.length ? `${good.some(r => r.trip.open) ? '≥\u00a0' : ''}${percent(good.reduce((s, r) => s + r.trip.share, 0) * 100)}` : ''; continue;
    }
    const b = blocks[tr.dataset.b], r = rowOf(b), [name, h, detail, share, photos, power, start] = tr.cells, [input, auto] = h.firstChild.children, typed = b.height !== undefined, text = r ? (r.h + r.n).toFixed(1) : typed ? b.height.toFixed(1) : '', z = b.takeoff && heightAt(...b.takeoff), state = r ? stateOf(r) : { kind: 'no', word: fails.get(b) || 'No result' };
    tr.className = `${b.group ? 'in' : ''} ${b === picked || others.includes(b) ? 'on' : ''} ${typed ? 'typed' : ''} ${r?.held ? 'other' : ''}`;
    name.firstChild.className = `dot ${state.kind}`; name.firstChild.textContent = SIGN[state.kind]; name.lastChild.title = b.name; name.firstChild.setAttribute('aria-label', state.word);
    fill(input, text); input.disabled = !text; auto.title = r ? `Suggested: ${(r.best + r.n).toFixed(1)} m` : 'Back to the suggested height';
    detail.textContent = r ? r.detail.toFixed(1) : '–'; share.textContent = r ? percent(shareOf(r) * 100) : '–'; share.className = r && few(r) ? 'few' : ''; photos.textContent = r ? r.route.photos : '–';
    power.textContent = r ? shareText(r.trip) : '–'; power.className = !r ? '' : r.trip.flights === Infinity ? 'bad' : r.trip.flights > 1 ? 'few' : 'power'; power.style.setProperty('--w', r ? `${Math.min(100, r.trip.share * 100).toFixed(0)}%` : 0);
    start.firstChild.textContent = !b.takeoff ? 'Set' : z === null ? 'no terrain' : '✓'; start.firstChild.disabled = !G; start.title = b.takeoff && z !== null ? `Takeoff at EH ${(z + (geoidAt(...b.takeoff) ?? 0)).toFixed(1)} m` : ''; start.firstChild.setAttribute('aria-label', `Takeoff point of ${b.name}: ${b.takeoff ? 'set' : 'set it on the map'}`);
  }
  const some = others.length ? selection() : blocks; // with several selected, the numbers are theirs
  counted = some.map(rowOf).filter(Boolean);
  $('alltitle').textContent = others.length ? `${some.length} of ${blocks.length} blocks` : 'All blocks'; $('sum').classList.toggle('part', others.length > 0);
  $('sum').hidden = !rows.length; $('sum').innerHTML = Object.entries(SUMS).map(([k, [name, unit, , one]]) => { const v = sumOf(k, counted); return tile(v, unit, k === 'flights' && v === '1' ? one : name, `=${k}`); }).join('');
}
const shareText = t => !Number.isFinite(t.share) ? 'too far' : `${t.open ? '≥\u00a0' : ''}${Math.max(1, Math.round(t.share * 100))}%`;

function showScale(r) { // which heights work, as a bar with a slider on it
  const E = v => v + r.n, lo = E(r.lo), hi = E(r.hi), least = Math.min(lo, hi) - 25, most = Math.max(lo, hi) + 25, at = v => (v - least) / (most - least) * 100, [a, b] = [Math.min(lo, hi), Math.max(lo, hi)], slide = $('slide');
  slide.min = least.toFixed(1); slide.max = most.toFixed(1); slide.value = E(r.h).toFixed(1);
  const zone = (from, to, kind, text) => `<span class="${kind}" style="left:${from}%;width:${to - from}%">${to - from > 16 ? text : ''}</span>`;
  $('zones').innerHTML = zone(0, at(a), 'bad', 'too close') + (r.ok ? zone(at(a), at(b), 'yes', 'fine') : zone(at(a), at(b), 'both', 'too close and too coarse')) + zone(at(b), 100, 'bad', 'too coarse');
  $('ticks').innerHTML = `<span style="right:${100 - at(a)}%">${a.toFixed(1)}</span><span style="left:${at(b)}%">${b.toFixed(1)}</span>`;
  $('scale').dataset.tip = `Below ${lo.toFixed(1)} m the drone is closer than ${r.o.clear} m to the ground or a wall. Above ${hi.toFixed(1)} m the photos of the lowest ground are coarser than ${opts.gsd} cm.`;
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
  for (let side = 82; side <= 90 && !(r.advice?.share >= FEW); side += 2) if (side > r.side) try { const q = addMission(plan({ ...r.block, side }, r.o), r.o), share = shareOn(r.block, r.by.map(x => x === r ? q : x)); if (!q.near && share > (r.advice?.share ?? r.share)) r.advice = { side, share, trip: q.trip }; } catch { /* not at this height */ }
  return r.advice;
}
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
    [r.near || r.route.outside || !r.checking && !r.ok ? 'no' : 'ok', 'Ground and walls', r.near ? `${areaText(r.near)} is closer than ${r.o.clear} m` : r.route.outside ? 'the lines come too close outside the block' : `${c >= 100 ? '100 m or more' : `${Math.floor(c)} m`} away, at least ${r.o.clear} m wanted`],
    [r.unseen.length ? 'no' : 'ok', 'Terrain', r.unseen.length ? r.unseen[0] : 'no gaps in or next to the block'],
    [r.h > r.hi + 0.05 ? 'warn' : 'ok', 'Photo detail', `${r.gsdLow.toFixed(1)} cm at the coarsest place, up to ${opts.gsd} cm wanted`],
    [few(r) ? 'warn' : 'ok', 'Photos per place', `${percent(shareOf(r) * 100)} of the block is on ${ENOUGH} or more, at least ${FEW * 100}% wanted`],
    [r.speed > r.fastest + 0.05 ? 'no' : 'ok', 'Speed', `${r.speed} m/s, up to ${(Math.floor(r.fastest * 2) / 2).toFixed(1)} m/s possible`],
    [r.trip.flights === Infinity ? 'no' : r.trip.flights > 1 ? 'warn' : set ? 'ok' : 'plain', 'Battery', r.trip.flights > 1 || set ? `${shareText(r.trip)} of one` : later],
    [!set ? 'warn' : h.error || h.climb < h.need ? 'no' : 'ok', 'RTH altitude', !set ? later : h.error || `${h.climb} m, at least ${h.need} m wanted`],
  ];
}
TIPS.checks = f => { const b = f.dataset.row === undefined ? picked : blocks[f.dataset.row], r = rowOf(b); return !r ? esc(fails.get(b) || '') : `<ul class="checks">${checksOf(r, true).map(([kind, what, text]) => `<li class="${kind}"><span><b>${what}:</b> ${esc(text)}</span></li>`).join('')}</ul><p>Not checked: power lines, radio contact, trees that the DEM does not show</p>`; };
function showPower(r) { // the numbers that matter, and the bar of the battery
  const { trip } = r, many = trip.flights > 1, near = trip.flights < Infinity;
  const list = checksOf(r), good = list.filter(c => c[0] === 'ok').length, worst = ['no', 'warn', 'plain'].find(k => list.some(c => c[0] === k)) || 'ok';
  $('power').innerHTML = `<div class="tiles three">${tile(near ? (trip.open ? '≥&nbsp;' : '') + trip.minutes.toFixed(1) : '–', 'min', 'In the air')}${tile(r.route.photos, '', 'Photos', 'As the controller counts them. The camera shoots by time, also in the turns: a faster flight takes a few more.')}<div class="${worst}" data-tip="=checks" tabindex="0" aria-label="${good} of ${list.length} checks passed"><b>${good}/${list.length}</b><span>Checks</span></div></div>
    <p class="bat${!near ? ' no' : many ? ' warn' : ''}"><strong data-tip="From takeoff to landing. One battery counts as ${r.o.air} min in the air.${many && near ? ' Each battery takes photos until it has to go home, and the next one goes on from there.' : ''}${trip.open ? ' Set a takeoff point to count the way too.' : ''}">Battery ${shareText(trip)}</strong>${many && near ? ` ${trip.flights} flights` : ''}</p>${near ? powerBar(trip, r.o.air) : ''}`;
}
const NONE = { height: undefined, kept: undefined, told: undefined, side: undefined, front: undefined, dir: undefined, speed: undefined, rth: undefined }; // nothing set by hand
TIPS.suggest = () => { // every number, what it goes back to, and why that one
  const r = rowOf(picked); if (!r) return '';
  let q; try { q = r.plain ||= addMission(plan({ ...r.block, ...NONE }, r.o), r.o); } catch { return 'Back to the numbers that are chosen for you.'; }
  const list = [['Height', x => (x.h + x.n).toFixed(1), ' m', `The highest that keeps ${opts.gsd} cm photos`], ['Overlaps', x => `${x.side}/${x.front}`, '%', 'From Settings'], ['Direction', x => String(x.route.dir), '°', 'The shortest flight clear of the walls'],
    ['Speed', x => String(x.speed), ' m/s', 'Usual, if the camera can follow'], ...(r.home?.climb === undefined || q.home?.climb === undefined ? [] : [['RTH altitude', x => String(x.home.climb), ' m', `Clears the way home by ${r.o.clear} m or more`]])].map(([name, of, unit, why]) => [name, of(r), of(q), unit, why]);
  return `<strong>${$('suggest').disabled ? 'All numbers are the suggested ones' : 'Back to the numbers chosen for you'}</strong><dl class="how">${list.map(([name, now, then, unit, why]) => `<dt>${name}</dt><dd${now === then ? '' : ' class="new"'}><b>${now === then ? '' : `${now} → `}${then}${unit}</b>${why}</dd>`).join('')}</dl><p>The takeoff point stays.</p>`;
};
TIPS.battery = f => { const r = rowOf(picked), t = r?.trip, i = +f.dataset.battery, x = t?.each[i]; return !x ? '' : `<strong>Battery ${i + 1}</strong> ${spent(x, t.open)}${t.open ? '' : `, ${linesOf(t, i)}`}${legendOf(minutesOf([x], r.o.air, t.open))}`; };
const standOut = f => { const i = f?.closest?.('[data-battery]')?.dataset.battery, now = i === undefined ? null : +i; if (now !== battery) { battery = now; draw(); } }; // the battery under the mouse stands out on the map
document.addEventListener('pointerover', e => standOut(e.target)); document.documentElement.addEventListener('pointerleave', () => standOut(null)); $('power').addEventListener('focusin', e => standOut(e.target)); $('power').addEventListener('focusout', () => standOut(null));
const wasteful = r => r.drone !== 'p4' && !settled.has(r.block) && r.trip.parts[2][1] < r.trip.minutes * 30 && rows.some(q => q !== r && common(grow(q.block.box, NEXT_TO), r.block.box)); // less than half of the flight takes photos, and there is a neighbour
function stateOf(r, full) { // what matters most about a planned block: {kind, word, text, act: a button and what it does}. full: with the text
  const is = (kind, word, text = '', ...act) => ({ kind, word, text, act }), slow = (Math.floor(r.fastest * 2) / 2).toFixed(1);
  if (!r.checking && !r.ok) return is('no', 'No height fits', `Cut off the ${areaText(r.near)} in red, or allow ${((r.lo - r.t.bed) * r.cm).toFixed(1)} cm photos.`);
  if (r.near) return is('no', 'Too close', `${areaText(r.near)} is closer than ${r.o.clear} m to the ground.`);
  if (r.route.outside) return is('no', 'Lines too close', 'Outside the block, the lines come too close to the ground. Turn them, or cut the block at its bend.');
  if (r.unseen.length) return is('no', 'Terrain missing', `${r.unseen[0]}.`);
  if (r.speed > r.fastest + 0.05) return is('no', 'Too fast', `The drone or its camera cannot follow at ${r.speed} m/s.`, `Fly ${slow} m/s`, `data-speed="${slow}"`);
  if (r.trip.flights === Infinity) return is('no', 'Too far away', 'One battery is not enough for the way there and home.');
  if (r.home?.error) return is('no', 'Move the takeoff', `${r.home.error}.`);
  if (r.home?.climb < r.home?.need) return is('no', 'RTH too low', `The way home needs ${r.home.need} m: ${r.home.need > r.o.clear ? `ground up to ${r.home.need - r.o.clear} m above the takeoff point, and ` : ''}${r.o.clear} m safe distance.`, `Use ${r.home.need} m`, `data-rth="${r.home.need}"`);
  if (r.trip.flights > 1) return is('warn', `${r.trip.flights} batteries`, `One battery is not enough. Cut it into ${r.trip.flights}.`, 'Cut in two', 'data-start="cut"');
  if (r.h > r.hi + 0.05) return is('warn', 'Too coarse', `The lowest ground gets ${r.gsdLow.toFixed(1)} cm photos. The limit is ${opts.gsd} cm.`);
  if (few(r)) { const tip = full && moreOverlap(r); return is('warn', 'Few photos', tip ? `${tip.side}% side overlap gives ${percent(tip.share * 100)}, with ${shareText(tip.trip)} of a battery.` : 'Higher overlaps give more.', ...(tip ? [`Use ${tip.side}%`, `data-side="${tip.side}"`] : [])); }
  return r.block.takeoff ? is('ok', 'Ready') : is('warn', 'No takeoff point', r.drone === 'p4' ? 'It can be saved. The heights for the controller depend on where you take off.' : r.block.heights === 'alt' ? 'ALT mode counts from it. Set it, or choose ASL.' : 'It can be saved. Set Safe Takeoff and RTH altitude on site.');
}
function showCard() {
  const b = picked, r = rowOf(b), fail = fails.get(b);
  $('card').hidden = !b || !r && !fail;
  if ($('card').hidden) return;
  const names = blocks.map(b => `${b.group || ''}/${b.name}`).join('\n'), w = $('which'), pickOf = list => list.map(b => `<option value="${blocks.indexOf(b)}">${esc(b.name)}</option>`).join('');
  if (w.dataset.names !== names) { w.dataset.names = names; const g = gangs(); w.innerHTML = g.some(Boolean) ? g.map(n => `<optgroup label="${esc(n || 'No group')}">${pickOf(blocks.filter(b => (b.group || '') === n))}</optgroup>`).join('') : pickOf(blocks); }
  $('drone').value = b.drone; $('heights').value = b.heights; $('modebox').hidden = b.drone === 'p4'; const same = x => x.drone === b.drone && (x.heights === b.heights || b.drone === 'p4'); showUseFor('craftfor', same);
  w.value = blocks.indexOf(b); $('ha').textContent = `${b.ha.toFixed(1)} ha`;
  const values = r ? { height: (r.h + r.n).toFixed(1), gsd: r.detail.toFixed(2), side: String(r.side), front: String(r.front), dir: String(r.route.dir), speed: String(r.speed), rth: r.home?.climb === undefined ? '' : String(r.home.climb) } : { height: b.height?.toFixed(1) ?? '' }, E = v => (v + r.n).toFixed(1), other = b.height !== undefined || !!r?.held;
  const own = { height: other, gsd: other, side: b.side !== undefined, front: b.front !== undefined, dir: b.dir !== undefined, speed: b.speed !== undefined, rth: b.rth !== undefined };
  for (const k in DIALS) { const box = $(`x-${k}`), input = $(`d-${k}`); box.classList.toggle('typed', !!own[k]); fill(input, values[k] ?? ''); input.disabled = !r && k !== 'height' || k === 'rth' && values.rth === ''; }
  const home0 = r?.home; document.querySelector('[for=d-rth]').dataset.tip = !home0 || home0.error ? 'Needs a takeoff point.' : `Above the takeoff point, also used as Safe Takeoff Altitude. Chosen for you: the flight height (${home0.alt} m), or ${r.o.clear} m above the highest ground on the way (${home0.need} m), whichever is more.`;
  const craft = DRONES[b.drone]; document.querySelector('[for=d-speed]').dataset.tip = `The ${craft.name} flies routes at up to ${craft.most} m/s and takes a photo every ${craft.every} s at its fastest.${r ? ` Here up to ${(Math.floor(r.fastest * 2) / 2).toFixed(1)} m/s${r.fastest < craft.most ? ', because of the photos' : ''}.` : ''}`;
  $('s-height').textContent = !r ? '' : `OH ${r.h.toFixed(1)}, suggested${other ? ` EH ${E(r.best)}` : ''}`; document.querySelector('[for=d-height]').dataset.tip = `EH is the ellipsoidal height, which the drone flies by. OH is the height above sea level, as in your DEM.${r ? ` EH = OH + geoid height, here ${r.n.toFixed(1)} m.` : ''} Hold any number and slide left or right to change it.`; $('s-gsd').textContent = r ? `average, coarsest ${r.gsdLow.toFixed(1)}` : '';
  for (const id of ['scale', 'suggestbox', 'power', 'reverse', 'more', 'home']) $(id).hidden = !r;
  const state = r ? stateOf(r, true) : { kind: 'no', word: 'No result', text: fail, act: [] };
  $('state').className = $('verdict').className = state.kind; $('state').textContent = state.word;
  $('verdict').hidden = !state.text; $('verdict').innerHTML = `<p>${esc(state.text)}</p>${state.act.length ? btn(...state.act) : ''}`;
  if (!r) return;
  showScale(r); showPower(r);
  $('suggest').disabled = !Object.values(own).some(Boolean) && Math.abs(r.h - r.best) < 0.05;
  const less = r.home?.error ? 0 : savedByReverse(r, r.o); // the button stands out when the other way round is better
  $('reverse').hidden = r.drone === 'p4'; $('reverse').classList.toggle('better', !!less); $('reverse').setAttribute('aria-pressed', !!b.rev); $('reverse').lastElementChild.textContent = less ? `saves ${less} s` : '';
  const t = r.t, rough = G.dems.filter(d => d.add), min = v => (v / 60).toFixed(1), [up, there, take, back, down] = r.trip.parts.map(p => min(p[1]));
  $('facts').innerHTML = [
    ['On the controller', `${r.gsd.toFixed(2)} cm, ${(r.route.length / 1000).toFixed(2)} km, ${min(r.route.pilot)} min, ${r.route.photos} photos`], ['Flight lines', `${r.route.lines}, ${r.route.spacing.toFixed(1)} m apart, a photo every ${r.route.interval.toFixed(1)} s`],
    ['Above ground', `${r.agl.map(v => Math.max(0, v).toFixed(0)).join('-')} m${r.agl[1] > LEGAL ? ', more than 400 ft' : ''}`], ['Side overlap', `${Math.max(0, r.overHigh).toFixed(0)}% over the highest ground${r.low >= 1 ? `, under ${LEAST}% on ${percent(r.low)} of the area` : ''}`],
    ['Target surface', `EH ${E(r.target)} m, ${r.above} m below the drone`], ['Ground', `EH ${E(t.bed)}-${E(t.top)} m, average ${E(t.avg)} m`], ['Minutes', `climb ${up}, ${b.takeoff ? `there ${there}, ` : ''}photos ${take}, ${b.takeoff ? `home ${back}, ` : ''}landing ${down}`],
    ['Terrain', t.share.map(([n, s]) => t.share.length > 1 ? `${n} ${percent(s * 100)}` : n).join(', ') + (rough.length && t.share.some(([n]) => rough.some(d => d.name === n)) ? `, ${TREES} m added for trees` : '')],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  const at = b.takeoff, z = at && heightAt(...at), home = r.home, mates = at ? blocks.filter(x => x !== b && x.takeoff && x.takeoff.every((v, i) => v === at[i])) : [];
  $('toff').textContent = !at ? 'not set' : z === null ? 'no terrain there' : `EH ${(z + (geoidAt(...at) ?? 0)).toFixed(1)} m`; $('mates').textContent = mates.length ? `shared with ${mates.length === 1 ? mates[0].name : `${mates.length} others`}` : '';
  $('settake').textContent = at ? 'Move' : 'Set on map'; $('settake').classList.toggle('main', !at); $('notoff').hidden = !at; showUseFor('takefor', x => !at || !!x.takeoff && x.takeoff.every((v, i) => v === at[i]));
  $('ctrl').innerHTML = !home ? '' : home.error ? `<p class="bad">${esc(home.error)}</p>` : `${controllerTable(r.drone, home, aslAt(...middle(b), r.h), r.above)}
    <p class="mut">${esc(`Highest ground on the way: EH ${(home.way.z + (geoidAt(...home.way.at) ?? 0)).toFixed(0)} m. Max Altitude on the controller must be more than ${home.climb} m.`)}</p>`;
}

function showExport() { // the files that can be saved. A block that is not written says why
  const kindOf = b => b.drone === 'p4' ? 'KML' : 'KMZ', kinds = new Set(blocks.map(kindOf)), left = []; let ready = 0; // left: those that cannot be saved
  $('xempty').hidden = !!(blocks.length || points.length); $('xfly').hidden = !blocks.length; $('xphone').hidden = !blocks.length && !points.length; $('xmore').hidden = !rows.length && !points.length;
  const rowsOf = b => { // what the table says about a block, and why it cannot be saved
    const kind = kindOf(b), r = rowOf(b), no = !r ? [fails.get(b) || 'it has no result'] : kind === 'KML' ? [] : whyNot(r), s = r ? stateOf(r) : { kind: 'no' }, up = t => t[0].toUpperCase() + t.slice(1);
    return { b, kind, no: no.map(t => `${up(t.replace(/^(it|its) (has|is|needs) /, '').replace(/^its /, ''))}.`), dot: no.length ? s.kind === 'plain' ? 'plain' : 'no' : s.kind, word: s.word, more: s.kind === 'no' && s.text ? ` ${s.text}` : no.includes(NO_START) ? ' Set it under Blocks, or choose ASL.' : '', note: !no.length && r && !b.takeoff ? kind === 'KML' ? s.text : `No takeoff point. Safe Takeoff and RTH altitude are written as ${startOf(r, r.o).climb} m, counted from the lowest ground within ${NEARBY} m. Set them on site.` : '' }; // more: the numbers, and what to do. note: it can be saved, but
  };
  const line = ({ b, kind, no, dot, word, more, note }, inside) => { // a button that is switched off does not feel the mouse, so what stands around it carries the reason
    const i = blocks.indexOf(b), tip = no.length ? ` data-tip="${esc(`Cannot be saved: ${no.join(' ')}${more}`)}"` : note ? ` data-tip="${esc(note)}"` : '';
    return `<tr class="${inside ? 'in' : ''}${b === picked ? ' on' : ''}"${tip}><td><i class="dot ${dot}" aria-hidden="true">${SIGN[dot]}</i>${btn(esc(b.name), `data-x="${i}"`)}</td><td class="${no.length && dot === 'no' ? 'bad' : 'mut'}">${esc(no.length ? no.join(' ').replace(/\.$/, '') : word)}</td><td>${btn(`Save ${kind}`, `data-fly="${i}" aria-label="Save ${kind} of ${esc(b.name)}"${no.length ? ' disabled' : ''}`)}</td></tr>`;
  };
  const reasons = list => `Not saved: ${list.map(q => `${q.b.name} (${q.no.map(t => t.replace(/\.$/, '').replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase())).join(', ')})`).join(', ')}.`;
  $('xtable').innerHTML = `<tbody>${tree().map(g => {
    const list = g.list.map(rowsOf), off = list.filter(q => q.no.length), can = list.length - off.length; ready += can; left.push(...off);
    return (g.name ? groupLine(g, 2, `<td${off.length ? ` data-tip="${esc(reasons(off))}"` : ''}>${btn(can === list.length ? `Save ${can}` : `Save ${can} of ${list.length}`, `data-gfly="${esc(g.id)}" aria-label="Save the mission files of ${esc(g.name)}"${can ? '' : ' disabled'}`)}</td>`, false) : '') + (g.name && folded.has(g.id) ? '' : list.map(q => line(q, !!g.name)).join(''));
  }).join('')}</tbody>`;
  if (left.length) $('xsave').dataset.tip = reasons(left); else delete $('xsave').dataset.tip;
  $('xsum').textContent = ready < blocks.length ? `${ready} of ${blocks.length} can be saved` : ''; $('fly').textContent = `Save all ${kinds.size > 1 ? 'files' : [...kinds][0] || 'KMZ'}`; $('fly').disabled = !ready;
}
function show() {
  const empty = !blocks.length && !points.length && !G && !photos.length && !sat.on && !wides.length;
  if (!G) flat();
  $('welcome').hidden = !empty; document.querySelector('header .btn').classList.toggle('main', empty);
  for (const [id, off] of [['csv', !rows.length], ['layer2', !rows.length], ['layer3', !points.length], ['pack', !blocks.length && !points.length], ['geo', !rows.some(r => r.near)], ['undo', !past.length], ['solid', !G]]) $(id).disabled = off;
  const some = rows.filter(r => r.drone !== 'p4').length;
  $('bestall').disabled = some < 2; $('bestall').textContent = busy ? 'Stop' : 'Optimise'; $('bestall').classList.toggle('main', rows.some(wasteful));
  $('besttip').dataset.tip = rows.length && !some ? 'Not for the Phantom 4: its blocks are small so that it stays in sight.' : BEST;
  showCard(); showHeld(); showTable(); showPoints(); showExport(); showKey();
  if (tool && !picked && !['new', 'gcp', 'move'].includes(tool) || tool === 'move' && !chosen) setTool(null); else showHint();
  entered = null;
}

// ---------- mission files ----------

let checks = [];
const checked = new WeakMap();
function checkAll() {
  checks = missions.map(m => {
    const mid = m.ring || m.path.map(p => p.at), c = [0, 1].map(k => mid.reduce((s, p) => s + p[k], 0) / mid.length), r = rows.find(r => r.name === m.name) || rows.find(r => contains(r.block, c)) || null, at = r?.block.takeoff, z = at ? heightAt(...at) : null, safe = r?.o.clear ?? opts.clear, key = [safe, r?.name, r?.h, r?.above, r?.drone, at, r?.home?.need].join(), old = checked.get(m);
    if (old && old.key === key && old.G === G && old.GEO === GEO) return Object.assign(old.c, { r });
    let c2;
    try { if (!G) throw new Error('Add a DEM to check this file'); c2 = { m, r, ...checkMission(m, { clear: safe, plan: r, takeoff: z === null ? null : { at, z } }) }; } catch (e) { c2 = { m, r, error: e.message, notes: [e.message] }; }
    checked.set(m, { key, G, GEO, c: c2 });
    return c2;
  });
  $('missions').hidden = !missions.length;
  $('missions').innerHTML = !missions.length ? '' : `<h2>Mission files</h2><table><tbody>${checks.map((c, i) => `<tr${c.m.name === shown ? ' class="on"' : ''}><td>${btn(esc(c.m.name), `data-m="${i}"`)}</td><td${c.notes.length ? ' class="bad"' : ''}>${c.error ? 'not checked' : c.notes.length ? `${c.notes.length} problem${c.notes.length > 1 ? 's' : ''}` : 'OK'}</td></tr>`).join('')}</tbody></table>${(c => {
    if (!c) return '';
    const lines = c.error ? [] : [['Heights', c.how], ['Closest ground', `${c.close.toFixed(0)}${c.close >= Math.max(60, (c.r?.o.clear ?? opts.clear) + 10) ? ' m or more' : ' m'}`], ['Above ground', `${c.low.toFixed(0)}-${c.high.toFixed(0)} m`], ...(c.gap ? [['Between lines', `${c.gap.toFixed(1)} m${c.thin === null ? '' : `. ${percent(c.thin)} of the area gets less than ${LEAST}% side overlap`}`]] : []), ['Drone', c.m.drone || 'not a Mavic 3E or Matrice 4E'], ...(c.m.safe !== null ? [['Safe takeoff', `${c.m.safe} m in the file`]] : []), ['RTH altitude', c.m.rth !== null ? `${c.m.rth} m in the file` : 'not in the file. Set it on the controller']];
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
  gcp: () => [`Click where ${nextName()} goes.`, 'Done'], move: () => [`Drag ${chosen?.name}, or click its new place.`, 'Cancel'], solid: () => ['Drag to turn, right-drag to move, scroll to zoom.'], points: () => [`${morePoints.length + 1} GCPs selected`, 'Clear', btn('Group', 'data-group class="main"')], several: () => [`${others.length + 1} blocks selected`, 'Clear', btn('Merge', 'data-merge class="main"') + btn('Group', 'data-group')],
};
function showHint() { const t = tool || (morePoints.length && !$('p-gcps').hidden ? 'points' : others.length ? 'several' : scene.on ? 'solid' : null), [text, end, more = ''] = t ? HINT[t]() : []; $('hint').hidden = !t; $('hint').innerHTML = t ? `<span>${esc(text)}</span>${more}${end ? btn(end, 'data-done') : ''}` : ''; }
$('hint').addEventListener('click', e => { const gcps = !tool && morePoints.length && !$('p-gcps').hidden;
  if ('group' in e.target.dataset) { if (gcps) groupPoints(pointsOn(), freeGroup()); else groupBlocks(selection(), freeGroup()); }
  else if ('merge' in e.target.dataset) mergeAll(selection()); else if ('done' in e.target.dataset && gcps) { setPointsOn([]); } else if (!('done' in e.target.dataset)) return; else if (tool) setTool(null); else select(picked); });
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
let lastTag = '', lastTime = 0, pull = null; // pull: a number that is held and slid: {f, x, y, v, n, on, changed}
function snapshot(tag = '') { const now = performance.now(), same = tag && tag === lastTag && (now - lastTime < 1500 || pull?.changed); lastTag = tag; lastTime = now; if (!same) past.push({ blocks, points, missions, catchments, picked, usual }); }
function change(next, pick, tag, note) { snapshot(tag); remarks = note ? [note] : []; blocks = next; picked = pick; remember(); recompute(); } // every edit goes through here, so it can be undone. note: what to say afterwards
function replace(old, list) { change(blocks.flatMap(b => b === old ? list : [b]), list[0] || null); }
function undo() {
  const p = past.pop();
  if (!p) return;
  ({ blocks, points, missions, catchments, picked, usual } = p); others = []; chosen = null; problems = []; remarks = []; draft = []; lastTag = '';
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
const selection = () => picked ? [picked, ...others] : [];
page.also = () => others; page.target = () => $('p-gcps').hidden ? null : chosen;
const select = b => { if (b !== picked || others.length) { picked = b; others = []; show(); draw(); } };
function alsoSelect(b) { // Shift or Ctrl and a click on the map: this block too, or no longer
  if (!picked) picked = b; else if (b === picked) { shut = !others.length; [picked = null, ...others] = others; } else others = others.includes(b) ? others.filter(x => x !== b) : [...others, b];
  setTool(null); show(); draw();
}
function closeBlock() { picked = null; others = []; shut = true; show(); draw(); }
function blockMenu(x, y, b, at) { // at: the place that was clicked on the map, if it was there
  const all = selection();
  if (all.length > 1 && all.includes(b)) return openMenu(x, y, `${all.length} blocks`, [['Merge', () => mergeAll(all)], ['Rename…', () => renameBlocks(x, y, blocks.filter(q => all.includes(q)))], ...groupItems(x, y, all, name => groupBlocks(all, name)), ['Show on the map', () => fit(all)], null, ['Delete', () => change(blocks.filter(q => !all.includes(q)), null), { bad: true }]]);
  select(b);
  openMenu(x, y, b.name, [
    ['Edit outline', () => setTool('edit')], ['Cut in two', () => setTool('cut')], ['Merge with…', () => setTool('merge'), { off: blocks.length < 2 }], ['Rename', () => askText(x, y, 'Name', b.name, v => replace(b, [{ ...b, name: blocks.some(q => q.name === v) ? freeNames(v)[0] : v }]))], ...groupItems(x, y, [b], name => groupBlocks([b], name)), null,
    at ? ['Take off here', () => setTakeoff(b, at)] : ['Set takeoff point', () => setTool('takeoff')], ...(at ? [['Add a GCP here', () => { openTab('gcps'); addPoint(at); }], ...catchmentItem(at)] : [['Show on the map', () => fit([b])]]), null,
    ['Delete', () => { const i = blocks.indexOf(b), next = blocks.filter(q => q !== b); change(next, next[Math.min(i, next.length - 1)] || null); }, { bad: true }],
  ]);
}
function placeMenu(x, y, at) { // where there is no block and no point
  openMenu(x, y, '', [['Draw a block from here', () => { setTool('new'); draft = [at]; draw(); }], ['Add a GCP here', () => { openTab('gcps'); addPoint(at); }], ...(picked ? [[`Take off here for ${picked.name}`, () => setTakeoff(picked, at)]] : []), ...catchmentItem(at), ['Copy coordinates', () => copyText(`${metres(at, 1)} (${proj.name}), ${latLon(at, 7)}`)]]);
}
const catchmentAt = at => catchments.find(c => contains({ polys: [c.rings], box: c.box }, at));
function catchmentItem(at) { const c = catchmentAt(at); return c ? [['Remove the catchment', () => setCatchments(catchments.filter(q => q !== c))]] : G || wides.length ? [['Include the catchment above here', () => addCatchment(at)]] : []; }
function setCatchments(next, note) { snapshot(); catchments = next; problems = []; remarks = note ? [note] : []; remember(); return recompute(); }
const tooMuch = () => cellsIn(common(around(), join([...(G ? [boxOf(G)] : []), ...layers.map(l => l.whole || boxOf(l)), ...wides.map(wideBox)])) || [0, 0, 0, 0]) > MOST_CELLS; // more terrain than can be kept in full detail
async function addCatchment(at) { // all ground that drains to this place stays on the map in full detail, also on the phone
  tell('Looking for the catchment…'); await new Promise(f => setTimeout(f, 20));
  const c = catchmentOf(at, Math.min(NEAR[1], Math.max(NEAR[0], scene.on ? 0 : 15 * dpr() / view.s))); if (!c) return say(['There is no terrain here, so no catchment can be found']);
  const old = catchments, size = `${c.km2.toFixed(c.km2 < 10 ? 1 : 0)} km²`; catchments = [...old.filter(q => !contains({ polys: [c.rings], box: c.box }, q.at)), c]; // a smaller one inside it is part of it now
  const next = catchments, much = tooMuch(); catchments = old;
  if (much) return say([`This catchment has ${size}. Together with the blocks that is more than the ${Math.round(MOST_CELLS * CELL * CELL / 1e6)} km² that fit in full detail. Click further up the stream`]);
  await setCatchments(next, c.open ? `Catchment found in part: ${size} so far.` : `Catchment of ${size} included. The field package will cover all of it.`);
  const now = catchments.find(q => q.at === at); if (now && !scene.on) fitBox(grow(now.box, RIM));
}
function takeoffMenu(x, y, s) {
  const b = s.list.includes(picked) ? picked : s.list[0];
  openMenu(x, y, takeoffName(s), [['Move', () => { select(b); setTool('takeoff'); }, { off: s.list.length > 1 }], ['Use for…', () => openMenu(x, y, 'Use for', targets().map(([, name, list]) => [`${name} (${list.length})`, () => takeFor(s.at, list), { off: list.every(q => s.list.includes(q)) }])), { off: s.list.length === blocks.length }], null, ['Remove', () => { const all = new Map(s.list.map(q => [q, { ...q, takeoff: undefined }])); change(blocks.map(q => all.get(q) || q), all.get(picked) || picked); }, { bad: true }]]);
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
  const { at } = hit, near = (list, far) => list.map(q => [q, pixels(q.at, at)]).filter(q => q[1] < far).sort((a, b) => a[1] - b[1])[0]?.[0], p = near(points.filter(p => !page.hides(p)), 14), s = near(takeoffs(), 14), b = hit.block || selection().find(b => contains(b, at)) || blocks.find(b => contains(b, at) && !page.hides(b));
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
  try { const b = makeBlock(freeNames('Block')[0], [[ring]], proj); b.group = picked?.group; change([...blocks, b], b); } catch (e) { say([`New block: ${e.message}`]); }
}
function cut(a, b) {
  const old = picked;
  try {
    if (old.polys.length > 1 || old.polys[0].length > 1) throw new Error('a block with holes or several parts cannot be cut this way');
    const names = freeNames(old.name, 2);
    replace(picked, splitRing(old.polys[0][0], a, b).map((ring, i) => carry(makeBlock(names[i], [[ring]], proj), { ...old, file: undefined, height: undefined, kept: undefined, told: undefined, dir: undefined, rev: undefined })));
  } catch (e) { say([`${old.name}: ${e.message}`]); }
}
function mergeAll(list) { // these blocks become one. What was set for the first one stays
  const [a] = list; list = blocks.filter(b => list.includes(b)); const was = list.map(rowOf), name = list.map(b => b.name).join('+'), names = l => l.length > 1 ? `${l.slice(0, -1).map(b => b.name).join(', ')} and ${l[l.length - 1].name}` : l[0].name;
  let n, polys = a.polys, rest = list.filter(b => b !== a);
  while (rest.length) { // each time one that reaches what is joined already
    let why = '', hit = null;
    for (const b of rest) try { polys = joined({ polys }, b); hit = b; break; } catch (e) { why ||= e.message; }
    if (!hit) return say([`${names(list.filter(b => !rest.includes(b)))} cannot be merged with ${names(rest)}: ${why}`]);
    rest = rest.filter(b => b !== hit);
  }
  try { n = carry(makeBlock(blocks.some(x => x.name === name) ? freeNames(name)[0] : name, polys, proj), a); } catch (e) { return say([`${names(list)} cannot be merged: ${e.message}`]); }
  Object.assign(n, { file: undefined, kept: undefined, told: undefined, dir: undefined, rev: undefined, rth: higher(...list.map(b => b.rth)), height: list.every(b => b.height === a.height) ? a.height : undefined, takeoff: a.takeoff || list.find(b => b.takeoff)?.takeoff });
  change(blocks.flatMap(x => x === a ? [n] : list.includes(x) ? [] : [x]), n, '', () => { // said when the new block has been worked out
    const r = rowOf(n), before = was.every(w => w && Number.isFinite(w.trip.minutes)) && was.reduce((s, w) => s + w.trip.minutes, 0), mixed = list.some(b => b.drone !== a.drone || b.heights !== a.heights);
    return `${names(list)} are one block now${mixed ? `, for the ${DRONES[n.drone].name}` : ''}${r && before && Number.isFinite(r.trip.minutes) ? `: ${r.trip.flights > 1 ? `${r.trip.flights} flights` : 'one flight'} of ${r.trip.minutes.toFixed(1)} min${r.trip.flights > 1 ? ' together' : ''} instead of ${list.length === 2 ? 'two' : list.length} with ${before.toFixed(1)} min together` : ''}`;
  });
}
function mergeWith(b) { mergeAll([picked, b]); setTool(blocks.length > 1 ? 'merge' : null); }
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
page.tap = (at, near, on, more) => { // on: the block that was hit in the 3D view. more: Shift was held
  const gcps = !$('p-gcps').hidden, under = on ? [on] : blocks.filter(b => contains(b, at) && (!page.hides(b) || b === picked));
  if (tool === 'move') { const p = chosen; setTool(null); return setPoint(p, { at }); }
  if (tool === 'gcp') return addPoint(at);
  if (tool === 'takeoff') { const same = takeoffs().find(s => pixels(s.at, at) < 14); setTool(null); return setTakeoff(picked, same ? same.at : at); }
  if (tool === 'new') { if (draft.length > 2 && pixels(draft[0], at) < 12) return finishDraft(); draft.push(at); return draw(); }
  if (tool === 'cut') { draft.push(at); if (draft.length === 2) { const [a, b] = draft; setTool(null); cut(a, b); } return draw(); }
  const next = under.find(b => b !== picked);
  if (tool === 'merge') return next && mergeWith(next);
  if (tool) return;
  if (more && gcps && near) return alsoPoint(near);
  if (more) { const b = under.find(b => !selection().includes(b)) || under[0]; return b && alsoSelect(b); }
  if (near && pixels(near.at, at) < (gcps ? 22 : 9)) { if (!gcps) openTab('gcps'); if (gcps && near === chosen && !morePoints.length) return setPointsOn([]); return choose(near); } // what is clicked opens on its own page, and is let go of with a second click
  const s = takeoffs().find(s => pixels(s.at, at) < 10), b = next || under[0] || s && (s.list.includes(picked) ? picked : s.list[0]);
  if (b) { if (gcps) openTab('plan'); else if (b === picked && !others.length) return closeBlock(); return select(b); }
  if (gcps && chosen) setPointsOn([]); else if (picked) closeBlock(); // an empty place closes what is open
};
page.hover = at => { tip = at; if (tool) draw(); };

// ---------- map ----------

let overlay = '', sheet = null; // overlay: what is shown in colour, 'cover' (how many photos see a place), 'fine' (size of a pixel there) or nothing. sheet: that as a picture of the part of the map that is on screen, and some more around it
const FINE = ['#3b4cc0', '#1fa3c9', '#3fae5a', '#f2cf1d', '#f07b1a', '#a3148f'], COVER = ['#f2a600', '#00b894']; // the last colour of FINE: coarser than allowed
function fineSteps() { // the classes of the photo detail end at the coarsest one allowed
  const hi = opts.gsd, lo = Math.min(...rows.map(r => Math.max(0, r.h - r.t.high) * r.cm)), step = [0.1, 0.2, 0.5, 1, 2].find(s => s >= (hi - lo) / 5) || 5;
  return { of: v => v > hi + 0.005 ? 5 : Math.max(0, 4 - Math.floor((hi - v) / step + 1e-9)), text: k => k === 5 ? `over ${hi.toFixed(1)}` : k ? `${(hi - (5 - k) * step).toFixed(1)}-${(hi - (4 - k) * step).toFixed(1)}` : `up to ${(hi - 4 * step).toFixed(1)}` };
}
function drawOverlay(u) {
  const half = [canvas.width, canvas.height].map(v => v / 2 / view.s), here = [view.x - half[0], view.y - half[1], view.x + half[0], view.y + half[1]], cell = 4 * u / view.s;
  if (sheet?.rows !== rows || sheet.kind !== overlay || sheet.G !== G || !within(here, sheet.box) || cell > sheet.cell * 2 || cell < sheet.cell / 2) {
    const box = grow(here, Math.max(...half) / 3), { w, h, n, cm } = photoGrid(rows, box, cell), pic = document.createElement('canvas'), g = pic.getContext('2d'), steps = fineSteps(), colours = overlay === 'fine' ? FINE : COVER, seen = new Set(); pic.width = w; pic.height = h;
    const img = g.createImageData(w, h), px = new Uint32Array(img.data.buffer), ink = colours.map(c => (overlay === 'fine' ? 0xa6 : c === COVER[0] ? 0x90 : 0x78) * 2 ** 24 + parseInt(c.slice(5, 7) + c.slice(3, 5) + c.slice(1, 3), 16));
    n.forEach((v, k) => { if (v < 3) return; const c = overlay === 'fine' ? steps.of(cm[k]) : +(v >= ENOUGH - 0.01); px[k] = ink[c]; seen.add(c); }); g.putImageData(img, 0, 0);
    sheet = { rows, kind: overlay, G, box, cell, pic, w, h, n, cm, seen, steps }; showKey();
  }
  ctx.drawImage(sheet.pic, sx(sheet.box[0]), sy(sheet.box[3]), sheet.w * sheet.cell * view.s, sheet.h * sheet.cell * view.s);
}
function sheetAt([x, y]) { // {n: photos, cm: size of a pixel} at a place, as shown in colour; null where there is nothing
  if (!overlay || !sheet) return null;
  const i = Math.floor((x - sheet.box[0]) / sheet.cell), j = Math.floor((sheet.box[3] - y) / sheet.cell), k = j * sheet.w + i;
  return i < 0 || j < 0 || i >= sheet.w || j >= sheet.h || sheet.n[k] < 1 ? null : { n: sheet.n[k], cm: sheet.cm[k] };
}
page.value = at => { const q = sheetAt(at); return !q ? '' : `<strong>${overlay === 'fine' ? `${q.cm.toFixed(1)}&nbsp;cm` : `${Math.round(q.n)} photo${Math.round(q.n) === 1 ? '' : 's'}`}</strong>`; }; // for the box with the place under the mouse
function drawNumbers(u) { // the photo detail in figures, at even distances. They stand still when the map is moved
  const far = [5, 8, 12, 20, 30, 50, 75, 120, 200, 300, 500, 800, 1200, 2000, 3000, 5000].find(m => m * view.s > 54 * u) || 1e4, [a, b] = [view.x - canvas.width / 2 / view.s, view.y - canvas.height / 2 / view.s];
  for (let x = Math.ceil(a / far) * far; sx(x) < canvas.width; x += far) for (let y = Math.ceil(b / far) * far; sy(y) > 0; y += far) {
    const q = sheetAt([x, y]), [X, Y] = [sx(x), sy(y)];
    if (q && q.n >= 3 && blocks.some(b => contains(b, [x, y])) && !taken.some(t => t[0] < X + 14 * u && t[2] > X - 14 * u && t[1] < Y + 8 * u && t[3] > Y - 10 * u)) label(q.cm.toFixed(1), X, Y + 4 * u, 12.5);
  }
}
const BASIN = '#00838f'; // the outline of a catchment
function showKey() { // what the lines and colours on the map mean, as far as they are on it
  const r = rowOf(picked), c = checks.find(c => c.m.name === shown), on = !scene.on && overlay, item = ([kind, text, colour]) => `<li class="${kind}"${colour ? ` style="--c:${colour}"` : ''}>${text}</li>`;
  for (const [id, kind] of [['cover', 'cover'], ['fine', 'fine']]) { $(id).disabled = !rows.length; $(id).setAttribute('aria-pressed', on === kind); }
  $('key').hidden = scene.on || !blocks.length && !catchments.length; if ($('key').hidden) return;
  $('key').innerHTML = [['edge', 'Flight outline'], ...(catchments.length ? [['line', 'Catchment', BASIN]] : []), ...(!r || c ? [] : r.block.takeoff && r.trip.flights > 1 && r.trip.each.length ? LINES.map((col, k) => ['line', `Battery ${r.trip.each.map((x, i) => i + 1).filter(n => (n - 1) % 2 === k).join(', ')}`, col]) : [['line', 'Flight lines']]), ...(c ? [['mission', 'Lines of the mission file']] : []), ...(r?.block.takeoff && !c ? [['out', r.trip.each.length > 1 ? 'Out, to the lines' : 'Out, to the first line'], ['back', 'Back, to takeoff']] : []), ...(rows.some(r => r.near) ? [['near', `Closer than ${[...new Set(rows.filter(r => r.near).map(r => r.o.clear))].sort((a, b) => a - b).join(' or ')} m`]] : []),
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
  for (const r of rows) if (r.near && (!page.hides(r.block) || r.block === picked)) ctx.drawImage(r.red ||= redLayer(r), sx(r.t.X), sy(r.t.Y), r.t.w * G.cell * view.s, r.t.h * G.cell * view.s);
  const all = selection(); if (others.length) for (const b of all) { ctx.beginPath(); for (const ring of b.polys.flat()) ring.forEach((p, i) => i ? ctx.lineTo(...scr(p)) : ctx.moveTo(...scr(p))); ctx.fillStyle = 'rgba(20,110,200,.24)'; ctx.fill('evenodd'); }
  for (const c of catchments) for (const ring of c.rings) { ctx.beginPath(); ring.forEach((p, i) => i ? ctx.lineTo(...scr(p)) : ctx.moveTo(...scr(p))); ctx.lineJoin = 'round'; ctx.lineWidth = 5 * u; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.stroke(); ctx.lineWidth = 2.5 * u; ctx.strokeStyle = BASIN; ctx.stroke(); }
  drawBlocks(all);
  const r = rows.find(r => r.block === picked), c = checks.find(c => c.m.name === shown);
  if (r?.near && (picked.box[2] - picked.box[0]) * view.s > 90 * u) { spot(r.t.at, 8, null, '#fff', 5); spot(r.t.at, 8, null, '#c0151b'); label('Worst spot', sx(r.t.at[0]), sy(r.t.at[1]) - 14 * u); }
  if (c) drawMission(c, u);
  if (page.target()) for (const p of [chosen, ...morePoints]) spot(p.at, 15, 'rgba(255,225,77,.45)', '#0b4f94', 3); // the GCPs that are selected
  drawPoints(page.target(), !$('p-gcps').hidden);
  const w = !c && r?.route;
  if (w) {
    drawFlight(picked.takeoff, r, u);
    if (!battery) label('Start', sx(w.pts[0][0]), sy(w.pts[0][1]) - 10 * u);
  }
  for (const s of takeoffs()) { if (s.list.every(b => page.hides(b) && b !== picked)) continue; spot(s.at, s.list.includes(picked) ? 8 : 6, '#111'); label(takeoffName(s), sx(s.at[0]), sy(s.at[1]) - 13 * u); }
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
  for (const r of rows) if (['gsd', `safe-${r.drone}`].includes(e.target.id) && !r.held) r.block.kept = r.block.told = undefined; // these decide what is suggested: heights that follow the suggestion go on following it
  clearTimeout(timer); timer = setTimeout(() => { remember(); recompute(); }, 250);
});
for (const id in EACH) for (const k in DRONES) $(`${id}-${k}`).addEventListener('change', e => { if (e.target.value === '') e.target.value = EACH[id][1](k); });
$('optsum').addEventListener('click', () => openTab('set'));
const withCraft = (b, own) => ({ ...b, ...own, ...(own.drone === b.drone || rowOf(b)?.held ? {} : { kept: undefined, told: undefined }) }); // another drone has another camera: a height that follows the suggestion goes on following it
for (const id of ['drone', 'heights']) $(id).addEventListener('change', e => { const v = e.target.value, n = withCraft(picked, { drone: picked.drone, [id]: v }); change(blocks.map(b => b === picked ? n : b), n); usual = { ...usual, [id]: v }; remember(); }); // after the step for undo was kept
useFor('craftfor', list => { const { drone, heights } = picked; change(blocks.map(b => b !== picked && list.includes(b) ? withCraft(b, { drone, heights }) : b), picked); });
$('opts').addEventListener('submit', e => e.preventDefault());
const pick = (b, move = true) => { picked = b; others = []; show(); showHint(); if (move) fit([b]); else draw(); };
for (const id of ['table', 'gtable']) $(id).addEventListener('mousedown', e => { if (e.shiftKey || e.ctrlKey || e.metaKey) e.preventDefault(); }); // it selects rows: no text is marked, and no field gets the cursor
$('table').addEventListener('click', e => {
  const tr = e.target.closest('tbody tr'), more = e.shiftKey || e.ctrlKey || e.metaKey; if (!tr || foldOrSee(e) || e.target.matches('input') && !more) return;
  if (tr.dataset.g !== undefined && e.detail === 2 && e.target.matches('.gname')) { const r = tr.getBoundingClientRect(); return renameGroup(r.left + 40, r.bottom, tr.dataset.g); }
  if (tr.dataset.g !== undefined) return inPlace(tr, () => setBlocks(pickRows(e, members(tr.dataset.g.slice(2)), tree().flatMap(g => g.list), selection())));
  const b = blocks[tr.dataset.b], { i, auto, t } = more ? {} : e.target.closest('button')?.dataset || {};
  if (auto) return setHeight(b);
  if (t) { pick(b, false); if (!b.takeoff) setTool('takeoff'); return fitBox(b.takeoff ? join([b.box, [...b.takeoff, ...b.takeoff]]) : b.box); }
  const next = pickRows(e, [b], tree().flatMap(g => g.list), selection());
  if (i && next.length) { setBlocks(next); $('scroll').scrollTo({ top: 0, behavior: 'smooth' }); } else inPlace(tr, () => setBlocks(next)); // a click on the name opens the block, at the top
  if (!more && next.length) fit([b]);
});
dragToGroup($('table'), tr => { const b = blocks[tr.dataset.b], all = selection(); return all.includes(b) ? all : [b]; }, (list, id) => groupBlocks(list, id.slice(2)));
$('shutcard').addEventListener('click', closeBlock);
$('panel').addEventListener('click', e => { // a click on anything else lets go of what is selected. The rows of a table see to that themselves
  const t = e.target, card = t.closest('#card'), control = t.closest('button,input,select,label,a,summary,[tabindex]'); if (!t.isConnected || t.closest('table') || !getSelection().isCollapsed) return;
  if (others.length) { if (!card || !control) closeBlock(); } else if (picked && !card && !control && !$('p-plan').hidden) closeBlock(); // one open block stays while its numbers are changed, or a button is used
  if (morePoints.length || chosen && !control && !$('p-gcps').hidden) setPointsOn([]);
});
dragToGroup($('gtable'), tr => { const p = points[tr.dataset.b], all = pointsOn(); return all.includes(p) ? all : [p]; }, (list, id) => { const g = groups().find(g => `p:${g.key}` === id); if (!id) return groupPoints(list, ''); groupPoints(g.own ? list : [...g.list, ...list], g.label); }); // a group by the letters of the names gets its name for good
$('table').addEventListener('focusin', e => { const b = blocks[e.target.dataset.h], tr = e.target.closest('tr'); if (b && b !== picked) inPlace(tr, () => pick(b, false)); });
$('which').addEventListener('change', e => pick(blocks[e.target.value]));
for (const [box, keys] of [['dials', ['height', 'gsd']], ['dials2', ['side', 'front', 'dir', 'speed', 'rth']]]) $(box).innerHTML = keys.map(k => [k, DIALS[k]]).map(([k, [label, unit, step, tip]]) => `<div class="dial" id="x-${k}"><div class="cap"><label for="d-${k}"${tip !== undefined ? ` data-tip="${tip}"` : ''}>${label}</label>${btn('↺', `data-undial="${k}" aria-label="${label}: back to automatic" title="Back to automatic"`)}</div><div class="num"><input id="d-${k}" data-dial="${k}" type="number" step="${step}"><span>${unit}</span></div>${k === 'height' || k === 'gsd' ? `<p id="s-${k}"></p>` : ''}</div>`).join('');
function enter(f) { // a number was typed or slid, at the top or in the table
  const v = f.value.trim() === '' ? undefined : Number(f.value);
  entered = f;
  if (f.dataset.dial) setDial(f.dataset.dial, v); else if (f.dataset.h) { const b = blocks[f.dataset.h]; if (b !== picked) pick(b, false); setHeight(b, v, `${b.name} height`); }
}
$('scroll').addEventListener('change', e => { if (e.target.dataset.dial || e.target.dataset.h) enter(e.target); });

// Hold a number and slide left or right to change it; a click still types. The mouse wheel only scrolls the page, so that it never changes a number by accident.
// Coordinates of GCPs are left out: they are measured, and a slip of the hand would not be noticed.
const onArrows = (f, e) => getComputedStyle(f).appearance !== 'textfield' && e.offsetX > f.clientWidth - 18; // the small arrows of the field keep their own work
$('scroll').addEventListener('pointerdown', e => {
  const f = e.target;
  pull = f.matches('input[type=number]') && !f.dataset.p && !e.button && e.isPrimary && (f.value || f.placeholder) !== '' && !onArrows(f, e) ? { f, x: e.clientX, y: e.clientY, v: Number(f.value === '' ? f.placeholder : f.value), n: 0, on: false } : null;
});
$('scroll').addEventListener('pointermove', e => {
  const p = pull; if (!p) return;
  if (!e.buttons || !p.f.isConnected) return letGo();
  if (!p.on) {
    const dx = Math.abs(e.clientX - p.x); if (dx < 5 || dx < Math.abs(e.clientY - p.y)) return;
    p.on = true; p.x = e.clientX; p.f.setPointerCapture(e.pointerId); p.f.blur(); getSelection().removeAllRanges(); p.f.classList.add('pulled'); document.body.classList.add('pulling');
  }
  const n = Math.trunc((e.clientX - p.x) / 8), far = n + Math.sign(n) * Math.max(0, Math.abs(n) - 12); // far out it goes twice as fast
  if (far !== p.n) { p.n = far; turn(p.f, p.v, far); p.changed = true; }
});
function letGo() { if (pull?.on) { pull.f.classList.remove('pulled'); document.body.classList.remove('pulling'); } pull = null; }
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) $('scroll').addEventListener(type, letGo);
$('scroll').addEventListener('wheel', e => { // a browser turns a number that has the cursor in it. Here the page scrolls instead
  if (e.ctrlKey || e.target !== document.activeElement || !e.target.matches('input[type=number]')) return;
  e.preventDefault(); $('scroll').scrollTop += e.deltaY * (e.deltaMode ? 40 : 1);
}, { passive: false });
function turn(f, from, n) { // n steps up or down from where the slide began
  const { dial, h, step: own } = f.dataset, step = dial ? DIALS[dial][2] : Number(own || f.step) || 1, to = Math.min(f.max === '' ? Infinity : +f.max, Math.max(f.min === '' ? -Infinity : +f.min, from + n * step));
  f.value = +to.toFixed(4);
  if (dial || h) enter(f); else f.dispatchEvent(new Event('input', { bubbles: true }));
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
$('table').addEventListener('contextmenu', e => { const tr = e.target.closest('tbody tr'); if (!tr || e.target.matches('input')) return; e.preventDefault(); if (tr.dataset.g !== undefined) return groupTools(e.clientX, e.clientY, tr.dataset.g); blockMenu(e.clientX, e.clientY, blocks[tr.dataset.b]); });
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
$('suggest').addEventListener('click', () => setOwn(picked, NONE));
$('reverse').addEventListener('click', () => setOwn(picked, { rev: picked.rev ? undefined : true }));
$('notoff').addEventListener('click', () => setTakeoff(picked, undefined));
const takeFor = (at, list) => { const all = new Map(list.map(b => [b, { ...b, takeoff: at }])); change(blocks.map(b => all.get(b) || b), all.get(picked) || picked); };
useFor('takefor', list => takeFor(picked.takeoff, list));
$('undo').addEventListener('click', undo);
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select')) return;
  if (e.key === 'Escape') { if (tool) setTool(null); else if (others.length) select(picked); else if (picked) closeBlock(); }
  if (e.key === 'Enter' && tool === 'new') { e.preventDefault(); finishDraft(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
});
$('zin').addEventListener('click', () => zoom(1.6)); $('zout').addEventListener('click', () => zoom(1 / 1.6));

$('pack').addEventListener('click', async () => {
  tell('Making the field package…');
  const all = [...blocks.map(b => b.box), ...[...points.map(p => p.at), ...takeoffs().map(s => s.at)].map(p => [...p, ...p])], day = new Date().toLocaleDateString('en-CA').replace(/-/g, '');
  const out = await makePack({ title: day, titles, box: join([...(all.length ? [grow(join(all), 1000)] : []), ...catchments.map(c => grow(c.box, RIM))]), clear: opts.clear, options: form(), points: points.map(({ name, at, eh, group }) => ({ name, at, eh, group })), blocks: blocks.map(b => { const r = rows.find(r => r.block === b); return { name: b.name, polys: b.polys, own: b.height, set: settingsOf(b), takeoff: b.takeoff, ...(r ? { h: r.h, target: r.target, above: r.above, gsd: r.gsd, drone: r.drone, side: r.side, heights: r.o.heights, ok: !r.unseen.length && !r.route.outside && (r.checking ? !r.notes.length : r.ok) } : {}) }; }) });
  save(`field_${day}.fieldpack`, out);
  news(`Saved field_${day}.fieldpack (${(out.size / 1e6).toFixed(0)} MB). Send it to the phone.`);
});
async function fly(list) { // mission files, or KML for the Phantom 4, one per block
  const files = [], left = [], names = new Set(), bare = [];
  for (const r of list) {
    const p4 = r.drone === 'p4', no = p4 ? [] : whyNot(r);
    let name = p4 ? safeName(r.name) : routeName(r.name); for (let i = 2; names.has(name); i++) name = `${name.replace(/-\d+$/, '')}-${i}`;
    if (no.length) { left.push(`${r.name}: ${no.join(', and ')}`); continue; }
    try { files.push(p4 ? [`${name}.kml`, toKml(name, [{ ...r.block, h: r.h }]), 'application/vnd.google-earth.kml+xml'] : [`${name}.kmz`, new Blob([await toKmz(r, r.o)], { type: 'application/vnd.google-earth.kmz' })]); names.add(name); if (!p4 && !r.block.takeoff) bare.push(r); } catch (e) { left.push(`${r.name}: ${e.message}`); }
  }
  for (const f of files) { save(...f); await new Promise(f => setTimeout(f, 200)); } // too many downloads at once and the browser drops some
  say(left.length ? left.map(t => `Not written. ${t}`) : [], '', !files.length ? '' : `Saved ${files.map(f => esc(f[0])).join(', ')}. ${[files.some(f => /kmz$/.test(f[0])) && 'Copy the KMZ to the microSD card, then on the controller: Flight Route, Import Route.', files.some(f => /kml$/.test(f[0])) && 'Put the KML on the SD card, in the folder DJI/KML.'].filter(Boolean).join(' ')}${bare.length ? `<br><strong>${esc(nameList(bare))}: no takeoff point.</strong> Safe Takeoff and RTH altitude are only an estimate. Set them on the controller on site; UAV Field shows them.` : ''}`);
}
$('fly').addEventListener('click', () => fly(rows));
$('xtable').addEventListener('click', e => { if (foldOrSee(e)) return; const { x, fly: one, gfly } = e.target.dataset, g = e.target.closest('.grp'); if (gfly) return fly(members(gfly.slice(2)).map(rowOf).filter(Boolean)); if (g) return fit(members(g.dataset.g.slice(2))); if (one) fly([rowOf(blocks[one])]); if (x) pick(blocks[x]); });
$('bestall').addEventListener('click', () => { if (busy) halt = true; else optimise(); });
for (const id of ['cover', 'fine']) $(id).addEventListener('click', () => { overlay = scene.on || overlay !== id ? id : ''; flat(); show(); draw(); }); // they are drawn on the flat map
$('layer2').addEventListener('click', () => save('blocks.geojson', toLayer(rows), 'application/geo+json'));
$('layer3').addEventListener('click', () => save('gcps.geojson', toPointLayer(points, blocks), 'application/geo+json'));
$('csv').addEventListener('click', () => save('flight_heights.csv', toCsv(rows, opts), 'text/csv'));
$('geo').addEventListener('click', () => save('too_close.geojson', toNearLayer(rows), 'application/geo+json'));

const AUTHOR = [['Author', 'damiel-hub', 'https://github.com/damiel-hub'], ['Code', 'github.com/damiel-hub/uav-tools', 'https://github.com/damiel-hub/uav-tools']]; // About, under Settings
$('author').innerHTML = AUTHOR.map(([k, text, link]) => `<dt>${k}</dt><dd>${link ? `<a href="${link}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text)}</dd>`).join('');

(async () => {
  if (tooOld) return say(['This browser is too old. Use a current Chrome, Edge or Safari']);
  await loadEgm(EGM96);
  try { await restore(); } catch (e) { problems.push(`The saved work could not be opened: ${e.message}`); }
  shadeOf = '';
  try { slim(localStorage.getItem('uav-slim') === '1'); widen(+localStorage.getItem('uav-side') || null); } catch { slim(false); }
  setTool(null); showConvert();
  await recompute();
  fit();
  if (location.protocol.startsWith('http')) navigator.serviceWorker?.register('sw.js').catch(() => {}); // from then on it also opens without a network
})();
