// Layout rules for any island screen, run inside the island page: returns a list of problems ([] = fine).
// No native popups (they open outside the click-through window), nothing taller than 300px, nothing scrolling,
// nothing outside the island or its card, clipped text ends in an ellipsis, no text squeezed to nothing,
// buttons big enough to hit, named for screen readers, and never overlapping each other.
//   const { LINT } = require('./layout-lint.js'); assert.deepEqual(await webContents.executeJavaScript(LINT), []);
const LINT = `(() => {
  const root = document.getElementById('isl'), R = root.getBoundingClientRect(), bad = [];
  const shown = (e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false; for (let n = e; n && n !== document; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || n.hidden) return false; } return true; };
  const name = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]) + ' "' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24) + '"';
  const inFlow = (e) => !!e.closest('.flow');   // the answer pages: overflow there is the next page, by design
  if (root.querySelector('select, datalist, input[list]')) bad.push('a native popup control (select / datalist): it opens outside the click-through island');
  if (R.height > 300) bad.push('island is ' + Math.round(R.height) + 'px tall (max 300)');
  if (R.bottom > innerHeight) bad.push('island is taller than its window');
  const els = [...root.querySelectorAll('*')].filter(shown);
  for (const e of els) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    if (/auto|scroll/.test(s.overflowX + s.overflowY) && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)) bad.push('scrolls: ' + name(e));
    if (!inFlow(e) && (r.left < R.left - 1 || r.right > R.right + 1 || r.bottom > R.bottom + 1)) bad.push('outside the island: ' + name(e));
    // text squeezed to nothing (a style clash or a flex child with no room)
    if (!inFlow(e) && !e.closest('.snack') && e.children.length === 0 && (e.textContent || '').trim().length > 1 && r.width < 10 && s.display !== 'none') bad.push('text squeezed to nothing: ' + name(e));
    // a control laid out taller than one line of its own text (wrapped or stacked by accident)
    if (e.tagName === 'BUTTON' && !e.closest('.tile, .prov, .mcell, .flow') && !e.querySelector('canvas, img') && r.height > 46) bad.push('button grew to ' + Math.round(r.height) + 'px: ' + name(e));
    // clipped text must end in an ellipsis
    if (!inFlow(e) && !e.closest('.pages') && s.overflowX === 'hidden' && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && e.children.length === 0) bad.push('text cut without an ellipsis: ' + name(e));
    if (!inFlow(e) && !e.closest('.pages') && s.overflowY === 'hidden' && e.scrollHeight > e.clientHeight + 2 && !String(s.webkitLineClamp).match(/\\d/) && e.children.length === 0 && s.whiteSpace !== 'nowrap') bad.push('text cut off at the bottom: ' + name(e));
  }
  const ctl = els.filter((e) => /^(BUTTON|INPUT)$/.test(e.tagName) && !inFlow(e));
  for (const e of ctl) {
    const r = e.getBoundingClientRect();
    if (e.tagName === 'BUTTON' && (r.width < 20 || r.height < 20)) bad.push('too small to hit: ' + name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (!(e.textContent.trim() || e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby'))) || e.title || e.placeholder)) bad.push('no name for screen readers: ' + name(e));
    const card = !e.closest('.menu') && e.closest('.card'); if (card) { const c = card.getBoundingClientRect(); if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) bad.push('sticks out of its card: ' + name(e)); }
  }
  for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
    const a = ctl[i], b = ctl[j]; if (a.contains(b) || b.contains(a) || !a.closest('.menu') !== !b.closest('.menu')) continue;
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) bad.push('overlap: ' + name(a) + ' and ' + name(b));
  }
  return [...new Set(bad)];
})()`;

module.exports = { LINT };
