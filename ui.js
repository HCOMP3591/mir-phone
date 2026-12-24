// Small things every part of the page uses.

export const $ = (s, at = document) => at.querySelector(s);
/** An element with properties and children; children that are not there are left out. */
export function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return e;
}
export const clean = (e) => String((e && e.message) || e).replace(/^(Error: )+/, '');

/** A button that waits for what it does and says what went wrong. */
export function button(text, run, cls = '') {
  const b = el('button', { type: 'button', className: cls, textContent: text });
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    b.disabled = true;
    try { await run(b); } catch (x) { toast(clean(x)); }
    b.disabled = false;
  });
  return b;
}

let over = 0;
export function toast(text, { ms = 4500, tap = null } = {}) {
  const t = $('#toast');
  clearTimeout(over);
  t.textContent = text;
  t.hidden = false;
  t.onclick = () => { t.hidden = true; if (tap) tap(); };
  over = setTimeout(() => { t.hidden = true; }, ms);
}

/** Something that comes up from below. fill(box, close); gives what close() was called with, undefined when it was put away. */
export function sheet(title, fill) {
  return new Promise((ok) => {
    const before = document.activeElement;
    const box = el('div', { className: 'sheet', tabIndex: -1 }, title ? el('h2', { textContent: title }) : null), all = el('div', { className: 'sheet-back' }, box);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    if (title) box.setAttribute('aria-label', title);
    const close = (value) => { all.remove(); removeEventListener('keydown', key); if (before && before.isConnected && before.tagName === 'BUTTON') before.focus({ preventScroll: true }); ok(value); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', key);
    all.addEventListener('click', (e) => { if (e.target === all) close(); });
    fill(box, close);
    document.body.append(all);
    box.focus({ preventScroll: true });
  });
}
/** A question with buttons -> the number of the one pressed. */
export async function choose({ message, detail = '', buttons, cancelId = buttons.length - 1, bad = false }) {
  const n = await sheet(message, (box, close) => {
    if (detail) box.append(el('p', { className: 'detail', textContent: detail }));
    box.append(el('div', { className: 'choices' }, ...buttons.map((b, i) => button(b, () => close(i), i === cancelId ? '' : bad ? 'danger' : 'primary'))));
  });
  return n === undefined ? cancelId : n;
}
export const sure = async (message, yes, detail = '', bad = false) => await choose({ message, detail, buttons: [yes, '취소'], bad }) === 0;

/** A choice of one, side by side. list: [id, text] */
export const segments = (list, now, pick) => {
  const all = list.map(([id, text]) => { const b = button(text, () => (id === now ? null : pick(id)), id === now ? 'on' : ''); b.setAttribute('aria-pressed', String(id === now)); return b; });
  return el('div', { className: 'seg' }, ...all);
};
