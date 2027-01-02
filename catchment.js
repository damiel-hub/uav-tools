'use strict';
// Catchments: all the ground from which water runs to one place. They only say how much terrain to keep on the map and in the field package, never anything about flight heights.

let catchments = [];        // shown in the planner only: {at: the place that was clicked, near, rings, box, km2, open: it goes on where the terrain ends}
const RIM = 300;            // m of terrain kept around a catchment, so that its ridge has another side
const BEYOND = [3000, 1000, RIM]; // the same as long as the catchment goes on where the terrain ends, so that it can be followed: the first one that still fits
const PACE = 20;            // cells for finding it, m
const MANY = 1.5e6;         // the most cells at a time; a larger piece gets larger cells
const NEAR = [60, 250];     // m. The stream is looked for at least and at most this close to the click

function lowsIn([x0, y0, x1, y1], cell, w, h) { // the lowest ground in each cell, in STEP above BASE; 0 without data. The fine terrain counts, and the overview where there is none
  const z = new Uint16Array(w * h), add = G ? G.dems.map(d => Math.round(d.add / G.step)) : [], n = G ? Math.max(1, Math.round(cell / G.cell / 5)) : 1; // about 5 x 5 places in a cell are enough
  for (let r = 0, k = 0; r < h; r++) for (let c = 0; c < w; c++, k++) {
    let low = Infinity; const x = x0 + c * cell, y = y1 - r * cell;
    if (G) {
      const ca = Math.max(0, Math.round((x - G.x0) / G.cell)), cb = Math.min(G.w, Math.round((x + cell - G.x0) / G.cell)), ra = Math.max(0, Math.round((G.y1 - y) / G.cell)), rb = Math.min(G.h, Math.round((G.y1 - y + cell) / G.cell));
      for (let i = ra; i < rb; i += n) for (let j = ca, q = i * G.w + ca; j < cb; j += n, q += n) if (G.z[q]) low = Math.min(low, G.z[q] - add[G.src[q]]);
    }
    if (low === Infinity) { const v = wideAt(x + cell / 2, y - cell / 2); if (v !== null) low = (v - BASE) / STEP; }
    if (low < Infinity) z[k] = Math.max(1, Math.round(low));
  }
  return z;
}
function drain(z, w, h) { // where the water of each cell goes: to the neighbour from which a rising flood would reach it first. Hollows fill up and run over → {down, order: from low to high, out: outside the terrain}
  const N = w * h, down = new Int32Array(N).fill(-1), order = new Int32Array(N), seen = new Uint8Array(N), out = new Uint8Array(N), first = new Int32Array(65536).fill(-1), last = new Int32Array(65536).fill(-1), next = new Int32Array(N).fill(-1);
  const put = (k, v) => { if (first[v] < 0) first[v] = k; else next[last[v]] = k; last[v] = k; seen[k] = 1; };
  for (let k = 0; k < N; k++) { const c = k % w; if (c === 0 || c === w - 1 || k < w || k >= N - w) { put(k, z[k]); out[k] = z[k] ? 0 : 1; } }
  let n = 0;
  for (let v = 0; v < 65536; v++) for (let k = first[v]; k >= 0; k = next[k]) { // a cell that is reached at this height joins the end of the same line
    order[n++] = k; const c = k % w, r = (k - c) / w;
    for (let j = Math.max(0, r - 1); j <= Math.min(h - 1, r + 1); j++) for (let i = Math.max(0, c - 1); i <= Math.min(w - 1, c + 1); i++) { const q = j * w + i; if (seen[q]) continue; down[q] = k; if (!z[q]) out[q] = out[k]; put(q, Math.max(v, z[q])); }
  }
  return { down, order, out };
}
function catchmentOf(at, near = NEAR[0]) { // near: how far from the click the stream may be, m. null where there is no terrain
  const all = [G && boxOf(G), ...wides.map(wideBox)].filter(Boolean); if (!all.length) return null;
  const whole = join(all);
  for (let half = 6000; ; half *= 2) { // a larger piece when it goes on beyond the edge of this one
    const part = common(grow([...at, ...at], half), whole); if (!part) return null;
    const cell = Math.max(PACE, Math.ceil(Math.sqrt((part[2] - part[0]) * (part[3] - part[1]) / MANY))), x0 = Math.floor(part[0] / cell) * cell, y1 = Math.ceil(part[3] / cell) * cell, w = Math.ceil((part[2] - x0) / cell), h = Math.ceil((y1 - part[1]) / cell); if (w < 5 || h < 5) return null;
    const z = lowsIn([x0, y1 - h * cell, x0 + w * cell, y1], cell, w, h), { down, order, out } = drain(z, w, h), N = w * h, sum = new Float64Array(N).fill(1);
    for (let i = N - 1; i >= 0; i--) { const k = order[i]; if (down[k] >= 0) sum[down[k]] += sum[k]; }
    const C = Math.floor((at[0] - x0) / cell), R = Math.floor((y1 - at[1]) / cell), reach = Math.max(1, Math.round(near / cell)); let foot = -1; // the largest stream near the click
    for (let r = Math.max(0, R - reach); r <= Math.min(h - 1, R + reach); r++) for (let c = Math.max(0, C - reach); c <= Math.min(w - 1, C + reach); c++) { const k = r * w + c; if (z[k] && (foot < 0 || sum[k] > sum[foot])) foot = k; }
    if (foot < 0) return null;
    const mask = new Uint8Array(N); let n = 0, edge = false, ends = false; mask[foot] = 1;
    for (const k of order) { if (!mask[k] && down[k] >= 0 && mask[down[k]] && !out[k]) mask[k] = 1; if (!mask[k]) continue; n++; const c = k % w, r = (k - c) / w; if (c < 2 || r < 2 || c > w - 3 || r > h - 3) edge = true; else if (out[k - 1] || out[k + 1] || out[k - w] || out[k + w]) ends = true; }
    if (edge && !within(whole, part, cell)) continue;
    const steps = traceCells(mask, w, h).map(([r]) => r).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0], ring = [];
    for (let i = 1; i < steps.length; i++) { const [a, b] = [steps[i - 1], steps[i]], m = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]); for (let j = 0.5; j < m; j++) ring.push([x0 + (a[0] + (b[0] - a[0]) * j / m) * cell, y1 - (a[1] + (b[1] - a[1]) * j / m) * cell]); } // through the middle of each cell's side: a slanting line instead of a staircase
    ring.push(ring[0]); const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    return { at, near, rings: [ring], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], km2: n * cell * cell / 1e6, open: edge || ends };
  }
}
