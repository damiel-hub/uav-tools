'use strict';
// The map, the Convert tab and the small helpers used by both the planner and the field app. Each app hangs its own parts on `page`.
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`).replace(/(\d) (?=(?:m|cm|km|ha|m²)\b)/g, '$1&nbsp;'); // keep a number and its unit on one line
const btn = (text, attr) => `<button type="button" ${attr}>${text}</button>`;
const ICONS = { // drawn on 24 x 24
  folder: '<path d="M3 18.5v-13h6l2.2 2.6H21v10.4z"/>',
  coverage: '<rect x="3" y="3" width="10" height="8" rx="1.2"/><rect x="7" y="8" width="10" height="8" rx="1.2"/><rect x="11" y="13" width="10" height="8" rx="1.2"/>',
  detail: '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/><path d="M9.3 9.3h5.4v5.4H9.3z" fill="currentColor"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.3" cy="10" r="1.7"/><path d="M21 16.5l-5.2-5.2L8 19"/>', terrain: '<path d="M2.5 19L9 7l4 7 2.6-4.2L21.5 19z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', all: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3.2 3"/><path d="M8 15.5l2-7 6 1.5 .5 5z"/>', target: '<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4.6M12 16.9v4.6M2.5 12h4.6M16.9 12h4.6"/>',
  undo: '<path d="M8.5 5L4 9.5 8.5 14"/><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11h-3"/>', side: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M9.5 4.5v15M6 8.5h.6M6 11.5h.6"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/>', copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>',
  layers: '<path d="M12 3.5l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>', grip: '<path d="M5 8.5h14M5 12h14M5 15.5h14"/>',
  north: '<path d="M12 3l4.2 9H7.8z" fill="#c0151b" stroke="#c0151b"/><path d="M12 21l4.2-9H7.8z" fill="#a9afb6" stroke="#a9afb6"/>',
  ahead: '<path d="M12 9.5l4.6 11.2L12 18l-4.6 2.7z"/><path d="M5 8.5a8.6 8.6 0 0 1 14 0"/><path d="M12 2.4v2"/>',
  me: '<path d="M20.5 3.5L3.5 10.6l7 2.9 2.9 7z"/>', wide: '<path d="M7 14l5 5 5-5M7 10l5-5 5 5"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  sat: '<g transform="rotate(-45 12 10.5)"><rect x="9.6" y="7" width="4.8" height="7" rx="1"/><path d="M1.6 7.8h5.6v5.4H1.6zM16.8 7.8h5.6v5.4h-5.6zM4.4 7.8v5.4M19.6 7.8v5.4M7.2 10.5h2.4M14.4 10.5h2.4"/></g><path d="M15.5 18.6a4 4 0 0 0 3.6-3.6M16 22a7.4 7.4 0 0 0 6.6-6.6"/>', shape: '<path d="M6 7.5L17.5 5.5l1.5 12L7 18.5z"/><g fill="currentColor"><circle cx="6" cy="7.5" r="1.8"/><circle cx="17.5" cy="5.5" r="1.8"/><circle cx="19" cy="17.5" r="1.8"/><circle cx="7" cy="18.5" r="1.8"/></g>',
  back: '<path d="M8.5 5L4 9.5 8.5 14"/><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11h-3"/>',
  here: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.6" fill="currentColor"/>', points: '<path d="M12 21.5s-6.8-6.4-6.8-11.7a6.8 6.8 0 0 1 13.6 0c0 5.3-6.8 11.7-6.8 11.7z"/><circle cx="12" cy="9.8" r="2.3" fill="currentColor"/>',
  drone: '<rect x="9" y="9.5" width="6" height="5" rx="1.5" fill="currentColor"/><path d="M9.3 10L6 6.8M14.7 10L18 6.8M9.3 14L6 17.2M14.7 14l3.3 3.2"/><circle cx="5.2" cy="6" r="2.9"/><circle cx="18.8" cy="6" r="2.9"/><circle cx="5.2" cy="18" r="2.9"/><circle cx="18.8" cy="18" r="2.9"/>', swap: '<path d="M4 8.5h15M15 4.5l4 4-4 4M20 15.5H5M9 11.5l-4 4 4 4"/>',
  gear: '<circle cx="12" cy="12" r="2.9"/><path d="M10.3 5.2L10.5 2.5L13.5 2.5L13.7 5.2L15.6 6.0L17.6 4.2L19.8 6.4L18.0 8.4L18.8 10.3L21.5 10.5L21.5 13.5L18.8 13.7L18.0 15.6L19.8 17.6L17.6 19.8L15.6 18.0L13.7 18.8L13.5 21.5L10.5 21.5L10.3 18.8L8.4 18.0L6.4 19.8L4.2 17.6L6.0 15.6L5.2 13.7L2.5 13.5L2.5 10.5L5.2 10.3L6.0 8.4L4.2 6.4L6.4 4.2L8.4 6.0z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01" stroke-width="2.4"/>',
  pin: '<path d="M12 21.5s-6.8-6.4-6.8-11.7a6.8 6.8 0 0 1 13.6 0c0 5.3-6.8 11.7-6.8 11.7z"/><path d="M12 6.8v6M9 9.8h6"/>', edit: '<path d="M4 20l1-4.2L16.3 4.5l3.2 3.2L8.2 19z"/><path d="M14 6.8l3.2 3.2"/>', trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.3 10.5v5.5M13.7 10.5v5.5"/>',
  sort: '<path d="M7 4.5v15M3.8 16.2L7 19.5l3.2-3.3M13.5 7H21M13.5 12H19M13.5 17h3.2"/>', check: '<path d="M4.5 12.5l5 5L20 7"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="17.5" cy="5.5" r="2.5"/><circle cx="17.5" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.1-4M8.2 13.2l7.1 4"/>', move: '<path d="M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5"/>',
};
const icon = name => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
for (const b of document.querySelectorAll('[data-icon]')) b.innerHTML = icon(b.dataset.icon);
let blocks = [], points = [], picked = null; // picked: the block that is selected
let conv = null;                             // position in the Convert tab, with .eh when it came from a measured point
const page = {
  paint() {},      // draws the map; gets canvas pixels per CSS pixel
  tap() {},        // the map was tapped: position, and the point next to it
  grab: null,      // return true on press to take over the drag; then drag() and drop() are called and the map stays put
  drag() {}, drop() {}, hover() {},
  moved() {},      // the map was moved somewhere else
  turns: false,    // two fingers can turn the map; twisted() is called when they start to
  twisted() {},
  base: null,      // draws what lies under the blocks, when the app has its own list of layers
  value: () => '', // what else to say about the place under the mouse, as HTML
  solid: null,     // the 3D view while it is open: look(box), zoom(k), pixels(a, b). It then has the mouse as well
};

// ---------- screen ----------

const latLon = (at, k = 9) => { const [lon, lat] = proj.toLonLat(...at); return `${lat.toFixed(k)}, ${lon.toFixed(k)}`; };
const metres = (at, k = 3) => `${at[0].toFixed(k)}, ${at[1].toFixed(k)}`;
const copyRow = (name, text) => `<dt>${name}</dt><dd class="copy">${text}${btn(icon('copy'), `data-copy="${text}" title="Copy" aria-label="Copy ${name}"`)}</dd>`;
const signed = v => `${v < 0 ? '−' : '+'}${Math.abs(v)}`;

function openTab(name) {
  for (const t of document.querySelectorAll('[role=tab]')) { const on = t.id === `t-${name}`; t.setAttribute('aria-selected', on); $(t.getAttribute('aria-controls')).hidden = !on; }
  $('scroll').scrollTop = 0;
  page.tab?.(name);
  draw();
}
for (const t of document.querySelectorAll('[role=tab]')) t.addEventListener('click', () => openTab(t.id.slice(2)));

async function copy(text, button) {
  try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
  const old = button.innerHTML; button.textContent = 'Copied'; setTimeout(() => { button.innerHTML = old; }, 1200);
}
$('scroll').addEventListener('click', e => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy, b); });

let fading = 0;
function hush() { clearTimeout(fading); $('status').className = ''; $('status').innerHTML = ''; }
const news = text => say([], '', esc(text)); // something has been done
function say(errors, busy = '', intro = '') { // busy: what is going on now. intro: news, as HTML; it goes away by itself. Problems stay until someone closes them
  hush(); const box = $('status'); box.className = errors.length ? 'trouble' : busy ? 'busy' : 'news';
  const html = busy ? esc(busy) : [intro, errors.length && `<span class="bad">${errors.length === 1 ? 'Problem:' : `${errors.length} problems:`}</span><ul>${errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`].filter(Boolean).join('<br>'); box.innerHTML = html && `<div>${html}</div>`;
  if (busy || !box.innerHTML) return;
  box.insertAdjacentHTML('beforeend', btn('✕', 'data-shut title="Close" aria-label="Close this message"'));
  const leave = () => { if (box.matches(':hover,:focus-within')) fading = setTimeout(leave, 1500); else { box.classList.add('gone'); fading = setTimeout(hush, 900); } }; // not while someone reads it
  if (!errors.length) fading = setTimeout(leave, Math.min(14000, 5000 + 45 * box.textContent.length));
}

// ---------- Convert tab ----------

let heightFrom = 'eh'; // which of the two heights was typed last; the other is worked out from it
function showConvert(typing) {
  if (!typing && conv) { if ($('ctext')) $('ctext').value = latLon(conv.at); if (conv.eh !== undefined) { $('eh').value = conv.eh.toFixed(3); heightFrom = 'eh'; } }
  const at = conv?.at, n = at ? geoidAt(...at) : null, z = at ? heightAt(...at) : null, num = id => $(id).value.trim() === '' ? NaN : Number($(id).value);
  if ($('cout')) $('cout').innerHTML = !at ? ($('ctext').value.trim() ? '<p class="bad">This does not look like a coordinate. Type latitude and longitude, or E and N.</p>' : '')
    : `${conv.name ? `<h2>${esc(conv.name)}</h2>` : ''}${conv.note ? `<p class="bad">${esc(conv.note)}</p>` : ''}<dl>${copyRow('WGS84', latLon(at))}${copyRow('Degrees', dmsPair(...proj.toLonLat(...at)))}${copyRow(esc(proj.name), metres(at))}${z === null ? '' : `<dt>Ground (DEM)</dt><dd>${n === null ? '' : `EH ${(z + n).toFixed(1)} m, `}OH ${z.toFixed(1)} m</dd>`}</dl>`;
  const v = num(heightFrom), other = heightFrom === 'eh' ? 'oh' : 'eh';
  $(other).value = n === null || Number.isNaN(v) ? '' : (v + (heightFrom === 'eh' ? -n : n)).toFixed(3);
  $('nout').textContent = n === null ? 'Enter a position first: the geoid height depends on where you are.' : `Geoid height here: ${n.toFixed(3)} m (${GEO && inGrid(GEO, ...at) !== null ? GEO.name : 'EGM96'}). OH = EH − geoid height.`;
  const eh = num('eh'), up = num('mast');
  $('bout').innerHTML = !at || Number.isNaN(eh) ? `<p class="mut">Enter the ${at ? '' : 'position and the '}EH of the mark above.</p>`
    : `<dl>${(([lon, lat]) => copyRow('Latitude', lat.toFixed(9)) + copyRow('Longitude', lon.toFixed(9)))(proj.toLonLat(...at))}${copyRow('Height', (eh + (up || 0)).toFixed(3))}</dl><p class="mut">Height = ${eh.toFixed(3)} + ${(up || 0).toFixed(3)} m (EH).</p>`;
  draw();
}
function typedPlace(text) { // coordinates in any form → {at, note}, or null
  const p = parseCoord(text), other = p && readFolded([p]);
  if (!p) return null;
  adopt(...p);
  return other ? { at: proj.fromLonLat(...other[0]), note: `Read as ${dmsPair(...other[0], 2)}, the short form some receivers use. As plain degrees it would be ${distText(bearing(proj.fromLonLat(...p), proj.fromLonLat(...other[0])).dist)} away, off your terrain.` } : { at: proj.fromLonLat(...p) };
}
$('ctext')?.addEventListener('input', () => {
  conv = typedPlace($('ctext').value);
  showConvert(true);
  if (conv && inMap(conv.at)) { page.moved(); [view.x, view.y] = conv.at; draw(); }
});
for (const id of ['eh', 'oh']) $(id).addEventListener('input', () => { heightFrom = id; showConvert(true); });
$('mast').addEventListener('input', () => { try { localStorage.setItem('uav-mast', $('mast').value); } catch { /* private window */ } showConvert(true); });
try { $('mast').value = localStorage.getItem('uav-mast') ?? '1.8'; } catch { $('mast').value = '1.8'; }

function adopt(lon, lat) { if (!anchor && !G && !blocks.length && !points.length) proj = localCrs(lon, lat); } // no data yet: use the projection of wherever this is

// ---------- map ----------

const canvas = $('map'), ctx = canvas.getContext('2d'), view = { x: 0, y: 0, s: 0.1, r: 0 }; // centre, canvas pixels per metre, and how far the map is turned clockwise
const sx = x => canvas.width / 2 + (x - view.x) * view.s, sy = y => canvas.height / 2 - (y - view.y) * view.s;
const scr = ([x, y]) => { const u = (x - view.x) * view.s, v = (view.y - y) * view.s, c = Math.cos(view.r), s = Math.sin(view.r); return [canvas.width / 2 + u * c - v * s, canvas.height / 2 + u * s + v * c]; }; // sx and sy for a map that is turned
const unscr = (px, py) => { const a = px - canvas.width / 2, b = py - canvas.height / 2, c = Math.cos(view.r), s = Math.sin(view.r); return [view.x + (a * c + b * s) / view.s, view.y - (b * c - a * s) / view.s]; };
function turned2d(paint) { ctx.save(); ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(view.r); ctx.translate(-canvas.width / 2, -canvas.height / 2); paint(); ctx.restore(); } // pictures are laid out with sx and sy and turned as a whole
const dpr = () => Math.min(2, devicePixelRatio || 1);
const world = e => { const b = canvas.getBoundingClientRect(), k = canvas.width / b.width; return unscr((e.clientX - b.left) * k, (e.clientY - b.top) * k); };
const pixels = (a, b) => page.solid ? page.solid.pixels(a, b) : Math.hypot(a[0] - b[0], a[1] - b[1]) * view.s / dpr(); // apart on screen, in CSS pixels
const extent = () => { const list = [G && [G.x0, G.y1 - G.h * G.cell, G.x0 + G.w * G.cell, G.y1], ...photos.map(p => [p.all[0], p.all[1] - p.all[3], p.all[0] + p.all[2], p.all[1]]), ...wides.map(wideBox), ...blocks.map(b => b.box), ...points.map(p => [...p.at, ...p.at])].filter(Boolean); return list.length ? join(list) : null; };
const inMap = ([x, y]) => { const e = extent(); return !!e && x > e[0] - 500 && x < e[2] + 500 && y > e[1] - 500 && y < e[3] + 500; };

const shade = document.createElement('canvas'), pen = shade.getContext('2d');
let shadeOf = '', shadeAt = null; // what the picture of the terrain was made from, and the part of the map it covers: {x, y: its middle, s: its scale, wide, high: in canvas pixels}
function hillshade(blank) { // blank: the colour where there is no terrain; 0 lets the layer below show
  if (!G && !wides.length) { ctx.fillStyle = '#dfe2e4'; return ctx.fillRect(0, 0, canvas.width, canvas.height); }
  const D = Math.hypot(canvas.width, canvas.height), wide = view.r ? D : canvas.width, high = view.r ? D : canvas.height; // turned: a square that reaches into every corner, so spinning alone needs no new picture
  const q = dpr() > 1 ? view.r && fingers.size > 1 ? 4 : 2 : 1, key = [view.s, q, G?.w, G?.x0, blank, ...wides.map(g => g.name)].join(), old = shadeAt; // half resolution on phones keeps dragging smooth
  const inside = old && Math.abs(view.x - old.x) * view.s <= (old.wide - wide) / 2 + 0.01 && Math.abs(view.y - old.y) * view.s <= (old.high - high) / 2 + 0.01;
  if (key !== shadeOf || !inside) { // or else what is needed is there already: save the battery
    const rim = old?.s === view.s ? 2 * Math.round(Math.min(wide, high) * 0.15) : 0, W = Math.ceil((wide + 2 * rim) / q), H = Math.ceil((high + 2 * rim) / q); // while the map is only moved, a little more than is seen, so that the next steps need nothing new
    shadeOf = key; shadeAt = { x: view.x, y: view.y, s: view.s, wide: wide + 2 * rim, high: high + 2 * rim }; shade.width = W; shade.height = H;
    const at = [W, H, view.x - (wide / 2 + rim) / view.s, view.y + (high / 2 + rim) / view.s, q / view.s], list = [...(G ? [G] : []), ...wides], img = relief(...at, list.length > 1 ? 0 : blank, list[0]);
    for (const [i, g] of list.entries()) if (i) { const top = new Uint32Array(img.data.buffer), under = new Uint32Array(relief(...at, i < list.length - 1 ? 0 : blank, g).data.buffer); for (let k = 0; k < top.length; k++) if (!top[k]) top[k] = under[k]; } // the overview shows where the terrain ends
    pen.putImageData(img, 0, 0);
  }
  const { x, y, wide: w, high: h } = shadeAt; turned2d(() => ctx.drawImage(shade, sx(x) - w / 2, sy(y) - h / 2, shade.width * q, shade.height * q));
}
const ground = () => G;
function relief(W, H, left, top, m, blank = 0xffe4e2df, G = ground()) { // the terrain with light from the north-west, as a picture of W x H pixels of m metres
  const img = new ImageData(W, H), px = new Uint32Array(img.data.buffer), { z, src, w, h, cell } = G, add = G.dems.map(d => Math.round(d.add / G.step)), rough = G.dems.map(d => d.res >= 10 && !G.sparse);
  const near = Math.max(1, Math.round(m / cell)), far = Math.max(10, near), cols = Int32Array.from({ length: W }, (_, i) => Math.floor((left + i * m - G.x0) / cell)); // near, far: cells to each side from which the slope is taken; wider on coarse terrain
  for (let j = 0, p = 0; j < H; j++) {
    const r = Math.floor((G.y1 - top + j * m) / cell);
    for (let i = 0; i < W; i++, p++) {
      const c = cols[i], k = r * w + c;
      if (c < near || r < near || c >= w - near || r >= h - near || !z[k]) { px[p] = blank; continue; }
      const s = src[k], coarse = rough[s], d = coarse ? far : near, own = z[k] - add[s];
      if (coarse && (c < d || r < d || c >= w - d || r >= h - d)) { px[p] = blank; continue; }
      const E = k + d, O = k - d, N = k - d * w, S = k + d * w, f = G.step / (2 * d * cell), dx = ((z[E] ? z[E] - add[src[E]] : own) - (z[O] ? z[O] - add[src[O]] : own)) * f, dy = ((z[N] ? z[N] - add[src[N]] : own) - (z[S] ? z[S] - add[src[S]] : own)) * f;
      const light = Math.max(0, (0.5 * dx - 0.5 * dy + 0.7071) / Math.sqrt(1 + dx * dx + dy * dy)), v = G.sparse ? 95 + 150 * light : coarse ? 172 + 72 * light : 40 + 205 * light; // light from the north-west at 45 degrees
      px[p] = 0xff000000 | v << 16 | v << 8 | v;
    }
  }
  return img;
}

let showPhoto = true;
const unpacked = new Map(); // decoded photo tiles. Everything on screen stays; of the rest at most 24, or a phone runs out of memory
function picture(data) {
  let p = unpacked.get(data);
  if (p) unpacked.delete(data); // back to the end: used just now
  else { p = { img: null }; createImageBitmap(data).then(img => { if (unpacked.get(data) === p) { p.img = img; draw(); } else img.close(); }).catch(() => {}); }
  unpacked.set(data, p);
  return p.img;
}
let tilesOn = 0; // tiles that this picture of the map needs
function drawPhotos(list = photos) { // the lower photo first. Of each, coarse first and fine on top: while the fine one loads, the coarse one shows
  if (!showPhoto) return;
  const ends = [[0, 0], [canvas.width, 0], [0, canvas.height], [canvas.width, canvas.height]].map(p => unscr(...p)), [a, c] = [Math.min(...ends.map(p => p[0])), Math.max(...ends.map(p => p[0]))], [b, d] = [Math.min(...ends.map(p => p[1])), Math.max(...ends.map(p => p[1]))];
  const need = list.filter(p => !p.off).reverse().flatMap(p => [...(p.all?.[4] ? [p.all] : []), ...p.levels.filter(l => view.s >= 0.375 / l.res).flatMap(({ size: s, tiles }) => tiles.filter(([x, y]) => x < c && x + s > a && y > b && y - s < d).map(([x, y, t]) => [x, y, s, s, t]))]);
  turned2d(() => { for (const [x, y, w, h, data] of need) { const img = picture(data); if (img) ctx.drawImage(img, sx(x), sy(y), w * view.s + 0.6, h * view.s + 0.6); } });
  tilesOn += need.length; if (list === photos) tidyPhotos();
}
function tidyPhotos() { for (const [data, p] of unpacked) { if (unpacked.size <= Math.max(24, tilesOn)) break; p.img?.close(); unpacked.delete(data); } tilesOn = 0; }

// ---------- satellite pictures ----------
// The only thing that is fetched from another site, and only while it is switched on.

const sat = { on: false, at: 999 }; // in the planner: how many photos lie above it
const SOURCES = [ // the first one that covers the middle of the map
  { in: (lon, lat) => lon > 118 && lon < 122.3 && lat > 21.7 && lat < 26.5, max: 19, name: '© NLSC, Taiwan', url: (z, x, y) => `https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/${z}/${y}/${x}` },
  { in: () => true, max: 18, name: '© Esri, Maxar, Earthstar Geographics', url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` },
];
const satSeen = new Map(); // pictures by address, the ones used last at the end
function satTile(url, fetchIt) {
  let t = satSeen.get(url);
  if (t && !(t.failed && fetchIt && Date.now() - t.failed > 15000)) { satSeen.delete(url); satSeen.set(url, t); return t.ok ? t.img : null; }
  if (!fetchIt || navigator.onLine === false) return null;
  t = { img: new Image(), ok: false }; satSeen.set(url, t);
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
    let img = satTile(src.url(z, x, y), true), k = 0;
    while (!img && k < 4 && z - k > 3) { k++; img = satTile(src.url(z - k, x >> k, y >> k), false); } // while it loads, a part of a coarser one
    if (!img) continue;
    const q = 256 >> k, m = z < 9 ? 8 : z < 12 ? 4 : 1, e = 1 / m; any = true; // far out a picture covers so much ground that it bends: draw it in pieces, or there are gaps
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const p = corner(x + i * e, y + j * e), r = corner(x + (i + 1) * e, y + j * e), d = corner(x + i * e, y + (j + 1) * e), w = 256 * e;
      ctx.setTransform((r[0] - p[0]) / w, (r[1] - p[1]) / w, (d[0] - p[0]) / w, (d[1] - p[1]) / w, p[0], p[1]);
      ctx.drawImage(img, (x - (x >> k << k) + i * e) * q, (y - (y >> k << k) + j * e) * q, q * e, q * e, 0, 0, w + 0.6, w + 0.6);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const url of satSeen.keys()) { if (satSeen.size <= 220) break; satSeen.delete(url); }
  if (any) return src.name;
}

// ---------- lists that are put in order by dragging ----------

function dragRows(box, moved) { // a row (.lay) is moved by its grip ([data-grip]): with the mouse, a finger, or the arrow keys. moved(list, from, to, finish): finish() puts the rows back when nothing changed
  let l = null; const rowsOf = row => [...row.parentElement.children].filter(r => r.matches('.lay'));
  box.addEventListener('pointerdown', e => {
    const g = e.target.closest('[data-grip]'); if (!g || l || e.button) return;
    const row = g.closest('.lay'), rows = rowsOf(row), i = rows.indexOf(row);
    l = { i, to: i, y: e.clientY, h: row.offsetHeight, id: e.pointerId, row, rows }; g.setPointerCapture(e.pointerId); row.classList.add('lifted');
  });
  box.addEventListener('pointermove', e => {
    if (!l || e.pointerId !== l.id) return;
    const { rows, row, i, h } = l, last = rows[rows.length - 1], dy = Math.max(rows[0].offsetTop - row.offsetTop, Math.min(last.offsetTop + last.offsetHeight - row.offsetTop - h, e.clientY - l.y));
    const top = row.offsetTop + dy, mid = r => r.offsetTop + r.offsetHeight / 2;
    l.to = rows.filter((r, j) => j < i ? top >= mid(r) : j > i && top + h > mid(r)).length; // how many lie above it now
    row.style.transform = `translateY(${dy}px)`;
    rows.forEach((r, j) => { if (j !== i) r.style.transform = j > i && j <= l.to ? `translateY(${-h}px)` : j < i && j >= l.to ? `translateY(${h}px)` : ''; });
  });
  const drop = e => { const d = l; if (!d || e.pointerId !== d.id) return; l = null; const list = d.row.parentElement; for (const r of d.rows) { r.style.transform = ''; r.classList.remove('lifted'); } if (e.type === 'pointerup' && d.to !== d.i) moved(list, d.i, d.to); };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) box.addEventListener(t, drop);
  box.addEventListener('keydown', e => {
    const g = e.target.closest('[data-grip]'), by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!g || !by || l) return;
    const row = g.closest('.lay'), i = rowsOf(row).indexOf(row), id = g.dataset.grip; e.preventDefault(); if (!rowsOf(row)[i + by]) return;
    moved(row.parentElement, i, i + by); [...box.querySelectorAll('[data-grip]')].find(q => q.dataset.grip === id)?.focus();
  });
  return { get on() { return !!l; } };
}
const moveIn = (list, from, to) => { const out = [...list]; out.splice(to, 0, ...out.splice(from, 1)); return out; };

let queued = false;
function draw() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; taken.length = 0; if (canvas.width && canvas.height) page.paint(dpr()); }); } }
function drawBase() {
  if (page.base) return page.base();
  $('layer').hidden = !G || !sat.on && !photos.some(p => !p.off); ctx.imageSmoothingEnabled = true; hillshade();
  let credit = ''; const at = Math.min(sat.at, photos.length);
  drawPhotos(photos.slice(at)); if (sat.on && showPhoto && proj) credit = drawSatellite() || ''; drawPhotos(photos.slice(0, at)); tidyPhotos();
  ctx.imageSmoothingEnabled = false; $('credit').hidden = !credit; $('credit').textContent = credit;
}

const taken = []; // where labels were drawn in this picture, for those that can stay away
function label(s, x, y, size = 13, align = 'center') {
  ctx.font = `600 ${size * dpr()}px system-ui,"Segoe UI",Roboto,"Noto Sans TC","Microsoft JhengHei",sans-serif`; ctx.textAlign = align; ctx.lineJoin = 'round';
  ctx.lineWidth = 4 * dpr(); ctx.strokeStyle = '#fff'; ctx.strokeText(s, x, y); ctx.fillStyle = '#111'; ctx.fillText(s, x, y);
  const w = ctx.measureText(s).width, from = align === 'center' ? x - w / 2 : x; taken.push([from, y - size * dpr(), from + w, y + 3 * dpr()]);
}
const spot = (at, ...look) => dot(...scr(at), ...look);
function dot(x, y, radius, fill, edge = '#fff', width = 2.5) {
  ctx.beginPath(); ctx.arc(x, y, radius * dpr(), 0, 7);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  ctx.lineWidth = width * dpr(); ctx.strokeStyle = edge; ctx.stroke();
}
const OUT = '#0a9a5c', BACK = '#e8590c'; // the way to the first line, and the way home
const LINES = ['#0b4f94', '#a21fc4'];           // the flight lines of the first battery, the second one, and so on in turn
let battery = null;                // the battery that stands out, on the bar and on the map: 0 is the first one
const oneOf = t => battery !== null && battery < t.each.length && t.each.length > 1 ? battery : null; // the same, if this flight has it
function minutesOf(list, air, open) { // what the batteries of a list spend their minutes on, as the pieces of a bar: [colour, name, minutes, as text]
  const sum = of => list.reduce((s, x) => s + of.reduce((s, i) => s + x.five[i], 0), 0) / 60, pieces = PARTS.map(([kind, name, of]) => [kind, name, sum(of), open && kind === 'go' ? '?' : sum(of).toFixed(1)]), left = Math.max(0, air * list.length - sum([0, 1, 2, 3, 4]));
  return [...pieces, ['left', 'Left', left, open ? '?' : left.toFixed(1)]];
}
const legendOf = pieces => `<ul class="legend">${pieces.map(([kind, name, , text]) => `<li class="${kind}">${name} <b>${text}</b>${kind === 'left' ? ' min' : ''}</li>`).join('')}</ul>`;
const spent = (x, open) => `${open ? '≥\u00a0' : ''}${(x.five.reduce((s, v) => s + v, 0) / 60).toFixed(1)} min`;
function powerBar(t, air) { // a bar as long as a battery, with its minutes below. When one battery is not enough, the bar breaks where the next one begins. air: minutes of one battery
  const on = oneOf(t), meter = x => `<div class="meter">${minutesOf([x], air, t.open).filter(p => p[2] > 0.05).map(([kind, , v]) => `<i class="${kind}" style="flex:${v.toFixed(3)}"></i>`).join('')}</div>`;
  if (t.each.length < 2) return meter(t.each[0]) + legendOf(minutesOf(t.each, air, t.open));
  return `<div class="meters">${t.each.map((x, i) => `<div role="button" tabindex="0" data-battery="${i}" data-tip="=battery" aria-label="Battery ${i + 1}, ${spent(x, t.open)}"${on === null || on === i ? '' : ' class="off"'}>${meter(x)}</div>`).join('')}</div>${on === null ? '' : `<p class="which"><strong>Battery ${on + 1}</strong> ${spent(t.each[on], t.open)}, ${linesOf(t, on)}</p>`}${legendOf(minutesOf(on === null ? t.each : [t.each[on]], air, t.open))}`;
}
const linesOf = (t, i) => { const [a, b] = t.each[i].lines; return `${a === b ? `line ${a}` : `lines ${a} to ${b}`} of ${t.each[t.each.length - 1].lines[1]}`; };
function drawFlight(at, r, u) { // the flight lines of a block and, from its takeoff point, the ways out and back, each in its colour, with an arrow and its name. A second battery flies out to where the first one stopped
  const each = at && r.trip.each.length ? r.trip.each : [{ pts: r.route.pts }], many = each.length > 1, on = at ? oneOf(r.trip) : null, seen = i => on === null || on === i, side = many ? 4 * u : 0, names = [];
  const line = (pts, wide, col) => { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.lineJoin = 'round'; ctx.lineWidth = wide * u; ctx.strokeStyle = col; ctx.stroke(); };
  each.forEach((x, i) => { const pts = x.pts.map(p => scr(p)); ctx.globalAlpha = seen(i) ? 1 : 0.3; if (seen(i)) line(pts, 3.4, 'rgba(255,255,255,.85)'); line(pts, seen(i) && many ? 2 : 1.5, LINES[i % 2]); ctx.globalAlpha = 1; });
  for (const s of r.route.pieces) line(s.map(p => scr(p)), 5, '#e0252b');
  if (!at) return spot(r.route.pts[0], 5, LINES[0]);
  each.forEach(({ pts }, i) => {
    if (seen(i)) for (const [a, b, col, name] of [[at, pts[0], OUT, 'Out'], [pts[pts.length - 1], at, BACK, 'Back']]) {
      const [x, y] = scr(a), [X, Y] = scr(b), long = Math.hypot(X - x, Y - y), dx = (y - Y) / (long || 1) * side, dy = (X - x) / (long || 1) * side, p = [x + dx, y + dy], q = [X + dx, Y + dy]; // each on its right-hand side, so that home from a break and out to it lie side by side
      line([p, q], 7, '#fff'); line([p, q], 4, col); if (long < 26 * u) continue;
      ctx.save(); ctx.translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2); ctx.rotate(Math.atan2(Y - y, X - x)); if (many) ctx.translate(16 * u, 0); ctx.beginPath(); ctx.moveTo(11 * u, 0); ctx.lineTo(-7 * u, 8 * u); ctx.lineTo(-7 * u, -8 * u); ctx.closePath(); ctx.lineWidth = 2 * u; ctx.strokeStyle = '#fff'; ctx.fillStyle = col; ctx.stroke(); ctx.fill(); ctx.restore();
      if (long > 90 * u) names.push([many ? `${name} ${i + 1}` : name, x + (X - x) * 0.3, y + (Y - y) * 0.3 - 8 * u, 14]);
    }
  });
  each.forEach(({ pts }, i) => { // where a battery begins green, where it ends orange
    const end = pts[pts.length - 1]; if (seen(i)) spot(end, i < each.length - 1 ? 9 : 6, BACK);
    if (seen(i)) spot(pts[0], i && on === null ? 4.5 : 6, OUT, '#fff', i && on === null ? 1.5 : 2.5);
    if (i && (seen(i) || on === i - 1)) names.push([`Battery ${i + 1}`, scr(pts[0])[0], scr(pts[0])[1] - 14 * u, 14]);
  });
  for (const [text, x, y, size] of names.reverse()) { ctx.font = `600 ${size * u}px system-ui`; const w = ctx.measureText(text).width / 2; if (!many || !taken.some(t => t[0] < x + w && t[2] > x - w && t[1] < y + 3 * u && t[3] > y - size * u)) label(text, x, y, size); } // over all lines, the breaks first
}
function dashed(a, b, wide = 2.5) {
  const u = dpr();
  ctx.beginPath(); ctx.moveTo(...scr(a)); ctx.lineTo(...scr(b)); ctx.setLineDash([8 * u, 6 * u]);
  for (const [w, c] of [[wide * 2, 'rgba(255,255,255,.8)'], [wide, '#111']]) { ctx.lineWidth = w * u; ctx.strokeStyle = c; ctx.stroke(); }
  ctx.setLineDash([]);
}
function drawBlocks(strong) { // the strong ones are drawn last, so nothing covers them
  const u = dpr(), bold = b => strong.includes(b);
  for (const b of [...blocks].sort((a, c) => bold(a) - bold(c))) {
    if (page.hides?.(b) && !bold(b)) continue;
    ctx.beginPath();
    for (const ring of b.polys.flat()) ring.forEach((p, i) => i ? ctx.lineTo(...scr(p)) : ctx.moveTo(...scr(p)));
    ctx.lineJoin = 'round'; ctx.lineWidth = (bold(b) ? 6 : 4) * u; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.lineWidth = (bold(b) ? 3.5 : 1.8) * u; ctx.strokeStyle = '#0b4f94'; ctx.stroke();
  }
  for (const b of blocks) if (bold(b) || !page.hides?.(b) && (b.box[2] - b.box[0]) * view.s > 60 * u) { const p = b.polys.flat(2).map(scr), xs = p.map(q => q[0]); label(b.name, (Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...p.map(q => q[1])) - 7 * u, bold(b) ? 15 : 13); }
}
function redLayer(r) { // cells too close to the ground, as a small picture that is stretched over the map
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = r.t.w; c.height = r.t.h;
  const img = g.createImageData(c.width, c.height), px = new Uint32Array(img.data.buffer);
  r.close.forEach((v, k) => { if (v) px[k] = 0xb42b25e0; });
  g.putImageData(img, 0, 0);
  return c;
}
function takeoffs() { // planned takeoff points, each with the blocks that use it: [{at, list}]
  const out = [];
  for (const b of blocks) if (b.takeoff) { const s = out.find(s => s.at[0] === b.takeoff[0] && s.at[1] === b.takeoff[1]); if (s) s.list.push(b); else out.push({ at: b.takeoff, list: [b] }); }
  return out;
}
const nameList = list => list.length > 3 ? `${list.slice(0, 2).map(b => b.name).join(', ')} and ${list.length - 2} more` : list.map(b => b.name).join(', ');
const takeoffName = s => `Takeoff ${s.list.length === blocks.length && s.list.length > 1 ? 'for all' : nameList(s.list)}`;
function drawPoints(target, all) { // all: with their names, as far as there is room
  const u = dpr();
  for (const p of points) { if (page.hides?.(p) && p !== target) continue; const [X, Y] = scr(p.at); spot(p.at, p === target ? 8 : 5, p.mark ? '#d81b7a' : p.start ? '#111' : '#ffe14d', p.mark || p.start ? '#fff' : '#111', p === target ? 3 : 1.5); if (p === target || view.s > 0.18 * u || all && !taken.some(t => t[0] < X + 40 * u && t[2] > X + 6 * u && t[1] < Y && t[3] > Y - 16 * u)) label(p.name, X + 9 * u, Y - 6 * u, p === target ? 15 : 13, 'left'); }
}
function drawConv(named = true) { if (conv && !$('p-conv').hidden) { spot(conv.at, 7, '#fff', '#111'); if (named) { const [x, y] = scr(conv.at); label(conv.name || 'This position', x, y - 13 * dpr()); } } }
function drawScale() { // north is up
  const u = dpr(), nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].filter(m => m * view.s < 110 * u).pop() || 5, x = 14 * u, y = canvas.height - ($('readout').offsetHeight + 24) * u;
  for (const [w, c] of [[6, '#fff'], [3, '#111']]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + nice * view.s, y); ctx.lineWidth = w * u; ctx.strokeStyle = c; ctx.stroke(); }
  label(`${nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}${view.r ? '' : '   ↑ N'}`, x, y - 7 * u, 13, 'left');
}

let headroom = 34; // height at the top of the map that is covered by boxes; kept clear when zooming to something
function fitBox([a, b, c, d]) {
  if (page.solid) return page.solid.look([a, b, c, d]);
  page.moved();
  const u = dpr(), left = 26 * u, right = 112 * u, top = headroom * u, bottom = 66 * u, w = Math.max(40, canvas.width - left - right), h = Math.max(40, canvas.height - top - bottom);
  const C = Math.cos(view.r), S = Math.sin(view.r), across = (c - a) * Math.abs(C) + (d - b) * Math.abs(S), along = (c - a) * Math.abs(S) + (d - b) * Math.abs(C), ox = (right - left) / 2, oy = (bottom - top) / 2; // the size of the box as it lies on the screen
  view.s = Math.min(4 * u, w / Math.max(60, across), h / Math.max(60, along));
  view.x = (a + c) / 2 + (ox * C + oy * S) / view.s; view.y = (b + d) / 2 - (oy * C - ox * S) / view.s;
  draw();
}
function fit(list) { // without a list: every block and point, or else all data
  const boxes = [...(list || blocks).map(b => b.box), ...(list ? [] : points.map(p => [...p.at, ...p.at]))], e = boxes.length ? join(boxes) : extent();
  if (e) fitBox(e);
}
function zoom(k, at) {
  if (page.solid) return page.solid.zoom(k);
  const [x, y] = at || [view.x, view.y], s = Math.min(12, Math.max(0.0012, view.s * k)), f = view.s / s;
  view.x = x + (view.x - x) * f; view.y = y + (view.y - y) * f; view.s = s;
  draw();
}

function spin(by, px = canvas.width / 2, py = canvas.height / 2) { // turns the map around a place on the screen, which stays where it is
  const at = unscr(px, py); view.r = Math.atan2(Math.sin(view.r + by), Math.cos(view.r + by)); if (Math.abs(view.r) < 1e-4) view.r = 0;
  const now = unscr(px, py); view.x += at[0] - now[0]; view.y += at[1] - now[1]; draw();
}
let spinning = 0;
function turnTo(r) { // gently, the short way round
  cancelAnimationFrame(spinning); const from = view.r, by = Math.atan2(Math.sin(r - from), Math.cos(r - from)), t0 = performance.now();
  const step = t => { const k = Math.min(1, Math.max(0, (t - t0) / 220)); spin(from + by * k * (2 - k) - view.r); if (k < 1) spinning = requestAnimationFrame(step); else { view.r = Math.abs(r) < 1e-4 ? 0 : r; draw(); } }; spinning = requestAnimationFrame(step);
}
let twist = null; // of two fingers: how far they have turned so far, and whether the map follows them yet

let inDegrees = false, lastAt = null; // the box with the place under the mouse: in the map's metres, or WGS84. A click on it changes that
try { inDegrees = localStorage.getItem('uav-readout') === 'wgs84'; } catch { /* private window */ }
function readout(at) {
  const near = heightAt(...at), z = near ?? wideAt(...at), n = z === null ? null : geoidAt(...at), about = near === null ? '≈ ' : '', box = $('readout'), high = box.offsetHeight;
  lastAt = at; box.hidden = false; box.title = `Click for ${inDegrees ? proj.name : 'WGS84'}`;
  box.innerHTML = `<span>${inDegrees ? latLon(at, 6) : metres(at, 0)}</span>${z === null ? '' : `<span>EH ${about}${(z + n).toFixed(0)}&nbsp;m<span class="oh">, OH ${z.toFixed(0)}&nbsp;m</span></span>`}${page.value(at)}`;
  if (box.offsetHeight !== high) draw(); // the scale bar stands on top of it
}
$('readout').addEventListener('click', () => { inDegrees = !inDegrees; try { localStorage.setItem('uav-readout', inDegrees ? 'wgs84' : ''); } catch { /* private window */ } if (lastAt) readout(lastAt); });
function tap(at, on, more) { // on: a block hit in the 3D view. more: Shift or Ctrl was held
  readout(at);
  const p = points.filter(p => !page.hides?.(p)).map(p => ({ p, d: pixels(p.at, at) })).sort((a, b) => a.d - b.d)[0], near = p?.d < 22 ? p.p : null;
  if ($('p-conv')?.hidden ?? true) return page.tap(at, near, on, more);
  conv = near || { at }; showConvert(); // with the Convert tab open, every tap is a position to convert
}

const fingers = new Map();
let moved = 0, held = false;
canvas.addEventListener('pointerdown', e => {
  if (e.button || page.solid) return;
  canvas.setPointerCapture(e.pointerId);
  if (!fingers.size) { moved = 0; held = !!page.grab?.(world(e)); }
  fingers.set(e.pointerId, e); twist = { sum: 0, on: false }; cancelAnimationFrame(spinning);
});
canvas.addEventListener('pointermove', e => {
  const old = fingers.get(e.pointerId);
  if (page.solid) return;
  if (!old) { if (e.pointerType === 'mouse') { readout(world(e)); page.hover(world(e)); } return; }
  if (held) page.drag(world(e));
  else if (fingers.size === 2) {
    const other = [...fingers.values()].find(f => f.pointerId !== e.pointerId), dist = f => Math.hypot(f.clientX - other.clientX, f.clientY - other.clientY);
    const middle = f => ({ clientX: (f.clientX + other.clientX) / 2, clientY: (f.clientY + other.clientY) / 2 }), own = page.pivot?.(), under = own || world(middle(old));
    zoom(dist(e) / Math.max(1, dist(old)), under);
    if (page.turns && dist(e) > 40) {
      const angle = f => Math.atan2(f.clientY - other.clientY, f.clientX - other.clientX), by = Math.atan2(Math.sin(angle(e) - angle(old)), Math.cos(angle(e) - angle(old)));
      twist.sum += by;
      if (twist.on) view.r = Math.atan2(Math.sin(view.r + by), Math.cos(view.r + by)); else if (Math.abs(twist.sum) > 0.17) { twist.on = true; page.twisted(); } // 10 degrees first, or every zoom would tilt the map
    }
    if (!own) { const now = world(middle(e)); view.x += under[0] - now[0]; view.y += under[1] - now[1]; } // the place between the fingers goes with them
    draw();
  } else if (moved > 6) { const k = canvas.width / canvas.clientWidth / view.s; const a = (e.clientX - old.clientX) * k, b = (e.clientY - old.clientY) * k, c = Math.cos(view.r), s = Math.sin(view.r); page.moved(); view.x -= a * c + b * s; view.y += b * c - a * s; draw(); }
  moved += Math.hypot(e.clientX - old.clientX, e.clientY - old.clientY);
  fingers.set(e.pointerId, e);
});
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => {
  if (!fingers.delete(e.pointerId)) return;
  if (view.r) { if (twist?.on && Math.abs(view.r) < 0.13) turnTo(0); else draw(); } // nearly north: north. And the terrain in full detail again
  if (twist) twist.on = false;
  if (fingers.size) return;
  if (held) { held = false; page.drop(moved > 2 && type === 'pointerup'); } else if (type === 'pointerup' && moved <= 6) tap(world(e), undefined, e.shiftKey || e.ctrlKey || e.metaKey);
});
canvas.addEventListener('wheel', e => { e.preventDefault(); if (!page.solid) zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), world(e)); }, { passive: false });
$('zall').addEventListener('click', () => fit());
$('layer')?.addEventListener('click', () => { showPhoto = !showPhoto; $('layer').innerHTML = icon(showPhoto ? 'terrain' : 'photo'); const text = showPhoto ? 'Show the terrain' : 'Show the photo'; $('layer').setAttribute('aria-label', text); $('layer').dataset.tip = text; draw(); });
new ResizeObserver(() => { const s = canvas.width; canvas.width = canvas.clientWidth * dpr(); canvas.height = canvas.clientHeight * dpr(); if (s) view.s *= Math.min(1.5, Math.max(0.67, canvas.width / s)); if (s && canvas.width && canvas.height) { taken.length = 0; page.paint(dpr()); } else draw(); }).observe($('mapbox'));

function reproject(old) { // the projection changed: move everything that is already loaded
  if (sameCrs(old, proj)) return;
  const go = p => proj.fromLonLat(...old.toLonLat(...p)), all = polys => polys.map(r => r.map(q => q.map(go)));
  blocks = blocks.map(b => carry(makeBlock(b.name, all(b.polys), proj), b.takeoff ? { ...b, takeoff: go(b.takeoff) } : b));
  points = points.map(p => ({ ...p, at: go(p.at) })); picked = blocks.find(b => b.name === picked?.name) || null; if (conv) conv = { ...conv, at: go(conv.at) };
}
// ---------- numbers for the controller ----------

function controllerTable(drone, c, asl, above) { // c: {alt, offset, climb} from controller(). The names are the ones on DJI's screens
  const row = (name, ...v) => `<tr><td>${name}</td>${v.map(x => `<td>${x === null ? '–' : x}</td>`).join('')}</tr>`, m = v => `${v}&nbsp;m`;
  return drone === 'p4' ? `<table class="set"><thead><tr><th scope="col">GS RTK app</th><th scope="col"></th></tr></thead><tbody>${row('Height', m(c.alt))}${row('Relative Altitude', m(signed(c.offset)))}${row('RTH altitude', m(c.climb))}</tbody></table>`
    : `<table class="set"><thead><tr><th scope="col">DJI Pilot 2</th><th scope="col">ALT mode</th><th scope="col">ASL mode</th></tr></thead><tbody>${row('Flight Route Altitude', m(c.alt), m(Math.round(asl)))}${row('Target Surface to Takeoff Point', m(signed(c.offset)), null)}${row('Flight Route to Target Surface', null, m(above))}${row('Safe Takeoff Altitude', m(c.climb), m(c.climb))}${row('RTH Altitude', m(c.climb), m(c.climb))}</tbody></table>`;
}

const tooOld = !window.DecompressionStream || !window.CompressionStream || !window.OffscreenCanvas;
