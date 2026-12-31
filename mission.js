'use strict';
// Flight lines, time and battery for the whole trip, and the mission file (KMZ) for DJI Pilot 2. No screen code.

// ---------- flight lines ----------
// The lines are laid out as Pilot 2 does it: as many as fit into the width of the block, centred, each from edge to edge; the route starts at the line end nearest the takeoff point.
// These rules were measured on Pilot 2's own routes by the FlyPath project (github.com/dronnix-io/FlyPath); tracks of real Mavic 3E flights follow them, most of them within 2 m.

const DEGREE = 6371000 * RAD; // metres per degree on the ball that Pilot 2 calculates with
const span = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function plane(list) { // degrees ↔ metres east and north of the middle of a small area
  const lon0 = list.reduce((s, p) => s + p[0], 0) / list.length, lat0 = list.reduce((s, p) => s + p[1], 0) / list.length, k = DEGREE * Math.cos(lat0 * RAD);
  return { to: ([lon, lat]) => [(lon - lon0) * k, (lat - lat0) * DEGREE], from: ([x, y]) => [lon0 + x / k, lat0 + y / DEGREE] };
}
function lay(ring, dir, spacing) { // ring: closed, in metres; dir: compass direction of the lines → [[from, to], ...], every other line the other way
  const s = Math.sin(dir * RAD), c = Math.cos(dir * RAD), turned = ring.map(([x, y]) => [x * c - y * s, x * s + y * c]), across = turned.map(p => p[0]), left = Math.min(...across), wide = Math.max(...across) - left;
  const n = Math.max(1, Math.floor(wide / spacing + 1e-9)), first = left + (wide - (n - 1) * spacing) / 2, back = (a, v) => [a * c + v * s, v * c - a * s], lines = [];
  for (let i = 0; i < n; i++) {
    const a = first + i * spacing;
    let lo = Infinity, hi = -Infinity;
    for (let k = 1; k < turned.length; k++) { const [p, q] = [turned[k - 1], turned[k]]; if (p[0] <= a !== q[0] <= a) { const v = p[1] + (a - p[0]) / (q[0] - p[0]) * (q[1] - p[1]); lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (hi > lo) lines.push(lines.length % 2 ? [back(a, hi), back(a, lo)] : [back(a, lo), back(a, hi)]);
  }
  return lines;
}
function startNear(lines, at) { // the same lines can be flown from four ends; take the one nearest `at`
  const back = [...lines].reverse(), flip = l => l.map(([p, q]) => [q, p]);
  return [lines, back, flip(lines), flip(back)].reduce((a, b) => span(b[0][0], at) < span(a[0][0], at) - 1e-6 ? b : a);
}
const corner = v => Math.max(0, 0.18 * v - 1.3);       // seconds lost in each 90 degree turn, from the tracks of 48 Mavic 3E flights
const pilotCorner = v => 0.3565 * v - 2.5448;          // what Pilot 2 counts for it, so that its flight time can be compared

function tooClose(t, path, h, clear) { // pieces of a path, flown at height h, that come too close to the ground. outside: metres of them that lie outside the block
  const C = G.cell, pieces = [];
  let outside = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]], long = span(a, b), n = Math.max(1, Math.ceil(long / 3));
    let from = null, last = null;
    for (let k = 0; k <= n; k++) {
      const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n, c = Math.floor((x - t.X) / C), r = Math.floor((t.Y - y) / C), q = r * t.w + c, inside = c >= 0 && r >= 0 && c < t.w && r < t.h && t.hit[q] > 0;
      const bad = inside ? t.need[q] > h : nearest(x, y, h, clear) < clear - 2; // inside, the terrain was looked at already; 2 m: a raster cell
      if (bad) { from ||= [x, y, h]; last = [x, y, h]; if (!inside) outside += long / n; } else if (from) { pieces.push([from, last]); from = null; }
    }
    if (from) pieces.push([from, last]);
  }
  return { pieces, outside };
}

function routeOf(r, o) { // the flight lines of a planned block
  const b = r.block, d = DRONES[o.drone], v = r.speed, spacing = r.above * d.foot * (1 - r.side / 100), step = r.above * d.along * (1 - r.front / 100), whole = { dir: 0, lines: 0, pts: [], lonlat: [], length: 0, corners: 0, pieces: [], outside: 0 };
  for (const [ring] of b.polys) {
    const deg = ring.map(p => proj.toLonLat(...p)), P = plane(deg.slice(1)), flat = deg.map(P.to), near = b.takeoff ? P.to(proj.toLonLat(...b.takeoff)) : [0, 0], xy = p => proj.fromLonLat(...P.from(p));
    const at = dir => { const lines = startNear(lay(flat, dir, spacing), near), pts = lines.flat(), length = pts.slice(1).reduce((s, p, i) => s + span(pts[i], p), 0); return { dir, lines: lines.length, pts, length, corners: Math.max(0, pts.length - 2), seconds: length / v + Math.max(0, pts.length - 2) * corner(v) }; };
    let best = null, seen = null;
    if (b.dir !== undefined) { best = at(b.dir); seen = tooClose(r.t, best.pts.map(xy), r.h, o.clear); }
    else { // the shortest flight whose lines keep their distance from the ground, also where they leave a bent block
      const list = []; for (let q = 0; q < 180; q += 5) list.push(at(q));
      const quick = list.reduce((a, c) => c.seconds < a.seconds ? c : a); for (let q = quick.dir - 4; q < quick.dir + 5; q++) if (q % 5) list.push(at((q + 180) % 180));
      list.sort((a, c) => a.seconds - c.seconds || a.dir - c.dir);
      for (const c of list) { if (best && c.seconds > list[0].seconds * 1.6) break; const s = tooClose(r.t, c.pts.map(xy), r.h, o.clear); if (!best || s.outside < seen.outside) { best = c; seen = s; } if (!s.outside) break; }
    }
    if (!whole.lines) whole.dir = best.dir;
    whole.lines += best.lines; whole.length += best.length; whole.corners += best.corners; whole.pts.push(...best.pts.map(xy)); whole.lonlat.push(...best.pts.map(P.from)); whole.pieces.push(...seen.pieces); whole.outside += seen.outside;
  }
  if (b.rev) { whole.pts.reverse(); whole.lonlat.reverse(); } // from the far end
  const interval = step / v, pilot = whole.length / v + 1.5 + whole.corners * pilotCorner(v);
  return { ...whole, spacing, step, interval, seconds: whole.length / v + 5 + whole.corners * corner(v), pilot, photos: Math.ceil(pilot / interval - 1e-9), simple: b.polys.length === 1 && b.polys[0].length === 1 };
}

// ---------- time and battery ----------

const PARTS = [['take', 'Photos', [2]], ['go', 'Way', [1, 3]], ['up', 'Takeoff, landing', [0, 4]]]; // the pieces of the battery bar: colour, name, and which of the five times in tripOf they stand for
const HOME_SPEED = 10; // flying home, m/s: careful, because the drone slows down by itself in wind and near obstacles
function tripOf(r, o) { // seconds for everything between takeoff and landing, together and battery by battery, and how much of one battery that is
  const d = DRONES[o.drone], w = r.route, P = w.pts, T = r.block.takeoff, home = r.home && !r.home.error ? r.home : null, alt = home ? home.alt : r.above, up = home ? Math.max(home.climb, alt) : r.above, one = o.air * 60;
  const climb = 15 + up / d.up, land = up / d.down + 25, there = p => (T ? span(T, p) / r.speed : 0) + (up - alt) / d.down, back = p => (T ? span(p, T) / HOME_SPEED : 0) + (up - alt) / d.up, last = P[P.length - 1];
  const whole = [climb, there(P[0]), w.seconds, back(last), land], sum = five => five.reduce((s, v) => s + v, 0);
  const each = sum(whole) <= one ? [{ five: whole, pts: P, lines: [1, w.lines] }] : cutUp(); // for each battery: its five times, the way it flies along the lines, and the first and the last of them
  function cutUp() { // a battery takes photos until it has to go home, and the next one goes on from there → like each, or [] when too little is left for photos
    const stops = [[P[0], 0]], list = []; // where the drone is, and when; twice at a turn, because that takes time
    for (let i = 1, t = 0; i < P.length; i++) { t += span(P[i - 1], P[i]) / r.speed; stops.push([P[i], t]); if (i < P.length - 1) stops.push([P[i], t += corner(r.speed)]); }
    const k = w.seconds / stops[stops.length - 1][1]; for (const s of stops) s[1] *= k;
    const lineOf = i => Math.floor((i + 1) / 4) + 1, cut = (from, to, at, end) => [at, ...stops.filter(([p, t], i) => t > from && t < to && p !== stops[i - 1]?.[0]).map(s => s[0]), end]; // two ends to a line, two stops to an end
    for (let at = P[0], done = 0, i = 1, line = 1; ;) {
      const out = there(at), room = one - climb - out - land, fits = ([p, t]) => t - done + back(p) <= room;
      if (fits([last, w.seconds])) return [...list, { five: [climb, out, w.seconds - done, back(last), land], pts: cut(done, w.seconds, at, last), lines: [line, w.lines] }];
      while (i < stops.length - 1 && fits(stops[i])) i++;
      const [a, b] = [stops[i - 1][1] > done ? stops[i - 1] : [at, done], stops[i]], on = f => [[0, 1].map(k => a[0][k] + (b[0][k] - a[0][k]) * f), a[1] + (b[1] - a[1]) * f];
      let lo = 0, hi = 1; for (let n = 0; n < 30; n++) { const f = (lo + hi) / 2; if (fits(on(f))) lo = f; else hi = f; }
      const [p, t] = on(lo);
      if (t - done < one * 0.2) return [];
      list.push({ five: [climb, out, t - done, back(p), land], pts: cut(done, t, at, p), lines: [line, lineOf(i)] }); at = p; done = t; line = lineOf(i);
    }
  }
  const flights = each.length || Infinity, total = each.length ? each.reduce((s, x) => s + sum(x.five), 0) : Infinity;
  const parts = ['Take off and climb', 'Fly to the first line', 'Take photos', 'Fly home', 'Descend and land'].map((name, i) => [name, each.length ? each.reduce((s, x) => s + x.five[i], 0) : whole[i]]);
  return { parts, each, flights, minutes: total / 60, share: total / one, open: !T }; // open: without a takeoff point, the way there and back is missing
}

const turnedRound = (r, o) => { const n = { ...r, block: { ...r.block, rev: !r.block.rev }, route: { ...r.route, pts: [...r.route.pts].reverse(), lonlat: [...r.route.lonlat].reverse() } }; n.trip = tripOf(n, o); return n; }; // the same lines from the other end
const savedByReverse = (r, o) => { const s = Math.round((r.trip.minutes - turnedRound(r, o).trip.minutes) * 60); return s >= 5 && s < Infinity ? s : 0; }; // seconds; less than 5 are not worth a word

function addMission(r, o) { // everything a planned block needs beyond its height
  const b = r.block, d = DRONES[o.drone];
  r.front = b.front ?? o.front;
  r.fastest = Math.min(d.most, r.above * d.along * (1 - r.front / 100) / d.every); // the camera needs its time between two photos
  r.speed = b.speed ?? Math.max(1, Math.floor(Math.min(d.speed, r.fastest) * 2) / 2);
  r.home = homeOf(r, o); r.route = routeOf(r, o); r.trip = tripOf(r, o);
  r.fix = [ // what has to change besides the height
    ...(r.speed > r.fastest + 0.05 ? [`${r.speed} m/s is too fast: ${r.fastest < d.most ? `the camera needs ${d.every} s between photos` : `the ${d.name} maps at ${d.most} m/s at most`}. Fly at ${(Math.floor(r.fastest * 2) / 2).toFixed(1)} m/s or less`] : []),
    ...(r.route.outside > 0 ? ['Outside the block, the flight lines come too close to the ground. Turn the lines, or cut the block where it bends'] : []),
    ...(r.trip.flights > 1 ? [r.trip.flights === Infinity ? 'The takeoff point is too far away for one battery' : `Needs ${r.trip.flights} batteries. Cut it into ${r.trip.flights} blocks, so that nobody has to come back for a new battery`] : []),
  ];
  return r;
}
function homeOf(r, o) { // numbers for the controller, from the takeoff point of the block
  const at = r.block.takeoff;
  if (!at) return null;
  const z = heightAt(...at);
  if (z === null) return { error: 'There is no terrain at the takeoff point' };
  try { const way = highestBetween(r.block.polys.map(p => p[0]), at), n = geoidAt(...at) ?? 0, rth = r.block.rth; return { z, n, way, ...controller(r.h, r.target, z, way.z, o.clear, rth === undefined ? undefined : rth - n) }; } catch (e) { return { error: e.message }; }
}

// ---------- mission file ----------
// Written after DJI's description of the format (github.com/dji-sdk/Cloud-API-Doc, dji-wpml): template.kml holds the settings, from which Pilot 2 makes its lines; waylines.wpml holds the lines.

const NO_START = 'ALT mode counts from the takeoff point, which is not set';
const NEARBY = 500; // m around a block in which somebody will take off
function startOf(r, o) { // {climb: Safe Takeoff and RTH altitude for the file, guess, ...}. DJI's format needs both, above the place of takeoff, but not the place itself: where the drone really takes off is what counts
  if (r.home) return r.home;
  if (r.guess) return r.guess;
  const [a, b, c, d] = grow(r.block.box, NEARBY), list = []; // without a takeoff point: as from the lowest ground nearby. From any higher place the drone then also stays at least as high as its lines
  for (let y = b; y <= d; y += 8) for (let x = a; x <= c; x += 8) { const z = heightAt(x, y); if (z !== null) list.push(z); }
  const low = Float64Array.from(list).sort()[Math.floor(list.length / 1000)];
  return r.guess = { climb: Math.max(Math.ceil(r.h - low), Math.ceil(o.clear)), guess: true };
}
function whyNot(r) { // reasons for not writing a mission file; empty when all is well. A missing takeoff point is none, except in ALT mode
  return [
    ...(!r.route.simple ? ['it has a hole or several parts'] : []), ...(!r.block.takeoff ? r.block.heights === 'alt' ? [NO_START] : [] : r.home.error ? [r.home.error] : []),
    ...(r.near ? [`${areaText(r.near)} is too close to the ground`] : r.route.outside > 0 ? ['its flight lines come too close to the ground'] : []), ...(r.unseen.length ? ['part of the terrain is missing'] : []), ...(r.home?.climb < r.home?.need ? ['its RTH altitude is too low'] : []),
    ...(r.speed > r.fastest + 0.05 ? ['it is too fast'] : []), ...(r.trip.flights === Infinity ? ['the takeoff point is too far away'] : []),
  ];
}
function missionFiles(r, o, now) { // {template, waylines}
  const b = r.block, d = DRONES[o.drone], w = r.route, home = startOf(r, o), last = w.lonlat.length - 1, asl = o.heights !== 'alt', E = r.h + r.n, num = (v, k = 2) => String(+v.toFixed(k));
  const el = (name, ...inside) => `<wpml:${name}>${/^</.test(inside[0] ?? '') ? `\n${inside.join('\n')}\n` : inside.join('')}</wpml:${name}>`, file = body => `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="http://www.dji.com/wpmz/${d.wpml.version}">\n<Document>\n${body.join('\n')}\n</Document>\n</kml>\n`;
  // ASL: the drone flies the ellipsoidal height E, and Pilot 2 shows it as sea-level height by EGM96. ALT: height above the place of takeoff
  const shown = asl ? E - (inGrid(EGM, ...middle(b)) ?? 0) : home.alt, flown = asl ? E : home.alt, [lon, lat] = b.takeoff ? proj.toLonLat(...b.takeoff) : [];
  const config = place => el('missionConfig', el('flyToWaylineMode', 'safely'), el('finishAction', 'goHome'), el('exitOnRCLost', 'executeLostAction'), el('executeRCLostAction', 'goBack'), el('takeOffSecurityHeight', home.climb),
    ...(place && b.takeoff ? [el('takeOffRefPoint', `${lat.toFixed(6)},${lon.toFixed(6)},${num(home.z + home.n)}`)] : []), el('globalTransitionalSpeed', num(Math.min(15, r.speed))), el('globalRTHHeight', home.climb),
    el('droneInfo', el('droneEnumValue', d.wpml.drone), el('droneSubEnumValue', 0)), el('payloadInfo', el('payloadEnumValue', d.wpml.camera), el('payloadSubEnumValue', 0), el('payloadPositionIndex', 0)));
  const template = file([el('author', 'UAV Planner'), el('createTime', now), el('updateTime', now), config(true), '<Folder>', el('templateType', 'mapping2d'), el('templateId', 0),
    el('waylineCoordinateSysParam', el('coordinateMode', 'WGS84'), el('heightMode', asl ? 'EGM96' : 'relativeToStartPoint'), el('globalShootHeight', num(r.above)), el('surfaceFollowModeEnable', 0)), el('autoFlightSpeed', num(r.speed)),
    '<Placemark>', el('caliFlightEnable', 0), el('elevationOptimizeEnable', 0), el('smartObliqueEnable', 0), el('shootType', 'time'), el('direction', Math.round(w.dir)), el('margin', 0), el('overlap', el('orthoCameraOverlapH', Math.round(r.front)), el('orthoCameraOverlapW', Math.round(r.side))),
    `<Polygon>\n<outerBoundaryIs>\n<LinearRing>\n<coordinates>\n${b.polys[0][0].slice(1).map(p => `${proj.toLonLat(...p).map(v => v.toFixed(9)).join(',')},0`).join('\n')}\n</coordinates>\n</LinearRing>\n</outerBoundaryIs>\n</Polygon>`,
    el('ellipsoidHeight', num(asl ? E : shown)), el('height', num(shown)), '</Placemark>', el('payloadParam', el('payloadPositionIndex', 0), el('imageFormat', 'visable')), '</Folder>']); // "visable" is how DJI spells it
  const down = el('action', el('actionId', 0), el('actionActuatorFunc', 'gimbalRotate'), el('actionActuatorFuncParam', el('payloadPositionIndex', 0), el('gimbalHeadingYawBase', 'north'), el('gimbalRotateMode', 'absoluteAngle'), el('gimbalPitchRotateEnable', 1), el('gimbalPitchRotateAngle', -90), el('gimbalRollRotateEnable', 0), el('gimbalRollRotateAngle', 0), el('gimbalYawRotateEnable', 0), el('gimbalYawRotateAngle', 0), el('gimbalRotateTimeEnable', 0), el('gimbalRotateTime', 0)));
  const focus = el('action', el('actionId', 1), el('actionActuatorFunc', 'focus'), el('actionActuatorFuncParam', el('payloadPositionIndex', 0), el('isPointFocus', 0), el('focusX', 0), el('focusY', 0), el('focusRegionWidth', 0), el('focusRegionHeight', 0), el('isInfiniteFocus', 1))), wait = el('action', el('actionId', 2), el('actionActuatorFunc', 'hover'), el('actionActuatorFuncParam', el('hoverTime', 1)));
  const shoot = el('actionGroup', el('actionGroupId', 0), el('actionGroupStartIndex', 0), el('actionGroupEndIndex', last), el('actionGroupMode', 'sequence'), el('actionTrigger', el('actionTriggerType', 'multipleTiming'), el('actionTriggerParam', num(w.interval, 3))),
    el('action', el('actionId', 0), el('actionActuatorFunc', 'takePhoto'), el('actionActuatorFuncParam', el('payloadPositionIndex', 0), el('fileSuffix', ''), el('payloadLensIndex', 'visable'), el('useGlobalPayloadLensIndex', 1))));
  const leg = i => span(w.pts[i], w.pts[i - 1]), point = ([x, y], i) => { const end = i === 0 || i === last; return ['<Placemark>', `<Point>\n<coordinates>\n${x.toFixed(9)},${y.toFixed(9)}\n</coordinates>\n</Point>`, el('index', i), el('executeHeight', num(flown)), el('waypointSpeed', num(r.speed)),
    el('waypointHeadingParam', el('waypointHeadingMode', 'followWayline'), el('waypointHeadingPathMode', 'followBadArc')), el('waypointTurnParam', el('waypointTurnMode', end ? 'toPointAndStopWithDiscontinuityCurvature' : 'coordinateTurn'), el('waypointTurnDampingDist', end ? 0 : num(Math.min(10, leg(i) / 3, leg(i + 1) / 3)))), el('useStraightLine', 1), ...(i ? [] : [shoot]), '</Placemark>'].join('\n'); };
  const waylines = file([config(false), '<Folder>', el('templateId', 0), el('executeHeightMode', asl ? 'WGS84' : 'relativeToStartPoint'), el('waylineId', 0), el('distance', num(w.length)), el('duration', num(w.pilot)), el('autoFlightSpeed', num(r.speed)), el('startActionGroup', down, focus, wait), ...w.lonlat.map(point), '</Folder>']);
  return { template, waylines };
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? i >>> 1 ^ 0xedb88320 : i >>> 1; return i; });
function zip(files, now) { // [{name, text, or data as bytes}] → bytes. Stored without packing, which every reader understands
  const enc = new TextEncoder(), t = new Date(now), stamp = [t.getHours() << 11 | t.getMinutes() << 5 | t.getSeconds() >> 1, t.getFullYear() - 1980 << 9 | t.getMonth() + 1 << 5 | t.getDate()], parts = [], index = [];
  let at = 0;
  const add = b => { parts.push(b); at += b.length; }, head = (sign, more, list) => { const v = new DataView(new ArrayBuffer(more)); let p = 0; v.setUint32(0, sign, true); p = 4; for (const [n, x] of list) { n === 4 ? v.setUint32(p, x, true) : v.setUint16(p, x, true); p += n; } return new Uint8Array(v.buffer); };
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data || enc.encode(f.text), crc = (data.reduce((c, b) => CRC[(c ^ b) & 255] ^ c >>> 8, -1) ^ -1) >>> 0, same = [[2, 20], [2, 0x800], [2, 0], [2, stamp[0]], [2, stamp[1]], [4, crc], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    index.push([head(0x02014b50, 46, [[2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name]);
    add(head(0x04034b50, 30, same)); add(name); add(data);
  }
  const start = at; for (const [h, name] of index) { add(h); add(name); }
  add(head(0x06054b50, 22, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, at - start], [4, start], [2, 0]]));
  const out = new Uint8Array(at); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}
async function toKmz(r, o, now = Date.now()) { // the file for the controller. It is read back and checked against the terrain like a file from anywhere else before it is handed out
  const { template, waylines } = missionFiles(r, o, now), bytes = zip([{ name: 'wpmz/template.kml', text: template }, { name: 'wpmz/waylines.wpml', text: waylines }], now);
  const inside = await unzip(bytes.buffer), text = n => new TextDecoder().decode(inside.find(f => f.name === n).data), m = readMission(r.name, text('template.kml'), text('waylines.wpml')), c = checkMission(m, { clear: o.clear - 2, plan: r, takeoff: r.home ? { at: r.block.takeoff, z: r.home.z } : null });
  const wrong = [...c.notes, ...(m.drone !== DRONES[o.drone].name ? [`the file is for ${m.drone}`] : []), ...(m.safe !== startOf(r, o).climb ? ['the safe takeoff altitude is wrong'] : []), ...(Math.abs(c.z - r.h) > (o.heights === 'alt' ? 0.6 : 0.2) ? [`the height is ${(c.z - r.h).toFixed(1)} m off`] : []), ...(c.path.length !== r.route.pts.length ? ['lines are missing'] : [])];
  if (wrong.length) throw new Error(wrong.join('. '));
  return bytes;
}
const routeName = name => name.replace(/[<>:"/|?*._\\]+/g, '-').replace(/^-+|-+$/g, '') || 'route'; // characters DJI does not allow in the name of a route
