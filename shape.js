'use strict';
// Shapes: joining blocks, making an area larger, how many photos see each place, and the same ground with fewer flights. No screen code.

// ---------- joining ----------

const NEXT_TO = 50;      // a gap up to this wide (m) between two blocks is filled when they are merged
function together(areas, same = 0.001) { // areas: [[outer ring, hole...], ...] → the edge of all of them together, as closed rings with the area on their left. same: points closer together than this (m) are one point
  const edges = areas.flatMap((rings, area) => rings.flatMap((r, ring) => r.slice(1).map((q, i) => ({ p: r[i], q, area, ring })))).filter(e => span(e.p, e.q) > 1e-9), cuts = edges.map(() => [0, 1]);
  const box = edges.map(({ p, q }) => [Math.min(p[0], q[0]) - same, Math.min(p[1], q[1]) - same, Math.max(p[0], q[0]) + same, Math.max(p[1], q[1]) + same]);
  const touch = (k, at) => { const { p, q } = edges[k], dx = q[0] - p[0], dy = q[1] - p[1], t = ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy); if (t > 0 && t < 1 && Math.hypot(p[0] + t * dx - at[0], p[1] + t * dy - at[1]) < same) cuts[k].push(t); };
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) { // where do they meet
    if (box[i][0] > box[j][2] || box[j][0] > box[i][2] || box[i][1] > box[j][3] || box[j][1] > box[i][3]) continue;
    const { p, q } = edges[i], { p: r, q: s } = edges[j], ax = q[0] - p[0], ay = q[1] - p[1], bx = s[0] - r[0], by = s[1] - r[1], cross = ax * by - ay * bx;
    touch(i, r); touch(i, s); touch(j, p); touch(j, q);
    if (Math.abs(cross) < 1e-9 * Math.hypot(ax, ay) * Math.hypot(bx, by)) continue;
    const t = ((r[0] - p[0]) * by - (r[1] - p[1]) * bx) / cross, u = ((r[0] - p[0]) * ay - (r[1] - p[1]) * ax) / cross;
    if (t > 0 && t < 1 && u > 0 && u < 1) { cuts[i].push(t); cuts[j].push(u); }
  }
  const spots = [], grid = new Map(), next = new Map(), seen = new Set();
  const number = p => { // of a point; points that are the same share one
    const [i, j] = p.map(Math.floor);
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const k of grid.get(`${i + a},${j + b}`) || []) if (span(spots[k], p) < same) return k;
    const key = `${i},${j}`; (grid.get(key) || grid.set(key, []).get(key)).push(spots.length);
    return spots.push(p) - 1;
  };
  for (const e of edges) number(e.p); // the corners first, so that they stay where they are
  const parts = edges.map(({ p, q }, k) => cuts[k].sort((a, b) => a - b).map(t => number([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])));
  const moved = areas.map(rings => ({ polys: [rings.map(() => [])] })); // the areas again, now with those shared points: what is inside is asked of them, so that no sliver is left between two edges
  edges.forEach(({ area, ring }, k) => { moved[area].polys[0][ring].push(...parts[k].map(n => spots[n])); });
  for (const list of parts) for (let i = 1; i < list.length; i++) { // a piece belongs to the edge when an area lies on one side of it only
    const [a, b] = [list[i - 1], list[i]], key = a < b ? `${a},${b}` : `${b},${a}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    const [A, B] = [spots[a], spots[b]], n = 1e-5 / span(A, B), side = s => { const at = [(A[0] + B[0]) / 2 - s * (B[1] - A[1]) * n, (A[1] + B[1]) / 2 + s * (B[0] - A[0]) * n]; return moved.some(m => contains(m, at)); }, left = side(1);
    if (left !== side(-1)) { const [from, to] = left ? [a, b] : [b, a]; (next.get(from) || next.set(from, []).get(from)).push(to); }
  }
  const out = [];
  while (next.size) {
    const start = next.keys().next().value, ring = [start];
    let at = start, from = null;
    do {
      const list = next.get(at);
      if (!list) { if (same < 0.1) return together(areas, same * 10); throw new Error('these outlines could not be put together'); } // two edges lie almost on top of each other: once more, a little less exact
      let i = 0;
      if (list.length > 1 && from !== null) { // several parts meet in this point: the first way clockwise keeps them apart
        const way = k => Math.atan2(spots[k][1] - spots[at][1], spots[k][0] - spots[at][0]), back = way(from), turn = list.map(k => (back - way(k) + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI);
        i = turn.indexOf(Math.min(...turn));
      }
      [from, at] = [at, list.splice(i, 1)[0]];
      if (!list.length) next.delete(from);
      ring.push(at);
    } while (at !== start);
    out.push(thinRing(ring.map(k => spots[k]), 0.01));
  }
  return out.filter(r => r.length > 3 && Math.abs(signedArea(r)) > 1);
}

function toLine(p, [a, b]) { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]); }
function fewer(list, off) { // leaves out points that lie within `off` metres of the line through the others
  if (list.length < 3) return list;
  let far = 0, k = 0; for (let i = 1; i < list.length - 1; i++) { const d = toLine(list[i], [list[0], list[list.length - 1]]); if (d > far) { far = d; k = i; } }
  return far <= off ? [list[0], list[list.length - 1]] : [...fewer(list.slice(0, k + 1), off).slice(0, -1), ...fewer(list.slice(k), off)];
}
function thinRing(ring, off) { // the same for a closed ring. It starts at its westernmost point, which is always a corner
  const open = ring.slice(0, -1), west = open.reduce((a, p, i) => p[0] < open[a][0] ? i : a, 0), r = [...open.slice(west), ...open.slice(0, west)], far = r.reduce((a, p, i) => span(p, r[0]) > span(r[a], r[0]) ? i : a, 0);
  return [...fewer(r.slice(0, far + 1), off).slice(0, -1), ...fewer([...r.slice(far), r[0]], off)];
}

function between(a, b) { // how far two blocks are apart, and pieces that fill the space between the edges that face each other
  const sides = b => b.polys.flatMap(([ring]) => ring.slice(1).map((q, i) => [ring[i], q])), pairs = sides(a).flatMap(e => sides(b).map(f => {
    const [p, q, r, s] = [toLine(e[0], f), toLine(e[1], f), toLine(f[0], e), toLine(f[1], e)];
    return { e, f, gap: Math.min(p, q, r, s), open: Math.min(Math.max(p, q), Math.max(r, s)) };
  }));
  const gap = Math.min(...pairs.map(p => p.gap)), reach = Math.min(NEXT_TO, ...pairs.filter(p => p.gap < gap + 1).map(p => p.open)) + 1; // the two closest edges are joined over their whole length
  const near = ([p, q], f) => { // the part of p-q that lies within reach of f. Along p-q the distance first falls and then rises
    const at = t => [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])], far = t => toLine(at(t), f);
    let [lo, hi] = [0, 1]; for (let i = 0; i < 60; i++) { const [x, y] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3]; if (far(x) <= far(y)) hi = y; else lo = x; }
    const end = e => { let [x, y] = [lo, e]; if (far(e) <= reach) return at(e); for (let i = 0; i < 40; i++) { const m = (x + y) / 2; if (far(m) <= reach) x = m; else y = m; } return at(x); };
    return [end(0), end(1)];
  };
  return { gap, pieces: pairs.filter(p => p.gap < reach).map(({ e, f }) => hull([...near(e, f), ...near(f, e)])).filter(r => Math.abs(signedArea(r)) > 0.01) };
}
function joined(a, b) { // two blocks as one → polys
  const outer = list => list.filter(r => signedArea(r) > 0);
  let list = together([...a.polys, ...b.polys]);
  if (outer(list).length > 1) {
    const { gap, pieces } = between(a, b);
    if (gap > NEXT_TO) throw new Error(`they are ${distText(gap)} apart. Blocks can be merged when they overlap, touch, or lie less than ${NEXT_TO} m apart`);
    list = together([...a.polys, ...b.polys, ...pieces.map(r => [r])]);
  }
  if (outer(list).length !== 1) throw new Error('they touch in too few places. Pull their corners over each other first');
  const old = r => { const [[x, y], [p, q]] = r, n = 0.01 / span(r[0], r[1]), at = [(x + p) / 2 + (q - y) * n, (y + q) / 2 - (p - x) * n]; return [...a.polys, ...b.polys].some(([ring]) => contains({ polys: [[ring]] }, at)); }; // was this hole there before? One that only comes from merging is filled
  return [[...outer(list), ...list.filter(r => signedArea(r) < 0 && old(r))]];
}
function grown(ring, d) { // the ring with d metres more on every side. Its corners stay corners
  const r = signedArea(ring) > 0 ? ring : [...ring].reverse(), n = r.length - 1, pieces = [], add = (p, v, k = 1) => [p[0] + v[0] * k, p[1] + v[1] * k];
  const out = i => { const [p, q] = [r[(i + n) % n], r[(i + n) % n + 1]], l = span(p, q); return [(q[1] - p[1]) / l * d, (p[0] - q[0]) / l * d]; };
  for (let i = 0; i < n; i++) {
    const [p, q, o, last] = [r[i], r[i + 1], out(i), out(i - 1)], sum = [o[0] + last[0], o[1] + last[1]], open = 1 + (o[0] * last[0] + o[1] * last[1]) / d / d;
    pieces.push([p, add(p, o), add(q, o), q, p]);
    if (last[0] * o[1] - last[1] * o[0] > 0) pieces.push([p, add(p, last), add(p, sum, open > 0.5 ? 1 / open : 2 * d / Math.max(1e-9, Math.hypot(...sum))), add(p, o), p]); // a corner that points outwards. A sharp one is cut off at twice the distance
  }
  return together([[r], ...pieces.map(c => [c])]).reduce((a, b) => signedArea(b) > signedArea(a) ? b : a);
}

// ---------- how many photos see each place ----------

const ENOUGH = 5;        // photos on one place. Pix4D's quality report shows places with 5 or more in green, as good
const boxAround = polys => polys.flat(2).reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);
const placesOf = list => ({ n: list.length, x: Float64Array.from(list, p => p[0]), y: Float64Array.from(list, p => p[1]), z: Float64Array.from(list, p => p[2]) });
function spotsIn(block, most = 2500) { // places spread evenly over a block, with their ground height
  const [a, b, c, d] = block.box, step = Math.max(2, Math.sqrt(block.ha * 1e4 / most)), out = [];
  for (let y = b + step / 2; y < d; y += step) for (let x = a + step / 2; x < c; x += step) if (contains(block, [x, y])) { const z = heightAt(x, y); if (z !== null) out.push([x, y, z]); }
  return out;
}
function rimOf(block, every) { // places on its edge: the corners, and one every so many metres between them
  return block.polys.flat().flatMap(ring => ring.slice(1).flatMap((q, i) => { const p = ring[i], n = Math.ceil(span(p, q) / every); return Array.from({ length: n }, (_, k) => [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); })).flatMap(p => { const z = heightAt(...p); return z === null ? [] : [[...p, z]]; });
}
const reachOf = r => (r.h - r.t.bed) * Math.hypot(DRONES[r.drone].foot, DRONES[r.drone].along) / 2; // how far beyond a line its photos reach at most (m)
const meets = (r, box) => !!common(grow(r.block.box, reachOf(r)), box); // does a planned flight take photos in this box
function eachLine(r, use) { // use: gets a function that tells how many photos a line of this flight takes of a place, and the line. That is the part of the line from which the place is in the picture, by the distance between two photos
  const d = DRONES[r.drone], { pts, step } = r.route;
  for (let i = 1; i < pts.length; i += 2) {
    const [p, q] = [pts[i - 1], pts[i]], long = span(p, q), ux = (q[0] - p[0]) / long, uy = (q[1] - p[1]) / long;
    use((x, y, z) => { const up = r.h - z, dx = x - p[0], dy = y - p[1]; if (Math.abs(dx * uy - dy * ux) > up * d.foot / 2) return 0; const at = dx * ux + dy * uy, half = up * d.along / 2; return Math.max(0, Math.min(long, at + half) - Math.max(0, at - half)) / step; }, p, q);
  }
}
function photosOn(S, box, flights) { // photos on each of these places, all flights together. box: what they lie in
  const n = new Float32Array(S.n);
  for (const r of flights) if (meets(r, box)) eachLine(r, count => { for (let k = 0; k < S.n; k++) n[k] += count(S.x[k], S.y[k], S.z[k]); });
  return n;
}
const shareOn = (block, flights) => { const S = placesOf(spotsIn(block)), n = photosOn(S, block.box, flights); return S.n ? n.reduce((s, v) => s + (v >= ENOUGH - 0.01), 0) / S.n : 0; }; // share (0-1) of a block that is on enough photos
function photoGrid(flights, [x0, y0, x1, y1], cell) { // the same for a raster of places, from its upper left corner: {w, h, n: photos, 0 without terrain, cm: the finest pixel that a photo has there}
  const w = Math.ceil((x1 - x0) / cell), h = Math.ceil((y1 - y0) / cell), n = new Float32Array(w * h), z = new Float32Array(w * h), cm = new Float32Array(w * h).fill(Infinity);
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) z[k] = heightAt(x0 + (i + 0.5) * cell, y1 - (j + 0.5) * cell) ?? NaN;
  for (const r of flights) { const far = reachOf(r); if (meets(r, [x0, y0, x1, y1])) eachLine(r, (count, p, q) => {
    const [a, b] = [p[0], q[0]].sort((a, b) => a - b), [c, d] = [p[1], q[1]].sort((a, b) => a - b), i1 = Math.min(w, Math.ceil((b + far - x0) / cell)), j1 = Math.min(h, Math.ceil((y1 - c + far) / cell));
    for (let j = Math.max(0, Math.floor((y1 - d - far) / cell)); j < j1; j++) for (let i = Math.max(0, Math.floor((a - far - x0) / cell)), k = j * w + i; i < i1; i++, k++) { const v = count(x0 + (i + 0.5) * cell, y1 - (j + 0.5) * cell, z[k]); if (v > 0) { n[k] += v; cm[k] = Math.min(cm[k], (r.h - z[k]) * r.cm); } }
  }); }
  return { w, h, n, cm };
}

// ---------- fewer flights for the same ground ----------
// Most of a small block's battery goes into takeoff, the way there and home, and landing. So neighbours are put together, always the two that save the most time first, as long as one battery is enough, one
// height suits both, and no place loses photos: a place in any of the outlines that is on enough photos stays on enough, and one that is on fewer loses none, with all flights together. Where the edge needs
// it, the new outline gets a few metres wider. A single block has nothing to gain: with other lines its edge always gets fewer photos.

const WIDER = [0, 5, 10, 15, 20]; // metres
async function fewerFlights(list, all, tell = async () => {}) { // list: planned blocks → {list: the same, with neighbours put together (.from: the ones they are made of), why: what kept others apart}. tell: shows how far it is, and says when to stop
  const first = list, why = new Set(), queue = [], spots = first.map(r => placesOf([...spotsIn(r.block), ...rimOf(r.block, 4)]));
  const need = first.map((r, i) => photosOn(spots[i], r.block.box, first).map(v => Math.min(ENOUGH, v) - 0.05));
  const keeps = ({ a, b }, now) => first.every((r, i) => !meets(a, r.block.box) && !meets(b, r.block.box) || photosOn(spots[i], r.block.box, now).every((v, k) => v >= need[i][k]));
  const wider = e => { // plans the two as one block, with the next wider outline. False when there is none that works and saves time
    const { a, b } = e, [p, q] = [a.block, b.block], o = optionsOf(all, p), no = text => { why.add(text); return false; };
    if (++e.at === WIDER.length) return no('some places would lose photos');
    if (!e.polys) {
      if (a.drone !== b.drone || p.heights !== q.heights) return no('they have different drones or height modes');
      if ((p.group || '') !== (q.group || '')) return no('they are in different groups');
      if (['height', 'side', 'front', 'speed'].some(k => p[k] !== q[k])) return no('they have different numbers set by hand');
      if (Math.max(a.lo, b.lo) > Math.min(a.hi, b.hi)) return no('no height suits both');
      if (a.route.seconds + b.route.seconds > o.air * 60) return no('one battery is not enough');
      try { e.polys = joined(p, q); } catch { return false; } // too far apart
      if (e.polys[0].length > 1) return false; // a hole between them
    }
    const name = [...a.name.split('+'), ...b.name.split('+')].sort((x, y) => x.localeCompare(y, 'en', { numeric: true })).join('+'), by = WIDER[e.at], n = carry(makeBlock(name, by ? [[grown(e.polys[0][0], by)]] : e.polys, proj), p);
    const from = [...a.from || [a], ...b.from || [b]], starts = from.map(r => r.block.takeoff).filter((s, i, l) => s && l.findIndex(t => t && span(s, t) < 1) === i); // the takeoff points of all of them: one flight has one, and the quickest is taken
    Object.assign(n, { file: undefined, kept: undefined, told: undefined, dir: undefined, rev: undefined, takeoff: undefined });
    let m; try {
      const one = plan(n, o), at = takeoff => { const fly = rth => addMission({ ...one, block: { ...n, takeoff, rth } }, o), r = fly(higher(p.rth, q.rth)); return r.home?.climb < r.home?.need ? fly(undefined) : r; }; // the way of both can need more than what was set by hand
      m = (starts.length ? starts : [undefined]).map(at).reduce((x, y) => !x.home?.error === !y.home?.error ? y.trip.minutes < x.trip.minutes ? y : x : x.home?.error ? y : x);
    } catch { return no('no height suits both'); }
    if (!m.ok || m.near || m.h > m.hi || m.route.outside || m.unseen.length) return no('no height suits both');
    if (m.trip.flights > 1 || m.trip.open && m.trip.minutes > o.air * 0.85) return no('one battery is not enough'); // without a takeoff point, some of it is kept for the way
    const two = [a, b].reduce((s, r) => s + (r.trip.flights < Infinity ? r.trip.minutes : 2 * o.air), 0); // a takeoff point that is too far away counts as two batteries
    e.m = Object.assign(m, { from, moved: starts.length > 1 }); e.save = two - m.trip.minutes;
    return e.save > two * 0.1; // for less it is not worth a change
  };
  const add = (a, b) => { if (!common(grow(a.block.box, NEXT_TO), b.block.box)) return; const e = { a, b, at: -1 }; if (wider(e)) queue.push(e); };
  const free = r => r.route.simple && r.drone !== 'p4', rest = first.filter(r => !free(r)); list = list.filter(free); // the blocks of a Phantom 4 are small so that it stays in sight
  for (const [i, a] of list.entries()) { if (await tell(`${i + 1} of ${list.length}`)) break; for (const b of list.slice(i + 1)) add(a, b); }
  while (queue.length) {
    queue.sort((p, q) => q.save - p.save);
    const e = queue[0], now = list.flatMap(r => r === e.a ? [e.m] : r === e.b ? [] : [r]);
    if (!keeps(e, [...now, ...rest])) { if (!wider(e)) queue.shift(); continue; }
    list = now;
    for (let i = queue.length; i--;) if ([queue[i].a, queue[i].b].some(r => r === e.a || r === e.b)) queue.splice(i, 1);
    if (await tell(e.m.name)) break;
    for (const r of list) if (r !== e.m) add(e.m, r);
  }
  return { list: [...list, ...rest], why: [...why] };
}
