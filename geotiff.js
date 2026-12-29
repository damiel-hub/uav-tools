'use strict';
// Reads GeoTIFFs straight from disk. Only the parts that are needed are loaded, so a file of several GB is fine.
// Classic and BigTIFF; tiles or strips; no compression, LZW, Deflate or PackBits; JPEG for photos; predictors 2 and 3.

const TIFF_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };

async function openTiff(file) {
  const read = async (at, n) => new DataView(await file.slice(at, at + n).arrayBuffer());
  const head = await read(0, 16), order = head.byteLength >= 8 ? head.getUint16(0) : 0, le = order === 0x4949;
  if (!le && order !== 0x4d4d) throw new Error('This is not a TIFF file');
  const big = head.getUint16(2, le) === 43, word = (v, p) => big ? Number(v.getBigUint64(p, le)) : v.getUint32(p, le);
  const levels = [];
  for (let at = word(head, big ? 8 : 4); at && levels.length < 40;) {
    const n = big ? Number((await read(at, 8)).getBigUint64(0, le)) : (await read(at, 2)).getUint16(0, le), row = big ? 20 : 12;
    const v = await read(at + (big ? 8 : 2), n * row + (big ? 8 : 4)), tag = {};
    for (let i = 0; i < n; i++) {
      const p = i * row, type = v.getUint16(p + 2, le), count = word(v, p + 4), size = TIFF_SIZE[type] || 1, here = p + (big ? 12 : 8);
      const inline = size * count <= (big ? 8 : 4), d = inline ? v : await read(word(v, here), size * count), q = inline ? here : 0;
      const one = k => { const o = q + k * size; switch (type) {
        case 3: return d.getUint16(o, le); case 4: case 13: return d.getUint32(o, le); case 5: return d.getUint32(o, le) / d.getUint32(o + 4, le);
        case 8: return d.getInt16(o, le); case 9: return d.getInt32(o, le); case 11: return d.getFloat32(o, le); case 12: return d.getFloat64(o, le);
        case 16: case 18: return Number(d.getBigUint64(o, le)); case 17: return Number(d.getBigInt64(o, le)); default: return d.getUint8(o); } };
      tag[v.getUint16(p, le)] = Array.from({ length: count }, (_, k) => one(k));
    }
    const get = (id, other) => tag[id]?.[0] ?? other, w = get(256), h = get(257), tiled = !!tag[322];
    const tw = tiled ? get(322) : w, th = tiled ? get(323) : Math.min(h, get(278, h));
    levels.push({ tag, w, h, tw, th, tiled, across: Math.ceil(w / tw), down: Math.ceil(h / th), off: tag[324] || tag[273], len: tag[325] || tag[279], comp: get(259, 1), pred: get(317, 1),
      bands: get(277, 1), bits: get(258, 1), kind: get(339, 1), planar: get(284, 1) === 2, colour: get(262, 1), jpeg: tag[347], mask: !!(get(254, 0) & 4) });
    at = word(v, n * row);
  }
  const main = levels[0], t = { file, le, levels: levels.filter(l => !l.mask && l.bands === main.bands && l.bits === main.bits), ...place(main) };
  for (const l of t.levels) l.res = [t.res[0] * main.w / l.w, t.res[1] * main.h / l.h]; // overviews cover the same ground with fewer pixels
  t.nodata = main.tag[42113] ? parseFloat(String.fromCharCode(...main.tag[42113])) : null;
  return t;
}

function place(l) { // where the picture sits on the ground: {x0, y1, res, epsg, crs}
  const { 33550: scale, 33922: tie, 34264: m, 34735: keys = [], 34736: nums = [] } = l.tag, geo = {};
  for (let i = 4; i + 3 < keys.length; i += 4) geo[keys[i]] = keys[i + 1] === 34736 ? nums[keys[i + 3]] : keys[i + 1] === 0 ? keys[i + 3] : null;
  let x0, y1, res;
  if (scale && tie) { res = [scale[0], scale[1]]; x0 = tie[3] - tie[0] * res[0]; y1 = tie[4] + tie[1] * res[1]; }
  else if (m && !m[1] && !m[4]) { res = [m[0], -m[5]]; x0 = m[3]; y1 = m[7]; }
  else throw new Error('This TIFF has no map position');
  if (geo[1025] === 2) { x0 -= res[0] / 2; y1 += res[1] / 2; } // values stand for points, not areas
  const own = geo[3075] === 1 && geo[3080] !== undefined ? { lon0: geo[3080], k0: geo[3092] ?? 1, fe: geo[3082] ?? 0, fn: geo[3083] ?? 0 } : null;
  return { x0, y1, res, epsg: geo[1024] === 2 ? geo[2048] || 4326 : geo[3072] || 0, geographic: geo[1024] === 2, own };
}

function unLzw(src, size) {
  const out = new Uint8Array(size), before = new Int16Array(4096).fill(-1), last = new Uint8Array(4096), long = new Uint16Array(4096).fill(1);
  for (let i = 0; i < 256; i++) last[i] = i;
  let bit = 0, width = 9, next = 258, old = -1, o = 0;
  while (o < size && bit >> 3 < src.length) {
    const p = bit >> 3, code = (src[p] << 16 | (src[p + 1] || 0) << 8 | (src[p + 2] || 0)) >> 24 - width - (bit & 7) & (1 << width) - 1;
    bit += width;
    if (code === 257) break;
    if (code === 256) { width = 9; next = 258; old = -1; continue; }
    const known = code < next, from = known ? code : old; // a code that is not in the table yet repeats the last string plus its first byte
    if (from < 0) break;
    for (let k = from, q = o + long[from]; k >= 0; k = before[k]) out[--q] = last[k];
    const first = out[o], n = long[from] + (known ? 0 : 1);
    if (!known) out[o + n - 1] = first;
    if (old >= 0 && next < 4096) { before[next] = old; last[next] = first; long[next] = long[old] + 1; next++; }
    if (next === (1 << width) - 1 && width < 12) width++;
    o += n; old = code;
  }
  return out;
}

function unPackBits(src, size) {
  const out = new Uint8Array(size);
  for (let i = 0, o = 0; i < src.length && o < size;) {
    const n = src[i++] << 24 >> 24;
    if (n >= 0) { out.set(src.subarray(i, Math.min(i + n + 1, i + size - o)), o); i += n + 1; o += n + 1; } else if (n > -128) { out.fill(src[i++], o, o + 1 - n); o += 1 - n; }
  }
  return out;
}

const PLAIN = { 1: { 8: Uint8Array, 16: Uint16Array, 32: Uint32Array }, 2: { 8: Int8Array, 16: Int16Array, 32: Int32Array }, 3: { 32: Float32Array, 64: Float64Array } };

async function decodeTile(t, l, raw, rows, bands) { // raw bytes of one tile or strip → numbers, bands side by side for each pixel
  const { tw, bits, pred, comp } = l, bytes = bits / 8, size = tw * rows * bands * bytes, Type = PLAIN[l.kind === 4 ? 1 : l.kind]?.[bits];
  if (!Type) throw new Error(`Cannot read ${bits}-bit values of this kind`);
  let b;
  if (comp === 1) b = raw.slice();
  else if (comp === 8 || comp === 32946) b = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  else if (comp === 5) b = unLzw(raw, size);
  else if (comp === 32773) b = unPackBits(raw, size);
  else throw new Error(`Cannot read this compression (${{ 7: 'JPEG', 34887: 'LERC', 50000: 'ZSTD', 50001: 'WebP' }[comp] || comp}). Save it again with LZW or Deflate`);
  if (b.length < size) { const all = new Uint8Array(size); all.set(b); b = all; }
  const line = tw * bands;
  if (pred === 3) { // bytes of each row were split into planes and stored as differences
    const out = new Uint8Array(size);
    for (let r = 0; r < rows; r++) {
      const at = r * line * bytes;
      for (let k = at + bands; k < at + line * bytes; k++) b[k] += b[k - bands];
      for (let c = 0; c < line; c++) for (let q = 0; q < bytes; q++) out[at + c * bytes + bytes - 1 - q] = b[at + q * line + c];
    }
    return new Type(out.buffer, 0, line * rows);
  }
  if (!t.le && bytes > 1) for (let k = 0; k < size; k += bytes) b.subarray(k, k + bytes).reverse();
  if (pred === 2) {
    const v = new PLAIN[1][Math.min(32, bits)](b.buffer, 0, line * rows);
    for (let r = 0; r < rows; r++) for (let k = r * line + bands; k < (r + 1) * line; k++) v[k] += v[k - bands];
  }
  return new Type(b.buffer, b.byteOffset, line * rows);
}

async function* readTiles(t, l, box, only = 0) { // tiles touching box [col, row, col, row]: {c, r, w, h, tw, data, bands}. Numbers of band `only` when bands are stored apart
  const bands = l.planar ? 1 : l.bands, want = [];
  for (let r = Math.max(0, Math.floor(box[1] / l.th)); r < Math.min(l.down, Math.ceil(box[3] / l.th)); r++)
    for (let c = Math.max(0, Math.floor(box[0] / l.tw)); c < Math.min(l.across, Math.ceil(box[2] / l.tw)); c++) {
      const i = (l.planar ? only * l.across * l.down : 0) + r * l.across + c;
      if (l.off[i] && l.len[i]) want.push({ c, r, at: l.off[i], n: l.len[i] });
    }
  for (let i = 0; i < want.length;) { // neighbours on disk are read together, or thousands of one-row strips would take minutes
    let j = i + 1;
    while (j < want.length && want[j].at === want[j - 1].at + want[j - 1].n && want[j].at + want[j].n - want[i].at < 8e6) j++;
    const start = want[i].at, chunk = new Uint8Array(await t.file.slice(start, want[j - 1].at + want[j - 1].n).arrayBuffer());
    const rows = r => l.tiled ? l.th : Math.min(l.th, l.h - r * l.th);
    for (let k = i; k < j; k += 16) {
      const batch = want.slice(k, Math.min(j, k + 16)), done = await Promise.all(batch.map(q => decodeTile(t, l, chunk.subarray(q.at - start, q.at - start + q.n), rows(q.r), bands)));
      for (const [m, q] of batch.entries()) yield { c: q.c * l.tw, r: q.r * l.th, w: Math.min(l.tw, l.w - q.c * l.tw), h: Math.min(rows(q.r), l.h - q.r * l.th), tw: l.tw, data: done[m], bands };
    }
    i = j;
  }
}
