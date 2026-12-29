'use strict';
// A menu beside the mouse, a small box to type something in, and explanations beside the mouse.

const putBox = (box, x, y) => { box.style.left = `${Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, x))}px`; box.style.top = `${Math.max(8, Math.min(innerHeight - box.offsetHeight - 8, y))}px`; }; // always whole on the screen
let popDone = null, popFrom = null; // what the open box does with a click or a text; what had the cursor before
function shutPop() { if ($('pop').hidden) return; $('pop').hidden = true; popDone = null; if (popFrom?.isConnected) popFrom.focus({ preventScroll: true }); }
function openPop(x, y, html, done) { popFrom = $('pop').hidden ? document.activeElement : popFrom; popDone = done; $('pop').innerHTML = html; $('pop').hidden = false; putBox($('pop'), x, y); }
function openMenu(x, y, title, items) { // items: [text, what it does, {off: not possible now, bad: takes something away}], or null for a line between them
  openPop(x, y, `${title ? `<strong>${esc(title)}</strong>` : ''}<div role="menu">${items.map((it, i) => it ? `<button type="button" role="menuitem" data-pop="${i}"${it[2]?.off ? ' disabled' : ''}${it[2]?.bad ? ' class="bad"' : ''}>${esc(it[0])}</button>` : '<hr>').join('')}</div>`, i => { shutPop(); items[i][1](); });
  $('pop').querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
function askText(x, y, label, value, done) { // Enter takes the text over, Esc leaves it as it was
  openPop(x, y, `<label class="f">${esc(label)}<input id="poptext" autocomplete="off" value="${esc(value)}"></label>`, v => { shutPop(); if (v.trim() && v.trim() !== value) done(v.trim()); });
  $('poptext').focus(); $('poptext').select();
}
$('pop').addEventListener('click', e => { const i = e.target.dataset.pop; if (i !== undefined) popDone(+i); });
$('pop').addEventListener('contextmenu', e => e.preventDefault());
$('pop').addEventListener('keydown', e => {
  e.stopPropagation(); // the keys of the map stay out of it
  if (e.key === 'Escape') return shutPop();
  if (e.key === 'Enter' && e.target.id === 'poptext') return popDone(e.target.value);
  const list = [...$('pop').querySelectorAll('[data-pop]:not(:disabled)')], step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step && list.length) { e.preventDefault(); list[(list.indexOf(document.activeElement) + step + list.length) % list.length].focus(); }
});
document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#pop')) shutPop(); }, true);
for (const type of ['resize', 'blur']) addEventListener(type, shutPop);

const TIPS = {}; // explanations that are worked out when they are wanted: data-tip="=name" → TIPS.name(element) → HTML
let tipOf = null, tipSoon; // the element whose explanation is shown
function showTip(f) {
  const box = $('tip'), text = f.dataset.tip; if (!f.isConnected || !$('pop').hidden) return;
  if (text[0] === '=') box.innerHTML = TIPS[text.slice(1)](f); else box.textContent = text;
  box.hidden = !box.textContent; if (box.hidden) return;
  const r = f.getBoundingClientRect(), side = f.closest('.tools'); // the buttons at the right edge of the map have theirs to the left of them
  if (side) putBox(box, r.left - box.offsetWidth - 8, r.top + (r.height - box.offsetHeight) / 2); else putBox(box, r.left, r.bottom + box.offsetHeight + 12 > innerHeight ? r.top - box.offsetHeight - 7 : r.bottom + 7);
}
document.addEventListener('pointerover', e => {
  const f = e.target.closest?.('[data-tip]') || null, box = $('tip');
  if (f === tipOf) return;
  tipOf = f; clearTimeout(tipSoon); box.hidden = true;
  if (f && e.pointerType === 'mouse') tipSoon = setTimeout(() => showTip(f), 300);
});
document.addEventListener('pointerdown', () => { $('tip').hidden = true; clearTimeout(tipSoon); }, true);
for (const type of ['focusin', 'click']) document.addEventListener(type, e => { const f = e.target.closest?.('[data-tip][tabindex]'); if (f && (type === 'click' || f.matches(':focus-visible'))) { clearTimeout(tipSoon); tipOf = f; showTip(f); } }); // with the keyboard, or a finger
document.addEventListener('focusout', () => { $('tip').hidden = true; });
