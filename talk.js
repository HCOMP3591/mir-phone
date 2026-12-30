// The talk on the screen: what was said, and the answer while it is being written.
/* global renderMarkdown */
import { $, el, button, toast, clean } from './ui.js';
import { shownBox, setSteady } from './files.js';
import { Atom } from './atom.js';

const THINKING = '추론 중…';
const MARK = { ask: '?', running: '…', done: '✓', error: '✗', denied: '⊘' };
const box = $('#messages');

export const talk = { id: '', live: null };
let line = null, changed = () => {}, readOut = null;
/** onChange(): a new talk is shown, or an answer began or ended. read(text): says an answer aloud. */
export function setup(l, onChange, read) { line = l; changed = onChange; readOut = read; }

const nearEnd = () => box.scrollHeight - box.scrollTop - box.clientHeight < 140;
export function down(force = false) { if (force || nearEnd()) box.scrollTop = box.scrollHeight; }
/** Runs f and stays at the end when the user was there. */
function keeping(f) { const at = nearEnd(); f(); if (at) down(true); }
setSteady(keeping);
let stick = true;
new ResizeObserver(() => { if (stick) down(true); }).observe(box); // the keyboard comes and goes
box.addEventListener('scroll', () => { stick = nearEnd(); }, { passive: true });

// ---------- what stands in a talk ----------
const markdown = (text) => el('div', { className: 'md', innerHTML: renderMarkdown(text) });
const userBox = (text, files = []) => el('div', { className: 'msg user' }, text ? el('div', { textContent: text }) : null, ...files.map((n) => el('span', { className: 'chip', textContent: n })));
const noteBox = (text) => el('div', { className: 'note', textContent: text });
const thinkBox = (text = '') => el('details', { className: 'think' }, el('summary', {}, el('span', { textContent: '추론' }), el('span', { className: 'last' })), el('div', { textContent: text }));

/** Only the name of a file at the end of a long path. The whole of it stands in the opened list. */
const short = (label) => label.replace(/\b[A-Za-z]:\\(?:[^\\\n:*?"<>|]+\\)+(?=[^\\\s])/g, '');
/** Steps in a row are one line that says what is done now; a tap shows all of them. */
class Steps {
  constructor() {
    this.all = new Map();
    this.list = el('div', { className: 'list', hidden: true });
    this.head = el('button', { type: 'button', className: 'head' }, el('span', { className: 'mark' }), el('span', { className: 'label' }), el('span', { className: 'count' }));
    this.el = el('div', { className: 'steps' }, this.head, this.list);
    this.head.addEventListener('click', () => {
      this.list.hidden = !this.list.hidden;
      this.el.classList.toggle('open', !this.list.hidden);
      if (this.all.size === 1) for (const s of this.all.values()) s.el.classList.add('open');
    });
  }
  set(id, label, status, output, full) {
    let s = this.all.get(id);
    if (!s) {
      const row = el('button', { type: 'button', className: 'row' }, el('span', { className: 'mark' }), el('span', { className: 'label' }));
      s = { row, full: el('pre', { className: 'out full' }), out: el('pre', { className: 'out' }), el: el('div', { className: 'step' }) };
      s.el.append(row, s.full, s.out);
      row.addEventListener('click', () => s.el.classList.toggle('open'));
      this.all.set(id, s);
      this.list.append(s.el);
    }
    Object.assign(s, { label, status });
    for (const c of Object.keys(MARK)) s.el.classList.toggle(c, c === status);
    s.row.querySelector('.mark').textContent = MARK[status] || '•';
    s.row.querySelector('.label').textContent = label;
    if (output) s.out.textContent = output;
    if (full && s.full.textContent !== full) s.full.textContent = full;
    const list = [...this.all.values()], now = list.findLast((x) => /^(running|ask)$/.test(x.status)) || list.at(-1);
    this.head.className = `head ${now.status}`;
    this.head.querySelector('.mark').textContent = MARK[now.status] || '•';
    this.head.querySelector('.label').textContent = now.status === 'ask' ? now.label : short(now.label);
    this.head.querySelector('.count').textContent = list.length > 1 ? `${list.length}단계` : '';
    return s;
  }
}
let stepsOf = new Map();       // id of a step -> its Steps
const undos = new Map();       // number in the record -> its button
/** The steps at the end of a piece, else new ones. */
const groups = new WeakMap();
function stepsAt(parent, last) {
  if (last && groups.has(last)) return groups.get(last);
  const s = new Steps();
  groups.set(s.el, s);
  parent.append(s.el);
  return s;
}
function undoButton(id, undo) {
  const g = stepsOf.get(id);
  if (!g || undos.has(undo)) return;
  const b = button('되돌리기', async () => { toast(await line.call('activity:undo', [undo])); b.replaceWith(el('span', { className: 'dim', textContent: '되돌림' })); }, 'small');
  undos.set(undo, b);
  g.all.get(id).el.append(b);
}

function itemBox(it) {
  if (it.role === 'user') return userBox(it.text || '', it.files);
  if (it.role === 'note') return noteBox(it.text);
  const m = el('div', { className: 'msg mir' });
  for (const p of it.parts) {
    if (p.text) { if (p.text.trim()) m.append(markdown(p.text)); } else if (p.thought) m.append(thinkBox(p.thought));
    else if (p.shown) m.append(shownBox(line, p.shown));
    else if (p.tool) {
      const g = stepsAt(m, m.lastElementChild);
      stepsOf.set(p.tool, g);
      g.set(p.tool, p.label, p.bad ? 'error' : 'done', p.output, p.full);
      if (p.undo) undoButton(p.tool, p.undo);
    }
  }
  const said = it.parts.map((p) => p.text || '').join('\n').trim();
  if (said && readOut) m.append(el('div', { className: 'meta' }, listenButton(said)));
  return m;
}
const listenButton = (said) => button('듣기', () => readOut(said), 'small');
function moreButton(before) {
  const b = button('이전 대화 더 보기', async () => {
    const v = await line.call('phone:earlier', [before]), from = box.scrollHeight - box.scrollTop;
    b.replaceWith(...(v.more ? [moreButton(v.more)] : []), ...v.items.map(itemBox));
    box.scrollTop = box.scrollHeight - from;
  }, 'plain');
  return b;
}

// ---------- another talk, or the same once more ----------
let heard = 0, loading = 0, early = [];
/** get() asks the PC for the talk to show. */
export async function open(get) {
  loading++;
  try {
    const v = await get();
    talk.id = v.id;
    talk.live = null;
    stepsOf = new Map();
    undos.clear();
    box.replaceChildren(...(v.more ? [moreButton(v.more)] : []), ...v.items.map(itemBox));
    if (v.run) {
      begin();
      heard = v.run.n;
      for (const ev of v.run.events) take(ev);
    }
    changed();
    down(true);
  } finally {
    if (!--loading) for (const ev of early.splice(0)) news(ev);
  }
}
/** News of an answer are counted: where some are missing, the talk is fetched anew. */
export function news(ev) {
  if (loading) { early.push(ev); return; }
  if (ev.talk !== talk.id) return;
  if (ev.n) {
    if (talk.live && ev.n <= heard) return;
    if (!talk.live || ev.n > heard + 1) { open(() => line.call('chat:current')).catch(() => {}); return; }
    heard = ev.n;
  }
  take(ev);
}
export const empty = () => !box.querySelector('.msg, .note');
export function note(text) {
  const l = talk.live;
  keeping(() => { if (l) { endPiece(); l.el.insertBefore(noteBox(text), l.wait); } else box.append(noteBox(text)); });
  changed();
}
/** MIR says something by itself. acts: buttons under it ({ id, text }). */
export function say(text, acts = []) {
  if (talk.live) { note(text); return; }
  const row = acts.length ? el('div', { className: 'choices' }, ...acts.map((a, i) => button(a.text, async () => row.replaceWith(el('span', { className: 'dim', textContent: await line.call('say:act', [a.id]) })), i ? '' : 'primary'))) : null;
  keeping(() => box.append(el('div', { className: 'msg mir' }, markdown(text), row)));
  changed();
}

// ---------- the answer being written ----------
function begin() {
  const atom = el('canvas', { width: 72, height: 72 }), wait = el('div', { className: 'working' }, atom, el('span'));
  const m = el('div', { className: 'msg mir' }, wait);
  talk.live = { el: m, wait, said: '', steps: new Map(), asks: {}, steers: {}, dirty: new Set(), cost: 0 };
  box.append(m);
  new Atom(atom, 'busy');
  waiting(THINKING);
  changed();
}
const waiting = (text) => { talk.live.wait.lastChild.textContent = text; };
const add = (x) => { endPiece(); keeping(() => talk.live.el.insertBefore(x, talk.live.wait)); return x; };
// Long answers are set anew as a whole, so only a few times a second, and less often the longer that takes.
function soon(piece) {
  const l = talk.live;
  l.dirty.add(piece);
  l.timer = l.timer || setTimeout(() => paint(l), Math.max(50, Math.min(1000, l.cost * 6)));
}
function paint(l) {
  clearTimeout(l.timer);
  l.timer = 0;
  if (!l.dirty.size) return;
  const t0 = performance.now();
  keeping(() => { for (const p of l.dirty) p(); });
  l.dirty.clear();
  l.cost = performance.now() - t0;
}
function endPiece() {
  const l = talk.live;
  paint(l);
  if (l.think) {
    l.think.box.querySelector('summary span').textContent = `추론 ${Math.max(1, Math.round((Date.now() - l.think.t0) / 1000))}초`;
    l.think.box.querySelector('.last').textContent = '';
  }
  l.think = l.seg = null;
}
function words(t) {
  const l = talk.live;
  l.said += t;
  if (!l.seg) {
    if (!t.trim()) return;
    const self = { box: add(el('div', { className: 'md' })), text: '' };
    self.paint = () => { self.box.innerHTML = renderMarkdown(self.text); };
    l.seg = self;
  }
  l.seg.text += t;
  soon(l.seg.paint);
}
function thoughts(t) {
  const l = talk.live;
  if (!l.think) {
    const self = { box: add(thinkBox()), text: '', t0: Date.now() };
    self.paint = () => { self.box.querySelector('div').textContent = self.text; self.box.querySelector('.last').textContent = self.text.trim().split('\n').pop().slice(-120); };
    self.box.querySelector('summary span').textContent = THINKING;
    l.think = self;
  }
  l.think.text += t;
  soon(l.think.paint);
}
function step(ev) {
  const l = talk.live;
  let g = l.steps.get(ev.id);
  if (!g) {
    endPiece();
    const last = l.wait.previousElementSibling;
    g = last && groups.has(last) ? groups.get(last) : null;
    if (!g) { g = new Steps(); groups.set(g.el, g); add(g.el); }
    l.steps.set(ev.id, g);
    stepsOf.set(ev.id, g);
  }
  keeping(() => {
    g.set(ev.id, ev.label, ev.status, ev.output, ev.full);
    if (l.asks[ev.id]) { l.asks[ev.id].remove(); delete l.asks[ev.id]; }
    if (ev.status === 'ask') g.el.append(l.asks[ev.id] = askBox(ev));
  });
  if (ev.status === 'ask') { waiting('허락을 기다리는 중'); down(true); } else waiting(ev.status === 'running' ? '' : THINKING);
}
function askBox(ev) {
  const answer = (text, ok, more, cls) => button(text, () => line.call('approve', [ev.id, ok, more]), cls);
  return el('div', { className: 'ask' }, el('b', { textContent: '허락이 필요합니다' }), ev.reason ? el('p', { textContent: ev.reason }) : null,
    ev.preview ? el('pre', { className: 'preview', textContent: ev.preview }) : null,
    el('div', { className: 'choices' }, answer('허용', true, undefined, 'primary'), answer('거부', false, undefined, '')),
    ev.again ? answer('이 대화 동안 허용', true, 'talk', 'wide') : null, ev.again ? el('small', { textContent: `이 대화 동안: ${ev.again}` }) : null);
}
/** A question with choices. One question with one answer is done with one tap. */
function questionBox(ev) {
  const picks = ev.cards.map(() => new Set()), quick = ev.cards.length === 1 && !ev.cards[0].many, own = [];
  const send = (ok) => line.call('approve', [ev.id, ok, { picks: picks.map((p, i) => [...p, own[i].value.trim()].filter(Boolean)) }]).catch((e) => toast(clean(e)));
  const q = el('div', { className: 'question' });
  ev.cards.forEach((c, i) => {
    const rows = c.options.map((o) => {
      const b = el('button', { type: 'button', className: 'option' }, el('b', { textContent: o.label }), o.about ? el('span', { textContent: o.about }) : null);
      b.addEventListener('click', () => {
        if (picks[i].has(o.label)) picks[i].delete(o.label);
        else { if (!c.many) { picks[i].clear(); own[i].value = ''; } picks[i].add(o.label); }
        rows.forEach((r, k) => r.classList.toggle('on', picks[i].has(c.options[k].label)));
        if (quick) send(true);
      });
      return b;
    });
    own[i] = el('input', { placeholder: '직접 쓰기', autocomplete: 'off' });
    own[i].addEventListener('input', () => { if (!c.many && own[i].value) { picks[i].clear(); rows.forEach((r) => r.classList.remove('on')); } });
    q.append(el('b', { textContent: c.text }), ...rows, own[i]);
  });
  const foot = el('div', { className: 'choices' }, button('보내기', () => send(true), 'primary'), button('알아서 해', () => send(false)));
  q.append(foot);
  q.end = () => {
    q.classList.add('done');
    foot.remove();
    for (const b of q.querySelectorAll('button, input')) b.disabled = true;
    for (const o of own) if (!o.value.trim()) o.remove();
  };
  return q;
}

const COMPACT = { start: '이전 대화를 요약하는 중…', done: '이전 대화를 요약했습니다', plain: '요약하지 못해 최근 대화 위주로 이어갑니다' };
let folding = null;
function take(ev) {
  if (ev.type === 'note') { note(ev.text); return; }
  if (ev.type === 'undo') { undoButton(ev.id, ev.undo); return; }
  if (ev.type === 'compact') {
    const text = COMPACT[ev.status] + (ev.status === 'start' && ev.of ? ` (${ev.i}/${ev.of})` : '');
    if (folding && folding.isConnected) folding.textContent = text; else { note(text); folding = [...box.querySelectorAll('.note')].at(-1); }
    if (ev.status !== 'start') folding = null;
    return;
  }
  const l = talk.live;
  if (!l) return;
  switch (ev.type) {
    case 'end': end(ev); break;
    case 'steer': steered(ev); break;
    case 'wait': if (l.think && ev.text.startsWith(THINKING)) l.think.box.querySelector('summary span').textContent = ev.text; else waiting(ev.text); break;
    case 'redo': l.dirty.clear(); if (l.seg) l.seg.box.remove(); l.seg = null; waiting('다시 해보는 중…'); break;
    case 'review': waiting('답을 다시 확인하는 중…'); break;
    case 'delta': waiting(''); if (ev.reasoning) thoughts(ev.reasoning); if (ev.content) words(ev.content); break;
    case 'tool': step(ev); break;
    case 'question':
      if (!l.asks[ev.id]) { add(l.asks[ev.id] = questionBox(ev)); waiting('답을 기다리는 중'); down(true); }
      if (ev.done) { l.asks[ev.id].end(); waiting(THINKING); }
      break;
    case 'shown': add(shownBox(line, ev.item)); break;
    default:
  }
}
// What the user says meanwhile stands dim at the end until it is read; the answer goes on below it.
const typed = new Map(); // written on this phone: id -> text
function steered(ev) {
  const l = talk.live;
  let m = l.steers[ev.id];
  if (!m) {
    m = l.steers[ev.id] = userBox(ev.text || '', ev.files);
    if (!ev.taken) { m.classList.add('unread'); m.append(button('지금 바로', () => line.call('chat:now'), 'small')); }
    keeping(() => box.append(m));
  }
  if (!ev.taken) return;
  delete l.steers[ev.id];
  typed.delete(ev.id);
  m.classList.remove('unread');
  if (m.querySelector('button')) m.querySelector('button').remove();
  endPiece();
  meta(l.el, l.said);
  l.el.after(m);
  const next = el('div', { className: 'msg mir' }, l.wait);
  if (!l.el.childElementCount) l.el.remove();
  l.el = next;
  l.said = '';
  m.after(next);
  waiting(THINKING);
}
function meta(m, said, r = null) {
  if (!said.trim() && !r) return;
  m.append(el('div', { className: 'meta' }, r && r.by ? el('span', { textContent: `${r.by} · ${(r.ms / 1000).toFixed(1)}초${r.steps > 1 ? ` · ${r.steps}단계` : ''}` }) : null,
    said.trim() ? button('복사', async (b) => { await navigator.clipboard.writeText(said.trim()); b.textContent = '복사됨'; setTimeout(() => { b.textContent = '복사'; }, 1500); }, 'small') : null, said.trim() && readOut ? listenButton(said.trim()) : null));
}
/** The answer is over: result says who gave it, error why there is none. */
function end({ result: r, error, unread = [] }) {
  const l = talk.live;
  endPiece();
  keeping(() => {
    l.wait.remove();
    for (const m of Object.values(l.steers)) m.remove();
    if (error) l.el.append(el('div', { className: 'bad', textContent: error }));
    else if (!l.el.childElementCount) l.el.append(el('div', { className: 'dim', textContent: r && r.aborted ? '멈췄습니다' : '(응답 없음)' }));
    meta(l.el, l.said, r);
  });
  const back = unread.filter((u) => typed.has(u.id)).map((u) => u.text).filter(Boolean); // nobody read it: it can be sent again
  typed.clear();
  talk.live = null;
  changed(back.join('\n'));
}

// ---------- sending ----------
/** files: [{ name, data (base64) }]. spoken: it was said aloud. While MIR works the words go to the answer it is working on. */
export async function send(text, files, spoken = false) {
  const args = [text, files, spoken];
  if (talk.live) {
    const r = await line.call('chat:send', args);
    if (r && r.id) typed.set(r.id, text);
    return;
  }
  box.append(userBox(text, files.map((f) => f.name)));
  heard = 0;
  begin();
  down(true);
  // The end is told with the news of the answer. The reply is all there is when the words did not get through.
  const mine = talk.live, over = (e) => setTimeout(() => { if (talk.live === mine) end(e); }, 2000);
  line.call('chat:send', args).then((result) => over({ result }), (e) => over({ error: clean(e) }));
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-href]'), c = e.target.closest('.copy');
  if (a && /^(https?|mailto):/i.test(a.dataset.href)) window.open(a.dataset.href, '_blank', 'noopener,noreferrer');
  if (c) navigator.clipboard.writeText(c.closest('.code').querySelector('code').textContent).then(() => { c.textContent = '복사됨'; setTimeout(() => { c.textContent = '복사'; }, 1500); }, () => {});
});
