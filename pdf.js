'use strict';
// A PDF written by hand: pages with pictures, boxes, lines and text. Chinese letters, which the fonts that every PDF reader has do not know, are drawn as pictures.

const A4 = [595.28, 841.89]; // points; 72 of them are an inch
const MORE = { '\u2013': 150, '\u2014': 151, '\u2018': 145, '\u2019': 146, '\u201c': 147, '\u201d': 148, '\u2022': 149, '\u2026': 133 }; // signs outside Latin-1 that the built-in fonts have
const deflated = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
function pdfString(text) { // as it stands in the file, or null when a letter is not in the built-in fonts
  let out = '';
  for (const c of text) { const n = c.codePointAt(0), k = MORE[c] ?? (n > 31 && n < 127 || n > 159 && n < 256 ? n : 0); if (!k) return null; out += k > 126 || '()\\'.includes(c) ? `\\${k.toString(8).padStart(3, '0')}` : c; }
  return out;
}
function newPdf(title) {
  const objects = [], pages = [], n = v => String(+v.toFixed(2)), up = y => n(A4[1] - y), parts = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), rgb = hex => parts(hex).map(v => n(v / 255)).join(' ');
  const pen = new OffscreenCanvas(4, 4).getContext('2d'), face = (size, bold) => `${bold ? 'bold ' : ''}${size}px "Times New Roman",PMingLiU,"Songti TC","Noto Serif TC",serif`, width = (t, size, bold) => { pen.font = face(100, bold); return pen.measureText(t).width * size / 100; };
  const put = (dict, data) => objects.push({ dict, data }) + 5; // → its number. 1 to 5 are the catalog, the list of pages, two fonts and the title
  const image = (w, h, colours, filter, more = '') => `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /Device${colours} /BitsPerComponent 8 /Filter /${filter}${more}`;
  async function letters(t, size, bold, colour) { // a line of text as a picture, 400 dots per inch, with a clear background
    const k = 400 / 72, w = Math.ceil(width(t, size, bold) * k) + 4, h = Math.ceil(size * 1.5 * k), c = new OffscreenCanvas(w, h).getContext('2d'), mask = new Uint8Array(w * h), flat = new Uint8Array(w * h * 3), ink = parts(colour);
    c.font = face(size * k, bold); c.fillText(t, 2, size * 1.1 * k); const d = c.getImageData(0, 0, w, h).data;
    for (let i = 0; i < mask.length; i++) { mask[i] = d[i * 4 + 3]; flat.set(ink, i * 3); }
    const m = put(image(w, h, 'Gray', 'FlateDecode'), await deflated(mask)); return { id: put(image(w, h, 'RGB', 'FlateDecode', ` /SMask ${m} 0 R`), await deflated(flat)), w: w / k, h: h / k, left: 2 / k, rise: size * 1.1 };
  }
  return {
    jpeg: (data, w, h) => put(image(w, h, 'RGB', 'DCTDecode'), data),
    wrap(t, size, most) { const out = ['']; for (const w of t.match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+\s*|\s+/g) || []) { if (out[out.length - 1] && width((out[out.length - 1] + w).trimEnd(), size) > most) out.push(''); out[out.length - 1] += w; } return out.map(l => l.trimEnd()); },
    page() {
      const p = { ops: '', pictures: new Set() }; pages.push(p);
      const picture = (id, x, y, w, h) => { p.pictures.add(id); p.ops += `q ${n(w)} 0 0 ${n(h)} ${n(x)} ${up(y + h)} cm /P${id} Do Q\n`; };
      return { // all places are counted from the upper left corner
        picture, box(x, y, w, h, colour) { p.ops += `${rgb(colour)} rg ${n(x)} ${up(y + h)} ${n(w)} ${n(h)} re f\n`; }, line(x, y, x2, y2) { p.ops += `1 w ${n(x)} ${up(y)} m ${n(x2)} ${up(y2)} l S\n`; },
        async text(t, x, y, { size = 11, bold, colour = '#000000', align } = {}) { // y: the line the letters stand on
          const left = align === 'center' ? x - width(t, size, bold) / 2 : x, plain = pdfString(t); if (!t) return;
          if (plain !== null) p.ops += `${rgb(colour)} rg BT /F${bold ? 2 : 1} ${size} Tf ${n(left)} ${up(y)} Td (${plain}) Tj ET\n`; else { const l = await letters(t, size, bold, colour); picture(l.id, left - l.left, y - l.rise, l.w, l.h); }
        },
      };
    },
    async save() {
      const kids = []; for (const p of pages) { const c = put('/Filter /FlateDecode', await deflated(new TextEncoder().encode(p.ops))); kids.push(put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.join(' ')}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${[...p.pictures].map(i => `/P${i} ${i} 0 R`).join(' ')} >> >> /Contents ${c} 0 R >>`)); }
      const font = name => ({ dict: `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>` }), hex = [...`\ufeff${title}`].flatMap(c => c.split('')).map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
      const all = [{ dict: '<< /Type /Catalog /Pages 2 0 R >>' }, { dict: `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>` }, font('Times-Roman'), font('Times-Bold'), { dict: `<< /Title <${hex}> /Creator (UAV Planner) >>` }, ...objects], out = [], where = []; let at = 0;
      const add = v => { const b = typeof v === 'string' ? new TextEncoder().encode(v) : v; out.push(b); at += b.length; };
      add('%PDF-1.5\n'); add(new Uint8Array([37, 226, 227, 207, 211, 10]));
      all.forEach(({ dict, data }, i) => { where.push(at); add(`${i + 1} 0 obj\n`); if (data) { add(`<< ${dict} /Length ${data.length} >>\nstream\n`); add(data); add('\nendstream'); } else add(dict); add('\nendobj\n'); });
      const start = at; add(`xref\n0 ${all.length + 1}\n0000000000 65535 f \n${where.map(v => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${all.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`);
      return new Blob(out, { type: 'application/pdf' });
    },
  };
}
