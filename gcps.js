'use strict';
// The GCPs: a table that can be edited, adding and moving them on the map, groups by name, spacing.

let morePoints = []; // selected together with `chosen`
let group = null, chosen = null, titles = {}; // group: the one that is exported, null for all. chosen: the selected point. titles: what stands above the maps in the scrapbook, by group
const groupOf = name => { const p = String(name).match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim(); return p.length === 1 ? '*' : p.toLowerCase(); }; // 'Pt 12' → pt. Names with a single letter (A1, B2) are the parts of one long river, so they stay together
const keyOf = p => p.group ? `=${p.group}` : groupOf(p.name); // a group that was given by hand counts before the letters of the name
function groups() { // [{key, label, list, own: given by hand}], in the order of the names
  const all = new Map(); for (const p of [...points].sort(byName)) { const k = keyOf(p); (all.get(k) || all.set(k, []).get(k)).push(p); }
  return [...all].map(([key, list]) => { const letter = p => p.name.trim()[0], [a, b] = [list[0], list[list.length - 1]]; return { key, list, own: !!a.group, label: a.group || (key === '*' ? letter(a) === letter(b) ? letter(a) : `${letter(a)}–${letter(b)}` : a.name.match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim() || 'No name') }; }).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}
const shownPoints = () => groups().filter(g => group === null || g.key === group).flatMap(g => g.list);
function spacing(list) { // usual distance between one point and the next of the same letters
  const d = list.slice(1).flatMap((p, i) => p.name.match(/^[^\d]*/)[0] === list[i].name.match(/^[^\d]*/)[0] ? [span(p.at, list[i].at)] : []).sort((a, b) => a - b);
  return d.length ? d[d.length >> 1] : null;
}
function setPoints(next, pick, tag, note) { snapshot(tag); remarks = note ? [note] : []; problems = []; points = next; chosen = pick; remember(); recompute(); }
function setPoint(p, more) { const n = { ...p, ...more }; if (more.at) { delete n.eh; delete n.from; } setPoints(points.map(q => q === p ? n : q), n); } // a measured height belongs to the old place
const freePoint = (name, p) => { if (!points.some(q => q !== p && q.name === name)) return name; let i = 2; while (points.some(q => q.name === `${name}-${i}`)) i++; return `${name}-${i}`; };
const likeNext = () => chosen || groups().at(-1)?.list.at(-1); // a new point goes on after the selected one, or the last one
function nextName() { // 'Pt 27' → 'Pt 28'
  const like = likeNext(), m = like?.name.match(/^(.*?)(\d+)\D*$/);
  if (!m) return freePoint(like ? `${like.name} 2` : 'GCP 1');
  const used = points.flatMap(p => { const q = p.name.match(/^(.*?)(\d+)\D*$/); return q && q[1] === m[1] ? [+q[2]] : []; });
  return freePoint(m[1] + String(Math.max(...used) + 1).padStart(m[2][0] === '0' ? m[2].length : 1, '0'));
}
function addPoint(at, name = nextName()) { const p = { name, at, file: 'planner', group: likeNext()?.group }; morePoints = []; setPoints([...points, p].sort(byName), p); }

const GHEAD = [['GCP'], ['E (m)'], ['N (m)'], ['EH (m)', 'Ellipsoidal height. Measured where the file has it, otherwise from the DEM and the geoid (≈).'], ['Block'], ['']];
function showPoints() {
  const all = groups(); if (group !== null && !all.some(g => g.key === group)) group = null; if (!points.includes(chosen)) chosen = points.find(p => p.name === chosen?.name) || null; morePoints = morePoints.filter(p => p !== chosen && points.includes(p));
  const parted = all.length > 1 || !!all[0]?.own, list = all.flatMap(g => g.list), t = $('gtable'), key = all.map(g => `${parted} ${g.key} ${g.label} ${folded.has(`p:${g.key}`)} ${g.list.map(p => p.name).join('\n')}`).join('\n'), some = morePoints.length ? list.filter(p => pointsOn().includes(p)) : list, out = some.filter(p => !blocks.some(b => contains(b, p.at))).length, gap = spacing(some); // with several selected, the numbers are theirs
  $('gcptitle').textContent = morePoints.length ? `${some.length} of ${list.length} GCPs` : 'GCPs'; $('gsum').classList.toggle('part', morePoints.length > 0);
  $('gsum').hidden = !list.length; $('gsum').innerHTML = tile(some.length, '', some.length === 1 ? 'GCP' : 'GCPs') + tile(gap === null ? '–' : gap.toFixed(0), gap === null ? '' : 'm', 'Apart', 'Usual distance from one GCP to the next. In a narrow valley about 200 m is enough, on alternating banks') + tile(some.length - out, '', 'In a block') + tile(out, '', 'Outside', 'GCPs that lie in no flight block', out ? 'warn' : '');
  $('xgroups').hidden = all.length < 2; $('xgroups').innerHTML = all.length < 2 ? '' : [{ key: null, label: 'All', list: points }, ...all].map(g => btn(`${esc(g.label)} <span>${g.list.length}</span>`, `data-g="${esc(g.key ?? '')}"${g.key === null ? ' data-all' : ''} aria-pressed="${g.key === group}"`)).join('');
  $('gempty').hidden = !!list.length; $('glist').hidden = !list.length; $('gbook').hidden = !list.length && !rows.length; $('pcsv').disabled = !list.length;
  const one = group === null ? all.length === 1 ? all[0] : null : all.find(g => g.key === group); $('gtitlebox').hidden = !one; if (one) { $('gtitle').dataset.key = one.key; $('gtitle').placeholder = one.label; if (document.activeElement !== $('gtitle')) $('gtitle').value = titles[one.key] || ''; }
  if (t.dataset.key !== key) {
    t.dataset.key = key;
    t.innerHTML = `<thead><tr>${GHEAD.map(([h, tip]) => `<th scope="col"${tip ? ` data-tip="${esc(tip)}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${all.map(g => { const id = `p:${g.key}`; return (parted ? groupLine({ id, name: g.label, list: g.list }, 6) : '') + (parted && folded.has(id) ? [] : g.list).map(p => `<tr data-b="${points.indexOf(p)}" data-in="${esc(id)}"><td><button type="button" data-name title="Double-click to rename"></button></td>${['E', 'N'].map((k, j) => `<td><input data-p="${j}" type="number" step="0.1" aria-label="${k} of ${esc(p.name)}"></td>`).join('')}<td></td><td></td><td>${btn(icon('more'), `data-more aria-label="Change ${esc(p.name)}"`)}</td></tr>`).join(''); }).join('')}</tbody>`;
  }
  const on = pointsOn();
  for (const tr of t.tBodies[0].rows) {
    if (tr.dataset.g !== undefined) { const g = all.find(g => `p:${g.key}` === tr.dataset.g); tr.className = `grp${g.list.every(p => on.includes(p)) ? ' on' : ''}`; tr.querySelector('[data-see]').checked = !hidden.has(tr.dataset.g); continue; }
    const p = points[tr.dataset.b], [name, e, n, h, b] = tr.cells, z = p.eh === undefined ? heightAt(...p.at) : null, eh = p.eh ?? (z === null ? null : z + (geoidAt(...p.at) ?? 0)), inside = blocks.filter(b => contains(b, p.at));
    tr.className = `${parted ? 'in' : ''} ${on.includes(p) ? 'on' : ''}`; name.firstChild.textContent = p.name; fill(e.firstChild, p.at[0].toFixed(1)); fill(n.firstChild, p.at[1].toFixed(1));
    h.textContent = eh === null ? '–' : `${p.eh === undefined ? '≈ ' : ''}${eh.toFixed(p.eh === undefined ? 1 : 2)}`; h.className = p.eh === undefined ? 'mut' : ''; b.textContent = inside.map(b => b.name).join(', ') || 'none'; b.className = inside.length ? '' : 'few'; b.title = b.textContent;
  }
}
function choose(p, move) { // selects a point, shows its line in the table, and the place on the map if that is wanted
  chosen = p; morePoints = []; if (folded.delete(groupId(p))) remember(); showPoints(); showHint(); draw();
  $('gtable').querySelector('tr.on')?.scrollIntoView({ block: 'nearest' });
  if (move) { const [x, y] = [sx(p.at[0]), sy(p.at[1])]; if (page.solid) page.solid.look([p.at[0] - 120, p.at[1] - 120, p.at[0] + 120, p.at[1] + 120]); else { if (x < 60 || y < 60 || x > canvas.width - 60 || y > canvas.height - 60) [view.x, view.y] = p.at; view.s = Math.max(view.s, canvas.width / 1200); draw(); } }
}
const pointsOn = () => chosen ? [chosen, ...morePoints] : [];
function setPointsOn(list) { [chosen = null, ...morePoints] = list; showPoints(); showHint(); draw(); }
const alsoPoint = p => { const now = pointsOn(); setPointsOn(now.includes(p) ? now.filter(q => q !== p) : [...now, p]); }; // Shift or Ctrl and a click on the map
const groupPoints = (list, name) => { const all = new Map(list.map(p => [p, { ...p, group: name || undefined }])), pick = all.get(chosen) || chosen; morePoints = morePoints.map(p => all.get(p) || p); setPoints(points.map(p => all.get(p) || p), pick); };
function renamePointGroup(x, y, id) { const g = groups().find(g => `p:${g.key}` === id); askText(x, y, 'Group name', g.label, name => { sameGroup(g.key, `=${name}`); groupPoints(g.list, name); }); }
function sameGroup(from, to) { for (const s of [folded, hidden]) if (s.delete(`p:${from}`)) s.add(`p:${to}`); if (titles[from]) titles[to] ||= titles[from]; } // a group gets another key: what was set for it goes along
function withNames(names) { // Map(GCP → its new name). A group that is only made by the letters of the names is given its name for good first, or it would fall apart
  const all = groups(), hold = new Map(all.length > 1 ? all.filter(g => !g.own && g.list.some(p => names.has(p) && groupOf(names.get(p)) !== g.key)).flatMap(g => g.list.map(p => [p, g])) : []), now = new Map();
  for (const g of new Set(hold.values())) sameGroup(g.key, `=${g.label}`);
  const next = points.map(p => { const n = names.has(p) || hold.has(p) ? { ...p, name: names.get(p) ?? p.name, group: hold.get(p)?.label ?? p.group } : p; now.set(p, n); return n; }).sort(byName);
  morePoints = morePoints.map(p => now.get(p)); setPoints(next, now.get(chosen) || null);
}
const renamePoint = (p, v) => withNames(new Map([[p, freePoint(v, p)]]));
const renamePoints = (x, y, list) => renameAll(x, y, list, points, all => withNames(new Map([...all].map(([p, n]) => [p, n.name]))));
function pointGroupTools(x, y, id) { // the menu of a group of GCPs
  const g = groups().find(g => `p:${g.key}` === id); if (!g) return;
  openMenu(x, y, g.label, [['Rename the group', () => renamePointGroup(x, y, id)], ['Rename the GCPs…', () => renamePoints(x, y, g.list)], ['Select all', () => setPointsOn(g.list)], ['Show on the map', () => fitBox(grow(join(g.list.map(p => [...p.at, ...p.at])), 60))], null, ['Ungroup', () => groupPoints(g.list, ''), { off: !g.own }], ['Delete the GCPs', () => setPoints(points.filter(p => !g.list.includes(p)), null), { bad: true }]]);
}
function pointMenu(x, y, p) {
  const all = pointsOn();
  if (all.length > 1 && all.includes(p)) return openMenu(x, y, `${all.length} GCPs`, [['Rename…', () => renamePoints(x, y, groups().flatMap(g => g.list).filter(q => all.includes(q)))], ...groupItems(x, y, all, name => groupPoints(all, name)), ['Show on the map', () => fitBox(grow(join(all.map(q => [...q.at, ...q.at])), 60))], null, ['Delete', () => setPoints(points.filter(q => !all.includes(q)), null), { bad: true }]]);
  chosen = p; morePoints = []; showPoints(); draw();
  openMenu(x, y, p.name, [
    ['Move on the map', () => { openTab('gcps'); choose(p, true); setTool('move'); }], ['Rename', () => askText(x, y, 'Name', p.name, v => renamePoint(p, v))], ...groupItems(x, y, [p], name => groupPoints([p], name)), ['Show on the map', () => choose(p, true)],
    ['Copy coordinates', () => copyText(`${p.name}, ${metres(p.at)}, ${latLon(p.at)}`)], ['Convert, or use as base station', () => { conv = p; showConvert(); openTab('conv'); }], null,
    ['Delete', () => setPoints(points.filter(q => q !== p), null), { bad: true }],
  ]);
}

$('xgroups').addEventListener('click', e => { // which ones are exported
  const b = e.target.closest('button'); if (!b) return; group = 'all' in b.dataset ? null : b.dataset.g; showPoints(); const list = shownPoints(); if (list.length) fitBox(grow(join(list.map(p => [...p.at, ...p.at])), 60)); });
$('gtable').addEventListener('change', e => {
  const k = e.target.dataset.p, p = points[e.target.closest('tr').dataset.b], v = e.target.value.trim(); if (k === undefined) return;
  const at = [...p.at]; at[k] = Number(v);
  try { if (v === '') throw new Error('empty'); checkPlace(...at); } catch (x) { e.target.value = p.at[k].toFixed(1); return v === '' ? undefined : say([`${p.name}: ${x.message}`]); }
  if (Math.abs(at[k] - p.at[k]) > 0.049) { entered = e.target; setPoint(p, { at }); }
});
$('gtable').addEventListener('focusin', e => { const p = points[e.target.closest('tr')?.dataset.b]; if (p && e.target.matches('[data-p]') && !pointsOn().includes(p)) choose(p); });
$('gtable').addEventListener('click', e => {
  const tr = e.target.closest('tbody tr'), mod = e.shiftKey || e.ctrlKey || e.metaKey, more = !mod && e.target.closest('[data-more]'); if (!tr || foldOrSee(e) || e.target.matches('input') && !mod) return;
  if (tr.dataset.g !== undefined && e.detail === 2 && e.target.matches('.gname')) { const r = tr.getBoundingClientRect(); return renamePointGroup(r.left + 40, r.bottom, tr.dataset.g); }
  if (tr.dataset.g !== undefined) return setPointsOn(pickRows(e, groups().find(g => `p:${g.key}` === tr.dataset.g).list, groups().flatMap(g => g.list), pointsOn()));
  const p = points[tr.dataset.b]; if (more) { const r = more.getBoundingClientRect(); return pointMenu(r.left, r.bottom, p); }
  if (e.detail === 2 && !mod && e.target.matches('[data-name]')) { const r = tr.getBoundingClientRect(); return askText(r.left, r.bottom, 'Name', p.name, v => renamePoint(p, v)); }
  const next = pickRows(e, [p], groups().flatMap(g => g.list), pointsOn()); if (!mod && next.length) choose(p, true); else setPointsOn(next);
});
$('gtable').addEventListener('contextmenu', e => { const tr = e.target.closest('tbody tr'); if (!tr) return; e.preventDefault(); if (tr.dataset.g !== undefined) pointGroupTools(e.clientX, e.clientY, tr.dataset.g); else pointMenu(e.clientX, e.clientY, points[tr.dataset.b]); });
$('gtitle').addEventListener('input', () => { titles[$('gtitle').dataset.key] = $('gtitle').value.trim(); remember(); });
$('gadd').addEventListener('click', () => setTool(tool === 'gcp' ? null : 'gcp'));
$('gfile').addEventListener('click', () => { const one = $('one'); one.accept = ACCEPT.points; one.dataset.want = 'points'; one.value = ''; one.click(); });
$('pcsv').addEventListener('click', () => save(`${safeName(group === null ? 'GCPs' : groups().find(g => g.key === group).label)}.csv`, pointsCsv(shownPoints()), 'text/csv'));
$('gword').addEventListener('click', () => saveBook(group, 'docx')); $('gpdf').addEventListener('click', () => saveBook(group, 'pdf'));
