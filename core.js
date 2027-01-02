'use strict';
// Calculations shared by the planner and the field app. No screen code, so it can be tested on its own in Node.
// Positions are metres in the project's map projection. Ground and flight heights are orthometric (sea level);
// ellipsoidal height = orthometric height + geoid height.

// foot, along: ground covered by one photo per metre of height, across and along the flight line, as DJI Pilot 2 counts it (foot checked against real flights, within 1 %).
// speed: usual mapping speed, most: fastest allowed (m/s). every: shortest time between two photos (s). air: minutes in the air one battery is counted for, landing with a reserve:
// flight logs of a Mavic 3E show battery changes after 18-23 minutes; the other two are scaled from their longest flight times. up, down: climb and descent (m/s).
// wpml: numbers for the aircraft and its camera in a mission file, and the version of the file format; none for the Phantom 4, which only reads KML.
// most, checked in December 2026: Mavic 3E 15 m/s in Normal mode, the one that flies routes (21 only in Sport mode); Matrice 4E 21, also for mapping; P4 RTK 13 for mapping (50 km/h in P-mode). every: 0.7, 0.5 and 2.5 s. From DJI's specifications, for the P4 RTK from two dealers.
// 74 flights of a Mavic 3E went up to 15.2 m/s with a photo every 0.70 s.
const DRONES = {
  m3e: { name: 'Mavic 3E', sensor: 17.3, px: 5280, focal: 12.1977, foot: 1.417415, along: 1.062653, speed: 14, most: 15, every: 0.7, air: 22, up: 5, down: 4, wpml: { drone: 77, camera: 66, version: '1.0.2' } },
  m4e: { name: 'Matrice 4E', sensor: 17.3, px: 5280, focal: 12.1977, foot: 1.417415, along: 1.062653, speed: 15, most: 21, every: 0.5, air: 24, up: 5, down: 4, wpml: { drone: 99, camera: 88, version: '1.0.6' } },
  p4: { name: 'Phantom 4 Pro / P4 RTK', sensor: 13.2, px: 5472, focal: 8.8, foot: 1.5, along: 1, speed: 5, most: 13, every: 2.5, air: 16, up: 5, down: 2.5, wpml: null },
};
const LEGAL = 121.9;      // 400 ft above the ground. Flying higher takes an approval; the planner relies on it and only mentions the height
const MARGIN = 2;         // the suggestion stays this far under the highest height that works
const LEAST = 60;         // side overlap (%) wanted even over the highest ground; DJI Terra's manual advises no less
const TREES = 20;         // added to coarse terrain when checking distances: a bare-earth model has no trees
const BED_BIAS = 0.2;     // the 2 m grid keeps the highest value, so the lowest ground reads 0.1-0.3 m too high

let G = null;             // terrain grid {x0, y1, w, h, cell, base, step, z, src, dems}; z = 0 means no data
let GEO = null;           // the user's geoid grid {x0, y1, w, h, dx, dy, crs, z, name}
let EGM = null;           // built-in EGM96 grid, used when there is no geoid file, and for the controller's ASL
let proj = null;          // the project's map projection

// ---------- map projections ----------

const RAD = Math.PI / 180;
function tm({ lon0, k0 = 0.9996, fe = 500000, fn = 0 }) { // transverse Mercator on GRS80, Krueger series; good to well under a millimetre
  const f = 1 / 298.257222101, n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n, A = k0 * 6378137 / (1 + n) * (1 + n2 / 4 + n4 / 64), k = 2 * Math.sqrt(n) / (1 + n);
  const al = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440, 61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
  const be = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440, 17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
  const de = [2 * n - 2 * n2 / 3 - 2 * n3 + 116 * n4 / 45, 7 * n2 / 3 - 8 * n3 / 5 - 227 * n4 / 45, 56 * n3 / 15 - 136 * n4 / 35, 4279 * n4 / 630];
  return {
    fromLonLat(lon, lat) {
      const s = Math.sin(lat * RAD), t = Math.sinh(Math.atanh(s) - k * Math.atanh(k * s)), l = (lon - lon0) * RAD, x = Math.atan2(t, Math.cos(l)), y = Math.atanh(Math.sin(l) / Math.hypot(1, t));
      let N = x, E = y;
      al.forEach((c, i) => { const j = 2 * i + 2; N += c * Math.sin(j * x) * Math.cosh(j * y); E += c * Math.cos(j * x) * Math.sinh(j * y); });
      return [fe + A * E, fn + A * N];
    },
    toLonLat(E, N) {
      const x = (N - fn) / A, y = (E - fe) / A;
      let u = x, v = y;
      be.forEach((c, i) => { const j = 2 * i + 2; u -= c * Math.sin(j * x) * Math.cosh(j * y); v -= c * Math.cos(j * x) * Math.sinh(j * y); });
      const q = Math.asin(Math.sin(u) / Math.cosh(v));
      return [lon0 + Math.atan2(Math.sinh(v), Math.cos(u)) / RAD, (q + de.reduce((a, c, i) => a + c * Math.sin((2 * i + 2) * q), 0)) / RAD];
    },
  };
}

const ZONES = [[32601, 60, 1, 'UTM'], [32701, 60, 1, 'UTM', true], [25828, 11, 28, 'UTM'], [26901, 23, 1, 'UTM'], [28348, 11, 48, 'MGA', true], [7846, 14, 46, 'MGA', true]]; // first EPSG code, how many, first zone, label, south
function crsOf(epsg, own) { // null when the system is not one this program can compute
  const make = (name, p) => ({ epsg, name, params: p, ...p, ...tm(p) });
  if (epsg === 3826) return make('TWD97', { lon0: 121, k0: 0.9999, fe: 250000 });
  if (epsg === 3825) return make('TWD97 (119)', { lon0: 119, k0: 0.9999, fe: 250000 });
  for (const [first, count, zone, label, south] of ZONES) if (epsg >= first && epsg < first + count) { const z = zone + epsg - first; return make(`${label} ${z}${south ? 'S' : 'N'}`, { lon0: z * 6 - 183, fn: south ? 1e7 : 0 }); }
  return own ? make('Map', own) : null;
}
const inTaiwan = (lon, lat) => lon > 119.8 && lon < 122.6 && lat > 21.5 && lat < 25.6;
const localCrs = (lon, lat) => crsOf(inTaiwan(lon, lat) ? 3826 : (lat < 0 ? 32701 : 32601) + Math.min(59, Math.max(0, Math.floor((lon + 180) / 6))));
const sameCrs = (a, b) => !!a && !!b && ['lon0', 'k0', 'fe', 'fn'].every(k => (a[k] ?? tm.def[k]) === (b[k] ?? tm.def[k]));
tm.def = { k0: 0.9996, fe: 500000, fn: 0 };
proj = crsOf(3826);

// ---------- packed grids ----------

async function squeeze(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
async function inflate(bytes, format = 'deflate') { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer()); }
function fromBase64(b64) { const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return bytes; }

const paeth = (left, up, diag) => { const a = Math.abs(up - diag), b = Math.abs(left - diag), c = Math.abs(left + up - 2 * diag); return a <= b && a <= c ? left : b <= c ? up : diag; }; // the neighbour that is nearest to left + up - diag
function foldGrid(z, w, h) { // keep only the difference from the neighbours (PNG's Paeth rule), which compresses far better
  const n = w * h, out = new Uint8Array(2 * n);
  for (let r = 0, k = 0; r < h; r++) for (let c = 0; c < w; c++, k++) {
    const d = z[k] - paeth(c ? z[k - 1] : 0, r ? z[k - w] : 0, c && r ? z[k - w - 1] : 0) << 16 >> 16, e = (d << 1 ^ d >> 31) & 0xffff; // << 16 >> 16: counted round the 65536 values that fit, or a step of more than 3276 m, as from a hole to a high mountain, would be lost
    out[k] = e & 255; out[n + k] = e >> 8;
  }
  return out;
}
function unfoldGrid(raw, w, h) { // the way back. A package has tens of millions of cells, so the neighbours are handed on from one to the next
  const n = w * h, z = new Uint16Array(n);
  for (let r = 0, k = 0; r < h; r++) for (let c = 0, left = 0, diag = 0; c < w; c++, k++) {
    const e = raw[k] | raw[n + k] << 8, up = r ? z[k - w] : 0, a = Math.abs(up - diag), b = Math.abs(left - diag), d = Math.abs(left + up - 2 * diag);
    z[k] = left = (e >>> 1 ^ -(e & 1)) + (a <= b && a <= d ? left : b <= d ? up : diag) & 0xffff; diag = up;
  }
  return z;
}

async function loadEgm(b64) { // 15-minute EGM96 from NGA, in centimetres + 20000
  const w = 1441, h = 721, v = unfoldGrid(await inflate(fromBase64(b64)), w, h), z = new Float32Array(w * h);
  for (let k = 0; k < z.length; k++) z[k] = (v[k] - 20000) / 100;
  EGM = { x0: -180.125, y1: 90.125, w, h, dx: 0.25, dy: 0.25, crs: null, z, name: 'EGM96' };
}

// ---------- heights ----------

function heightAt(x, y) { // ground height; null without data
  if (!G) return null;
  const c = Math.floor((x - G.x0) / G.cell), r = Math.floor((G.y1 - y) / G.cell), k = r * G.w + c;
  return c < 0 || r < 0 || c >= G.w || r >= G.h || !G.z[k] ? null : G.base + G.z[k] * G.step - G.dems[G.src[k]].add;
}
function groundWithin([x, y], radius) { // lowest and highest ground inside a circle, to show what a GPS error can do to the height
  let lo = Infinity, hi = -Infinity;
  const d = Math.max(G?.cell || 2, radius / 12);
  for (let i = -radius; i <= radius; i += d) for (let j = -radius; j <= radius; j += d) if (i * i + j * j <= radius * radius) { const z = heightAt(x + i, y + j); if (z !== null) { lo = Math.min(lo, z); hi = Math.max(hi, z); } }
  return hi < lo ? null : [lo, hi];
}
function gridAt(g, x, y) { // between the four nearest values; null at the edge or next to a hole
  const c = (x - g.x0) / g.dx - 0.5, r = (g.y1 - y) / g.dy - 0.5, i = Math.floor(c), j = Math.floor(r), u = c - i, v = r - j;
  if (i < 0 || j < 0 || i + 1 >= g.w || j + 1 >= g.h) return null;
  const k = j * g.w + i, n = (g.z[k] * (1 - u) + g.z[k + 1] * u) * (1 - v) + (g.z[k + g.w] * (1 - u) + g.z[k + g.w + 1] * u) * v;
  return Number.isFinite(n) ? n : null;
}
const inGrid = (g, x, y) => !g ? null : g.crs && sameCrs(g.crs, proj) ? gridAt(g, x, y) : (([lon, lat]) => g.crs ? gridAt(g, ...g.crs.fromLonLat(lon, lat)) : gridAt(g, lon, lat))(proj.toLonLat(x, y));
const geoidAt = (x, y) => inGrid(GEO, x, y) ?? inGrid(EGM, x, y);
const aslAt = (x, y, oh) => oh + (geoidAt(x, y) ?? 0) - (inGrid(EGM, x, y) ?? 0); // what DJI calls ASL uses EGM96

function pointCheck(points) { // points measured with GNSS show whether the terrain is in the height system it is said to be in
  const all = points.filter(p => p.eh !== undefined).flatMap(p => { const z = heightAt(...p.at), n = geoidAt(...p.at); return z === null || n === null ? [] : [{ d: z + n - p.eh, n }]; }).sort((a, b) => a.d - b.d), m = all[all.length >> 1];
  return all.length > 2 && Math.abs(m.n) > 12 && Math.abs(Math.abs(m.d) - Math.abs(m.n)) < 5 ? [`At ${all.length} measured points the terrain is ${Math.abs(m.d).toFixed(1)} m ${m.d > 0 ? 'higher' : 'lower'} than measured. That is the geoid height, so the DEM or the points are in the other height system`] : [];
}

// ---------- coordinates ----------

const DMS = /([NSEW])?\s*(\d{1,3})\s*[°º度d:]\s*(\d{1,2}(?:\.\d+)?)\s*['′’分m:]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”秒s]|'')?)?\s*([NSEW])?/g; // also 023d58m26.4s, as GNSS receivers export it
const SPACED = /([NSEW])?\s*(\d{1,3})\s+(\d{1,2})\s+(\d{1,2}(?:\.\d+)?)\s*([NSEW])?/g;
const degrees = (s, re = DMS) => [...s.matchAll(re)].map(m => (/[SW]/.test((m[1] || '') + (m[5] || '')) ? -1 : 1) * (+m[2] + m[3] / 60 + (m[4] || 0) / 3600));
const plain = text => String(text).replace(/[０-９．，－]/g, c => ({ '，': ',', '．': '.', '－': '-' })[c] || String.fromCharCode(c.charCodeAt(0) - 0xfee0));

let anchor = null; // [lon, lat] somewhere in the middle of the data, to tell latitude from longitude and to refuse nonsense
function asLonLat(a, b, sure) { // two numbers in either order → [lon, lat], or null
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const home = anchor || [121, 23.8], away = ([lon, lat]) => Math.hypot(lon - home[0], lat - home[1]), good = ([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 84;
  let list = [];
  if (Math.abs(a) <= 180 && Math.abs(b) <= 180) list = [[b, a], [a, b]];
  else for (const [e, n] of [[a, b], [b, a]]) { const p = proj.toLonLat(e, n); if (Math.abs(p[0] - proj.lon0) < 4 && Math.abs(n - (proj.fn || 0)) < 9.4e6) list.push(p); }
  list = list.filter(good).sort((p, q) => away(p) - away(q));
  return list.length && (sure || away(list[0]) < 8) ? list[0] : null;
}
function parseCoord(text) { // finds one position in a piece of text → [lon, lat]
  const s = plain(text), dms = degrees(s), nums = (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number), spaced = degrees(s, SPACED);
  for (const v of dms.length >= 2 ? [dms] : nums.length === 6 && spaced.length === 2 ? [spaced] : [nums, spaced])
    for (let i = 0; i + 1 < v.length; i++) { const p = asLonLat(v[i], v[i + 1], v.length === 2); if (p) return p; }
  return null;
}
const unfold = v => { const s = Math.abs(v), d = Math.floor(s), m = Math.floor((s - d) * 100 + 1e-7), sec = ((s - d) * 100 - m) * 100; return m < 60 && sec < 60 ? Math.sign(v) * (d + m / 60 + Math.max(0, sec) / 3600) : NaN; }; // some receivers write 23°58′26.40″ as 23.582640, which looks like plain degrees
const onTerrain = ([lon, lat]) => { if (!G || !Number.isFinite(lon + lat)) return false; const [x, y] = proj.fromLonLat(lon, lat); return x > G.x0 && y < G.y1 && x < G.x0 + G.w * G.cell && y > G.y1 - G.h * G.cell; };
function readFolded(list) { // positions that only fall on the loaded terrain when read as degrees, minutes and seconds in one number; otherwise null
  if (!G || !list.length || list.some(onTerrain)) return null;
  const other = list.map(p => p.map(unfold));
  return other.filter(onTerrain).length > list.length / 2 ? other : null;
}
function toDms(v, k = 4) {
  const s = +(Math.abs(v) * 3600).toFixed(k), d = Math.floor(s / 3600), m = Math.floor((s - d * 3600) / 60);
  return `${d}°${String(m).padStart(2, '0')}′${(s - d * 3600 - m * 60).toFixed(k).padStart(k ? k + 3 : 2, '0')}″`;
}
const dmsPair = (lon, lat, k) => `${toDms(lat, k)}${lat < 0 ? 'S' : 'N'} ${toDms(lon, k)}${lon < 0 ? 'W' : 'E'}`;

function bearing([x, y], [p, q]) { // seen from the first point
  const deg = (Math.atan2(p - x, q - y) / RAD + 360) % 360;
  return { dist: Math.hypot(p - x, q - y), deg, text: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8] };
}
const distText = d => d < 1000 ? `${d.toFixed(0)} m` : `${(d / 1000).toFixed(d < 10000 ? 1 : 0)} km`;

const contains = (block, [x, y]) => block.polys.some(rings => rings.reduce((a, r) => {
  for (let i = 1; i < r.length; i++) { const [p, q] = r[i - 1], [s, t] = r[i]; if (q > y !== t > y && x < p + (y - q) * (s - p) / (t - q)) a = !a; }
  return a;
}, false));
function toEdge(block, [x, y]) { // nearest point on the block's edge
  let best = null, min = Infinity;
  for (const r of block.polys.flat()) for (let i = 1; i < r.length; i++) {
    const [a, b] = r[i - 1], dx = r[i][0] - a, dy = r[i][1] - b, t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1))), p = [a + t * dx, b + t * dy], d = Math.hypot(p[0] - x, p[1] - y);
    if (d < min) { min = d; best = p; }
  }
  return bearing([x, y], best);
}
function whereIs(blocks, at) { // {inside, text}
  const inside = blocks.filter(b => contains(b, at)), n = (inside.length ? inside : blocks).map(b => ({ name: b.name, ...toEdge(b, at) })).sort((a, b) => a.dist - b.dist)[0];
  return { inside, text: !n ? '' : !inside.length ? `Outside every block. Nearest is ${n.name}, ${distText(n.dist)} to the ${n.text}`
    : inside.length > 1 ? `In the overlap of ${inside.map(b => b.name).join(' and ')}` : `Inside ${n.name}, ${distText(n.dist)} from its ${n.text} edge` };
}
const middle = b => [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2];

// ---------- reading files ----------
// A block is {name, ha, box, polys}, polys = [[outer ring, hole...], ...]. A point is {name, at, eh?}. A mission is one KMZ made for DJI Pilot 2.

const NAME = ['name'], POINT_NAME = ['name', '點名', '點號', 'point_name', 'point name', 'pointid', 'label', '#label', 'title', 'id_1', 'id'];
const pickName = (fields, keys) => { for (const k of keys) for (const f in fields) if (f.toLowerCase() === k && String(fields[f]).trim()) return String(fields[f]).trim(); return ''; };
const DEG = 'degrees'; // coordinate system of KML and most GeoJSON
const signedArea = ring => ring.reduce((a, [x, y], i) => { const [p, q] = ring[(i + 1) % ring.length]; return a + (x * q - p * y) / 2; }, 0);
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { numeric: true });
const groupOf = name => { const p = String(name).match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim(); return p.length === 1 ? '*' : p.toLowerCase(); }; // 'Pt 12' → pt. Names with a single letter (A1, B2) are the parts of one long river, so they stay together
const keyOf = p => p.group ? `=${p.group}` : groupOf(p.name); // a group that was given by hand counts before the letters of the name
function pointGroups(points) { // [{key, label, list, own: given by hand}], in the order of the names
  const all = new Map(); for (const p of [...points].sort(byName)) { const k = keyOf(p); (all.get(k) || all.set(k, []).get(k)).push(p); }
  return [...all].map(([key, list]) => { const letter = p => p.name.trim()[0], [a, b] = [list[0], list[list.length - 1]]; return { key, list, own: !!a.group, label: a.group || (key === '*' ? letter(a) === letter(b) ? letter(a) : `${letter(a)}–${letter(b)}` : a.name.match(/^[^\d]*/)[0].replace(/[\s_.-]+$/, '').trim() || 'No name') }; }).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

function projector(crs, all) { // crs: DEG, a projection, or null to guess from the numbers
  if (crs === null) crs = all.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90) ? DEG : proj;
  if (!anchor && all.length) { const p = crs === DEG ? all[0] : crs.toLonLat(...all[0]); anchor = p; if (!G && Math.abs(p[1]) < 84) proj = localCrs(...p); } // nothing loaded yet: the first file decides where we are
  return crs === DEG ? ([x, y]) => proj.fromLonLat(x, y) : sameCrs(crs, proj) ? ([x, y]) => [x, y] : ([x, y]) => proj.fromLonLat(...crs.toLonLat(x, y));
}
function checkPlace(x, y) {
  const p = proj.toLonLat(x, y), far = anchor && Math.hypot(p[0] - anchor[0], p[1] - anchor[1]) > 3;
  if (!Number.isFinite(x + y) || far) throw new Error(`Position ${x.toFixed(0)}, ${y.toFixed(0)} is far from the rest of the data. Its coordinate system may be wrong`);
}
const OWN = ['file', 'height', 'kept', 'told', 'side', 'front', 'dir', 'speed', 'takeoff', 'rth', 'rev', 'drone', 'heights', 'group']; // what goes with a block besides its outline: height set by hand, height from an earlier suggestion, what was suggested when the user last saw it if that was not the same (all ellipsoidal), overlaps (%), direction of the lines, speed, takeoff point, height of the way home (ellipsoidal), lines flown from the far end
const higher = (...v) => { const l = v.filter(x => x !== undefined); return l.length ? Math.max(...l) : undefined; }; // of the heights that were set
function optionsOf(o, b) { // the settings for one block. Each has its own drone and height mode; .airs and .safes hold the battery time and the safe distance of every drone. On the phone, a block can have a safe distance of its own
  const drone = b.drone || o.drone, safe = o.safes?.[drone];
  return { ...o, drone, heights: b.heights || o.heights, air: +o.airs?.[drone] || (drone === o.drone ? o.air : DRONES[drone].air), clear: b.clear ?? (safe === undefined || safe === '' ? o.clear : +safe) };
}
const carry = (b, old) => { for (const k of OWN) if (old[k] !== undefined) b[k] = old[k]; return b; };
function makeBlock(name, polys, crs) {
  const project = projector(crs, polys.flat(2)), box = [Infinity, Infinity, -Infinity, -Infinity];
  polys = polys.map(rings => rings.map(ring => { const r = ring.map(project), [a, b] = [r[0], r[r.length - 1]]; return a[0] === b[0] && a[1] === b[1] ? r : [...r, a]; }));
  for (const [x, y] of polys.flat(2)) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  checkPlace((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  const ha = polys.reduce((a, rings) => a + Math.abs(rings.reduce((s, r) => s + signedArea(r), 0)), 0) / 1e4;
  if (ha < 0.1) throw new Error(`The area is only ${(ha * 1e4).toFixed(0)} m². The shape may be broken`);
  return { name, ha, box, polys };
}

function readShp(buf) { // one {rings, points} per record, in the same order as the .dbf
  const v = new DataView(buf), out = [], xy = p => [v.getFloat64(p, true), v.getFloat64(p + 8, true)];
  if (buf.byteLength < 100 || v.getInt32(0) !== 9994) throw new Error('The .shp file is damaged');
  for (let p = 100; p + 12 <= buf.byteLength; p += 8 + v.getInt32(p + 4) * 2) {
    const q = p + 8, kind = v.getInt32(q, true) % 10, rings = [], points = [];
    if (kind === 1) points.push(xy(q + 4));
    if (kind === 8) for (let i = 0; i < v.getInt32(q + 36, true); i++) points.push(xy(q + 40 + i * 16));
    if (kind === 5) {
      const parts = v.getInt32(q + 36, true), total = v.getInt32(q + 40, true), at = q + 44 + parts * 4;
      for (let i = 0; i < parts; i++) { const ring = [], end = i + 1 < parts ? v.getInt32(q + 48 + i * 4, true) : total; for (let j = v.getInt32(q + 44 + i * 4, true); j < end; j++) ring.push(xy(at + j * 16)); rings.push(ring); }
    }
    out.push({ rings, points });
  }
  return out;
}
function readDbf(buf, cpg) { // one {field: text} per record
  const v = new DataView(buf), u = new Uint8Array(buf), head = v.getUint16(8, true), size = v.getUint16(10, true), cols = [];
  let dec;
  try { dec = new TextDecoder((cpg || 'utf-8').trim()); } catch { dec = new TextDecoder(); }
  for (let p = 32, at = 1; p < head && u[p] !== 13; at += u[p + 16], p += 32) cols.push([dec.decode(u.subarray(p, p + 11)).split('\0')[0], at, u[p + 16]]);
  return Array.from({ length: v.getUint32(4, true) }, (_, i) => Object.fromEntries(cols.map(([name, at, len]) => [name, dec.decode(u.subarray(head + i * size + at, head + i * size + at + len)).replace(/\0/g, '').trim()])));
}
function crsOfPrj(prj) { // null when there is no .prj
  if (!prj) return null;
  if (/^\s*GEOG/i.test(prj)) return DEG;
  const num = key => { const m = prj.match(new RegExp(`PARAMETER\\["${key}"\\s*,\\s*(-?[\\d.]+)`, 'i')); return m ? +m[1] : undefined; };
  if (!/transverse[_ ]mercator/i.test(prj) || /TWD[_ ]?(19)?67/i.test(prj)) throw new Error('This coordinate system is not supported. Save the layer as EPSG:4326 in QGIS first');
  const p = { lon0: num('central_meridian'), k0: num('scale_factor'), fe: num('false_easting'), fn: num('false_northing') };
  return { ...p, ...tm(p) };
}

const MARK = 'uav-tool'; // marks our own KML, so block names come back without the file name in front
function readKml(text) { // [{fields, polys, points, own}]
  const doc = new DOMParser().parseFromString(text, 'text/xml'), all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];
  if (all(doc, 'parsererror').length) throw new Error('The KML is damaged. Export it again');
  const coords = el => all(el, 'coordinates')[0].textContent.trim().split(/\s+/).map(c => c.split(',').slice(0, 2).map(Number)), ring = (el, sign) => { const r = coords(el); return Math.sign(signedArea(r)) === sign ? r : r.reverse(); };
  const own = all(doc, 'Document')[0]?.getAttribute('id') === MARK;
  return all(doc, 'Placemark').map(pm => ({
    own,
    fields: Object.fromEntries([...[...all(pm, 'SimpleData'), ...all(pm, 'Data')].map(d => [d.getAttribute('name'), d.textContent.trim()]), ['name', [...pm.children].find(c => c.localName === 'name')?.textContent.trim() || '']]),
    polys: all(pm, 'Polygon').map(p => [...all(p, 'outerBoundaryIs').map(b => ring(b, -1)), ...all(p, 'innerBoundaryIs').map(b => ring(b, 1))]),
    points: all(pm, 'Point').map(p => coords(p)[0]),
  }));
}

function readMission(name, template, lines) { // a KMZ from FlyPath or DJI Pilot 2
  const xml = t => new DOMParser().parseFromString(t || '<x/>', 'text/xml'), T = xml(template), L = xml(lines), all = (d, tag) => [...d.getElementsByTagNameNS('*', tag)];
  const get = (d, tag) => { const e = all(d, tag)[0]; return e ? e.textContent.trim() : null; }, num = (d, tag) => { const v = get(d, tag); return v === null || v === '' ? null : +v; };
  const marks = all(L, 'Placemark').filter(p => all(p, 'Point').length), path = marks.map(p => { const [lon, lat] = all(p, 'coordinates')[0].textContent.trim().split(',').map(Number); return { lonlat: [lon, lat], h: +(all(p, 'executeHeight')[0]?.textContent || NaN) }; });
  if (path.length < 2 || path.some(p => !Number.isFinite(p.h))) throw new Error('This KMZ has no flight lines');
  const project = projector(DEG, path.map(p => p.lonlat)), ring = all(T, 'Polygon')[0] && all(all(T, 'Polygon')[0], 'coordinates')[0].textContent.trim().split(/\s+/).map(c => c.split(',').slice(0, 2).map(Number));
  return {
    name, mode: get(L, 'executeHeightMode'), kind: get(T, 'templateType'), path: path.map(p => ({ at: project(p.lonlat), h: p.h })), ring: ring?.map(project) || null,
    drone: { 77: 'Mavic 3E', 99: 'Matrice 4E' }[num(T, 'droneEnumValue') ?? num(L, 'droneEnumValue')] || null, edit: get(T, 'heightMode'), height: num(T, 'height'), above: num(T, 'globalShootHeight'),
    follow: get(T, 'surfaceFollowModeEnable') === '1', safe: num(L, 'takeOffSecurityHeight'), rth: num(T, 'globalRTHHeight') ?? num(L, 'globalRTHHeight'), side: num(T, 'orthoCameraOverlapW'), front: num(T, 'orthoCameraOverlapH'), speed: num(L, 'autoFlightSpeed'), seconds: num(L, 'duration'),
  };
}

function readGeojson(text) {
  const j = JSON.parse(text), code = j.crs?.properties?.name?.match(/(CRS84|\d{4,5})$/)?.[1], crs = !code || code === 'CRS84' || code === '4326' ? code ? DEG : null : crsOf(+code), xy = c => c.slice(0, 2);
  if (code && !crs) throw new Error('This coordinate system is not supported. Save the layer as EPSG:4326 in QGIS first');
  return { crs, items: (j.features || [j]).map(f => {
    const g = f.geometry || f, many = /^Multi/.test(g.type);
    return { fields: f.properties || {}, polys: /Polygon$/.test(g.type) ? (many ? g.coordinates : [g.coordinates]).map(p => p.map(r => r.map(xy))) : [], points: /Point$/.test(g.type) ? (many ? g.coordinates : [g.coordinates]).map(xy) : [] };
  }) };
}

const LAT = /^(lat\.?|latitude|緯度|纬度|b|wgs84_緯度)$/i, LON = /^(lon\.?|lng|long|longitude|經度|经度|l|wgs84_經度)$/i, ELLIPSOIDAL = [/^h ?- ?a$/i, /ellips/i, /^(橢高|橢球高|椭球高|大地高|eh)$/i, /^H$/]; // a receiver's own columns
function readTable(text) { // one point per line: a name, then a pair of coordinates. Latitude and longitude win over the receiver's own projected values
  const cut = line => (/[,\t;]/.test(line) ? line.split(/[,\t;]/) : line.trim().split(/\s+/)).map(c => c.trim().replace(/^"|"$/g, '')), rows = text.replace(/^\ufeff/, '').split(/\r?\n/).map(cut);
  const value = c => c === undefined || c === '' ? NaN : degrees(c)[0] ?? Number(c), head = rows.find(r => r.some(c => LAT.test(c)) && r.some(c => LON.test(c))) || rows[0], find = re => head.findIndex(c => re.test(c));
  const lat = find(LAT), lon = find(LON), eh = ELLIPSOIDAL.map(re => head.findLastIndex(c => re.test(c))).find(i => i >= 0) ?? -1, title = POINT_NAME.map(n => head.findIndex(c => c.toLowerCase() === n)).filter(i => i >= 0 && rows.some(r => r !== head && r[i]));
  return rows.flatMap((c, i) => {
    let k = -1, p = lat >= 0 && lon >= 0 && c !== head ? [value(c[lon]), value(c[lat])] : null;
    if (p && !(Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) p = null;
    if (p) k = Math.min(lat, lon); else if (lat < 0) for (k = 0; k + 1 < c.length; k++) if (p = asLonLat(value(c[k]), value(c[k + 1]))) break;
    if (!p) return [];
    const h = eh >= 0 ? value(c[eh]) : NaN;
    return [{ name: (title.length ? c[title[0]] : '') || c.slice(0, k).filter(Boolean).pop() || `Line ${i + 1}`, lonlat: p, ...(Number.isFinite(h) ? { eh: h, from: head[eh] } : {}) }];
  });
}

async function unzip(buf) { // [{name, data}]
  const v = new DataView(buf), out = [];
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('The zip file is damaged');
  for (let n = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true); n--;) {
    const len = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = new TextDecoder(v.getUint16(p + 8, true) & 0x800 ? 'utf-8' : 'big5').decode(new Uint8Array(buf, p + 46, len));
    const raw = new Uint8Array(buf, at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), v.getUint32(p + 20, true));
    if (!name.endsWith('/')) out.push({ name: name.split('/').pop(), data: (v.getUint16(p + 10, true) ? await inflate(raw, 'deflate-raw') : raw.slice()).buffer });
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

async function readFiles(files) { // files: [{name, data}] → {blocks, points, missions, errors, notes}; each result remembers its file
  const blocks = [], points = [], missions = [], errors = [], notes = [], guessed = [], split = n => [n.replace(/\.[^.]*$/, ''), (n.match(/\.[^.]*$/)?.[0] || '').toLowerCase()];
  const text = b => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { try { return new TextDecoder('gb18030').decode(b); } catch { return new TextDecoder().decode(b); } } }; // some receivers write Chinese encodings
  const part = (stem, ext) => files.find(f => { const [s, e] = split(f.name); return e === ext && s.toLowerCase() === stem.toLowerCase(); })?.data;
  for (const f of [...files].sort(byName)) {
    const [stem, ext] = split(f.name), before = [blocks.length, points.length, missions.length];
    try {
      let items, crs = DEG;
      if (ext === '.shp') {
        const prj = part(stem, '.prj'), cpg = part(stem, '.cpg'), dbf = part(stem, '.dbf'), rows = dbf ? readDbf(dbf, cpg && text(cpg)) : [];
        crs = crsOfPrj(prj && text(prj)); if (!prj) guessed.push(f.name);
        items = readShp(f.data).map((r, i) => ({ fields: rows[i] || {}, polys: r.rings.length ? [r.rings] : [], points: r.points }));
      } else if (ext === '.kml') items = readKml(text(f.data));
      else if (ext === '.kmz') {
        const z = await unzip(f.data), one = n => { const x = z.find(x => x.name === n); return x && text(x.data); };
        if (one('waylines.wpml')) { missions.push({ ...readMission(stem, one('template.kml'), one('waylines.wpml')), file: f.name }); continue; }
        items = readKml(text(z.find(x => /\.kml$/i.test(x.name)).data));
      } else if (ext === '.geojson' || ext === '.json') ({ crs, items } = readGeojson(text(f.data)));
      else if (ext === '.csv' || ext === '.txt') {
        const rows = readTable(text(f.data));
        if (!rows.length) throw new Error('No coordinates found. Each line needs a name and a pair of coordinates');
        const other = readFolded(rows.map(r => r.lonlat)), list = other || rows.map(r => r.lonlat), project = projector(DEG, list);
        if (other) notes.push(`${f.name}: latitude and longitude are written as degrees, minutes and seconds in one number. ${rows[0].lonlat[1]} was read as ${toDms(list[0][1], 2)}`);
        points.push(...rows.map(({ lonlat, ...r }, i) => ({ ...r, at: project(list[i]), file: f.name })));
        continue;
      } else if (ext === '.zip') {
        const r = await readFiles(await unzip(f.data));
        blocks.push(...r.blocks); points.push(...r.points); missions.push(...r.missions); errors.push(...r.errors); notes.push(...r.notes);
        continue;
      } else if (ext === '.gpkg' || ext === '.xlsx') throw new Error(`Cannot read ${ext}. Save it as ${ext === '.gpkg' ? 'KML or shapefile' : 'CSV'} first`);
      else continue; // .prj, .dbf, .shx and other companions
      const areas = items.filter(i => i.polys.length), spots = items.filter(i => i.points.length);
      if (!areas.length && !spots.length) throw new Error('No areas or points in this file');
      const names = areas.map(it => pickName(it.fields, NAME)), twice = n => names.filter(x => x === n).length > 1 || blocks.some(b => b.name === n);
      areas.forEach((it, i) => blocks.push(makeBlock(areas.length === 1 && !it.own ? stem : names[i] && !twice(names[i]) ? names[i] : `${stem}/${i + 1}`, it.polys, crs))); // a file with one block gives it the file's name
      const project = spots.length && projector(crs, spots.flatMap(i => i.points));
      spots.forEach((it, i) => it.points.forEach((p, k) => {
        const at = project(p), name = pickName(it.fields, POINT_NAME) || `${stem} ${i + 1}`;
        checkPlace(...at);
        points.push({ name: it.points.length > 1 ? `${name}-${k + 1}` : name, at });
      }));
    } catch (e) { errors.push(`${f.name}: ${e.message}`); }
    if (ext !== '.zip') for (const x of [...blocks.slice(before[0]), ...points.slice(before[1])]) x.file = f.name;
  }
  points.sort(byName);
  if (guessed.length) notes.push(`${guessed.slice(0, 3).join(', ')}${guessed.length > 3 ? ` and ${guessed.length - 3} more` : ''}: no .prj file, so the coordinates were taken as ${proj.name} or degrees. Choose the .prj together with the .shp to be sure`);
  return { blocks, points, missions, errors, notes };
}

// ---------- editing blocks ----------

function crosses(ring) { // does the outline cross itself
  const side = ([a, b], [c, d], [x, y]) => Math.sign((c - a) * (y - b) - (d - b) * (x - a));
  for (let i = 1; i < ring.length; i++) for (let j = i + 2; j < ring.length - (i === 1 ? 1 : 0); j++) {
    const [p, q, r, s] = [ring[i - 1], ring[i], ring[j - 1], ring[j]];
    if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return true;
  }
  return false;
}
function splitRing(ring, a, b) { // cut along a-b; if that piece does not cross the ring exactly twice, try the whole line
  const dx = b[0] - a[0], dy = b[1] - a[1], side = ([x, y]) => dx * (y - a[1]) - dy * (x - a[0]), cuts = [];
  for (let i = 1; i < ring.length; i++) {
    const [p, q] = [ring[i - 1], ring[i]], [s, t] = [side(p), side(q)];
    if (s > 0 === t > 0) continue;
    const at = [0, 1].map(k => p[k] + s / (s - t) * (q[k] - p[k])), along = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / (dx * dx + dy * dy);
    cuts.push({ i, at, within: along >= 0 && along <= 1 });
  }
  const within = cuts.filter(c => c.within), [c, d] = within.length === 2 ? within : cuts;
  if (within.length !== 2 && cuts.length !== 2) throw new Error('This line does not cut the block into two pieces. Click outside the block, then outside it on the other side');
  return [[c.at, ...ring.slice(c.i, d.i), d.at, c.at], [d.at, ...ring.slice(d.i, -1), ...ring.slice(0, c.i), c.at, d.at]];
}
function hull(points) { // convex hull, closed
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const s = []; for (const q of list) { while (s.length > 1 && turn(s[s.length - 2], s[s.length - 1], q) <= 0) s.pop(); s.push(q); } return s.slice(0, -1); };
  const r = [...half(p), ...half(p.reverse())];
  return [...r, r[0]];
}

// ---------- flight heights ----------

const crossings = (rings, y) => { const xs = []; for (const ring of rings) for (let i = 1; i < ring.length; i++) { const [xa, ya] = ring[i - 1], [xb, yb] = ring[i]; if (ya <= y !== yb <= y) xs.push(xa + (y - ya) * (xb - xa) / (yb - ya)); } return xs.sort((a, b) => a - b); }; // where a line from west to east goes in and out of an area
function coverage(polys, X, Y, w, h) { // how many 1 m squares of each cell lie inside
  const C = G.cell, hit = new Uint8Array(w * h);
  for (let r = 0; r < h * C; r++) {
    const first = Math.floor(r / C) * w, parts = [];
    for (const rings of polys) { const xs = crossings(rings, Y - r - 0.5); for (let i = 0; i + 1 < xs.length; i += 2) parts.push([Math.ceil(xs[i] - X - 0.5), Math.ceil(xs[i + 1] - X - 0.5)]); }
    if (polys.length > 1) parts.sort((a, b) => a[0] - b[0]);
    let c = 0; // squares up to here are counted: where areas overlap, they count once
    for (const [from, to] of parts) for (c = Math.max(c, from); c < Math.min(to, w * C);) { const cell = Math.floor(c / C), next = Math.min(to, w * C, (cell + 1) * C); hit[first + cell] += next - c; c = next; }
  }
  return hit;
}
function cellsAround([xa, ya, xb, yb], edge) { // the part of the terrain grid around a box
  const C = G.cell, c0 = Math.floor((xa - edge - G.x0) / C), c1 = Math.ceil((xb + edge - G.x0) / C), r0 = Math.floor((G.y1 - yb - edge) / C), r1 = Math.ceil((G.y1 - ya + edge) / C);
  if (c0 < 0 || r0 < 0 || c1 > G.w || r1 > G.h) throw new Error('Outside the loaded terrain. Add a DEM that covers it');
  return { c0, r0, w: c1 - c0, h: r1 - r0, X: G.x0 + c0 * C, Y: G.y1 - r0 * C };
}

function keepClear(ground, hit, w, h, clear, enough = -Infinity) { // for each cell of the block the lowest height that keeps `clear` metres from all ground around it: the highest of ground + √(clear² − distance²). enough: heights up to here need not be exact
  // Cells are taken in squares of 4 x 4. Of each square around, its highest ground tells whether it can matter at all: nearly all of them cannot and are passed over, and the most promising one is looked at first. The result is the same, to the last bit, as from looking at every cell
  const C = G.cell, K = Math.floor(clear / C), W = w + 3 >> 2, H = h + 3 >> 2, need = new Float32Array(w * h).fill(-Infinity), top = new Float64Array(W * H).fill(-Infinity), most = ((2 * K + 3 >> 2) + 3) ** 2, rows = new Int32Array(most), cols = new Int32Array(most), reach = new Float64Array(most);
  const up = new Float64Array(2 * (K + 8) ** 2 + 1); for (let d = 0; d < up.length; d++) { const rest = clear * clear - d * C * C; up[d] = rest < 0 ? -Infinity : Math.sqrt(rest); } // how far above ground `d` away (in cells, squared) the drone has to stay
  for (let r = 0, k = 0; r < h; r++) for (let c = 0, t = (r >> 2) * W; c < w; c++, k++) { const t4 = t + (c >> 2), v = ground[k]; if (v > top[t4]) top[t4] = v; }
  for (let R = 0; R < h; R += 4) for (let Q = 0; Q < w; Q += 4) {
    const re = Math.min(h, R + 4), ce = Math.min(w, Q + 4); let low = Infinity, n = 0;
    for (let r = R; r < re; r++) for (let c = Q, k = r * w + c; c < ce; c++, k++) if (hit[k] && ground[k] < low) low = ground[k];
    if (low === Infinity) continue;
    low = Math.max(low + clear, enough); // right above the ground: that much is needed at least
    for (let a = Math.max(0, R - K >> 2), A = Math.min(H - 1, R + 3 + K >> 2); a <= A; a++) for (let b = Math.max(0, Q - K >> 2), B = Math.min(W - 1, Q + 3 + K >> 2), y = Math.max(0, (a << 2) - R - 3, R - (a << 2) - 3); b <= B; b++) {
      const x = b << 2 > Q ? (b << 2) - Q - 3 : b << 2 < Q ? Q - (b << 2) - 3 : 0, v = top[a * W + b] + up[y * y + x * x]; // no cell of that square asks for more, from any cell of this one
      if (!(v > low)) continue;
      let i = n++; while (i && reach[i - 1] < v) { reach[i] = reach[i - 1]; rows[i] = rows[i - 1]; cols[i] = cols[i - 1]; i--; } reach[i] = v; rows[i] = a; cols[i] = b;
    }
    let sr = R, sc = Q; // the ground that decided for the cell before: most likely it does so again
    for (let r = R; r < re; r++) for (let c = Q, k = r * w + c; c < ce; c++, k++) {
      if (!hit[k]) continue;
      let best = ground[k] + clear; const v = ground[sr * w + sc] + up[(sr - r) * (sr - r) + (sc - c) * (sc - c)]; if (v > best) best = v;
      for (let i = 0; i < n && reach[i] > best; i++) {
        const a = rows[i] << 2, b = cols[i] << 2, y = r < a ? a - r : r > a + 3 ? r - a - 3 : 0, x = c < b ? b - c : c > b + 3 ? c - b - 3 : 0;
        if (!(top[rows[i] * W + cols[i]] + up[y * y + x * x] > best)) continue;
        for (let q = a, A = Math.min(h, a + 4), B = Math.min(w, b + 4); q < A; q++) for (let p = b, d = (q - r) * (q - r), s = q * w + b; p < B; p++, s++) { const v = ground[s] + up[d + (p - c) * (p - c)]; if (v > best) { best = v; sr = q; sc = p; } }
      }
      need[k] = best;
    }
  }
  return need;
}
function terrainOf(block, clear) { // lowest, middle, average and highest ground, and for each cell the lowest height that keeps `clear` metres from all ground around it, below and beside
  if (!G) throw new Error('Add a DEM first');
  const C = G.cell, { c0, r0, w, h, X, Y } = cellsAround(block.box, Math.ceil(clear) + C), hit = coverage(block.polys, X, Y, w, h), add = G.dems.map(d => Math.round(d.add / G.step));
  const ground = new Float32Array(w * h), hist = new Uint32Array(65536), share = G.dems.map(() => 0);
  let total = 0, missing = 0, cells = 0, sum = 0, top = -Infinity, holes = 0;
  for (let r = 0, k = 0; r < h; r++) for (let c = 0, g = (r0 + r) * G.w + c0; c < w; c++, k++, g++) {
    const q = G.z[g], n = hit[k];
    if (q) ground[k] = G.base + q * G.step; else { ground[k] = -Infinity; holes++; }
    if (!n) continue;
    cells++; total += n;
    if (!q) { missing += n; continue; }
    hist[q - add[G.src[g]]] += n; sum += (q - add[G.src[g]]) * n; share[G.src[g]] += n; top = Math.max(top, ground[k]);
  }
  if (total === missing) throw new Error('No terrain here. Add a DEM that covers it');
  const at = part => { let q = 0; for (let sum = hist[0]; sum <= (total - missing) * part; sum += hist[++q]); return G.base + q * G.step; };
  const need = keepClear(ground, hit, w, h, clear);
  let worst = 0;
  for (let k = 0; k < need.length; k++) if (need[k] > need[worst]) worst = k;
  return { blind: holes ? blindShare(ground, hit, w, h, clear / C) / total : 0,
    clear, X, Y, w, h, hit, ground, need, cells, top, bed: at(0.001) - BED_BIAS, med: at(0.5), avg: G.base + sum / (total - missing) * G.step, high: at(0.98), most: need[worst], missing: missing / total, // 0.1 % instead of the very lowest: skips noise
    at: [X + (worst % w + 0.5) * C, Y - (Math.floor(worst / w) + 0.5) * C], share: share.map((s, i) => [G.dems[i].name, s / total]).filter(s => s[1]),
  };
}
function tooCloseAt(block, clear, height) { // only where a block comes too close to the ground at this height, which is all that the 3D view shows of most blocks: {close, near: ha, X, Y, w, h}, the same as plan() finds. null: nowhere. Far less work than terrainOf, because most blocks fly high above everything around them
  const C = G.cell, { c0, r0, w, h, X, Y } = cellsAround(block.box, Math.ceil(clear) + C), walls = (height - clear - 0.01 - G.base) / G.step, W = w + 1, count = new Int32Array(W * (h + 1)); // count: cells north-west of each place whose ground reaches up to less than `clear` below this height
  for (let r = 0, k = W + 1; r < h; r++, k++) for (let c = 0, g = (r0 + r) * G.w + c0, n = 0; c < w; c++, k++, g++) { if (G.z[g] > walls) n++; count[k] = count[k - W] + n; }
  if (!count[count.length - 1]) return null;
  const hit = coverage(block.polys, X, Y, w, h), at = new Uint8Array(w * h), K = Math.ceil(clear / C); let cells = 0, bad = 0, any = false;
  for (let r = 0, k = 0; r < h; r++) for (let c = 0, a = Math.max(0, r - K) * W, b = Math.min(h, r + K + 1) * W; c < w; c++, k++) if (hit[k]) { const p = Math.max(0, c - K), q = Math.min(w, c + K + 1); cells++; if (count[b + q] - count[b + p] - count[a + q] + count[a + p]) { at[k] = 1; any = true; } } // such ground is near: only these cells need a close look
  if (!any) return null;
  const ground = new Float32Array(w * h), close = new Uint8Array(w * h);
  for (let r = 0, k = 0; r < h; r++) for (let c = 0, g = (r0 + r) * G.w + c0; c < w; c++, k++, g++) ground[k] = G.z[g] ? G.base + G.z[g] * G.step : -Infinity;
  const need = keepClear(ground, at, w, h, clear, height - 0.01); for (let k = 0; k < need.length; k++) if (need[k] > height) { close[k] = 1; bad++; }
  return bad ? { close, near: bad / cells * block.ha, X, Y, w, h } : null;
}

function blindShare(ground, hit, w, h, reach) { // how much of the block has ground without data nearby: a canyon wall there would go unseen. Holes under 10 m across do not count
  const far = new Float32Array(w * h), none = (c, r) => c < 0 || r < 0 || c >= w || r >= h || ground[r * w + c] === -Infinity;
  for (let r = 0, k = 0; r < h; r++) for (let c = 0; c < w; c++, k++) far[k] = none(c, r) && none(c - 2, r) && none(c + 2, r) && none(c, r - 2) && none(c, r + 2) && none(c - 2, r - 2) && none(c + 2, r - 2) && none(c - 2, r + 2) && none(c + 2, r + 2) ? 2 : 1e9; // 2: such a cell lies two cells inside the hole
  const step = (k, c, r, i, j, d) => { if (c + i >= 0 && c + i < w && r + j >= 0 && r + j < h) { const q = far[k + j * w + i] + d; if (q < far[k]) far[k] = q; } }, D = Math.SQRT2;
  for (let r = 0, k = 0; r < h; r++) for (let c = 0; c < w; c++, k++) { step(k, c, r, -1, 0, 1); step(k, c, r, 0, -1, 1); step(k, c, r, -1, -1, D); step(k, c, r, 1, -1, D); }
  let n = 0;
  for (let r = h - 1, k = w * h - 1; r >= 0; r--) for (let c = w - 1; c >= 0; c--, k--) { step(k, c, r, 1, 0, 1); step(k, c, r, 0, 1, 1); step(k, c, r, 1, 1, D); step(k, c, r, -1, 1, D); if (hit[k] && far[k] - 2 < reach) n += hit[k]; }
  return n;
}

const areaText = ha => ha >= 0.05 ? `${ha.toFixed(1)} ha` : `${(ha * 1e4).toFixed(0)} m²`;
const percent = x => x > 0 && x < 1 ? 'under 1%' : `${x.toFixed(0)}%`;
const overlapAt = (side, above, height) => height > 0 ? 100 - (100 - side) * above / height : -Infinity; // side overlap (%) over ground `height` m below the drone, when the lines were laid out for `above` m

function plan(block, o) { // o: {drone, side, gsd, clear}. clear: distance to keep from all ground, in every direction. A height set for the block (.height, ellipsoidal) or suggested earlier (.kept) is checked; without one, a height is suggested
  if (block.t?.clear !== o.clear || block.t.of !== G) block.t = Object.assign(terrainOf(block, o.clear), { of: G });
  const t = block.t, d = DRONES[o.drone], ha = block.ha, side = block.side ?? o.side, cm = d.sensor / d.px / d.focal * 100, gsdAgl = o.gsd / cm, n = geoidAt(...middle(block)) ?? 0, E = v => (v + n).toFixed(1); // E: written as ellipsoidal height, like everything the user reads
  const lo = Math.ceil(t.most - 1e-6), hi = Math.floor(t.bed + Math.min(gsdAgl, o.lid ?? gsdAgl) + 1e-6), ok = lo <= hi, best = ok ? Math.max(lo, hi - MARGIN) : hi - MARGIN; // o.lid: a limit above the ground, only to work out what the first versions suggested
  const own = Number.isFinite(block.height), kept = own ? NaN : block.kept - n, news = !own && Math.abs((block.told ?? block.kept) - n - best) >= 0.95, h = own ? +(block.height - n).toFixed(2) : Number.isFinite(kept) && (news || block.told !== undefined || kept >= lo && kept <= hi) ? +kept.toFixed(2) : best, held = news && Math.abs(h - best) >= 0.95, checking = own || Math.abs(h - best) >= 0.95; // held: new terrain or a new version suggests something else, but a height only changes when the user wants it
  if (h <= t.med) throw new Error(`A flight height of ${E(h)} m is below most of the ground (middle ${E(t.med)} m)`);
  const close = new Uint8Array(t.need.length); for (let k = 0; k < close.length; k++) if (t.need[k] > h) close[k] = 1;
  let { med, high } = t;
  if (close.includes(1)) { const left = t.ground.filter((_, k) => t.hit[k] && !close[k]).sort(); if (left.length) { med = left[left.length >> 1]; high = left[Math.floor(left.length * 0.98)]; } else high = med; } // the part that is too close has to be cut off, so it does not count
  // Target surface: the middle of the ground, or higher when the lines would be too far apart over the highest ground. The height above it is a whole number, because that is what gets typed
  const room = Math.max(1, (100 - LEAST) / (100 - side)), above = Math.max(1, Math.min(Math.round(h) - Math.round(med), Math.floor(room * Math.max(0, h - high) + 1e-9))), target = h - above, limit = h - (100 - side) * above / (100 - LEAST); // ground above `limit` gets less than LEAST overlap
  let bad = 0, flown = 0, low = 0;
  for (let k = 0; k < close.length; k++) { bad += close[k]; if (t.hit[k] && !close[k]) { flown++; if (t.ground[k] > limit) low++; } }
  const near = bad / t.cells * ha, where = `The worst spot is ${proj.name} ${t.at[0].toFixed(0)}, ${t.at[1].toFixed(0)}`, notes = [];
  if (checking) {
    if (bad) notes.push(`${areaText(near)} is less than ${o.clear} m from the ground. ${where}`);
    if (h - t.bed > gsdAgl) notes.push(`Photos of the lowest ground are coarser than ${o.gsd} cm`);
  } else if (!ok) {
    notes.push(`Cut off the ${areaText(near)} (${percent(near / ha * 100)}) that is less than ${o.clear} m from the ground. ${where}`);
    if (near > 0.2 * ha) notes.push('That is a large part. Shorter blocks along the river, each with its own height, will work better');
    notes.push(`Or allow coarser photos: ${E(lo)} m works without cutting, with ${((lo - t.bed) * cm).toFixed(1)} cm over the lowest ground`);
  }
  const unseen = [...(t.missing > 0.001 ? [`${percent(t.missing * 100)} of the block has no terrain. The ground there could be higher`] : []), ...(t.blind > 0.002 ? [`The terrain ends within ${o.clear} m of ${t.blind > 0.995 ? 'the whole block' : `${percent(t.blind * 100)} of the block`}, so a wall beyond its edge would go unseen. Add a DEM that covers more; a coarse one of the whole country is enough`] : [])];
  return {
    block, name: block.name, ha, t, lo, hi, ok, best, checking, held, h, near, notes, unseen, close, target, above, cm, gsd: above * cm, detail: (h - t.avg) * cm, gsdLow: (h - t.bed) * cm, n, agl: [h - t.top, h - t.bed], // gsd: photo detail (cm) on the target surface, as the controller shows it; detail: average over the block, which is what Metashape's report calls ground resolution; agl: above the highest and the lowest ground
    drone: o.drone, side, overHigh: overlapAt(side, above, h - high), low: low / Math.max(1, flown) * 100,
  };
}

function highestBetween(rings, at) { // the highest ground under any straight line from inside the rings to `at`: the way in and the way home
  const ring = hull([...rings.flat(), at]), xs = ring.map(p => p[0]), ys = ring.map(p => p[1]), C = G.cell, { c0, r0, w, h, X, Y } = cellsAround([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], C);
  let z = 0, k = -1, holes = 0, all = 0;
  for (let r = 0; r < h; r++) { // a cell counts when one of its 1 m squares lies inside, as in coverage()
    const parts = [], g = (r0 + r) * G.w + c0;
    for (let q = 0; q < C; q++) { const [from, to] = crossings([ring], Y - (r * C + q) - 0.5), a = Math.ceil(from - X - 0.5), b = Math.ceil(to - X - 0.5); if (b > a) parts.push([Math.floor(a / C), Math.floor((b - 1) / C)]); }
    parts.sort((a, b) => a[0] - b[0]);
    let c = 0; for (const [from, to] of parts) for (c = Math.max(c, from); c <= to; c++) { const q = G.z[g + c]; all++; if (!q) holes++; else if (q > z) { z = q; k = r * w + c; } }
  }
  if (k < 0) throw new Error('No terrain between here and the block');
  return { z: G.base + z * G.step, at: [X + (k % w + 0.5) * C, Y - (Math.floor(k / w) + 0.5) * C], missing: holes / all };
}
function controller(h, target, ground, way, clear, rth) { // what to type on the controller. way: highest ground on the way home; clear: how far above it; rth: height of the way home when it was set by hand. All heights on the same reference, ellipsoidal or orthometric
  const alt = Math.round(h - ground), need = Math.max(Math.ceil(way + clear - ground), Math.ceil(clear)); // need: the least that keeps the distance on the way, and above the takeoff point itself when nothing on the way is higher
  return { alt, offset: alt - Math.round(h - target), need, climb: rth === undefined ? Math.max(alt, need) : Math.round(rth - ground) }; // climb: Safe Takeoff Altitude and RTH Altitude
}

// ---------- checking a mission file ----------

function nearest(x, y, z, reach) { // distance to the closest ground, up to `reach` m; 0 when it touches
  const C = G.cell, c = Math.floor((x - G.x0) / C), r = Math.floor((G.y1 - y) / C), K = Math.ceil(reach / C);
  let best = reach;
  for (let i = -K; i <= K; i++) for (let j = -K; j <= K; j++) {
    const cc = c + j, rr = r + i, flat = Math.hypot(i, j) * C;
    if (flat >= best || cc < 0 || rr < 0 || cc >= G.w || rr >= G.h) continue;
    const q = G.z[rr * G.w + cc], up = z - G.base - q * G.step;
    if (q) best = Math.min(best, up > 0 ? Math.hypot(flat, up) : flat);
  }
  return best;
}
function checkMission(m, o) { // o: {clear, plan: the block's planned row or null, takeoff: {at, z} or null}. Heights come back orthometric
  const notes = [], P = o.takeoff?.z ?? null, r = o.plan, raw = m.mode === 'relativeToStartPoint' && m.height !== null && m.height === m.above; // FlyPath writes the height above the target surface in both places
  let how, zs;
  if (m.mode === 'WGS84') { zs = m.path.map(p => p.h - (geoidAt(...p.at) ?? 0)); how = m.follow ? 'Follows the terrain, with fixed heights in the file' : 'Fixed height (ASL)'; }
  else if (raw && r) { zs = m.path.map(() => r.h); how = 'Straight from FlyPath: checked at the planned height'; }
  else if (P !== null) { zs = m.path.map(p => p.h + P); how = `Heights above the takeoff point at ${(P + (geoidAt(...o.takeoff.at) ?? 0)).toFixed(0)} m`; }
  else throw new Error(`This file gives heights above the takeoff point. ${r ? `Set the takeoff point of ${r.name} first` : 'Add its block and set the takeoff point first'}`);
  const path = m.path.map((p, i) => [...p.at, zs[i]]), bad = [], drone = DRONES[r?.drone] || DRONES.m3e;
  let close = Infinity, spot = null, low = Infinity, high = -Infinity, holes = 0, count = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
    let from = null;
    for (let k = i > 1 ? 1 : 0; k <= n; k++) {
      const [x, y, z] = a.map((v, q) => v + (b[q] - v) * k / n), g = heightAt(x, y), d = nearest(x, y, z, Math.max(60, o.clear + 10));
      count++;
      if (g === null) holes++; else { low = Math.min(low, z - g); high = Math.max(high, z - g); }
      if (d < close) { close = d; spot = [x, y]; }
      if (d < o.clear) { from ||= [x, y, z]; if (k === n) bad.push([from, [x, y, z]]); } else if (from) { bad.push([from, [x, y, z]]); from = null; }
    }
  }
  if (holes > count * 0.5) throw new Error('Most of this route is outside the loaded terrain');
  if (bad.length) notes.push(`Comes within ${close.toFixed(0)} m of the ground at ${proj.name} ${spot[0].toFixed(0)}, ${spot[1].toFixed(0)}. ${o.clear} m is wanted`);
  if (holes) notes.push(`${percent(holes / count * 100)} of the route has no terrain below it`);
  const above = m.above ?? r?.above ?? null, z0 = zs[0], flat = zs.every(z => Math.abs(z - z0) < 0.5);
  if (r && flat && Math.abs(z0 - r.h) > 1.5) notes.push(`Flies at ${(z0 + r.n).toFixed(1)} m, but the plan for ${r.name} is ${(r.h + r.n).toFixed(1)} m`);
  if (r && above !== null && Math.abs(above - r.above) > 1) notes.push(raw ? `FlyPath's Altitude is ${above} m, but the plan for ${r.name} is ${r.above} m` : `Height above the target surface is ${above} m, but the plan for ${r.name} is ${r.above} m, so the lines are spaced ${above > r.above ? 'too far apart' : 'closer than needed'}`);
  const need = r?.home?.need; if (need !== undefined && !raw) for (const [name, v] of [['Safe Takeoff Altitude', m.safe], ['RTH Altitude', m.rth]]) if (v !== null && v < need) notes.push(`${name} is ${v} m, but the way needs ${need} m from the planned takeoff point`);
  const gap = lineGap(m.path.map(p => p.at)), area = m.ring && flat && gap ? thin(m.ring, z0, gap / drone.foot) : null; // spacing between the lines against the photo width over each piece of ground
  return { m, notes, how, path, bad, close, spot, low, high, gap, thin: area, z: z0, flat, raw, above, ok: !notes.length };
}
function lineGap(at) { // usual distance between neighbouring parallel lines
  const legs = at.slice(1).map((q, i) => ({ p: at[i], q, n: Math.hypot(q[0] - at[i][0], q[1] - at[i][1]) })), main = legs.reduce((a, b) => b.n > a.n ? b : a, legs[0]), [ux, uy] = [(main.q[0] - main.p[0]) / main.n, (main.q[1] - main.p[1]) / main.n];
  const across = legs.filter(l => l.n > 5 && Math.abs(((l.q[0] - l.p[0]) * uy - (l.q[1] - l.p[1]) * ux) / l.n) < 0.05).map(l => l.p[0] * uy - l.p[1] * ux).sort((a, b) => a - b), gaps = across.slice(1).map((v, i) => v - across[i]).filter(v => v > 1).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
}
function thin(ring, z, width) { // share (%) of the area where neighbouring lines overlap less than LEAST
  const closed = [...ring, ring[0]], xs = ring.map(p => p[0]), ys = ring.map(p => p[1]), { c0, r0, w, h, X, Y } = cellsAround([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], G.cell), hit = coverage([[closed]], X, Y, w, h);
  let all = 0, low = 0;
  hit.forEach((n, i) => { const q = n && G.z[(r0 + Math.floor(i / w)) * G.w + c0 + i % w]; if (!q) return; all++; if (z - G.base - q * G.step < width * 100 / (100 - LEAST)) low++; });
  return all ? low / all * 100 : null;
}

// ---------- output ----------

function csvText(lines) { // starts with a BOM so Excel reads it as UTF-8
  const cell = v => /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v;
  return '\ufeff' + lines.map(line => line.map(v => cell(v ?? '')).join(',')).join('\r\n') + '\r\n';
}
const pointsCsv = points => csvText([['Name', `${proj.name}_E`, `${proj.name}_N`, 'WGS84_lat', 'WGS84_lon', 'Geoid_m', 'Ellipsoidal_height_m'], ...points.map(({ name, at, eh }) => { const [lon, lat] = proj.toLonLat(...at); return [name, at[0].toFixed(3), at[1].toFixed(3), lat.toFixed(9), lon.toFixed(9), geoidAt(...at)?.toFixed(3), eh?.toFixed(3)]; })]);

function toPointLayer(points, blocks) { // the GCPs with their heights, for QGIS
  return JSON.stringify({ type: 'FeatureCollection', features: points.map(p => {
    const n = geoidAt(...p.at), z = heightAt(...p.at), eh = p.eh ?? (z === null || n === null ? null : z + n), to = v => v === null || v === undefined ? null : +v.toFixed(3);
    return { type: 'Feature', properties: { name: p.name, E: to(p.at[0]), N: to(p.at[1]), ellipsoidal_m: to(eh), orthometric_m: eh === null || n === null ? null : to(eh - n), geoid_m: to(n), height_from: eh === null ? '' : p.eh === undefined ? 'DEM' : 'measured', block: blocks.filter(b => contains(b, p.at)).map(b => b.name).join(', '), group: p.group || '' }, geometry: { type: 'Point', coordinates: lonLat(p.at) } };
  }) });
}

const FIELDS = [ // one column per value, for the table and for the layer that goes back to QGIS
  ['group', r => r.block.group || ''],
  ['flypath_altitude_m', r => r.above], ['flight_ellipsoidal_m', r => (r.h + r.n).toFixed(1)], ['flight_orthometric_m', r => r.h.toFixed(1)], ['target_ellipsoidal_m', r => (r.target + r.n).toFixed(1)], ['height_is', r => r.checking ? 'typed' : 'suggested'], ['photo_detail_cm', r => r.detail.toFixed(2)], ['gsd_on_controller_cm', r => r.gsd.toFixed(2)], ['side_overlap_pct', r => r.side], ['front_overlap_pct', r => r.front], ['on_5_photos_pct', r => r.share === undefined ? '' : (r.share * 100).toFixed(0)], ['photos', r => r.route.photos], ['line_direction_deg', r => r.route?.dir ?? ''], ['speed_m_s', r => r.speed],
  ['above_highest_ground_m', r => r.agl[0].toFixed(0)], ['above_lowest_ground_m', r => r.agl[1].toFixed(0)], ['lowest_ok_ellipsoidal_m', r => r.ok ? (r.lo + r.n).toFixed(1) : ''], ['highest_ok_ellipsoidal_m', r => r.ok ? (r.hi + r.n).toFixed(1) : ''],
  ['area_ha', r => r.ha.toFixed(1)], ['too_close_ha', r => r.near.toFixed(2)], ['minutes_in_the_air', r => r.trip.minutes.toFixed(1)], ['batteries', r => r.trip.share.toFixed(2)],
  ['takeoff_e', r => r.block.takeoff?.[0].toFixed(1) ?? ''], ['takeoff_n', r => r.block.takeoff?.[1].toFixed(1) ?? ''], ...[['takeoff_ellipsoidal_m', h => (h.z + h.n).toFixed(1)], ['route_altitude_m', h => h.alt], ['target_to_takeoff_m', h => h.offset], ['safe_takeoff_and_rth_m', h => h.climb]].map(([k, f]) => [k, r => r.home && !r.home.error ? f(r.home) : '']),
  ['notes', r => [...r.unseen, ...r.notes].join('. ')],
];
const toCsv = (rows, o) => csvText([['block', 'drone', ...FIELDS.map(f => f[0])], ...rows.map(r => [r.name, DRONES[r.drone].name, ...FIELDS.map(f => f[1](r))])]);
const lonLat = (p, k = 9) => proj.toLonLat(...p).map(v => +v.toFixed(k));
function toLayer(rows) { // the blocks with their numbers, for QGIS
  const wind = (r, sign) => Math.sign(signedArea(r)) === sign ? r : [...r].reverse();
  return JSON.stringify({ type: 'FeatureCollection', features: rows.map(r => ({ type: 'Feature', properties: { name: r.name, ...Object.fromEntries(FIELDS.map(([k, f]) => [k, Number.isFinite(+f(r)) && f(r) !== '' ? +f(r) : f(r)])) },
    geometry: { type: 'MultiPolygon', coordinates: r.block.polys.map(rings => rings.map((ring, i) => wind(ring, i ? -1 : 1).map(p => lonLat(p)))) } })) });
}

function traceCells(mask, w, h) { // outline of the marked cells: [[outer, hole...], ...] in cell units
  const next = new Map(), on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x], id = (x, y) => y * (w + 1) + x, edge = (x, y, dx, dy) => { const k = id(x, y); next.has(k) ? next.get(k).push([dx, dy]) : next.set(k, [[dx, dy]]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) { // walking along an edge, the cell is always on the right
    if (!on(x, y - 1)) edge(x, y, 1, 0);
    if (!on(x + 1, y)) edge(x + 1, y, 0, 1);
    if (!on(x, y + 1)) edge(x + 1, y + 1, -1, 0);
    if (!on(x - 1, y)) edge(x, y + 1, 0, -1);
  }
  const outer = [], holes = [];
  while (next.size) {
    const start = next.keys().next().value, ring = [];
    let x = start % (w + 1), y = Math.floor(start / (w + 1)), dir = null;
    do {
      const k = id(x, y), list = next.get(k), i = dir && list.length > 1 ? list.findIndex(([dx, dy]) => dx === -dir[1] && dy === dir[0]) : 0, step = list.splice(Math.max(0, i), 1)[0]; // where two cells touch at a corner, turn right, or they would stick together
      if (!list.length) next.delete(k);
      if (!dir || step[0] !== dir[0] || step[1] !== dir[1]) ring.push([x, y]);
      dir = step; x += dir[0]; y += dir[1];
    } while (id(x, y) !== start);
    ring.push(ring[0]);
    (signedArea(ring) > 0 ? outer : holes).push(ring);
  }
  const polys = outer.map(r => [r]), inside = ([px, py], r) => r.reduce((a, [x, y], i) => { const [p, q] = r[(i + 1) % r.length]; return y > py !== q > py && px < x + (py - y) * (p - x) / (q - y) ? !a : a; }, false);
  for (const hole of holes) polys.filter(([r]) => inside([hole[0][0] + 0.01, hole[0][1] + 0.01], r)).sort((a, b) => Math.abs(signedArea(a[0])) - Math.abs(signedArea(b[0])))[0]?.push(hole); // a little inside the hole, not right on its edge
  return polys;
}
const toNearLayer = rows => JSON.stringify({ type: 'FeatureCollection', features: rows.filter(r => r.near).flatMap(r => traceCells(r.close, r.t.w, r.t.h).map(rings => ({ type: 'Feature', properties: { name: r.name, height_m: r.h },
  geometry: { type: 'Polygon', coordinates: rings.map(ring => ring.map(([x, y]) => lonLat([r.t.X + x * G.cell, r.t.Y - y * G.cell], 7)).reverse()) } }))) }); // places too close to the ground

function toKml(title, blocks, points = [], own = false) { // a layout that P4 RTK and Pilot 2 controllers accept. Z is the flight height
  const text = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]), at = (p, z) => [...proj.toLonLat(...p).map(v => v.toFixed(9)), +z.toFixed(1)].join(',');
  const ring = (r, z, sign) => `<LinearRing><coordinates>${(Math.sign(signedArea(r)) === sign ? r : [...r].reverse()).map(p => at(p, z)).join(' ')}</coordinates></LinearRing>`;
  const area = ([outer, ...holes], z) => `<Polygon><tessellate>1</tessellate><altitudeMode>absolute</altitudeMode><outerBoundaryIs>${ring(outer, z, 1)}</outerBoundaryIs>${holes.map(r => `<innerBoundaryIs>${ring(r, z, -1)}</innerBoundaryIs>`).join('')}</Polygon>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document${own ? ` id="${MARK}"` : ''}>
<name>${text(title)}</name>
<Style id="area"><LineStyle><color>ff00ffff</color><width>2</width></LineStyle><PolyStyle><color>4000ffff</color></PolyStyle></Style>
${blocks.map(b => `<Placemark><name>${text(b.name)}</name><styleUrl>#area</styleUrl>${b.polys.length > 1 ? `<MultiGeometry>${b.polys.map(p => area(p, b.h)).join('')}</MultiGeometry>` : area(b.polys[0], b.h)}</Placemark>
`).join('')}${points.map(p => `<Placemark><name>${text(p.name)}</name><Point><coordinates>${at(p.at, 0)}</coordinates></Point></Placemark>
`).join('')}</Document>
</kml>
`;
}
