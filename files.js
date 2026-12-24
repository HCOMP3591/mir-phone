// Pictures, videos and files of the PC. The way to the phone is narrow, so they come one after the other, only what is
// looked at, and the originals only when they are asked for.
/* global renderMarkdown, fmtSize, fileIcon */
import { $, el, button, toast, clean } from './ui.js';

const KINDS = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
  txt: 'text/plain', md: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const kindOf = (name) => KINDS[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
const READABLE = /\.(txt|md|csv|json|html?|css|svg|xml|log|ya?ml|ini|[mc]?jsx?|tsx?|py|ps1|bat|cmd|sh|sql|c|cc|cpp|h|cs|java|go|rs|php|rb|lua|srt)$/i;

let steady = (f) => f(); // what changes the height of the talk goes through this
export const setSteady = (f) => { steady = f; };

let turn = Promise.resolve();
/** One thing at a time. */
const inTurn = (f) => { const r = turn.then(f); turn = r.catch(() => {}); return r; };
const have = new Map(); // path -> what the PC gave for it
function peek(line, item, onPart) {
  if (!have.has(item.path)) {
    const p = inTurn(() => line.fetch('file:peek', [item.path], onPart));
    have.set(item.path, p);
    p.catch(() => have.delete(item.path));
    if (have.size > 40) have.delete(have.keys().next().value);
  }
  return have.get(item.path);
}

async function handOver(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') throw e; }
    return;
  }
  const a = el('a', { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/** get(onPart) -> { bytes }. The phone only lets a file go with a tap, and the one that asked for it may be too long ago. */
export function takeButton(name, get, cls = '') {
  let file = null;
  const b = button('받기', async () => {
    if (!file) {
      const { bytes } = await get((got, of) => { b.textContent = of ? `${Math.floor((got / of) * 100)}%` : '…'; }).catch((e) => { b.textContent = '받기'; throw e; });
      file = new File([bytes], name, { type: kindOf(name) });
      b.textContent = '저장';
      b.classList.add('primary');
      if (!navigator.userActivation || !navigator.userActivation.isActive) return;
    }
    await handOver(file);
  }, cls);
  return b;
}
const original = (line, item, cls) => takeButton(item.name, (onPart) => line.fetch('file:get', [item.path], onPart), cls);

const seen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { seen.unobserve(e.target); fills.get(e.target)(); }
}, { root: $('#messages'), rootMargin: '300px' });
const fills = new WeakMap();

/** A picture, a video or a file MIR made or showed. */
export function shownBox(line, item) {
  if (item.kind === 'video') return videoBox(line, item);
  if (item.kind !== 'picture' && item.kind !== 'spin') return fileCard(line, item);
  const text = el('span', { textContent: item.name }), bar = el('i'), wait = el('div', { className: 'coming' }, text, bar);
  const fill = async () => {
    wait.onclick = null;
    try {
      const p = await peek(line, item, (got, of) => { if (of) bar.style.width = `${(got / of) * 100}%`; });
      const url = URL.createObjectURL(new Blob([p.bytes], { type: p.mime })), fig = p.kind === 'spin' ? spinBox(url, item) : pictureBox(line, url, item);
      await $('img', fig).decode().catch(() => {});
      steady(() => wait.replaceWith(fig));
    } catch (e) { text.textContent = `${item.name}: ${clean(e)}`; bar.style.width = 0; wait.onclick = fill; }
  };
  fills.set(wait, fill);
  seen.observe(wait);
  return wait;
}
function pictureBox(line, url, item) {
  const img = el('img', { src: url, alt: item.name });
  img.addEventListener('click', () => lookAt(line, url, item));
  return el('figure', {}, img);
}
// A model from all sides, one picture beside the other in one file: pulling turns it.
const TURN = { count: 36, columns: 6 };
function spinBox(url, item) {
  const img = el('img', { src: url, alt: item.name, draggable: false }), view = el('div', { className: 'turn' }, img), rows = TURN.count / TURN.columns;
  let at = 0, pulled = null;
  const show = (k) => {
    at = ((k % TURN.count) + TURN.count) % TURN.count;
    img.style.transform = `translate(${(-(at % TURN.columns) * 100) / TURN.columns}%, ${(-Math.floor(at / TURN.columns) * 100) / rows}%)`;
  };
  view.addEventListener('pointerdown', (e) => { pulled = { x: e.clientX, at }; view.setPointerCapture(e.pointerId); });
  view.addEventListener('pointermove', (e) => { if (pulled) show(pulled.at - Math.round(((e.clientX - pulled.x) / view.clientWidth) * TURN.count)); });
  for (const ev of ['pointerup', 'pointercancel']) view.addEventListener(ev, () => { pulled = null; });
  return el('figure', {}, view, el('figcaption', { textContent: '밀어서 돌리기' }));
}
function videoBox(line, item) {
  const box = el('div', { className: 'file' }, el('span', { className: 'f-icon', textContent: '🎬' }), el('div', { className: 'f-name' }, el('b', { textContent: item.name }), el('span', { textContent: fmtSize(item.size || 0) })));
  const play = button('보기', async () => {
    const { bytes } = await inTurn(() => line.fetch('file:get', [item.path], (got, of) => { play.textContent = of ? `${Math.floor((got / of) * 100)}%` : '…'; })).catch((e) => { play.textContent = '보기'; throw e; });
    const file = new File([bytes], item.name, { type: kindOf(item.name) });
    box.replaceWith(el('figure', {}, el('video', { src: URL.createObjectURL(file), controls: true, loop: true, playsInline: true }), el('figcaption', {}, item.name, button('저장', () => handOver(file), 'small'))));
  }, 'primary');
  box.append(play);
  return box;
}
function fileCard(line, item) {
  const card = el('div', { className: 'file' }, el('span', { className: 'f-icon', textContent: fileIcon(item.name) }), el('div', { className: 'f-name' }, el('b', { textContent: item.name }), el('span', { textContent: fmtSize(item.size || 0) })));
  if (READABLE.test(item.name)) {
    card.append(button('보기', async () => {
      const there = $('.f-text', card);
      if (there) { there.remove(); return; }
      const p = await peek(line, item), text = p.text || '볼 수 없습니다';
      const box = /\.md$/i.test(item.name) ? el('div', { className: 'md f-text', innerHTML: renderMarkdown(text) }) : el('pre', { className: 'f-text', textContent: text });
      if (p.more) box.append(el('div', { className: 'dim', textContent: '… 앞부분만' }));
      card.append(box);
    }));
  }
  card.append(original(line, item));
  return card;
}

/** One picture on the whole screen: two fingers or two taps make it larger. */
function lookAt(line, url, item) {
  const img = el('img', { src: url, alt: item.name, draggable: false }), view = el('div', { className: 'viewer' }, img, el('div', { className: 'v-foot' }, original(line, item), button('닫기', () => view.remove())));
  const down = new Map();
  let at = { k: 1, x: 0, y: 0 }, from = null, tapped = 0, moved = false;
  const set = (n) => {
    const k = Math.min(6, Math.max(1, n.k)), w = (img.clientWidth * (k - 1)) / 2, h = (img.clientHeight * (k - 1)) / 2;
    at = { k, x: Math.min(w, Math.max(-w, n.x)), y: Math.min(h, Math.max(-h, n.y)) };
    img.style.transform = `translate(${at.x}px, ${at.y}px) scale(${at.k})`;
  };
  const grip = () => { const p = [...down.values()], x = p.reduce((a, b) => a + b.x, 0) / p.length, y = p.reduce((a, b) => a + b.y, 0) / p.length; return { x, y, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 }; };
  const hold = () => { from = down.size ? { ...grip(), at } : null; };
  view.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; down.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false; hold(); });
  view.addEventListener('pointermove', (e) => {
    if (!down.has(e.pointerId)) return;
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = grip(), k = from.d ? (from.at.k * g.d) / from.d : from.at.k;
    if (Math.hypot(g.x - from.x, g.y - from.y) > 6 || from.d) moved = true;
    set({ k, x: from.at.x + g.x - from.x, y: from.at.y + g.y - from.y });
  });
  for (const ev of ['pointerup', 'pointercancel']) {
    view.addEventListener(ev, (e) => {
      if (!down.delete(e.pointerId)) return;
      hold();
      if (moved || down.size || ev === 'pointercancel') return;
      if (Date.now() - tapped < 320) { tapped = 0; set(at.k > 1 ? { k: 1, x: 0, y: 0 } : { k: 2.5, x: 0, y: 0 }); } else tapped = Date.now();
    });
  }
  document.body.append(view);
}

// ---------- to the PC ----------
const MOST = 5e6;
const read = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(new Error('파일을 읽을 수 없습니다.')); r.readAsDataURL(blob); });
/** A photo is made small enough for the way and for the eyes of a model. -> { name, data } */
export async function prepare(file) {
  if (file.type.startsWith('image/')) {
    const url = URL.createObjectURL(file), img = el('img', { src: url });
    try {
      await img.decode();
      const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight)), c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const small = await new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.8); });
      return { name: `${file.name.replace(/\.\w+$/, '') || '사진'}.jpg`, data: await read(small) };
    } catch { /* not a picture this phone can open: as it is */ } finally { URL.revokeObjectURL(url); }
  }
  if (file.size > MOST) { toast(`폰에서는 ${MOST / 1e6} MB까지 보낼 수 있습니다.`); return null; }
  return { name: file.name, data: await read(file) };
}
