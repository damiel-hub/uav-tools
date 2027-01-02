'use strict';
// The planner's 3D view: the loaded terrain with the photo on it, every block at its flight height, takeoff points and mission lines. True to scale.
// Plain WebGL 2, no library. The map canvas lies on top of this one and carries the labels and the mouse.
// Positions in here are metres east and north of the terrain's north-west corner (north is negative), and orthometric heights.

const scene = (() => {
  const lead = () => page.lead ? page.lead() : picked; // the block that stands out
  const HALF = Math.tan(20 * RAD), SHEET = page.turns || matchMedia('(pointer:coarse)').matches ? 2048 : 4096, SKY = [0.86, 0.9, 0.94];           // HALF: half the field of view; SHEET: pixels along one side of a photo sheet
  const cam = { x: 0, y: 0, z: 0, dist: 1500, turn: 0, tilt: 35 * RAD };           // looks at x, y, z from `dist` metres away. turn: compass direction it looks in; tilt: how steeply down
  let gl = null, prog = null, mesh = null, buf = null, blank = null, most = 0;      // things on the graphics card
  let land = null;                                                                  // {of, levels, first, top}: the ground at 2, 4, 8... m
  let pics = { of: null, list: [], all: null };                                     // photo sheets around the point the camera looks at
  const skins = new Map();                                                          // block → picture of its area, red where it is too close to the ground
  let built = null;                                                                 // walls and lines, and what they were made from
  let coarse = false, tries = 0;                                                    // a computer without a real graphics card gets a simpler picture, so that turning still works

  // ---------- shaders ----------

  const HEAD = '#version 300 es\nprecision highp float; precision highp int; precision highp usampler2D;\n';
  const CODE = {
    ground: [`uniform mat4 M; uniform vec3 at0; uniform usampler2D Z; uniform ivec2 first; uniform vec4 size; uniform float base; uniform uint marks; // size: cell in m, cells per side, drop at the rim, m per unit. marks: whether the lowest bit marks coarse terrain
      layout(location=0) in vec2 p; out vec3 at; out vec2 slope; out vec3 kind; // kind: has data, is coarse, distance
      uint raw(ivec2 c) { ivec2 s = textureSize(Z, 0); return c.x < 0 || c.y < 0 || c.x >= s.x || c.y >= s.y ? 0u : texelFetch(Z, c, 0).r; }
      float up(ivec2 c, uint mine) { uint q = raw(c); return float((q == 0u ? mine : q) >> 1); }
      void main() {
        vec2 g = clamp(p, 0., size.y); ivec2 c = first + ivec2(g); uint q = raw(c);
        slope = vec2(up(c + ivec2(1, 0), q) - up(c - ivec2(1, 0), q), up(c - ivec2(0, 1), q) - up(c + ivec2(0, 1), q)) * size.w / (2. * size.x);
        at = vec3((vec2(c) + .5) * vec2(size.x, -size.x), base + float(q >> 1) * size.w);
        gl_Position = M * vec4(at - at0 - vec3(0., 0., g == p ? 0. : size.z), 1.);
        kind = vec3(q == 0u ? 0. : 1., float(q & marks), gl_Position.w);
      }`, `in vec3 at; in vec2 slope; in vec3 kind; uniform vec4 hole, B0, B1, B2; uniform vec3 sky; uniform float haze, photo; uniform sampler2D T0, T1, T2; out vec4 color;
      vec4 over(vec4 a, vec4 b) { return a + b * (1. - a.a); }
      vec4 sheet(sampler2D t, vec4 b) { vec2 u = vec2(at.x - b.x, b.y - at.y) * b.zw; vec4 c = texture(t, u); return b.z == 0. || u.x < 0. || u.y < 0. || u.x > 1. || u.y > 1. ? vec4(0.) : c; }
      void main() {
        float light = max(0., (.5 * slope.x - .5 * slope.y + .7071) / sqrt(1. + dot(slope, slope))); // from the north-west, as on the flat map
        vec4 p = over(sheet(T0, B0), over(sheet(T1, B1), sheet(T2, B2))) * photo;
        vec3 c = p.rgb * (.62 + .5 * light) + vec3(mix(40. + 205. * light, 172. + 72. * light, kind.y) / 255.) * (1. - p.a);
        if (kind.x < .999 || at.x > hole.x && at.x < hole.z && at.y > hole.y && at.y < hole.w) discard;
        color = vec4(mix(c, sky, smoothstep(haze, haze * 8., kind.z) * .8), 1.);
      }`],
    skin: [`uniform mat4 M; uniform vec3 at0; uniform vec4 box; uniform float z; out vec2 t; // one flat picture
      void main() { t = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = M * vec4(vec3(mix(box.xy, box.zw, t), z) - at0, 1.); }`,
      'in vec2 t; uniform sampler2D S; out vec4 color; void main() { color = texture(S, t); }'],
    wall: [`uniform mat4 M; uniform vec3 at0; layout(location=0) in vec3 p; layout(location=1) in vec4 c; out vec4 k; void main() { k = c; gl_Position = M * vec4(p - at0, 1.); }`,
      'in vec4 k; out vec4 color; void main() { color = k; }'],
    line: [`uniform mat4 M; uniform vec3 at0; uniform vec2 px; uniform float near, fade; // each line is a thin rectangle that always faces the screen
      layout(location=0) in vec3 a; layout(location=1) in vec3 b; layout(location=2) in vec4 c; layout(location=3) in float wide; out vec4 k;
      void main() {
        k = c * fade; vec4 p = M * vec4(a - at0, 1.), q = M * vec4(b - at0, 1.);
        if (p.w < near && q.w < near) { gl_Position = vec4(2., 2., 2., 1.); return; }
        if (p.w < near) p = mix(p, q, (near - p.w) / (q.w - p.w)); if (q.w < near) q = mix(q, p, (near - q.w) / (p.w - q.w));
        vec2 d = (q.xy / q.w - p.xy / p.w) * px; d = dot(d, d) < 1e-6 ? vec2(1., 0.) : normalize(d);
        bool from = (gl_VertexID & 1) == 0; vec4 e = from ? p : q;
        e.xy += (vec2(-d.y, d.x) * (gl_VertexID < 2 ? -1. : 1.) + d * (from ? -.5 : .5)) * wide / px * e.w; gl_Position = e;
      }`, 'in vec4 k; out vec4 color; void main() { color = k; }'],
  };
  function programs() { // all of them are handed over first and asked for afterwards, so the graphics card can make them side by side
    const made = Object.entries(CODE).map(([k, code]) => { const p = gl.createProgram(), parts = code.map((src, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, HEAD + src); gl.compileShader(s); gl.attachShader(p, s); return s; }); gl.linkProgram(p); return [k, p, parts]; });
    return Object.fromEntries(made.map(([k, p, parts]) => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(parts.map(s => gl.getShaderInfoLog(s)).join(' ') + gl.getProgramInfoLog(p));
      const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
      return [k, { p, u }];
    }));
  }
  function layout(sizes, each) { // a buffer of floats, and which of them belong together
    const vao = gl.createVertexArray(), data = gl.createBuffer(), all = sizes.reduce((a, b) => a + b) * 4;
    return { vao, data, set(list) { gl.bindBuffer(gl.ARRAY_BUFFER, data); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); this.n = list.length * 4 / all; },
      use(from = 0) { gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, data); let at = from * all; sizes.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, all, at); gl.vertexAttribDivisor(i, each); at += n * 4; }); } };
  }
  function picture(source, old) { // a canvas or image as a texture
    if (old) gl.deleteTexture(old);
    const tex = gl.createTexture(), sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return tex;
  }

  function makeMesh(cells) { // a square of ground, that many cells along one side. The outermost ones hang down like a skirt and hide the gap to the next mesh
    const side = cells + 3, xy = new Int16Array(side * side * 2), index = new Uint32Array((side - 1) ** 2 * 6);
    for (let r = 0, k = 0; r < side; r++) for (let q = 0; q < side; q++) { xy[k++] = q - 1; xy[k++] = r - 1; }
    for (let r = 0, k = 0; r < side - 1; r++) for (let q = 0; q < side - 1; q++, k += 6) { const a = r * side + q; index[k] = a; index[k + 1] = index[k + 3] = a + 1; index[k + 2] = index[k + 5] = a + side; index[k + 4] = a + side + 1; }
    mesh = { vao: gl.createVertexArray(), n: index.length, cells };
    gl.bindVertexArray(mesh.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, xy, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.SHORT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); gl.bindVertexArray(null);
  }
  function start() {
    const c = $('gl');
    gl = c.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser cannot show 3D. Use a current Chrome, Edge or Safari, with hardware acceleration switched on in its settings');
    if (gl.isContextLost()) throw new Error('The graphics card is not ready. Try again in a moment, or reload the page');
    most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    prog = programs();
    makeMesh(384); coarse = false; tries = 0;
    buf = { wall: layout([3, 4], 0), line: layout([3, 3, 4, 1], 1), over: layout([3, 3, 4, 1], 1), none: gl.createVertexArray() };
    blank = picture(new ImageData(1, 1)); land = null; built = null; pics = { of: null, list: [], all: null }; skins.clear();
  }

  // ---------- ground ----------

  function soften(z, w, h, B) { // a 20 m DEM in 2 m cells is a staircase. The mean over one of its cells makes it a slope again. Only for the picture
    const a = B >> 1, b = B - a - 1, ring = Array.from({ length: B }, () => [new Uint32Array(w), new Uint32Array(w)]), V = new Uint32Array(w), C = new Uint32Array(w);
    for (let q = 0; q < h + b; q++) {
      const [S, T] = ring[q % B];
      if (q >= B) for (let c = 0; c < w; c++) { V[c] -= S[c]; C[c] -= T[c]; }
      if (q < h) for (let c = -b, s = 0, n = 0, k = q * w; c < w; c++) {
        const inn = c + b < w ? z[k + c + b] : 0, out = c - a - 1 >= 0 ? z[k + c - a - 1] : 0;
        if (inn) { s += inn >> 1; n++; } if (out) { s -= out >> 1; n--; }
        if (c >= 0) { S[c] = s; T[c] = n; V[c] += s; C[c] += n; }
      } else { S.fill(0); T.fill(0); }
      const r = q - b;
      if (r >= 0) for (let c = 0, k = r * w; c < w; c++, k++) if (z[k] & 1) z[k] = Math.round(V[c] / C[c]) << 1 | 1;
    }
  }
  function loadLand() { // the ground in halves, quarters... Every step keeps the highest value, so no ridge gets lost. With coarse terrain in it, the lowest bit of a value marks that; without, the terrain is used as it is, and not kept a second time
    for (const l of land?.levels || []) gl.deleteTexture(l.tex);
    const { w, h, src } = G, lift = G.dems.map(d => Math.round(d.add / G.step)), rough = G.dems.map(d => d.res >= 10 ? 1 : 0), marks = rough.includes(1) || lift.some(Boolean), z = marks ? new Uint16Array(w * h) : G.z, levels = [{ w, h, z, cell: G.cell }];
    if (marks) for (let k = 0; k < z.length; k++) if (G.z[k]) z[k] = Math.max(2, G.z[k] - lift[src[k]] & ~1) | rough[src[k]];
    if (rough.includes(1)) soften(z, w, h, Math.round(Math.max(...G.dems.filter(d => d.res >= 10).map(d => d.res)) / G.cell));
    for (let p = levels[0]; Math.max(p.w, p.h) > 128; p = levels[levels.length - 1]) {
      const W = p.w + 1 >> 1, H = p.h + 1 >> 1, a = new Uint16Array(W * H), { w, z } = p;
      for (let r = 0, q = 0; r < H; r++) { // of two by two cells, the highest; at the edge there may be only one or two
        let k = 2 * r * w, d = k + (2 * r + 1 < p.h ? w : 0);
        for (const end = k + (w & ~1); k < end; k += 2, d += 2, q++) { const m = z[k] > z[k + 1] ? z[k] : z[k + 1], n = z[d] > z[d + 1] ? z[d] : z[d + 1]; a[q] = m > n ? m : n; }
        if (w & 1) a[q++] = Math.max(z[k], z[d]);
      }
      levels.push({ w: W, h: H, z: a, cell: p.cell * 2 });
    }
    const top = levels[levels.length - 1].z.reduce((a, b) => Math.max(a, b), 0);
    gl.activeTexture(gl.TEXTURE0); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    for (const l of levels) {
      if (Math.max(l.w, l.h) <= most) {
        l.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, l.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16UI, l.w, l.h); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, l.w, l.h, gl.RED_INTEGER, gl.UNSIGNED_SHORT, l.z);
        for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST);
      }
      if (l !== levels[0]) l.z = null;
    }
    land = { of: G, levels, marks: +marks, first: levels.findIndex(l => l.tex), top: G.base + (top >> 1) * 2 * G.step };
  }
  function groundAt(x, y) { // height of the drawn ground; null without data
    const { w, h, z, cell } = land.levels[0], c = Math.floor(x / cell), r = Math.floor(-y / cell), q = c < 0 || r < 0 || c >= w || r >= h ? 0 : z[r * w + c];
    return q ? G.base + (q >> 1) * 2 * G.step : null;
  }

  // ---------- photo ----------

  function wantPhoto(v) { // keeps a sharp picture of the ground around the point the camera looks at
    if (pics.of !== photos) {
      for (const s of [...pics.list, pics.all]) if (s?.tex) gl.deleteTexture(s.tex);
      const up = photos.filter(p => !p.off).reverse(), fine = Math.min(...up.flatMap(p => p.levels.map(l => l.res))), best = (p, res) => [...p.levels].sort((a, b) => b.res - a.res).find(l => l.res <= res * 1.01) || p.levels.reduce((a, b) => b.res < a.res ? b : a); // the lowest photo first
      const p = pics = { of: photos, all: null, list: (up.length ? [fine, ...(fine <= 0.5 ? [1] : [])] : []).map(res => ({ l: { res, from: up.map(p => best(p, res)) }, tex: null, box: [0, 0, 0, 0], at: null, busy: false })) };
      const small = up.filter(p => p.all?.[4]).map(p => p.all);
      if (small.length) (async () => { // all of them together, coarse, for what lies further away
        const [a, b, c, d] = join(small.map(([x, y, w, h]) => [x, y - h, x + w, y])), k = Math.min(2048, most) / Math.max(c - a, d - b), can = new OffscreenCanvas(Math.ceil((c - a) * k), Math.ceil((d - b) * k)), g = can.getContext('2d');
        for (const [x, y, w, h, data] of small) { const img = await createImageBitmap(data); g.drawImage(img, (x - a) * k, (d - y) * k, w * k, h * k); img.close(); }
        if (p === pics) { p.all = { tex: picture(can), box: [a - G.x0, d - G.y1, 1 / (c - a), 1 / (d - b)] }; draw(); }
      })().catch(() => {});
    }
    if (!showPhoto) return;
    for (const [i, s] of pics.list.entries()) {
      const p = pics, side = Math.min(SHEET, most) * s.l.res;
      if (s.busy || i < pics.list.length - 1 && s.l.res < cam.dist / v.px / 4 || s.at && Math.hypot(cam.x - s.at[0], cam.y - s.at[1]) < side * 0.15) continue; // not needed from this far, or still in the middle
      s.busy = true;
      drawSheet(s, side, p).catch(() => { s.at = [cam.x, cam.y]; }).then(() => { s.busy = false; if (p === pics) draw(); });
    }
  }
  async function drawSheet(s, side, p) {
    const { res, from } = s.l, at = [cam.x, cam.y], x0 = Math.round((at[0] + G.x0 - side / 2) / res) * res, y1 = Math.round((at[1] + G.y1 + side / 2) / res) * res, box = [x0 - G.x0, y1 - G.y1, 1 / side, 1 / side], can = new OffscreenCanvas(side / res, side / res), g = can.getContext('2d');
    for (const { size, tiles } of from) await Promise.all(tiles.filter(([x, y]) => x < x0 + side && x + size > x0 && y > y1 - side && y - size < y1).map(async ([x, y, data]) => { const img = await createImageBitmap(data); g.drawImage(img, (x - x0) / res, (y1 - y) / res, size / res, size / res); img.close(); }));
    if (p === pics) { s.tex = picture(can, s.tex); s.box = box; s.at = at; }
    can.width = can.height = 1;
  }

  // ---------- blocks, routes ----------

  const rgba = (hex, a) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255 * a).concat(a); // colours are stored already multiplied by how solid they are
  const place = ([x, y], z) => [x - G.x0, y - G.y1, z];
  function skinOf(r, strong) {
    const key = `${r.h},${strong}`, old = skins.get(r.block);
    if (old?.key === key && old.t === r.t) return old;
    const { X, Y, w, h } = r.t, k = Math.max(1, Math.min(8, Math.floor((strong ? 1024 : 256) / Math.max(w, h)))), c = new OffscreenCanvas(w * k, h * k), g = c.getContext('2d');
    for (const ring of r.block.polys.flat()) ring.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo']((x - X) / G.cell * k, (Y - y) / G.cell * k));
    g.fillStyle = strong ? 'rgba(20,110,200,.42)' : 'rgba(20,110,200,.24)'; g.fill('evenodd');
    if (r.near) { g.clip('evenodd'); g.imageSmoothingEnabled = false; r.red ||= redLayer(r); for (const how of ['destination-out', 'source-over']) { g.globalCompositeOperation = how; g.drawImage(r.red, 0, 0, w * k, h * k); } }
    const s = { key, t: r.t, tex: picture(c, old?.tex), box: [X - G.x0, Y - G.y1, X - G.x0 + w * G.cell, Y - G.y1 - h * G.cell] };
    skins.set(r.block, s);
    return s;
  }
  const legsOf = r => (r.from || r.block.takeoff) && r.home && !r.home.error && r.trip.each.length ? r.trip.each : [{ pts: r.route.pts }]; // the flight lines, battery by battery
  const waysOf = r => legsOf(r).flatMap(({ pts }, i, all) => oneOf(r.trip) !== null && oneOf(r.trip) !== i ? [] : [[pts[0], 'Out', OUT], [pts[pts.length - 1], 'Back', BACK]].map(([p, name, col]) => [p, all.length > 1 ? `${name} ${i + 1}` : name, col])); // the ways out and back that are shown: [where they meet the lines, name, colour]
  function build() {
    const walls = [], under = [], lines = [], over = [], parts = [], mission = checks.find(c => c.m.name === shown), blue = '#0b4f94';
    const put = (list, a, b, hex, wide, solid = 1) => list.push(...a, ...b, ...rgba(hex, solid), wide), path = (pts, hex, wide, faint) => { for (let i = 1; i < pts.length; i++) { if (!faint) put(under, pts[i - 1], pts[i], '#ffffff', wide + 2.4, 0.9); put(lines, pts[i - 1], pts[i], hex, wide, faint ? 0.3 : 1); } };
    for (const [b, s] of skins) if (!rows.some(r => r.block === b)) { gl.deleteTexture(s.tex); skins.delete(b); }
    for (const r of rows) {
      if (page.hides?.(r.block) && r.block !== lead()) continue;
      const strong = r.block === lead() && !r.plain, bold = r.block === lead() || !!page.also?.().includes(r.block), from = walls.length / 7;
      for (const ring of r.block.polys.flat()) {
        path(ring.map(p => place(p, r.h)), bold ? '#0b4f94' : '#3d78b0', bold ? 3 : 1.8);
        for (let i = 1; i < ring.length; i++) { // the wall from the block's edge down to the ground, or up to it in red where the ground is higher
          const [a, b] = [ring[i - 1], ring[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)), foot = Array.from({ length: n + 1 }, (_, k) => { const p = place([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], 0), g = groundAt(p[0], p[1]); return [p[0], p[1], g ?? r.h]; });
          const g0 = foot[0][2]; put(lines, place(a, r.h), foot[0], g0 > r.h ? '#e0252b' : blue, 1.3, strong ? 0.8 : 0.4);
          for (let k = 1; k <= n; k++) {
            const [p, q] = [foot[k - 1], foot[k]], hit = p[2] > r.h || q[2] > r.h, top = hit ? rgba('#e0252b', 0.6) : rgba('#146ec8', strong ? 0.3 : 0.14), low = hit ? top : rgba('#146ec8', strong ? 0.1 : 0.04);
            for (const [x, foot] of [[p, 0], [q, 0], [p, 1], [q, 0], [q, 1], [p, 1]]) walls.push(x[0], x[1], foot ? x[2] : r.h, ...(foot ? low : top));
          }
        }
      }
      parts.push({ r, strong, from, n: walls.length / 7 - from, skin: skinOf(r, bold), mid: place(middle(r.block), r.h) });
      if (strong && r.home && !r.home.error) { // the way there and the way home, at the RTH altitude
        const { z, climb } = r.home, up = z + climb, t = r.from || r.block.takeoff;
        for (const [p, , col] of waysOf(r)) { const [from, to] = col === OUT ? [t, p] : [p, t], side = r.trip.each.length > 1 ? 5 / (span(from, to) || 1) : 0, by = ([x, y]) => place([x + (to[1] - from[1]) * side, y - (to[0] - from[0]) * side], up); path([place(p, r.h), by(p), by(t), place(t, z)], col, 3.4); } // home from a break and out to it: side by side
      }
      if (strong && !mission) { legsOf(r).forEach((x, i) => path(x.pts.map(p => place(p, r.h)), LINES[i % 2], 1.5, oneOf(r.trip) !== null && oneOf(r.trip) !== i)); for (const [a, b] of r.route.pieces) put(over, place(a, r.h), place(b, r.h), '#e0252b', 5); }
    }
    if (mission?.path) { path(mission.path.map(([x, y, z]) => place([x, y], z)), '#0a7d2c', 2.2); for (const [a, b] of mission.bad) put(over, place(a, a[2]), place(b, b[2]), '#e0252b', 6); }
    buf.wall.set(walls); buf.line.set([...under, ...lines]); buf.over.set(over);
    built = { rows, picked: lead(), checks, shown, G, parts, mission, battery, also: page.also?.(), seen: page.seen, under: under.length / 11 };
  }

  // ---------- camera ----------

  function pose() {
    const W = canvas.width, H = canvas.height, sin = Math.sin(cam.turn), cos = Math.cos(cam.turn), dotp = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let tilt = cam.tilt, e;
    for (;; tilt += RAD) { // stays above the ground
      const flat = Math.cos(tilt) * cam.dist;
      e = [cam.x - sin * flat, cam.y - cos * flat, cam.z + Math.sin(tilt) * cam.dist];
      if (tilt > 88 * RAD || e[2] > (groundAt(e[0], e[1]) ?? -Infinity) + 6) break;
    }
    const c = Math.cos(tilt), s = Math.sin(tilt), f = [sin * c, cos * c, -s], r = [cos, -sin, 0], u = [sin * s, cos * s, c], o = [e[0] - cam.x, e[1] - cam.y, e[2] - cam.z], near = Math.min(50, Math.max(1, cam.dist * 0.005)), far = 8e4, k = (far + near) / (far - near), wide = HALF * W / H;
    const m = [[...r.map(v => v / wide), -dotp(r, o) / wide], [...u.map(v => v / HALF), -dotp(u, o) / HALF], [...f.map(v => v * k), -dotp(f, o) * k - 2 * far * near / (far - near)], [...f, -dotp(f, o)]], M = new Float32Array(16);
    m.forEach((row, i) => row.forEach((v, j) => { M[j * 4 + i] = v; }));
    return { e, f, r, u, m, M, W, H, near, tilt, wide, px: H / 2 / HALF };
  }
  function see(v, [x, y, z]) { // place on the canvas and distance; null behind the camera
    const p = [x - cam.x, y - cam.y, z - cam.z, 1], [a, b, , w] = v.m.map(r => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + r[3]);
    return w < v.near ? null : [(a / w + 1) / 2 * v.W, (1 - b / w) / 2 * v.H, w];
  }
  function clearTo(v, [x, y, z]) { // is there no ground between the camera and this place
    const d = [v.e[0] - x, v.e[1] - y, v.e[2] - z], long = Math.hypot(...d), n = Math.min(260, Math.ceil(long / 5));
    for (let i = 1; i < n; i++) { const t = (i / n) ** 1.5; if (t * long > 5 && z + d[2] * t < (groundAt(x + d[0] * t, y + d[1] * t) ?? -Infinity) - 1.5) return false; }
    return true;
  }
  function cast(v, d) { // how far along direction d the ground is hit; null: never
    let t = v.near, last = 0;
    const under = t => { const g = groundAt(v.e[0] + d[0] * t, v.e[1] + d[1] * t); return g === null ? null : v.e[2] + d[2] * t - g; };
    for (let i = 0; i < 4000 && t < 8e4; i++) {
      if (d[2] >= 0 && v.e[2] + d[2] * t > land.top) return null;
      const up = under(t);
      if (up !== null && up <= 0) { let [a, b] = [last, t]; for (let k = 0; k < 14; k++) { const m = (a + b) / 2, q = under(m); if (q !== null && q <= 0) b = m; else a = m; } return b; }
      last = t; t += up === null ? Math.max(8, t * 0.01) : Math.max(1.2, up * 0.35, t * 0.0008);
    }
    return null;
  }
  function ray(v, e) { // direction through the mouse
    const b = canvas.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width * 2 - 1) * v.wide, y = (1 - (e.clientY - b.top) / b.height * 2) * HALF, d = [0, 1, 2].map(i => v.f[i] + v.r[i] * x + v.u[i] * y), n = Math.hypot(...d);
    return d.map(q => q / n);
  }
  function aim(e) { // what is under the mouse: {at, block}. A block counts when its area at flight height is hit first
    const v = pose(), d = ray(v, e), t = cast(v, d), far = t ?? Infinity, at = t => [v.e[0] + d[0] * t + G.x0, v.e[1] + d[1] * t + G.y1];
    const hit = rows.filter(r => !page.hides?.(r.block) || r.block === lead()).map(r => ({ block: r.block, t: (r.h - v.e[2]) / d[2] })).filter(h => h.t > 0 && h.t < far && contains(h.block, at(h.t))).sort((a, b) => a.t - b.t)[0];
    return t === null && !hit ? null : { at: at(t ?? hit.t), block: hit?.block };
  }

  // ---------- drawing ----------

  function paint(u) {
    if (!G) return;
    if (land?.of !== G) { loadLand(); built = null; pics.of = null; }
    if (!built || built.rows !== rows || built.picked !== lead() || built.checks !== checks || built.shown !== shown || built.battery !== battery || built.also !== page.also?.() || built.seen !== page.seen) build();
    const c = $('gl'), v = pose(), { W, H } = v, at0 = [cam.x, cam.y, cam.z], use = p => { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.M, false, v.M); gl.uniform3fv(p.u.at0, at0); return p.u; };
    const from = performance.now(), w = coarse ? W >> 1 : W, h = coarse ? H >> 1 : H;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    wantPhoto(v);
    gl.viewport(0, 0, w, h); gl.clearColor(...SKY, 1); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ground: meshes around the point the camera looks at, each with cells twice as large as the one inside it
    let g = use(prog.ground), hole = [1, 1, 0, 0];
    const N = mesh.cells;
    const sheets = showPhoto ? [...pics.list.slice(0, 2), ...(pics.list.length < 2 ? [null] : []), ...(pics.list.length < 1 ? [null] : []), pics.all] : [];
    [0, 1, 2].forEach(i => { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_2D, sheets[i]?.tex || blank); gl.uniform1i(g[`T${i}`], 1 + i); gl.uniform4fv(g[`B${i}`], sheets[i]?.tex ? sheets[i].box : [0, 0, 0, 0]); });
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(g.Z, 0); gl.uniform1f(g.base, G.base); gl.uniform1ui(g.marks, land.marks); gl.uniform3fv(g.sky, SKY); gl.uniform1f(g.haze, Math.max(4000, cam.dist * 2.5)); gl.uniform1f(g.photo, showPhoto && photos.some(p => !p.off) ? 1 : 0); gl.bindVertexArray(mesh.vao);
    for (let i = Math.max(land.first, Math.min(land.levels.length - 1, Math.floor(Math.log2(cam.dist / N / 3.6)))); i < land.levels.length; i++) {
      const l = land.levels[i], s = l.cell, a = Math.round(cam.x / s) - N / 2, b = Math.round(-cam.y / s) - N / 2;
      gl.bindTexture(gl.TEXTURE_2D, l.tex); gl.uniform2i(g.first, a, b); gl.uniform4f(g.size, s, N, 6 * s + 4, 2 * G.step); gl.uniform4fv(g.hole, hole);
      gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_INT, 0);
      hole = [(a + 3.5) * s, -(b + N - 2.5) * s, (a + N - 2.5) * s, -(b + 3.5) * s]; // three cells narrower than the mesh: the two overlap, so no gap shows
      if (hole[0] <= 0 && hole[1] <= -G.h * G.cell && hole[2] >= G.w * G.cell && hole[3] >= 0) break;
    }

    // blocks: far ones first, because they are see-through
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    const away = p => Math.hypot(...p.map((q, i) => q - v.e[i]));
    for (const p of [...built.parts].sort((a, b) => away(b.mid) - away(a.mid))) {
      use(prog.wall); buf.wall.use(); gl.drawArrays(gl.TRIANGLES, p.from, p.n);
      g = use(prog.skin); gl.bindVertexArray(buf.none); gl.bindTexture(gl.TEXTURE_2D, p.skin.tex); gl.uniform1i(g.S, 0); gl.uniform4fv(g.box, p.skin.box); gl.uniform1f(g.z, p.r.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    g = use(prog.line); gl.uniform1f(g.near, v.near);
    const strokes = (b, from, fade) => { if (b.n > from) { b.use(from); gl.uniform1f(g.fade, fade); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.n - from); } };
    gl.uniform2f(g.px, W / u, H / u); // widths are in CSS pixels
    gl.depthFunc(gl.GREATER); strokes(buf.line, built.under, 0.25); gl.depthFunc(gl.LEQUAL); strokes(buf.line, 0, 1); // what is behind a ridge shows faintly
    gl.disable(gl.DEPTH_TEST); strokes(buf.over, 0, 1); gl.bindVertexArray(null);
    names(v, u);
    if (!coarse && tries < 4) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); if (tries++ && performance.now() - from > 150) { coarse = true; makeMesh(192); draw(); } } // waits until the picture is done: how long does one take here
  }

  function names(v, u) { // labels and points, on the canvas on top
    const taken = [], free = (x, y, text, size) => { const w = text.length * size * 0.62 * u, box = [x - w / 2, y - size * u, x + w / 2, y + 4 * u]; if (taken.some(t => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1])) return false; taken.push(box); return true; };
    const write = (p, text, up, size = 13, always = false) => { const s = see(v, p); if (s && s[0] > 0 && s[0] < v.W && s[1] > 0 && s[1] < v.H && (free(s[0], s[1] - up * u, text, size) || always)) label(text, s[0], s[1] - up * u, size); };
    const mark = (p, ...look) => { const s = see(v, p); if (s) dot(s[0], s[1], ...look); return s; }, onGround = ([x, y], z = 1) => { const p = place([x, y], 0); p[2] = (groundAt(p[0], p[1]) ?? cam.z) + z; return p; };
    ctx.clearRect(0, 0, v.W, v.H);
    const r = rows.find(r => r.block === lead()), home = r?.home && !r.home.error ? r.home : null;
    if (r) write(place(middle(r.block), r.h), `${r.block.name}  ${(r.h + r.n).toFixed(1)} m`, 8, 15, true);
    if (home) {
      const t = r.from || r.block.takeoff, on = oneOf(r.trip), top = place(home.way.at, home.way.z), h = home.way.z + (geoidAt(...home.way.at) ?? 0);
      const up = home.z + home.climb;
      legsOf(r).forEach(({ pts }, i) => { if (!i || on !== null && on !== i && on !== i - 1) return; const p = place(pts[0], r.h); mark(p, 8, BACK); mark(p, 4, OUT, '#fff', 1.5); write(p, `Battery ${i + 1}`, 14, 14, true); }); // where the next battery goes on
      for (const [p, name, col] of waysOf(r)) { const f = r.trip.each.length > 1 && col === BACK ? 0.42 : 0.7; write(place([t[0] + (p[0] - t[0]) * f, t[1] + (p[1] - t[1]) * f], up), name, 7, 14); } // nearer to the lines, away from the takeoff point
      write(place(t, up), `RTH altitude ${home.climb} m`, 10);
      mark(top, 5, '#fff', '#111'); write(top, `Highest on the way ${h.toFixed(0)} m`, 10);
    }
    if (r?.near && r.t.at) { const p = place(r.t.at, r.h); mark(p, 8, null, '#fff', 5); mark(p, 8, null, '#c0151b'); write(p, 'Worst spot', 14); }
    for (const s of takeoffs()) { if (s.list.every(b => page.hides?.(b) && b !== lead())) continue; const p = onGround(s.at), see1 = clearTo(v, p); mark(p, s.list.includes(lead()) ? 7 : 5, see1 ? '#111' : 'rgba(17,17,17,.35)'); if (see1 || s.list.includes(lead())) write(p, takeoffName(s), -18); }
    for (const b of rows) if (b !== r && !page.hides?.(b.block)) write(place(middle(b.block), b.h), b.block.name, 4);
    for (const p of points) { if (page.hides?.(p) && page.target?.() !== p) continue; const at = onGround(p.at), s = see(v, at); if (!s || s[2] > 5000 && page.target?.() !== p || s[0] < 0 || s[0] > v.W || s[1] < 0 || s[1] > v.H || page.target?.() !== p && !clearTo(v, at)) continue; const big = page.target?.() === p; dot(s[0], s[1], big ? 9 : 4.5, p.mark ? '#d81b7a' : '#ffe14d', p.mark ? '#fff' : '#111', big ? 3 : 1.5); if (big || s[2] < 2500) write(at, p.name, big ? 15 : 9, big ? 16 : 12, big); }
    for (const s of page.spots?.() || []) { const p = onGround(s.at); mark(p, ...s.look); if (s.name) write(p, s.name, 13, 13, true); }
    if (conv && !($('p-conv')?.hidden ?? true)) { const p = onGround(conv.at); mark(p, 7, '#fff', '#111'); write(p, conv.name || 'This position', 13); }
    ctx.save(); ctx.translate(46 * u, v.H - 70 * u); ctx.rotate(-cam.turn); // north
    ctx.beginPath(); ctx.moveTo(0, -20 * u); ctx.lineTo(8 * u, 8 * u); ctx.lineTo(0, 3 * u); ctx.lineTo(-8 * u, 8 * u); ctx.closePath(); ctx.lineWidth = 4 * u; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.fillStyle = '#111'; ctx.fill(); ctx.restore();
    label('N', 46 * u - Math.sin(cam.turn) * 31 * u, v.H - 65 * u - Math.cos(cam.turn) * 31 * u, 13);
  }

  // ---------- mouse, fingers, keys ----------

  const held = new Map();
  let travel = 0, moving = false, many = false, finger = false; // finger: on a phone, where one finger moves the ground, as on the flat map
  const limit = () => { cam.tilt = Math.min(89 * RAD, Math.max(2 * RAD, cam.tilt)); cam.dist = Math.min(4e4, Math.max(40, cam.dist)); };
  function slide(dx, dy) { // the ground follows the mouse
    const v = pose(), k = cam.dist / v.px * dpr(), side = -dx * k, ahead = dy * k / Math.max(0.3, Math.sin(v.tilt));
    cam.x += v.r[0] * side + Math.sin(cam.turn) * ahead; cam.y += v.r[1] * side + Math.cos(cam.turn) * ahead;
  }
  function settle() { // after moving, turn around what is now in the middle of the picture
    const v = pose(), t = cast(v, v.f);
    if (t === null || t > 3e4) return;
    [cam.x, cam.y, cam.z] = v.e.map((q, i) => q + v.f[i] * t); cam.dist = t; cam.tilt = v.tilt;
  }
  function zoomAt(k, e) { // the place under the mouse stays where it is
    const v = pose(), d = e ? ray(v, e) : v.f, t = cast(v, d) ?? cam.dist, p = v.e.map((q, i) => q + d[i] * t);
    if (cam.dist * k > 4e4 || cam.dist * k < 40) return;
    cam.tilt = v.tilt; cam.x = p[0] + (cam.x - p[0]) * k; cam.y = p[1] + (cam.y - p[1]) * k; cam.z = p[2] + (cam.z - p[2]) * k; cam.dist *= k;
    draw();
  }
  canvas.addEventListener('pointerdown', e => {
    if (!api.on) return;
    canvas.setPointerCapture(e.pointerId);
    if (!held.size) { travel = 0; many = false; finger = !!page.turns && e.pointerType !== 'mouse'; moving = finger || !!e.button || e.shiftKey || e.ctrlKey; } else many = true;
    held.set(e.pointerId, e);
  });
  let asked = false;
  canvas.addEventListener('pointermove', e => {
    if (!api.on) return;
    const old = held.get(e.pointerId);
    if (!old) { if (e.pointerType === 'mouse' && !asked) { asked = true; requestAnimationFrame(() => { asked = false; const a = api.on && aim(e); if (a) { readout(a.at); page.hover(a.at); } }); } return; }
    const dx = e.clientX - old.clientX, dy = e.clientY - old.clientY;
    travel += Math.hypot(dx, dy); held.set(e.pointerId, e);
    if (held.size === 2) { // two fingers: zoom and move
      const other = [...held.values()].find(f => f.pointerId !== e.pointerId), far = f => Math.max(1, Math.hypot(f.clientX - other.clientX, f.clientY - other.clientY));
      cam.dist *= far(old) / far(e);
      if (finger) { const way = f => Math.atan2(f.clientY - other.clientY, f.clientX - other.clientX), by = way(e) - way(old); cam.turn -= Math.atan2(Math.sin(by), Math.cos(by)); cam.tilt = pose().tilt + dy * 0.004; } // pinch, turn, and both fingers up or down to look flatter or steeper
      else slide(dx / 2, dy / 2);
    } else if (travel < (finger ? 7 : 4)) return; else if (moving || many) slide(dx, dy); else { cam.turn = (cam.turn + dx * 0.006) % (2 * Math.PI); cam.tilt = pose().tilt + dy * 0.006; }
    limit(); draw();
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => {
    if (!api.on || !held.delete(e.pointerId) || held.size) return;
    if (travel < (finger ? 7 : 4) && type === 'pointerup' && (!moving || finger || (e.shiftKey || e.ctrlKey) && !e.button) && !many) { const a = aim(e); if (a) tap(a.at, a.block, e.shiftKey || e.ctrlKey || e.metaKey); } else if (moving || many) settle();
    draw();
  });
  canvas.addEventListener('wheel', e => { if (api.on) zoomAt(Math.exp(e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e); }, { passive: true });
  canvas.addEventListener('keydown', e => {
    const step = { ArrowLeft: [-0.09, 0], ArrowRight: [0.09, 0], ArrowUp: [0, 0.07], ArrowDown: [0, -0.07] }[e.key];
    if (!api.on || !step && !/^[-+=]$/.test(e.key)) return;
    e.preventDefault();
    if (step) { cam.turn += step[0]; cam.tilt = pose().tilt + step[1]; limit(); draw(); } else zoomAt(e.key === '-' ? 1.25 : 0.8);
  });
  $('gl').addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; if (api.on) { flat(); say(['The graphics card stopped the 3D view. Open it again']); } });

  const api = {
    on: false, why: '', cam,
    open(box) { // false when it cannot be shown; `why` then says why
      try { if (!gl) start(); if (land?.of !== G) loadLand(); } catch (e) { gl = null; api.why = e.message; return false; }
      api.on = true; page.solid = api; $('gl').hidden = false; canvas.setAttribute('aria-label', '3D view. Arrow keys turn it, plus and minus zoom');
      api.look(box);
      return true;
    },
    close() {
      api.on = false; page.solid = null; held.clear(); $('gl').hidden = true; canvas.setAttribute('aria-label', 'Map');
      if (G) { view.x = cam.x + G.x0; view.y = cam.y + G.y1; view.s = Math.min(12, Math.max(0.005, canvas.height / (2 * HALF * cam.dist))); }
    },
    look([a, b, c, d], ground) { // turns to a box in map coordinates. ground: to its ground, also when a block flies over it
      const r = rows.find(r => r.block === lead()), m = r && middle(r.block), over = !ground && m && m[0] >= a && m[0] <= c && m[1] >= b && m[1] <= d;
      cam.x = (a + c) / 2 - G.x0; cam.y = (b + d) / 2 - G.y1; const g = groundAt(cam.x, cam.y) ?? r?.t.med ?? land.top;
      cam.z = over ? (Math.min(g, r.h) + r.h) / 2 : g; cam.dist = (Math.max(c - a, d - b) * 1.3 + 250) / (2 * HALF); limit(); draw();
    },
    zoom: k => zoomAt(1 / k), aim,
    pixels(a, b) { const v = pose(), [p, q] = [a, b].map(p => { const s = place(p, 0); s[2] = groundAt(s[0], s[1]) ?? cam.z; return see(v, s); }); return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) / dpr() : Infinity; },
    paint,
  };
  return api;
})();
