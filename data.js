'use strict';
// Turns the user's own files into what the tools work with: terrain grid, photo tiles and geoid; also the field package.
// Everything stays on this device. Nothing is sent anywhere.

const CELL = 2;             // terrain grid, m. Each cell keeps its highest value
const MOST_CELLS = 42e6;    // about 170 km²
const AROUND = 1500;        // terrain kept around blocks and points, m
const BASE = -500, STEP = 0.1;
let photos = [];            // orthophotos, the upper one first: {all: [x, y, w, h, picture], levels: [{res, size, tiles: [[x, y, picture], ...]}], name, off: not shown}

// ---------- store on this device ----------

const store = {
  db: null,
  open() { return this.db ||= new Promise((ok, no) => { const q = indexedDB.open('uav-tools', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); },
  async run(mode, f) { const db = await this.open(); return new Promise((ok, no) => { const t = db.transaction('kv', mode, { durability: 'strict' }), q = f(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); },
  get(key) { return this.run('readonly', s => s.get(key)).catch(() => undefined); },
  set(key, value) { return this.run('readwrite', s => value === undefined ? s.delete(key) : s.put(value, key)); },
};

// ---------- which file is what ----------

const crsKey = c => c && { epsg: c.epsg ?? 0, own: c.epsg && crsOf(c.epsg) ? null : c.params };
const crsFrom = k => k && crsOf(k.epsg, k.own);
const good = (t, l) => { const none = t.nodata, zero = l.kind === 3; return v => v === v && v !== none && v > -450 && v < 6000 && !(zero && v === 0); }; // many float DEMs mark holes with a plain 0

const saysKind = name => { const has = k => new RegExp(`(^|[^a-z])${k}([^a-z]|$)`, 'i').test(name); return /EH[\W_]*(2|to)[\W_]*OH/i.test(name) ? 'oh' : has('EH') === has('OH') ? '' : has('EH') ? 'eh' : 'oh'; }; // what the name of a DEM says about its heights; '' when it says nothing, or both. EH2OH: they were turned into OH
async function identify(file, want) { // {file, t, crs, use: 'dem' | 'photo' | 'geoid', ...}. want: what the user says it is; followed when the values allow it
  const t = await openTiff(file), l = t.levels[0], crs = t.geographic ? null : crsOf(t.epsg, t.own), cell = t.res[0] * (t.geographic ? 111320 : 1);
  if (!t.geographic && !crs) throw new Error(`The map projection EPSG:${t.epsg} is not supported. Save it again in UTM or TWD97 (EPSG:3826)`);
  const small = async () => { // a geoid model has no values beyond about 100 m
    let n = 0;
    for (const [i, j] of [[4, 4], [2, 2], [6, 2], [2, 6], [6, 6]]) { const c = Math.floor(l.w * i / 8), r = Math.floor(l.h * j / 8); for await (const s of readTiles(t, l, [c, r, c + 1, r + 1])) for (const v of s.data) if (good(t, { kind: 0 })(v)) { n++; if (Math.abs(v) >= 110) return false; } }
    return n > 0;
  };
  let use = l.bands >= 3 || l.bits === 8 ? 'photo' : 'dem';
  if (want === 'dem' && l.bands === 1) use = 'dem';
  if (use === 'dem' && (cell > 250 || want === 'geoid') && await small()) use = 'geoid';
  if (use === 'dem' && cell > 50) throw new Error(`Its cells of ${cell.toFixed(0)} m are too coarse to check the distance from the ground. Use a DEM with cells of 30 m or less`);
  return { file, name: file.name.replace(/\.tiff?$/i, ''), t, crs, use, cell, res: +cell.toPrecision(3), made: file.lastModified || 0, kind: use === 'dem' && saysKind(file.name) === 'eh' ? 'eh' : 'oh' };
}

function outline(d) { // the file's edge in project coordinates: [west, south, east, north]
  const l = d.t.levels[0], [x0, y1] = [d.t.x0, d.t.y1], x1 = x0 + l.w * d.t.res[0], y0 = y1 - l.h * d.t.res[1], box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i <= 8; i++) for (const p of [[x0 + (x1 - x0) * i / 8, y0], [x0 + (x1 - x0) * i / 8, y1], [x0, y0 + (y1 - y0) * i / 8], [x1, y0 + (y1 - y0) * i / 8]]) {
    const [x, y] = sameCrs(d.crs, proj) ? p : proj.fromLonLat(...(d.crs ? d.crs.toLonLat(...p) : p));
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  return box;
}
const join = boxes => boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const grow = ([a, b, c, d], m) => [a - m, b - m, c + m, d + m];
const cellsIn = ([a, b, c, d]) => (c - a) * (d - b) / CELL / CELL;

// ---------- terrain ----------
// Each DEM becomes a layer on one common 2 m raster: {name, res, made, kind, first, part, x0, y1, w, h, z}. z keeps the highest value in each cell just as the file gives it,
// in STEP above BASE; 0 is no data. So DEMs can be added, taken out, put in another order or read as ellipsoidal at any time, also when the file is no longer at hand.
// The terrain G is all layers on top of each other.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function epoch({ name, made }) { // when a file was surveyed, as 202601: the date in its name, or else the date of the file. 202600 when only the year is known
  const m = name.match(/(?:^|\D)((?:19|20)\d\d)[-_. ]?(\d\d|[a-z]{3})?/i), word = m?.[2] && MONTHS.indexOf(m[2].toLowerCase()) + 1, d = new Date(made || 0);
  return m ? +m[1] * 100 + (word || (+m[2] <= 12 ? +m[2] : 0)) : made ? d.getFullYear() * 100 + d.getMonth() + 1 : 0;
}
const epochText = f => { const e = epoch(f); return !e ? '' : e % 100 ? `${Math.floor(e / 100)}-${String(e % 100).padStart(2, '0')}` : String(e / 100); };
const rank = (a, b) => (a.first || 0) - (b.first || 0) || (a.res >= 10) - (b.res >= 10) || epoch(b) - epoch(a) || +a.res.toPrecision(2) - +b.res.toPrecision(2) || (b.made || 0) - (a.made || 0); // which DEM counts where several have data: the order made by hand, then the newer survey, then the finer one. Coarse ones only fill gaps
function slotIn(list, l) { // a new DEM in a list that was put in order by hand: above the first one that it would beat by itself
  if (!list.some(q => q.first)) return [...list, l];
  const all = [...list].sort(rank), at = all.findIndex(q => rank({ ...l, first: 0 }, { ...q, first: 0 }) < 0); all.splice(at < 0 ? all.length : at, 0, l);
  return all.map((q, i) => ({ ...q, first: i - all.length }));
}
const boxOf = g => [g.x0, g.y1 - g.h * CELL, g.x0 + g.w * CELL, g.y1];
const common = (a, b) => { const r = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]; return r[0] < r[2] && r[1] < r[3] ? r : null; };
const within = (a, b, slack = 0) => a[0] >= b[0] - slack && a[1] >= b[1] - slack && a[2] <= b[2] + slack && a[3] <= b[3] + slack;
function geoidSteps(l) { // geoid height for the cells of a layer, in STEP; one value per 64 cells is plenty
  const s = 64, W = (l.w >> 6) + 1, a = Int32Array.from({ length: W * ((l.h >> 6) + 1) }, (_, i) => Math.round((geoidAt(l.x0 + (i % W + 0.5) * s * CELL, l.y1 - (Math.floor(i / W) + 0.5) * s * CELL) ?? 0) / STEP));
  return (c, r) => a[(r >> 6) * W + (c >> 6)];
}

async function readLayer(d, box, tell = () => {}) { // the part of a DEM file inside `box`; null when there is nothing
  const part = common(box, outline(d));
  if (!part) return null;
  const [x0, y0, x1, y1] = [Math.floor(part[0] / CELL) * CELL, Math.floor(part[1] / CELL) * CELL, Math.ceil(part[2] / CELL) * CELL, Math.ceil(part[3] / CELL) * CELL], w = (x1 - x0) / CELL, h = (y1 - y0) / CELL, z = new Uint16Array(w * h);
  const { t } = d, unit = t.geographic ? 111320 : 1, l = t.levels[0], [rx, ry] = l.res, ok = good(t, l), of = v => Math.ceil((v - BASE) / STEP - 1e-4), same = sameCrs(d.crs, proj); // always the file in full: its smaller copies are averages, in which treetops and the edges of cliffs are lower
  const none = t.nodata, zero = l.kind === 3; let turn = performance.now();
  const rest = async part => { if (performance.now() - turn > 60) { tell(`Reading ${d.name}: ${Math.min(99, Math.round(part * 100))}%`); await new Promise(f => setTimeout(f)); turn = performance.now(); } };
  if (Math.max(rx, ry) * unit <= CELL / 2 + 0.01) { // finer than our raster: every value of the file is looked at, and the highest one in each cell stays
    const back = (x, y) => { const q = same ? [x, y] : d.crs ? d.crs.fromLonLat(...proj.toLonLat(x, y)) : proj.toLonLat(x, y); return [(q[0] - t.x0) / rx, (t.y1 - q[1]) / ry]; }, fore = (c, r) => { const p = [t.x0 + c * rx, t.y1 - r * ry]; return same ? p : proj.fromLonLat(...(d.crs ? d.crs.toLonLat(...p) : p)); };
    const rim = Array.from({ length: 9 }, (_, i) => i / 8).flatMap(f => [[x0 + (x1 - x0) * f, y0], [x0 + (x1 - x0) * f, y1], [x0, y0 + (y1 - y0) * f], [x1, y0 + (y1 - y0) * f]]).map(p => back(...p)), edge = same ? 0 : 3, want = [Math.min(...rim.map(p => p[0])) - edge, Math.min(...rim.map(p => p[1])) - edge, Math.max(...rim.map(p => p[0])) + edge, Math.max(...rim.map(p => p[1])) + edge];
    const first = Math.max(0, want[1]), rows = Math.max(1, Math.min(l.h, want[3]) - first), S = same ? 1e9 : 64; // another projection is worked out for the corners of pieces of 64 x 64 values, and lies evenly between them
    for await (const s of readTiles(t, l, want)) {
      const data = s.data;
      for (let r0 = 0; r0 < s.h; r0 += S) for (let c0 = 0; c0 < s.w; c0 += S) {
        const c1 = Math.min(s.w, c0 + S), r1 = Math.min(s.h, r0 + S), [A, B, C, D] = [[c0, r0], [c1, r0], [c0, r1], [c1, r1]].map(([c, r]) => { const p = fore(s.c + c, s.r + r); return [(p[0] - x0) / CELL, (y1 - p[1]) / CELL]; });
        for (let r = r0; r < r1; r++) {
          const v = (r - r0 + 0.5) / (r1 - r0), xa = A[0] + (C[0] - A[0]) * v, ya = A[1] + (C[1] - A[1]) * v, dx = (B[0] + (D[0] - B[0]) * v - xa) / (c1 - c0), dy = (B[1] + (D[1] - B[1]) * v - ya) / (c1 - c0), line = r * s.tw, flat = same ? Math.floor(ya) : 0;
          if (same && (flat < 0 || flat >= h)) continue;
          for (let c = c0, x = xa + dx / 2, y = ya + dy / 2; c < c1; c++, x += dx, y += dy) {
            const q = data[line + c];
            if (!(q > -450 && q < 6000) || q === none || zero && q === 0 || x < 0 || x >= w || !same && (y < 0 || y >= h)) continue;
            const k = (same ? flat : y | 0) * w + (x | 0);
            if (q > BASE + z[k] * STEP + 1e-5) z[k] = of(q);
          }
        }
      }
      await rest((s.r - first) / rows);
    }
  } else if (same) {
    const want = [(x0 - t.x0) / rx, (t.y1 - y1) / ry, (x1 - t.x0) / rx, (t.y1 - y0) / ry], rows = Math.max(1, Math.min(l.h, want[3]) - Math.max(0, want[1]));
    for await (const s of readTiles(t, l, want)) {
      const ca = Math.max(0, Math.ceil(t.x0 + s.c * rx - x0 - 0.5)), cb = Math.min(2 * w, Math.ceil(t.x0 + (s.c + s.w) * rx - x0 - 0.5)), ra = Math.max(0, Math.ceil(y1 - t.y1 + s.r * ry - 0.5)), rb = Math.min(2 * h, Math.ceil(y1 - t.y1 + (s.r + s.h) * ry - 0.5));
      const cols = Int32Array.from({ length: Math.max(0, cb - ca) }, (_, k) => Math.min(s.w - 1, Math.max(0, Math.floor((x0 + ca + k + 0.5 - t.x0) / rx) - s.c)));
      const data = s.data;
      for (let r = ra; r < rb; r++) { // every square metre is looked up once
        const line = Math.min(s.h - 1, Math.max(0, Math.floor((t.y1 - y1 + r + 0.5) / ry) - s.r)) * s.tw, row = (r >> 1) * w;
        for (let c = ca; c < cb; c++) {
          const v = data[line + cols[c - ca]];
          if (!(v > -450 && v < 6000) || v === none || zero && v === 0) continue;
          const k = row + (c >> 1), q = Math.ceil((v - BASE) / STEP - 1e-4);
          if (q > z[k]) z[k] = q;
        }
      }
      await rest((s.r - Math.max(0, want[1])) / rows);
    }
  } else { // another projection: walk over our raster in 64-cell pieces and look up where each square lies in the file
    const tiles = new Map(), look = async (c, r) => { const k = `${Math.floor(c / l.tw)},${Math.floor(r / l.th)}`; if (!tiles.has(k)) { let got = null; for await (const s of readTiles(t, l, [c, r, c + 1, r + 1])) got = s; tiles.set(k, got); if (tiles.size > 200) tiles.delete(tiles.keys().next().value); } return tiles.get(k); };
    const there = (x, y) => { const p = proj.toLonLat(x, y), q = d.crs ? d.crs.fromLonLat(...p) : p; return [(q[0] - t.x0) / rx, (t.y1 - q[1]) / ry]; }, S = 128;
    for (let r0 = 0; r0 < 2 * h; r0 += S) {
      for (let c0 = 0; c0 < 2 * w; c0 += S) {
        const [a, b, e] = [there(x0 + c0, y1 - r0), there(x0 + c0 + S, y1 - r0), there(x0 + c0, y1 - r0 - S)], f = there(x0 + c0 + S, y1 - r0 - S), at = (u, v) => [0, 1].map(k => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (e[k] * (1 - u) + f[k] * u) * v);
        const need = new Set(), spots = [];
        for (let r = r0; r < Math.min(2 * h, r0 + S); r++) for (let c = c0; c < Math.min(2 * w, c0 + S); c++) {
          const [u, v] = at((c - c0 + 0.5) / S, (r - r0 + 0.5) / S), i = Math.floor(u), j = Math.floor(v);
          if (i < 0 || j < 0 || i >= l.w || j >= l.h) continue;
          spots.push((r >> 1) * w + (c >> 1), i, j); need.add(Math.floor(j / l.th) * l.across + Math.floor(i / l.tw));
        }
        const got = new Map(); for (const k of need) got.set(k, await look(k % l.across * l.tw, Math.floor(k / l.across) * l.th));
        for (let q = 0; q < spots.length; q += 3) { const [k, i, j] = [spots[q], spots[q + 1], spots[q + 2]], s = got.get(Math.floor(j / l.th) * l.across + Math.floor(i / l.tw)), v = s ? s.data[(j - s.r) * s.tw + i - s.c] : NaN; if (ok(v)) z[k] = Math.max(z[k], of(v)); }
      }
      tell(`Reading ${d.name}: ${Math.round(r0 / 2 / h * 100)}%`); await new Promise(f => setTimeout(f));
    }
  }
  return z.some(v => v) ? { name: d.name, res: d.res, made: d.made, kind: d.kind, full: true, x0, y1, w, h, z } : null; // full: every value of the file was looked at. The first versions skipped some
}

let wides = [];             // whole DEMs in coarse cells, for those too large to keep in 2 m cells: only to look around on the map, never for flight heights. {name, x0, y1, w, h, cell, step, base, z, src, dems}
const WIDE = 8e6;           // cells in one of them; all of Taiwan then has cells of 100 m
async function readWide(d, tell = () => {}) {
  const { t } = d, l = t.levels[0], unit = t.geographic ? 111320 : 1, ok = good(t, l), k = Math.max(1, Math.ceil(Math.sqrt(l.w * l.h / WIDE))), w = Math.ceil(l.w / k), h = Math.ceil(l.h / k), z = new Uint16Array(w * h), of = v => Math.max(1, Math.round((v - BASE) / STEP));
  const put = s => { for (let r = Math.ceil(s.r / k); r * k < s.r + s.h; r++) for (let c = Math.ceil(s.c / k); c * k < s.c + s.w; c++) { const v = s.data[(r * k - s.r) * s.tw + c * k - s.c]; if (ok(v) && v > 0) z[r * w + c] = of(v); } }; // every k-th cell is plenty for a picture; without the sea, so the coast shows
  if (l.th < k) for (let r = 0, next = 0; r < h; r = next) { next = Math.min(h, r + 16); const rows = []; for (let q = r; q < next; q++) rows.push((async () => { for await (const s of readTiles(t, l, [0, q * k, l.w, q * k + 1])) put(s); })()); await Promise.all(rows); if (!(r & 255)) tell(`Reading ${d.name} for the overview: ${Math.round(r / h * 100)}%`); }
  else { let turn = performance.now(); for await (const s of readTiles(t, l, [0, 0, l.w, l.h])) { put(s); if (performance.now() - turn > 60) { tell(`Reading ${d.name} for the overview: ${Math.min(99, Math.round(s.r / l.h * 100))}%`); await new Promise(f => setTimeout(f)); turn = performance.now(); } } }
  const looks = { name: d.name, base: BASE, step: STEP, sparse: true, dems: [{ add: 0, res: d.res }] };
  if (sameCrs(d.crs, proj) && Math.abs(l.res[0] - l.res[1]) < 1e-6 * l.res[0]) return { ...looks, x0: t.x0, y1: t.y1, w, h, cell: l.res[0] * k, z, src: new Uint8Array(w * h) };
  const [a, b, c, e] = outline(d), cell = Math.max(l.res[1] * k * unit, Math.sqrt((c - a) * (e - b) / WIDE)), W = Math.ceil((c - a) / cell), H = Math.ceil((e - b) / cell), out = new Uint16Array(W * H), S = 32; // another projection
  const there = (i, j) => { const p = proj.toLonLat(a + i * cell, e - j * cell), q = d.crs ? d.crs.fromLonLat(...p) : p; return [(q[0] - t.x0) / l.res[0] / k, (t.y1 - q[1]) / l.res[1] / k]; };
  for (let j0 = 0; j0 < H; j0 += S) for (let i0 = 0; i0 < W; i0 += S) {
    const [p, q, r, s] = [there(i0, j0), there(i0 + S, j0), there(i0, j0 + S), there(i0 + S, j0 + S)];
    for (let j = j0; j < Math.min(H, j0 + S); j++) for (let i = i0; i < Math.min(W, i0 + S); i++) { const u = (i - i0 + 0.5) / S, v = (j - j0 + 0.5) / S, m = n => (p[n] * (1 - u) + q[n] * u) * (1 - v) + (r[n] * (1 - u) + s[n] * u) * v, x = Math.floor(m(0)), y = Math.floor(m(1)); if (x >= 0 && y >= 0 && x < w && y < h) out[j * W + i] = z[y * w + x]; }
  }
  return { ...looks, x0: a, y1: e, w: W, h: H, cell, z: out, src: new Uint8Array(W * H) };
}
const wideBox = g => [g.x0, g.y1 - g.h * g.cell, g.x0 + g.w * g.cell, g.y1];
function wideAt(x, y) { for (const g of wides) { const c = Math.floor((x - g.x0) / g.cell), r = Math.floor((g.y1 - y) / g.cell); if (c >= 0 && r >= 0 && c < g.w && r < g.h && g.z[r * g.w + c]) return g.base + g.z[r * g.w + c] * g.step; } return null; }

function compose(layers, around) { // all layers on top of each other, without those that are switched off: the terrain G. around: what to keep when everything together would be too much
  layers = layers.filter(l => !l.off);
  if (!layers.length) return null;
  const list = [...layers].sort(rank), all = join(list.map(boxOf)), [x0, y0, x1, y1] = cellsIn(all) <= MOST_CELLS || !around ? all : common(all, around.map(v => Math.round(v / CELL) * CELL)) || boxOf(list[0]), w = Math.round((x1 - x0) / CELL), h = Math.round((y1 - y0) / CELL);
  const z = new Uint16Array(w * h), src = new Uint8Array(w * h), gaps = new Map(), dems = list.map(({ name, res, kind, made, first, part, full }) => ({ name, res, kind, made, first, part, full, add: res >= 10 ? TREES : 0 })); // part: only the pieces that were on top in a package
  let tick = 0;
  for (const [i, l] of list.entries()) {
    const up = Math.round(dems[i].add / STEP), N = l.kind === 'eh' ? geoidSteps(l) : null, dc = Math.round((l.x0 - x0) / CELL), dr = Math.round((y1 - l.y1) / CELL), last = Math.min(l.w, w - dc), Z = l.z;
    for (let r = Math.max(0, -dr); r < Math.min(l.h, h - dr); r++) for (let c = Math.max(0, -dc), k = r * l.w + c, q = (r + dr) * w + c + dc; c < last; c++, k++, q++) {
      if (!Z[k]) continue;
      const v = N ? Z[k] - N(c, r) : Z[k];
      if (!z[q]) { z[q] = v + up; src[q] = i; } else if (!(++tick & 511)) noteGap(gaps, dems[i], dems[src[q]], (v - z[q]) * STEP + dems[src[q]].add, [x0 + (c + dc) * CELL, y1 - (r + dr) * CELL]);
    }
  }
  return { x0, y1, w, h, cell: CELL, base: BASE, step: STEP, z, src, dems, odd: oddPairs(gaps), met: [...gaps.values()].filter(g => g.list.length >= 30).map(g => [g.low.name, g.up.name]) }; // met: pairs that have enough ground in common to be compared
}
function split(g) { // the other way round: finished terrain from a package becomes layers. Each holds only what was on top
  const n = g.dems.length, box = g.dems.map(() => [Infinity, Infinity, -1, -1]);
  for (let r = 0, k = 0; r < g.h; r++) for (let c = 0; c < g.w; c++, k++) if (g.z[k]) { const b = box[g.src[k]]; if (c < b[0]) b[0] = c; if (r < b[1]) b[1] = r; if (c > b[2]) b[2] = c; if (r > b[3]) b[3] = r; }
  const out = g.dems.map((d, i) => { const [a, b, c, e] = box[i], w = c - a + 1, h = e - b + 1; return c < 0 ? null : { name: d.name, res: d.res, made: d.made, kind: d.kind || 'oh', first: d.first, full: d.full, part: true, x0: g.x0 + a * CELL, y1: g.y1 - b * CELL, w, h, z: new Uint16Array(w * h) }; });
  const up = g.dems.map(d => Math.round(d.add / STEP)), N = out.map(l => l?.kind === 'eh' ? geoidSteps(l) : null);
  for (let r = 0, k = 0; r < g.h; r++) for (let c = 0; c < g.w; c++, k++) if (g.z[k]) { const i = g.src[k], l = out[i], C = c - box[i][0], R = r - box[i][1]; l.z[R * l.w + C] = g.z[k] - up[i] + (N[i] ? N[i](C, R) : 0); }
  return n ? out.filter(Boolean) : [];
}
function fuse(a, b) { // the same DEM twice, for example from a file and from a package: both parts together. When the heights differ, they are two versions, and the new one (b) stays
  const box = join([boxOf(a), boxOf(b)]), x0 = box[0], y1 = box[3], w = Math.round((box[2] - x0) / CELL), h = Math.round((y1 - box[1]) / CELL);
  if (a.kind !== b.kind || cellsIn(box) > MOST_CELLS) return b;
  const z = new Uint16Array(w * h);
  let both = 0, off = 0;
  for (const l of [a, b]) {
    const dc = Math.round((l.x0 - x0) / CELL), dr = Math.round((y1 - l.y1) / CELL);
    for (let r = 0, k = 0; r < l.h; r++) for (let c = 0, q = (r + dr) * w + dc; c < l.w; c++, k++, q++) if (l.z[k]) { if (z[q]) { both++; if (Math.abs(z[q] - l.z[k]) > 3) off++; } z[q] = l.z[k]; }
  }
  return off > both * 0.02 ? b : { ...a, full: a.full && b.full, part: a.part && b.part, made: a.made || b.made, x0, y1, w, h, z };
}

const noteGap = (gaps, low, up, d, at) => { const k = `${low.name}|${up.name}`, g = gaps.get(k) || gaps.set(k, { low, up, n: geoidAt(...at) ?? 0, list: [] }).get(k); if (g.list.length < 4000) g.list.push(d); };
function oddPairs(gaps) { // two DEMs that differ by just about the geoid height: one of them is read the wrong way
  const out = [];
  for (const { low, up, n, list } of gaps.values()) {
    const d = list.sort((a, b) => a - b)[list.length >> 1], [high, deep] = d > 0 ? [low, up] : [up, low], N = Math.abs(n);
    if (list.length < 30 || N < 18 || Math.abs(Math.abs(d) - N) > N * 0.35) continue; // trees and a changed river bed make 2 to 6 m, as the middle of many places
    const [one, kind] = deep.kind === 'eh' ? [deep, 'OH'] : [high, 'EH'];
    if (one.kind === 'eh' !== (kind === 'EH')) out.push(`${high.name} lies ${Math.abs(d).toFixed(0)} m above ${deep.name} where both have data. That is the geoid height, so the heights of ${one.name} are probably ${kind === 'EH' ? 'ellipsoidal (EH)' : 'above sea level (OH)'}. Check it and choose ${kind} for it under Data`);
  }
  return out;
}

async function readGeoid(d) {
  const { t } = d, l = t.levels[0];
  if (l.w * l.h > 4e7) throw new Error('This geoid model has far more cells than it needs. Save it with cells of 100 m or more');
  const z = new Float32Array(l.w * l.h).fill(NaN);
  for await (const s of readTiles(t, l, [0, 0, l.w, l.h])) for (let r = 0; r < s.h; r++) for (let c = 0; c < s.w; c++) { const v = s.data[r * s.tw + c]; if (v !== t.nodata && Math.abs(v) < 120) z[(s.r + r) * l.w + s.c + c] = v; }
  return { x0: t.x0, y1: t.y1, w: l.w, h: l.h, dx: t.res[0], dy: t.res[1], crs: d.crs, z, name: d.name };
}

// ---------- photo ----------

async function jpegTile(t, l, i) { // JPEG inside TIFF: the shared tables sit in a tag of their own
  const raw = new Uint8Array(await t.file.slice(l.off[i], l.off[i] + l.len[i]).arrayBuffer()), rgb = l.colour === 2 ? [0xff, 0xee, 0, 14, 65, 100, 111, 98, 101, 0, 100, 0, 0, 0, 0, 0] : [];
  return createImageBitmap(new Blob([l.jpeg ? new Uint8Array(l.jpeg.slice(0, -2)) : raw.subarray(0, 2), new Uint8Array(rgb), raw.subarray(2)], { type: 'image/jpeg' }));
}
async function photoTile(t, l, c, r) { // one stored tile as a picture
  const i = r * l.across + c;
  if (!l.off[i] || !l.len[i] || l.len[i] === l.blank) return null;
  if (l.comp === 7) return jpegTile(t, l, i);
  const alpha = l.bands > 3 && l.tag[338]?.[0], parts = [];
  for (let b = 0; b < (l.planar ? l.bands : 1); b++) for await (const s of readTiles(t, l, [c * l.tw, r * l.th, c * l.tw + 1, r * l.th + 1], b)) parts.push(s);
  const s = parts[0], n = s.data.length / s.bands, high = n / s.tw;
  if (alpha && l.bands === 4 && l.bits === 8 && !l.planar) return createImageBitmap(new ImageData(new Uint8ClampedArray(s.data.buffer, s.data.byteOffset, 4 * n), s.tw, high)); // already in the right order
  const img = new ImageData(s.tw, high), px = img.data, down = l.bits === 16 ? 8 : 0, of = b => l.planar ? parts[b].data : s.data, step = l.planar ? 1 : l.bands, R = of(0), g = of(l.bands > 2 ? 1 : 0), B = of(l.bands > 2 ? 2 : 0), A = alpha ? of(3) : null, o = l.planar || l.bands < 3 ? [0, 0, 0] : [0, 1, 2];
  for (let k = 0, i = 0, j = 0; k < n; k++, i += step, j += 4) {
    px[j] = R[i] >> down; px[j + 1] = g[i + o[1]] >> down; px[j + 2] = B[i + o[2]] >> down;
    px[j + 3] = A ? A[l.planar ? i : i + 3] >> down : px[j] | px[j + 1] | px[j + 2] ? 255 : 0; // without an alpha band, pure black is the empty edge
  }
  return createImageBitmap(img);
}

async function findBlank(t, l) { // outside the flown area most tiles are empty and all take the same few bytes; knowing that size saves unpacking thousands of them
  if (l.blank !== undefined || l.planar || l.comp === 7 || l.comp === 1) return;
  l.blank = null;
  const count = new Map(); for (const n of l.len) if (n && n < l.tw * l.th / 50) count.set(n, (count.get(n) || 0) + 1);
  const [n, times] = [...count].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  if (times < 20) return;
  const i = l.len.indexOf(n), c = i % l.across, r = Math.floor(i / l.across);
  for await (const s of readTiles(t, l, [c * l.tw, r * l.th, c * l.tw + 1, r * l.th + 1])) if (l.bands > 3 ? s.data.every((v, k) => k % l.bands !== 3 || !v) : s.data.every(v => !v)) l.blank = n;
}

async function buildPhoto(d, tell = () => {}) {
  const { t } = d, full = outline(d), unit = t.geographic ? 111320 : 1, own = d.cell, fine = [0.25, 0.5, 1, 2, 5, 10, 20].find(r => r >= own * 0.99) || own, same = sameCrs(d.crs, proj), back = (x, y) => same ? [x, y] : d.crs ? d.crs.fromLonLat(...proj.toLonLat(x, y)) : proj.toLonLat(x, y), fore = (x, y) => same ? [x, y] : proj.fromLonLat(...(d.crs ? d.crs.toLonLat(x, y) : [x, y]));
  const cache = new Map(), get = (l, c, r) => { const k = `${t.levels.indexOf(l)},${c},${r}`; let p = cache.get(k); if (p) cache.delete(k); else p = photoTile(t, l, c, r); cache.set(k, p); if (cache.size > 160) cache.delete(cache.keys().next().value); return p; }; // neighbours share tiles
  async function draw(x, y, wide, high, res, quality) { // x, y: north-west corner
    const W = Math.round(wide / res), H = Math.round(high / res), l = [...t.levels].reverse().find(l => l.res[0] * unit <= res * 1.01) || t.levels[0], size = [l.tw * l.res[0], l.th * l.res[1]];
    await findBlank(t, l);
    const corners = [[x, y], [x + wide, y], [x, y - high], [x + wide, y - high]].map(p => back(...p)), a = Math.min(...corners.map(p => p[0])), b = Math.max(...corners.map(p => p[0])), s = Math.min(...corners.map(p => p[1])), n = Math.max(...corners.map(p => p[1]));
    let can = null, g = null;
    for (let r = Math.max(0, Math.floor((t.y1 - n) / size[1])); r < Math.min(l.down, Math.ceil((t.y1 - s) / size[1])); r++) for (let c = Math.max(0, Math.floor((a - t.x0) / size[0])); c < Math.min(l.across, Math.ceil((b - t.x0) / size[0])); c++) {
      const img = await get(l, c, r);
      if (!img) continue;
      if (!can) { can = new OffscreenCanvas(W, H); g = can.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'medium'; }
      const X = t.x0 + c * size[0], Y = t.y1 - r * size[1], p = fore(X, Y), q = fore(X + img.width * l.res[0], Y), v = fore(X, Y - img.height * l.res[1]), px = ([e, f]) => [(e - x) / res, (y - f) / res], [o, u, w] = [px(p), px(q), px(v)];
      g.setTransform((u[0] - o[0]) / img.width, (u[1] - o[1]) / img.width, (w[0] - o[0]) / img.height, (w[1] - o[1]) / img.height, ...o); g.drawImage(img, 0, 0);
    }
    if (!can) return null;
    const small = new OffscreenCanvas(24, 24), m = small.getContext('2d', { willReadFrequently: true }); m.drawImage(can, 0, 0, 24, 24);
    if (!m.getImageData(0, 0, 24, 24).data.some((v, i) => i % 4 === 3 && v)) return null;
    let out = await can.convertToBlob({ type: 'image/webp', quality });
    if (out.type !== 'image/webp') out = await can.convertToBlob({ type: 'image/jpeg', quality: 0.7 }); // Safari cannot write WebP
    return out;
  }
  const levels = [], list = [...(fine <= 0.5 ? [1] : []), fine], total = list.reduce((s, r) => s + Math.ceil((full[2] - full[0]) / 1000 / r) * Math.ceil((full[3] - full[1]) / 1000 / r), 0);
  let done = 0;
  for (const res of list) {
    const size = 1000 * res, x0 = Math.floor(full[0] / size) * size, y1 = Math.ceil(full[3] / size) * size, tiles = [];
    const spots = []; for (let y = y1; y > full[1]; y -= size) for (let x = x0; x < full[2]; x += size) spots.push([x, y]);
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (next < spots.length) { const [x, y] = spots[next++], b = await draw(x, y, size, size, res, res === fine && fine < 1 ? 0.4 : 0.7); if (b) tiles.push([x, y, b]); if (!(++done % 8)) tell(`Reading ${d.name}: ${Math.min(99, Math.round(done / total * 100))}%`); } })); // eight at a time: unpacking and compressing run beside each other
    levels.push({ res, size, tiles });
  }
  const wide = full[2] - full[0], high = full[3] - full[1], all = await draw(full[0], full[3], wide, high, Math.max(wide, high) / 1600, 0.7);
  return { name: d.name, made: d.made, all: [full[0], full[3], wide, high, all], levels };
}

// ---------- field package: one file with everything the phone needs ----------

const MAGIC = 'UAVPACK1';
async function makePack({ title, titles, box, blocks, points, clear, options }) { // box: what to keep, in project coordinates
  const parts = [], add = b => { const at = parts.reduce((s, p) => s + (p.size ?? p.byteLength), 0); parts.push(b); return [at, b.size ?? b.byteLength]; }, head = { made: new Date().toISOString().slice(0, 10), title, titles, crs: crsKey(proj), clear, options, blocks, points };
  if (G) {
    const c0 = Math.max(0, Math.floor((box[0] - G.x0) / G.cell)), c1 = Math.min(G.w, Math.ceil((box[2] - G.x0) / G.cell)), r0 = Math.max(0, Math.floor((G.y1 - box[3]) / G.cell)), r1 = Math.min(G.h, Math.ceil((G.y1 - box[1]) / G.cell)), w = c1 - c0, h = r1 - r0;
    if (w > 0 && h > 0) {
      const z = new Uint16Array(w * h), s = new Uint8Array(w * h);
      for (let r = 0; r < h; r++) { const k = (r0 + r) * G.w + c0; z.set(G.z.subarray(k, k + w), r * w); s.set(G.src.subarray(k, k + w), r * w); }
      const { base, step, cell, dems } = G;
      head.terrain = { x0: G.x0 + c0 * cell, y1: G.y1 - r0 * cell, w, h, cell, base, step, dems, z: add(await squeeze(foldGrid(z, w, h))), src: add(await squeeze(s)) };
    }
  }
  if (GEO) { // only the part around the area, in millimetres
    const c = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(p => { const q = proj.toLonLat(...p); return GEO.crs ? GEO.crs.fromLonLat(...q) : q; }), i = c.map(p => (p[0] - GEO.x0) / GEO.dx), j = c.map(p => (GEO.y1 - p[1]) / GEO.dy);
    const c0 = Math.max(0, Math.floor(Math.min(...i)) - 4), c1 = Math.min(GEO.w, Math.ceil(Math.max(...i)) + 4), r0 = Math.max(0, Math.floor(Math.min(...j)) - 4), r1 = Math.min(GEO.h, Math.ceil(Math.max(...j)) + 4), w = c1 - c0, h = r1 - r0;
    if (w > 1 && h > 1) {
      const v = Float64Array.from({ length: w * h }, (_, k) => GEO.z[(r0 + Math.floor(k / w)) * GEO.w + c0 + k % w]), lo = Math.floor(Math.min(...v.filter(Number.isFinite)));
      head.geoid = { x0: GEO.x0 + c0 * GEO.dx, y1: GEO.y1 - r0 * GEO.dy, w, h, dx: GEO.dx, dy: GEO.dy, crs: crsKey(GEO.crs), name: GEO.name, lo, z: add(await squeeze(foldGrid(Uint16Array.from(v, x => Number.isFinite(x) ? Math.round((x - lo) * 1000) + 1 : 0), w, h))) };
    }
  }
  const hit = (x, y, s) => x < box[2] && x + s > box[0] && y > box[1] && y - s < box[3], put = p => ({ name: p.name, made: p.made, all: p.all[4] && [...p.all.slice(0, 4), add(p.all[4])], levels: p.levels.map(({ res, size, tiles }) => ({ res, size, tiles: tiles.filter(([x, y]) => hit(x, y, size)).map(([x, y, b]) => [x, y, add(b)]) })) });
  const near = photos.filter(p => !p.off && common([p.all[0], p.all[1] - p.all[3], p.all[0] + p.all[2], p.all[1]], box)); if (near.length) { head.photo = put(near[0]); head.photos = near.slice(1).map(put); } // .photo: for phones that still have the version with one photo
  const json = new TextEncoder().encode(JSON.stringify(head));
  return new Blob([MAGIC, new Uint32Array([json.length]), json, ...parts], { type: 'application/octet-stream' });
}
const isPack = async f => new TextDecoder().decode(await f.slice(0, 8).arrayBuffer()) === MAGIC;
function packKey(buf) { // tells one package from another: its length, and a sum over its head and every 997th byte behind that
  const u = new Uint8Array(buf), n = 12 + new Uint32Array(buf.slice(8, 12))[0]; let sum = 0x811c9dc5;
  for (let k = 8; k < u.length; k += k < n ? 1 : 997) sum = Math.imul(sum ^ u[k], 0x01000193);
  return `${u.length} ${sum >>> 0}`;
}
const landOf = buf => G && { of: packKey(buf), z: G.z, src: G.src }; // the terrain of the package that is open, unpacked, to be kept beside it: unpacking is the long part of opening one
async function openPack(buf, land) { // sets projection, terrain, geoid and photo, and returns the rest of the header. land: from landOf(); used only when it belongs to this very package
  const n = new Uint32Array(buf.slice(8, 12))[0], head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, n))), at = 12 + n, part = ([o, len]) => new Uint8Array(buf, at + o, len);
  proj = crsFrom(head.crs);
  G = null; GEO = null; photos = [];
  if (head.terrain) { const t = head.terrain, n = t.w * t.h, known = land?.z?.length === n && land.src?.length === n && land.of === packKey(buf); G = { ...t, z: known ? land.z : unfoldGrid(await inflate(part(t.z)), t.w, t.h), src: known ? land.src : await inflate(part(t.src)) }; }
  if (head.geoid) { const g = head.geoid; GEO = { ...g, crs: crsFrom(g.crs), z: Float32Array.from(unfoldGrid(await inflate(part(g.z)), g.w, g.h), v => v ? g.lo + (v - 1) / 1000 : NaN) }; }
  const pic = p => new Blob([part(p)]); photos = [head.photo, ...head.photos || []].filter(Boolean).map(h => ({ ...h, all: h.all && [...h.all.slice(0, 4), pic(h.all[4])], levels: h.levels.map(l => ({ ...l, tiles: l.tiles.map(([x, y, p]) => [x, y, pic(p)]) })) }));
  setAnchor();
  return head;
}
function setAnchor() { if (!G && wides[0]) { const [a, b, c, d] = wideBox(wides[0]); anchor = proj.toLonLat((a + c) / 2, (b + d) / 2); } if (G) anchor = proj.toLonLat(G.x0 + G.w * G.cell / 2, G.y1 - G.h * G.cell / 2); }
