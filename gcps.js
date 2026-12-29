'use strict';
// The GCPs: a table that can be edited, adding and moving them on the map, groups by name, spacing.

let group = null, chosen = null, titles = {}; // group: the one that is shown, null for all. chosen: the selected point. titles: what stands above the maps in the scrapbook, by group
const groupOf = name => { const p = String(name).match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim(); return p.length === 1 ? '*' : p.toLowerCase(); }; // 'Pt 12' → pt. Names with a single letter (A1, B2) are the parts of one long river, so they stay together
function groups() { // [{key, label, list}], in the order of the names
  const all = new Map(); for (const p of [...points].sort(byName)) { const k = groupOf(p.name); (all.get(k) || all.set(k, []).get(k)).push(p); }
  return [...all].map(([key, list]) => { const letter = p => p.name.trim()[0], [a, b] = [list[0], list[list.length - 1]]; return { key, list, label: key === '*' ? letter(a) === letter(b) ? letter(a) : `${letter(a)}–${letter(b)}` : a.name.match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim() || 'No name' }; });
}
const shownPoints = () => groups().filter(g => group === null || g.key === group).flatMap(g => g.list);
function spacing(list) { // usual distance between one point and the next of the same letters
  const d = list.slice(1).flatMap((p, i) => p.name.match(/^[^\d]*/)[0] === list[i].name.match(/^[^\d]*/)[0] ? [span(p.at, list[i].at)] : []).sort((a, b) => a - b);
  return d.length ? d[d.length >> 1] : null;
}
function setPoints(next, pick, tag, note) { snapshot(tag); remarks = note ? [note] : []; problems = []; points = next; chosen = pick; remember(); recompute(); }
function setPoint(p, more) { const n = { ...p, ...more }; if (more.at) { delete n.eh; delete n.from; } setPoints(points.map(q => q === p ? n : q), n); } // a measured height belongs to the old place
const freePoint = (name, p) => { if (!points.some(q => q !== p && q.name === name)) return name; let i = 2; while (points.some(q => q.name === `${name}-${i}`)) i++; return `${name}-${i}`; };
function nextName() { // 'Pt 27' → 'Pt 28': goes on after the selected point, or the last one that is shown
  const list = shownPoints(), like = chosen && list.includes(chosen) ? chosen : list[list.length - 1], m = like?.name.match(/^(.*?)(\d+)\D*$/);
  if (!m) return freePoint(like ? `${like.name} 2` : 'GCP 1');
  const used = points.flatMap(p => { const q = p.name.match(/^(.*?)(\d+)\D*$/); return q && q[1] === m[1] ? [+q[2]] : []; });
  return freePoint(m[1] + String(Math.max(...used) + 1).padStart(m[2][0] === '0' ? m[2].length : 1, '0'));
}
function addPoint(at, name = nextName()) { const p = { name, at, file: 'planner' }; if (group !== null && groupOf(name) !== group) group = null; setPoints([...points, p].sort(byName), p); }

const GHEAD = [['GCP'], ['E (m)'], ['N (m)'], ['EH (m)', 'Ellipsoidal height. Measured where the file has it, otherwise from the DEM and the geoid (≈).'], ['Block'], ['']];
function showPoints() {
  const all = groups(); if (group !== null && !all.some(g => g.key === group)) group = null; if (!points.includes(chosen)) chosen = points.find(p => p.name === chosen?.name) || null;
  const list = shownPoints(), t = $('gtable'), key = list.map(p => p.name).join('\n'), out = list.filter(p => !blocks.some(b => contains(b, p.at))).length, gap = spacing(list);
  $('gsum').hidden = !list.length; $('gsum').innerHTML = tile(list.length, '', list.length === 1 ? 'GCP' : 'GCPs') + tile(gap === null ? '–' : gap.toFixed(0), gap === null ? '' : 'm', 'Apart', 'Usual distance from one GCP to the next. In a narrow valley about 200 m is enough, on alternating banks') + tile(list.length - out, '', 'In a block') + tile(out, '', 'Outside', 'GCPs that lie in no flight block', out ? 'warn' : '');
  $('ggroups').hidden = all.length < 2; $('ggroups').innerHTML = all.length < 2 ? '' : [{ key: null, label: 'All', list: points }, ...all].map(g => btn(`${esc(g.label)} <span>${g.list.length}</span>`, `data-g="${esc(g.key ?? '')}"${g.key === null ? ' data-all' : ''} aria-pressed="${g.key === group}"`)).join('');
  $('gempty').hidden = !!list.length; $('glist').hidden = !list.length; $('gbook').hidden = !list.length && !rows.length; $('pcsv').disabled = !list.length;
  const one = group === null ? all.length === 1 ? all[0] : null : all.find(g => g.key === group); $('gtitlebox').hidden = !one; if (one) { $('gtitle').dataset.key = one.key; $('gtitle').placeholder = one.label; if (document.activeElement !== $('gtitle')) $('gtitle').value = titles[one.key] || ''; }
  if (t.dataset.key !== key) {
    t.dataset.key = key;
    t.innerHTML = `<thead><tr>${GHEAD.map(([h, tip]) => `<th scope="col"${tip ? ` data-tip="${esc(tip)}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${list.map((p, i) => `<tr data-row="${i}"><td><input data-p="name" aria-label="Name" value="${esc(p.name)}"></td>${['E', 'N'].map((k, j) => `<td><input data-p="${j}" type="number" step="0.1" aria-label="${k} of ${esc(p.name)}"></td>`).join('')}<td></td><td></td><td>${btn(icon('more'), `data-more aria-label="Change ${esc(p.name)}"`)}</td></tr>`).join('')}</tbody>`;
  }
  for (const [i, tr] of [...t.tBodies[0].rows].entries()) {
    const p = list[i], [name, e, n, h, b] = tr.cells, z = p.eh === undefined ? heightAt(...p.at) : null, eh = p.eh ?? (z === null ? null : z + (geoidAt(...p.at) ?? 0)), inside = blocks.filter(b => contains(b, p.at));
    tr.className = p === chosen ? 'on' : ''; fill(name.firstChild, p.name); fill(e.firstChild, p.at[0].toFixed(1)); fill(n.firstChild, p.at[1].toFixed(1));
    h.textContent = eh === null ? '–' : `${p.eh === undefined ? '≈ ' : ''}${eh.toFixed(p.eh === undefined ? 1 : 2)}`; h.className = p.eh === undefined ? 'mut' : ''; b.textContent = inside.map(b => b.name).join(', ') || 'none'; b.className = inside.length ? '' : 'few'; b.title = b.textContent;
  }
}
function choose(p, move) { // selects a point, shows its line in the table, and the place on the map if that is wanted
  chosen = p; if (group !== null && groupOf(p.name) !== group) group = null; showPoints(); draw();
  $('gtable').querySelector('tr.on')?.scrollIntoView({ block: 'nearest' });
  if (move) { const [x, y] = [sx(p.at[0]), sy(p.at[1])]; if (page.solid) page.solid.look([p.at[0] - 120, p.at[1] - 120, p.at[0] + 120, p.at[1] + 120]); else { if (x < 60 || y < 60 || x > canvas.width - 60 || y > canvas.height - 60) [view.x, view.y] = p.at; view.s = Math.max(view.s, canvas.width / 1200); draw(); } }
}
function pointMenu(x, y, p) {
  chosen = p; showPoints(); draw();
  openMenu(x, y, p.name, [
    ['Move on the map', () => { openTab('gcps'); choose(p, true); setTool('move'); }], ['Rename', () => askText(x, y, 'Name', p.name, v => setPoint(p, { name: freePoint(v, p) }))], ['Show on the map', () => choose(p, true)],
    ['Copy coordinates', () => copyText(`${p.name}, ${metres(p.at)}, ${latLon(p.at)}`)], ['Convert, or use as base station', () => { conv = p; showConvert(); openTab('conv'); }], null,
    ['Delete', () => setPoints(points.filter(q => q !== p), null), { bad: true }],
  ]);
}

$('ggroups').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; group = 'all' in b.dataset ? null : b.dataset.g; showPoints(); const list = shownPoints(); if (list.length) fitBox(grow(join(list.map(p => [...p.at, ...p.at])), 60)); });
$('gtable').addEventListener('change', e => {
  const k = e.target.dataset.p, p = shownPoints()[e.target.closest('tr').dataset.row], v = e.target.value.trim();
  if (k === 'name') { if (v && v !== p.name) setPoint(p, { name: freePoint(v, p) }); else e.target.value = p.name; return; }
  const at = [...p.at]; at[k] = Number(v);
  try { if (v === '') throw new Error('empty'); checkPlace(...at); } catch (x) { e.target.value = p.at[k].toFixed(1); return v === '' ? undefined : say([`${p.name}: ${x.message}`]); }
  if (Math.abs(at[k] - p.at[k]) > 0.049) { entered = e.target; setPoint(p, { at }); }
});
$('gtable').addEventListener('focusin', e => { const p = shownPoints()[e.target.closest('tr')?.dataset.row]; if (p && p !== chosen && e.target.matches('input')) choose(p); });
$('gtable').addEventListener('click', e => { const tr = e.target.closest('tbody tr'), more = e.target.closest('[data-more]'); if (!tr) return; const p = shownPoints()[tr.dataset.row]; if (more) { const r = more.getBoundingClientRect(); pointMenu(r.left, r.bottom, p); } else if (!e.target.matches('input')) choose(p, true); });
$('gtable').addEventListener('contextmenu', e => { const tr = e.target.closest('tbody tr'); if (!tr) return; e.preventDefault(); pointMenu(e.clientX, e.clientY, shownPoints()[tr.dataset.row]); });
$('gtitle').addEventListener('input', () => { titles[$('gtitle').dataset.key] = $('gtitle').value.trim(); remember(); });
$('gadd').addEventListener('click', () => setTool(tool === 'gcp' ? null : 'gcp'));
$('gfile').addEventListener('click', () => { const one = $('one'); one.accept = ACCEPT.points; one.dataset.want = 'points'; one.value = ''; one.click(); });
$('pcsv').addEventListener('click', () => save(`${safeName(group === null ? 'GCPs' : groups().find(g => g.key === group).label)}.csv`, pointsCsv(shownPoints()), 'text/csv'));
$('gword').addEventListener('click', () => saveBook(group, 'docx')); $('gpdf').addEventListener('click', () => saveBook(group, 'pdf'));
