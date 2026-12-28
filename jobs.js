// Handed-over work: what MIR does on its own and what it keeps an eye on.
/* global renderMarkdown */
import { $, el, button, toast, sure } from './ui.js';
import { takeButton } from './files.js';

const STATE = { waiting: '기다리는 중', running: '하는 중', asking: '허락 필요', done: '끝남', failed: '못 끝냄', stopped: '멈춤' };
const SIGN = { waiting: '⏳', running: '⚙️', asking: '❗', done: '✅', failed: '⚠️', stopped: '⏹' };
const over = (j) => ['done', 'failed', 'stopped'].includes(j.state);
const opened = new Set(), picked = new Map(), words = new Map(), logs = new Set();
const box = $('#jobs');
let line = null, list = [], tell = () => {};

/** onChange(how many wait for the user, how many are at work) */
export function setup(l, onChange) { line = l; tell = onChange; }
export function show(l) {
  list = l || [];
  tell(list.filter((j) => j.ask || j.scope || j.held).length, list.filter((j) => !j.watch && !over(j)).length);
  const at = document.activeElement;
  if (at && box.contains(at) && at.tagName === 'INPUT' && at.type !== 'checkbox' && at.value) return; // what is being typed must not be cut off
  box.replaceChildren(...(list.length ? list.map(card) : [el('p', { className: 'none', textContent: '맡긴 일이 없습니다. 할 일을 적고 "맡기기"를 누르면 PC가 혼자 끝까지 합니다.' })]));
}
const call = (ch, ...args) => async () => { const r = await line.call(ch, args); if (Array.isArray(r)) show(r); };
const press = (text, ch, args, cls) => button(text, call(ch, ...args), cls);
const hhmm = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const text = (t, className = '') => el('div', { className, textContent: t });
const row = (...kids) => el('div', { className: 'choices' }, ...kids);

const eyeLines = (v) => el('div', { className: 'eye' }, text(v.what), v.value ? text(v.value, 'now') : null,
  text([v.checked ? `${hhmm(v.checked)} 확인` : '', `${v.every >= 60 && v.every % 60 === 0 ? `${v.every / 60}시간` : `${v.every}분`}마다`, v.repeat ? '매번' : '', v.until ? `${new Date(v.until).toLocaleDateString('ko-KR')}까지` : ''].filter(Boolean).join(' · '), 'dim'),
  v.problem ? text(v.problem, 'bad') : null);

function head(id, sign, title, state) {
  const h = el('button', { type: 'button', className: 'j-head' }, el('span', { textContent: sign }), el('b', { textContent: title }), el('span', { className: 'dim', textContent: state }));
  h.setAttribute('aria-expanded', String(opened.has(id)));
  h.addEventListener('click', () => { if (!opened.delete(id)) opened.add(id); show(list); });
  return h;
}
function card(j) {
  const open = opened.has(j.id), c = el('article', { className: `job ${j.state || 'watch'}${open ? ' open' : ''}` });
  if (j.watch) {
    c.append(head(j.id, j.sign || '👁', j.title, j.problem ? '확인 안 됨' : j.value || ''));
    if (open) c.append(eyeLines(j), row(press(j.goal ? '지금 하기' : '지금 확인', 'watch:look', [j.id]), press(j.goal ? '그만 챙기기' : '그만 보기', 'watch:stop', [j.id], 'danger')));
    return c;
  }
  const done = j.plan.filter((s) => s.done).length;
  const state = j.held ? '멈춰 둠' : j.scope ? '허락 필요' : j.wait && j.state === 'waiting' && !j.first ? '때를 기다리는 중' : j.state === 'waiting' && j.problem ? '다시 시도 예정' : STATE[j.state];
  c.append(head(j.id, j.held ? '⏸' : j.scope ? '❗' : j.wait && j.state === 'waiting' ? '👁' : SIGN[j.state], j.title, over(j) || !j.plan.length ? state : `${state} ${done}/${j.plan.length}`));
  if (j.scope) {
    const rows = j.scope.items.map((i) => ({ i, tick: el('input', { type: 'checkbox', checked: picked.get(j.id + i.kind) ?? i.ok }) }));
    for (const { i, tick } of rows) tick.addEventListener('change', () => picked.set(j.id + i.kind, tick.checked));
    c.append(el('div', { className: 'ask' }, el('b', { textContent: '이 일에 필요한 허락' }), ...rows.map(({ i, tick }) => el('label', { className: 'tick' }, tick, el('span', { textContent: i.text }))),
      row(button('허용', () => call('jobs:allow', j.id, rows.filter((r) => r.tick.checked).map((r) => r.i.kind))(), 'primary'), press('그때그때 묻기', 'jobs:allow', [j.id, []]))));
  }
  if (j.ask) {
    c.append(el('div', { className: 'ask' }, el('b', { textContent: j.ask.label }), j.ask.reason ? el('p', { textContent: j.ask.reason }) : null, j.ask.preview ? el('pre', { className: 'preview', textContent: j.ask.preview }) : null,
      row(press('허용', 'jobs:answer', [j.id, j.ask.id, true], 'primary'), press('거부', 'jobs:answer', [j.id, j.ask.id, false])),
      ...(j.ask.again ? [press('이 일 동안 허용', 'jobs:answer', [j.id, j.ask.id, 'job'], 'wide'), el('small', { textContent: `이 일 동안: ${j.ask.again}` })] : [])));
  }
  if (j.held) c.append(row(press('이어서', 'jobs:go', [j.id], 'primary')));
  if (!open) return c;
  if (j.problem) c.append(text(j.problem, 'bad'));
  if (j.eye) c.append(eyeLines(j.eye), row(press('지금 확인', 'watch:look', [j.eye.id])));
  if (j.plan.length) c.append(el('ul', { className: 'plan' }, ...j.plan.map((s) => el('li', { className: s.done ? 'done' : '', textContent: s.text }))));
  if (j.result && over(j)) c.append(el('div', { className: 'md', innerHTML: renderMarkdown(j.result) }));
  for (const f of j.files) c.append(el('div', { className: 'file' }, el('span', { className: 'f-icon', textContent: '📄' }), el('div', { className: 'f-name' }, el('b', { textContent: f.name })), takeButton(f.name, (onPart) => line.fetch('jobs:file', [j.id, f.name], onPart))));
  if (j.log.length) {
    const log = el('details', { open: logs.has(j.id) }, el('summary', { textContent: '한 일' }), ...j.log.map((l) => text(l.text, 'dim')));
    log.addEventListener('toggle', () => { if (log.open) logs.add(j.id); else logs.delete(j.id); });
    c.append(log);
  }
  const more = el('input', { placeholder: over(j) ? '이어서 시킬 말' : '추가 지시', value: words.get(j.id) || '', enterKeyHint: 'send', autocomplete: 'off' });
  more.addEventListener('input', () => words.set(j.id, more.value));
  const say = el('form', { className: 'j-more' }, more, el('button', { className: 'primary', textContent: '보내기' }));
  say.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = more.value.trim();
    if (!t) return;
    more.value = ''; more.blur(); words.delete(j.id);
    await call('jobs:tell', j.id, t)().catch((x) => { words.set(j.id, t); toast(x.message); });
  });
  c.append(say, row(...(over(j) ? [press('다시', 'jobs:again', [j.id]), button('지우기', async () => { if (await sure('이 일을 목록에서 지울까요?', '지우기', '', true)) await call('jobs:remove', j.id)(); }, 'danger')] : [press('중지', 'jobs:stop', [j.id], 'danger')])));
  return c;
}
