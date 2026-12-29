'use strict';
// Pages for the scrapbook, as a Word file or a PDF: for each river a map with its flight blocks, their heights and its GCPs, and a table to fill in on site.

const SHEET = { w: 16.4, h: 20.6 }, DOTS = 230 / 2.54; // largest size of a map with its frame (cm), and how fine it is printed (dots per cm)
const nice = (v, list) => { const p = 10 ** Math.floor(Math.log10(v)); return (list.find(q => q * p >= v * 0.999) || 10) * p; };

async function photoOnto(g, left, top, m, W, H) { // the orthophoto, for a picture of W x H dots of m metres
  if (!photos) return;
  const fine = [...photos.levels].sort((a, b) => b.res - a.res).find(l => l.res <= m * 1.3) || photos.levels.reduce((a, b) => b.res < a.res ? b : a, { res: Infinity }), hit = (x, y, w, h) => x < left + W * m && x + w > left && y > top - H * m && y - h < top;
  for (const [x, y, w, h, data] of [...(photos.all?.[4] ? [photos.all] : []), ...(fine.tiles || []).map(([x, y, t]) => [x, y, fine.size, fine.size, t])]) if (hit(x, y, w, h)) {
    const img = await createImageBitmap(data); g.drawImage(img, (x - left) / m, (top - y) / m, w / m + 0.5, h / m + 0.5); img.close();
  }
}
async function mapSheet({ list, areas, photo }) { // list: points; areas: planned blocks → {data: JPEG, w, h: size in cm}. A map that is much wider than high is turned, so that it fills the page
  const boxes = [...list.map(p => [...p.at, ...p.at]), ...areas.map(r => r.block.box), ...areas.flatMap(r => r.block.takeoff ? [[...r.block.takeoff, ...r.block.takeoff]] : [])], all = join(boxes), space = Math.max(80, 0.07 * Math.max(all[2] - all[0], all[3] - all[1])), box = grow(all, space), [wide, high] = [box[2] - box[0], box[3] - box[1]], turned = wide > high * 1.25;
  const edge = { left: 0.95, right: 0.3, top: 0.3, bottom: 0.75 }, room = turned ? [SHEET.h - edge.left - edge.right, SHEET.w - edge.top - edge.bottom] : [SHEET.w - edge.left - edge.right, SHEET.h - edge.top - edge.bottom]; // cm
  const scale = nice(Math.max(wide / room[0], high / room[1]) * 100, [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 7.5]), size = [room[0], Math.min(room[1], Math.max(high / scale * 100, room[0] * 0.65))].map(Math.fround); // 1 : scale. The map is as wide as the page
  const m = scale / 100 / DOTS, W = Math.round(size[0] * DOTS), H = Math.round(size[1] * DOTS), cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2, left = cx - W * m / 2, top = cy + H * m / 2, X = x => (x - left) / m, Y = y => (top - y) / m, pt = DOTS * 2.54 / 72; // pt: dots per point of type
  const map = new OffscreenCanvas(W, H), g = map.getContext('2d'); g.fillStyle = '#e3e5e6'; g.fillRect(0, 0, W, H);
  if (G) g.putImageData(relief(W, H, left, top, m), 0, 0);
  if (photo) await photoOnto(g, left, top, m, W, H);
  const step = nice(Math.min(W, H) * m / 5, [1, 2, 2.5, 5]), ticks = (from, to) => { const out = []; for (let v = Math.ceil(from / step) * step; v <= to; v += step) out.push(v); return out; }, es = ticks(left, left + W * m), ns = ticks(top - H * m, top);
  g.strokeStyle = 'rgba(0,0,0,.75)'; g.lineWidth = 0.6 * pt; g.beginPath(); for (const e of es) { g.moveTo(X(e), 0); g.lineTo(X(e), H); } for (const n of ns) { g.moveTo(0, Y(n)); g.lineTo(W, Y(n)); } g.stroke();

  const used = list.map(p => [X(p.at[0]) - 4 * pt, Y(p.at[1]) - 4 * pt, X(p.at[0]) + 4 * pt, Y(p.at[1]) + 4 * pt]), lap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const hides = b => used.reduce((s, u) => s + lap(u, b), 0) + 9 * ((b[2] - b[0]) * (b[3] - b[1]) - lap(b, [2, 2, W - 2, H - 2])); // how much a label at this place would cover, or lose at the edge
  const write = (text, spots, px, colour, from) => { // at the first of these places [x, y] where nothing is, else where it covers least. from: the spot it belongs to, which gets a line to it when it had to go further away
    g.font = `600 ${px}px "Segoe UI",system-ui,sans-serif`; const w = g.measureText(text).width, boxAt = ([x, y]) => [x - w / 2 - 2, y - px * 0.62, x + w / 2 + 2, y + px * 0.62];
    let at = null, least = Infinity; for (const q of spots(w, px)) { const v = hides(boxAt(q)); if (v < least) { least = v; at = q; if (v < 1) break; } }
    const b = boxAt(at); used.push(b);
    if (from) { const to = [Math.max(b[0], Math.min(b[2], from[0])), Math.max(b[1], Math.min(b[3], from[1]))]; if (Math.hypot(to[0] - from[0], to[1] - from[1]) > 9 * pt) for (const [wide, c] of [[1.8 * pt, '#fff'], [0.7 * pt, '#222']]) { g.beginPath(); g.moveTo(...from); g.lineTo(...to); g.lineWidth = wide; g.strokeStyle = c; g.stroke(); } }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 2.6 * pt; g.strokeStyle = '#fff'; g.strokeText(text, ...at); g.fillStyle = colour; g.fillText(text, ...at);
  };
  const beside = (x, y) => (w, h) => [1, 3.2, 5.5].flatMap(far => [[1, -1], [1, 0], [1, 1], [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1]].map(([a, b]) => [x + a * (w / 2 + (b ? 3 : 5) * pt * far), y + b * (h / 2 + (a ? 1.5 : 4) * pt * far)])); // around a spot, close to it first
  areas.forEach((r, i) => { // neighbours in different colours
    g.beginPath(); for (const ring of r.block.polys.flat()) ring.forEach((p, k) => g[k ? 'lineTo' : 'moveTo'](X(p[0]), Y(p[1]))); g.lineJoin = 'round'; g.lineWidth = 2.2 * pt; g.strokeStyle = i % 2 ? '#d7191c' : '#2b7bba'; g.stroke();
  });
  const tight = spacing(list) / m / pt < 22; for (const p of list) { const q = [X(p.at[0]), Y(p.at[1])]; write(p.name, beside(...q), (tight ? 6.5 : 8) * pt, '#222', q); }
  areas.forEach((r, i) => { // name and height beside the block, well away from the other blocks
    const ring = r.block.polys[0][0], mid = middle(r.block), away = [];
    for (let k = 1; k < ring.length; k++) for (let q = 0.1; q < 1; q += 0.2) { const p = [ring[k - 1][0] + (ring[k][0] - ring[k - 1][0]) * q, ring[k - 1][1] + (ring[k][1] - ring[k - 1][1]) * q], d = [p[0] - mid[0], p[1] - mid[1]], l = Math.hypot(...d) || 1; away.push([p, d.map(v => v / l)]); }
    away.sort((a, b) => Math.abs(b[1][0]) - Math.abs(a[1][0])); // left or right of it, if that is possible
    write(`${r.name}  EH ${(r.h + r.n).toFixed(0)} m`, (w, h) => { const all = away.map(([p, d]) => [X(p[0]) + d[0] * (w / 2 + 6 * pt), Y(p[1]) - d[1] * (h / 2 + 6 * pt)]), ends = ([x, y]) => [-0.5, 0, 0.5].map(q => [left + (x + q * w) * m, top - y * m]), apart = q => Math.min(3, Math.floor(Math.min(...areas.filter(b => b !== r).flatMap(b => ends(q).map(p => contains(b.block, p) ? 0 : toEdge(b.block, p).dist)), 1e9) / m / (12 * pt))), off = all.filter(q => !ends(q).some(p => contains(r.block, p) || areas.some(b => contains(b.block, p)))); return (off.length ? off : all).map(q => [q, apart(q)]).sort((a, b) => b[1] - a[1]).map(q => q[0]); }, 9.5 * pt, i % 2 ? '#c3141a' : '#1c68a6');
  });

  for (const at of new Set(areas.flatMap(r => r.block.takeoff ? [r.block.takeoff.join()] : []))) { const [x, y] = at.split(',').map(Number); g.beginPath(); g.arc(X(x), Y(y), 5 * pt, 0, 7); g.fillStyle = '#111'; g.fill(); g.lineWidth = 1.2 * pt; g.strokeStyle = '#fff'; g.stroke(); used.push([X(x) - 5 * pt, Y(y) - 5 * pt, X(x) + 5 * pt, Y(y) + 5 * pt]); write('Takeoff', beside(X(x), Y(y)), 8 * pt, '#111', [X(x), Y(y)]); }
  for (const p of list) { g.beginPath(); g.arc(X(p.at[0]), Y(p.at[1]), 3.1 * pt, 0, 7); g.fillStyle = '#dc1f26'; g.fill(); g.lineWidth = 0.8 * pt; g.strokeStyle = '#3d0b0d'; g.stroke(); } // last, so that no label hides a point
  // north, and a bar for the scale, in the corner with the least in it
  const bar = nice(W * m / 7, [1, 2, 5]), bw = bar / m, cw = bw + 3 * 10 * pt, ch = 26 * pt, corners = [[6 * pt, H - ch - 6 * pt], [W - cw - 6 * pt, H - ch - 6 * pt], [6 * pt, 6 * pt], [W - cw - 6 * pt, 6 * pt]], [kx, ky] = corners.reduce((a, b) => { const n = ([x, y]) => used.filter(u => u[0] < x + cw && u[2] > x && u[1] < y + ch && u[3] > y).length; return n(b) < n(a) ? b : a; });
  g.fillStyle = 'rgba(255,255,255,.88)'; g.fillRect(kx, ky, cw, ch); g.fillStyle = '#111'; g.fillRect(kx + 6 * pt, ky + ch - 8 * pt, bw, 2.2 * pt); g.font = `600 ${8 * pt}px "Segoe UI",system-ui,sans-serif`; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillText(`${distText(bar)}   1:${scale.toLocaleString('en')}`, kx + 6 * pt, ky + ch - 12 * pt);
  const nx = kx + cw - 9 * pt; g.beginPath(); g.moveTo(nx, ky + 4 * pt); g.lineTo(nx + 4 * pt, ky + 15 * pt); g.lineTo(nx, ky + 12.5 * pt); g.lineTo(nx - 4 * pt, ky + 15 * pt); g.closePath(); g.fill(); g.textAlign = 'center'; g.fillText('N', nx, ky + 23 * pt);

  // the frame, black and white from line to line, with the coordinates outside
  const [L, T] = [edge.left, edge.top].map(v => Math.round(v * DOTS)), FW = W + Math.round((edge.left + edge.right) * DOTS), FH = H + Math.round((edge.top + edge.bottom) * DOTS), sheet = new OffscreenCanvas(FW, FH), s = sheet.getContext('2d'), f = 4.2 * pt;
  s.fillStyle = '#fff'; s.fillRect(0, 0, FW, FH); s.fillStyle = '#111'; s.fillRect(L - f - 1.2 * pt, T - f - 1.2 * pt, W + 2 * (f + 1.2 * pt), H + 2 * (f + 1.2 * pt)); s.fillStyle = '#fff'; s.fillRect(L - f - 0.4 * pt, T - f - 0.4 * pt, W + 2 * (f + 0.4 * pt), H + 2 * (f + 0.4 * pt));
  s.fillStyle = '#111'; const even = v => Math.round(v / step) % 2 === 0;
  for (const e of [es[0] - step, ...es]) if (even(e)) { const a = Math.max(0, X(e)), b = Math.min(W, X(e + step)); if (b > a) { s.fillRect(L + a, T - f, b - a, f); s.fillRect(L + a, T + H, b - a, f); } }
  for (const n of [ns[0] - step, ...ns]) if (even(n)) { const a = Math.max(0, Y(n + step)), b = Math.min(H, Y(n)); if (b > a) { s.fillRect(L - f, T + a, f, b - a); s.fillRect(L + W, T + a, f, b - a); } }
  s.drawImage(map, L, T); s.strokeStyle = '#111'; s.lineWidth = 0.8 * pt; s.strokeRect(L, T, W, H);
  s.font = `${8.5 * pt}px "Times New Roman",serif`; s.textAlign = 'center'; s.textBaseline = 'top'; for (const e of es) if (X(e) > 14 * pt && X(e) < W - 14 * pt) s.fillText(e.toFixed(0), L + X(e), T + H + f + 4 * pt);
  s.textBaseline = 'bottom'; for (const n of ns) if (Y(n) > 14 * pt && Y(n) < H - 14 * pt) { s.save(); s.translate(L - f - 3.5 * pt, T + Y(n)); s.rotate(-Math.PI / 2); s.fillText(n.toFixed(0), 0, 0); s.restore(); }
  let out = sheet; if (turned) { out = new OffscreenCanvas(FH, FW); const q = out.getContext('2d'); q.translate(0, FW); q.rotate(-Math.PI / 2); q.drawImage(sheet, 0, 0); }
  return { data: new Uint8Array(await (await out.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer()), dots: [out.width, out.height], w: out.width / DOTS, h: out.height / DOTS, scale, turned };
}

// ---------- which blocks go with which GCPs ----------

function bookParts(only) { // [{title, label, list, areas}]: the groups of GCPs with the blocks around them. only: one group, or null for all
  const all = groups(), parts = new Map(all.map(g => [g.key, { ...g, title: titles[g.key] || g.label, areas: [] }])), rest = [];
  for (const r of [...rows].sort(byName)) {
    const score = g => g.list.filter(p => contains(r.block, p.at) || toEdge(r.block, p.at).dist < 30).length, far = g => Math.min(...g.list.map(p => span(p.at, middle(r.block)))), most = all.map(g => [g, score(g)]).sort((a, b) => b[1] - a[1])[0], same = all.find(g => g.key === groupOf(r.name)), near = [...all].sort((a, b) => far(a) - far(b))[0];
    const g = same || (most?.[1] ? most[0] : near && far(near) < 1000 ? near : null); if (g) parts.get(g.key).areas.push(r); else rest.push(r);
  }
  const out = [...parts.values()].filter(g => only === null || g.key === only); if (rest.length && only === null) out.push({ key: '-', title: 'Flight blocks', label: 'Flight blocks', list: [], areas: rest });
  return out;
}

// ---------- what stands on the pages ----------

const COLUMNS = [['點號', 1500], ['E (預計)', 1900], ['N (預計)', 1900], ['E (實際)', 2100], ['N (實際)', 2100]], FULL = COLUMNS.reduce((s, c) => s + c[1], 0); // of the table, with their widths in twentieths of a point: planned positions, and room for the real ones
const perPage = n => Math.ceil(n / Math.ceil(n / 40)), lineHigh = n => Math.min(400, Math.floor(14400 / (perPage(n) + 2)) - 20); // lines of the table on a page, up to 40, and how high they are, in the same unit, without the 20 of the ruling
async function bookPages(parts, tell) { // for each river: {label, title, sheet: the map, lines: below it, notes: in red, table: its heading, rows}
  const book = [];
  for (const [i, g] of parts.entries()) {
    const gap = spacing(g.list), about = gap && Math.round(gap / 10) * 10, flown = g.areas.length > 0, up = g.areas.map(r => r.n), lo = Math.min(...up), hi = Math.max(...up), N = hi - lo < 0.2 ? ((lo + hi) / 2).toFixed(1) : `(${lo.toFixed(1)} to ${hi.toFixed(1)})`;
    await tell(`${g.label}, map ${i + 1} of ${parts.length}`);
    book.push({
      label: g.label, title: g.list.length ? `${g.title} (${g.list[0].name} - ${g.list[g.list.length - 1].name})` : g.title, sheet: await mapSheet({ list: g.list, areas: g.areas, photo: !flown }), // without flight blocks the photo shows best where the points are
      lines: flown ? [`地圖上的飛行高度是橢球高 EH，正高 OH = EH - ${N} m`, `Flight heights are ellipsoidal (EH). OH = EH - ${N} m`] : [],
      notes: !g.list.length ? [] : ['備註1:點位為參考值，方便現地實驗的初步定位參考和有效溝通', ...(about ? [`備註2:兩點之間距離約${about}公尺`] : []), 'Note 1: The point positions are reference values, intended to facilitate preliminary positioning for field experiments and effective communication.', ...(about ? [`Note 2: The distance between two points is approximately ${about} meters.`] : [])],
      table: g.title === g.label ? `${g.label} (${proj.name})` : `${g.title} (${g.label})`, rows: g.list.map(p => [p.name, p.at[0].toFixed(0), p.at[1].toFixed(0)]),
    });
  }
  return book;
}

// ---------- the PDF ----------

async function pdfFile(book) {
  const pdf = newPdf(`Scrapbook: ${book.map(b => b.title).join(', ')}`), M = 56.7, middle = A4[0] / 2, cm = 72 / 2.54;
  for (const b of book) {
    const p = pdf.page(), w = b.sheet.w * cm, h = b.sheet.h * cm; let y = M + 13;
    await p.text(b.title, middle, y, { size: 14, bold: true, align: 'center' }); y += 9;
    p.picture(pdf.jpeg(b.sheet.data, ...b.sheet.dots), middle - w / 2, y, w, h); y += h + 14;
    for (const t of b.lines) { await p.text(t, middle, y, { size: 9.5, align: 'center' }); y += 12.5; }
    y += 2; for (const t of b.notes) for (const [i, part] of pdf.wrap(t, 9.5, A4[0] - 2 * M - 78).entries()) { if (!i) await p.text('\u2022', M + 30, y + 0.8, { size: 13, colour: '#ee0000' }); await p.text(part, M + 48, y, { size: 9.5, colour: '#ee0000' }); y += 12.5; }
    const n = perPage(b.rows.length || 1), high = (lineHigh(b.rows.length || 1) + 20) / 20, x0 = middle - FULL / 40, xs = COLUMNS.reduce((l, c) => [...l, l[l.length - 1] + c[1] / 20], [x0]);
    for (let from = 0; from < b.rows.length; from += n) {
      const t = pdf.page(), rows = b.rows.slice(from, from + n), base = high / 2 + 3.8, bottom = M + (rows.length + 2) * high; t.box(x0, M, FULL / 20, high, '#d0cece'); rows.forEach((_, i) => { if ((from + i) % 2 === 0) t.box(x0, M + (i + 2) * high, FULL / 20, high, '#e7e6e6'); });
      await t.text(b.table, middle, M + base, { align: 'center' }); for (const [k, [name]] of COLUMNS.entries()) await t.text(name, xs[k] + 5, M + high + base);
      for (const [i, row] of rows.entries()) for (const [k, v] of row.entries()) await t.text(v, xs[k] + 5, M + (i + 2) * high + base);
      for (let i = 0; i <= rows.length + 2; i++) t.line(x0 - 0.5, M + i * high, x0 + FULL / 20 + 0.5, M + i * high); xs.forEach((x, k) => t.line(x, k && k < COLUMNS.length ? M + high : M, x, bottom));
    }
  }
  return pdf.save();
}

// ---------- the Word file ----------

const xml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), FONT = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="PMingLiU" w:cs="Times New Roman"/>';
const run = (text, { size = 11, bold, colour } = {}) => `<w:r><w:rPr>${FONT}${bold ? '<w:b/><w:bCs/>' : ''}${colour ? `<w:color w:val="${colour}"/>` : ''}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (inside, { align = 'left', before = 0, after = 0, page, hang } = {}) => `<w:p><w:pPr>${page ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${before}" w:after="${after}"/>${hang ? '<w:ind w:left="964" w:right="600" w:hanging="397"/>' : ''}<w:jc w:val="${align}"/></w:pPr>${inside}</w:p>`;
const emu = cm => Math.round(cm * 360000);
const drawing = (id, { w, h }, name) => `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(w)}" cy="${emu(h)}"/><wp:docPr id="${id}" name="${xml(name)}" descr="${xml(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="map${id}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
function pointTable({ table, rows }) {
  const cell = (text, w, { shade, span, align = 'left' } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span ? `<w:gridSpan w:val="${span}"/>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>${para(run(text), { align })}</w:tc>`;
  const line = (cells, head) => `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${lineHigh(rows.length)}" w:hRule="atLeast"/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`, border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(k => `<w:${k} w:val="single" w:sz="8" w:space="0" w:color="000000"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${FULL}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${COLUMNS.map(c => `<w:gridCol w:w="${c[1]}"/>`).join('')}</w:tblGrid>
${line(cell(table, FULL, { shade: 'D0CECE', span: COLUMNS.length, align: 'center' }), true)}${line(COLUMNS.map(c => cell(...c)).join(''), true)}
${rows.map((r, i) => line(COLUMNS.map((c, k) => cell(r[k] ?? '', c[1], { shade: i % 2 ? '' : 'E7E6E6' })).join(''))).join('')}</w:tbl>`;
}
async function wordFile(book) {
  const pictures = book.map(b => b.sheet), body = [];
  for (const [i, b] of book.entries()) {
    body.push(para(run(b.title, { size: 14, bold: true }), { align: 'center', after: 120, page: i > 0 }), para(drawing(i + 1, b.sheet, `Map of ${b.label}`), { align: 'center', after: 80 }));
    b.lines.forEach((t, k) => body.push(para(run(t, { size: 9.5 }), { align: 'center', after: k ? 60 : 0 }))); for (const t of b.notes) body.push(para(run(`●  ${t}`, { size: 9.5, colour: 'EE0000' }), { hang: true }));
    if (b.rows.length) body.push('<w:p><w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>', pointTable(b));
  }
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`, head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', files = [
    { name: '[Content_Types].xml', text: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>` },
    { name: '_rels/.rels', text: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'officeDocument', 'word/document.xml')}</Relationships>` },
    { name: 'word/_rels/document.xml.rels', text: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pictures.map((_, i) => rel(`rId${i + 1}`, 'image', `media/map${i + 1}.jpg`)).join('')}</Relationships>` },
    { name: 'word/document.xml', text: `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}${para('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>` },
    ...pictures.map((p, i) => ({ name: `word/media/map${i + 1}.jpg`, data: p.data })),
  ];
  return new Blob([zip(files, Date.now())], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
async function saveBook(only, kind) { // kind: docx or pdf
  const parts = bookParts(only), day = new Date().toLocaleDateString('en-CA').replace(/-/g, ''), name = `scrapbook_${parts.length === 1 ? `${safeName(parts[0].label)}_` : ''}${day}.${kind}`;
  try {
    const book = await bookPages(parts, at => { tell(`Drawing the maps: ${at}…`); return new Promise(f => setTimeout(f)); }), out = await (kind === 'pdf' ? pdfFile : wordFile)(book);
    save(name, out); news(`Saved ${name} (${(out.size / 1e6).toFixed(1)} MB)`);
  } catch (e) { say([`The scrapbook could not be made: ${e.message}`]); }
}
