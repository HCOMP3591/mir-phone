// The page on the user's phone. It shows what the MIR on their PC does; nothing of it is kept here but the key of the line.
import { $, el, button, toast, sheet, choose, clean } from './ui.js';
import { Line, pair, cleanCode, toBase64 } from './line.js';
import { Atom } from './atom.js';
import * as chat from './talk.js';
import * as jobs from './jobs.js';
import { prepare } from './files.js';
import * as voice from './voice.js';
import { atHome, brainLabel, settingsSheet, keepOn, mayAsk, turnOn } from './settings.js';

const KEY = 'mir-phone', store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(`${KEY}${k}`)); } catch { return null; } },
  set: (k, v) => { if (v == null) localStorage.removeItem(`${KEY}${k}`); else localStorage.setItem(`${KEY}${k}`, JSON.stringify(v)); }
};
const state = { line: null, me: null, prefs: { claude: { models: [], efforts: [] } }, server: {}, usage: null, hello: {}, convs: [], view: 'chat', loaded: false, asks: 0, atWork: 0 };
const input = $('#input');
let wire = null;
async function getWire() {
  if (!wire) { const w = await import('./wire/wire.js'); await w.default(); wire = w; }
  return wire;
}

// ---------- adding this phone ----------
const sleeping = new Atom($('#sleeping'), 'dark');
const phoneName = () => (/iPad|Macintosh.*Mobile/.test(navigator.userAgent) ? '아이패드' : /iPhone/.test(navigator.userAgent) ? '아이폰' : /Android/.test(navigator.userAgent) ? '안드로이드 폰' : '브라우저');
function showPairing(why = '') {
  $('#app').hidden = true;
  $('#pairing').hidden = false;
  $('#p-why').hidden = !why;
  $('#p-why').textContent = why;
  const code = cleanCode(location.hash.slice(1)).match(/.{1,4}/g), form = $('#p-form'), first = /iPhone|iPad/.test(navigator.userAgent) && !atHome();
  if (code && code.join('').length === 12) $('#p-code').value = code.join('-');
  $('#p-home').hidden = $('#p-here').hidden = !first;
  form.hidden = first;
  const keep = $('#p-keep'), text = $('#p-code').value;
  keep.hidden = !first || !text;
  keep.textContent = `${text} 복사`;
  keep.onclick = () => navigator.clipboard.writeText(text).then(() => { keep.textContent = '복사됨'; }, () => {});
  $('#p-here').onclick = () => { $('#p-home').hidden = $('#p-here').hidden = keep.hidden = true; form.hidden = false; };
}
$('#p-code').addEventListener('input', (e) => {
  if (e.isComposing) return;
  const t = e.target, all = t.selectionStart === t.value.length, clear = cleanCode(t.value).slice(0, 12);
  if (all) t.value = (clear.match(/.{1,4}/g) || []).join('-');
});
$('#p-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = $('#p-form button'), why = $('#p-why');
  if (b.disabled) return;
  b.disabled = true; why.hidden = true; b.textContent = '연결하는 중…'; sleeping.set('idle');
  try {
    const me = await pair(await getWire(), $('#p-code').value, phoneName());
    me.secret = toBase64(me.secret);
    store.set('', me);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    history.replaceState(null, '', './');
    $('#p-code').value = '';
    start(me);
  } catch (x) { why.textContent = clean(x); why.hidden = false; }
  b.disabled = false; b.textContent = '연결'; sleeping.set('dark');
});

// ---------- the line ----------
async function start(me) {
  $('#pairing').hidden = true;
  $('#app').hidden = false;
  state.me = me;
  state.hello = { off: !!store.get('-quiet') };
  input.value = store.get('-draft') || '';
  fit();
  draw();
  let w;
  try { w = await getWire(); } catch { state.why = '페이지를 다 받지 못했습니다'; draw(); setTimeout(() => start(me), 5000); return; }
  const line = state.line = new Line({
    wire: w, me: { ...me, secret: Uint8Array.from(atob(me.secret), (c) => c.charCodeAt(0)) }, onPush, onAsk, onFresh: load,
    onState: (now, why) => {
      state.why = why;
      if (now === 'refused') { leave(why); return; }
      draw();
      if (now === 'on' && !state.loaded) load();
    }
  });
  chat.setup(line, talkChanged, voice.read);
  voice.setup(line, { send: (text) => { show('chat'); chat.send(text, [], true).catch((e) => toast(clean(e))); }, live: () => !!chat.talk.live, prefs: (p) => { state.prefs = p; voice.told(p); draw(); } });
  jobs.setup(line, (asks, atWork) => { Object.assign(state, { asks, atWork }); draw(); });
  line.start();
}
/** Everything the page shows, asked for at once. */
let loads = 0;
async function load() {
  const { line } = state, mine = ++loads, wanted = /^#talk=([\w-]+)$/.exec(location.hash);
  if (/^#jobs$/.test(location.hash)) show('jobs');
  history.replaceState(null, '', './');
  const set = (k) => (v) => { if (mine === loads) state[k] = v; draw(); };
  try {
    await Promise.all([
      chat.open(() => (wanted ? line.call('chat:open', [wanted[1]]).catch(() => line.call('chat:current')) : line.call('chat:current'))),
      line.call('settings:get').then((p) => {
        set('prefs')(p);
        voice.told(p);
        if (p.voiceOn && !voice.talking()) line.call('settings:set', [{ voiceOn: false }]).catch(() => {}); // the page was closed in the middle of a talk
      }), line.call('server:get').then(set('server')), line.call('chat:list').then(set('convs')), line.call('jobs:view').then(jobs.show), line.call('chat:usage').then(set('usage')),
      line.call('phone:hello').then((h) => { Object.assign(state.hello, h); return keepOn(line, state.hello); })
    ]);
    state.loaded = true;
  } catch (e) { if (line.state === 'on') toast(clean(e)); else setTimeout(() => { if (mine === loads && line.state === 'on') load(); }, 1500); }
  draw();
}
function leave(why = '') {
  if (voice.talking()) voice.talk(false).catch(() => {});
  if (state.line) state.line.stop();
  store.set('', null);
  store.set('-draft', null);
  Object.assign(state, { line: null, me: null, loaded: false, convs: [] });
  if (navigator.serviceWorker) navigator.serviceWorker.ready.then((r) => r.pushManager && r.pushManager.getSubscription()).then((s) => s && s.unsubscribe()).catch(() => {});
  showPairing(why);
}

const again = () => chat.open(() => state.line.call('chat:current')).catch(() => {});
const heard = {
  agent: chat.news, tts: voice.news, jobs: jobs.show, 'chat:changed': again,
  convs: (l) => { state.convs = l; draw(); }, settings: (p) => { state.prefs = p; voice.told(p); draw(); }, server: (s) => { state.server = s; draw(); }, usage: (u) => { state.usage = u; },
  notice: (t) => toast(t), halted: ({ held }) => chat.note(`모두 멈췄습니다${held ? ` · 맡긴 일 ${held}개는 '이어서'를 누르면 계속합니다` : ''}`),
  reminder: (r) => { const t = `${r.alert ? '⚠️' : '⏰'} ${r.text}`; chat.note(t); toast(t, { ms: 8000 }); },
  say: ({ text, short, talk, kind, acts }) => { if (!talk || talk === chat.talk.id) { if (kind === 'ask') chat.note(text); else chat.say(text, acts); } else toast((short || text).split('\n')[0], { ms: 8000, tap: () => openTalk(talk) }); }
};
function onPush(ch, payload) { if (heard[ch]) heard[ch](payload); }
/** What the PC asks this phone. */
async function onAsk(what, [a]) {
  if (what === 'seen') { // a message for the user: is it needed?
    if (document.visibilityState !== 'visible') return false;
    if (!(a.view === 'jobs' ? state.view === 'jobs' : a.talk && a.talk === chat.talk.id && state.view === 'chat')) toast(`${a.title}\n${a.body}`, { ms: 8000, tap: () => go(a) });
    return true;
  }
  if (what === 'dialog') return choose({ message: a.message || a.title, detail: a.detail, buttons: a.buttons, cancelId: a.cancelId ?? a.buttons.length - 1, bad: a.type === 'warning' });
  throw new Error('폰에서는 할 수 없습니다.');
}
const go = (m) => { if (m.talk) openTalk(m.talk); else if (m.view === 'jobs') show('jobs'); };

// ---------- what is on the screen ----------
function show(view) {
  state.view = view;
  drawer(false);
  draw();
}
const drawer = (open) => { document.body.classList.toggle('drawn', open); $('#shade').hidden = !open; };
async function openTalk(id) {
  show('chat');
  if (id !== chat.talk.id) await chat.open(() => state.line.call('chat:open', [id])).catch((e) => toast(clean(e)));
}
async function newTalk() {
  show('chat');
  if (!chat.empty() || chat.talk.live) await chat.open(() => state.line.call('chat:new')).catch((e) => toast(clean(e)));
  input.focus();
}
function talkChanged(back = '') {
  if (back && !input.value.trim()) { input.value = back; size(); }
  draw();
}
const when = (t) => { const d = new Date(t), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : `${d.getMonth() + 1}/${d.getDate()}`; };

const rows = new Map(); // the same rows stay, so a tap on one always lands
function talkRow(id) {
  const b = el('button', { type: 'button', className: 'talk' }, el('span', { className: 'mark' }), el('span', { className: 'label' }), el('span', { className: 'dim' }));
  const more = el('button', { type: 'button', className: 'icon more' }, el('i')), row = el('div', { className: 't-row' }, b, more);
  more.setAttribute('aria-label', '이름 바꾸기, 삭제');
  b.addEventListener('click', () => openTalk(id));
  more.addEventListener('click', () => talkMenu(id));
  return row;
}
async function talkMenu(id) {
  const c = state.convs.find((x) => x.id === id);
  if (!c) return;
  await sheet(c.title, (box, close) => {
    const name = el('input', { value: c.title, maxLength: 80, autocomplete: 'off' });
    box.append(el('form', { className: 'j-more' }, name, el('button', { className: 'primary', textContent: '이름 바꾸기' })), el('div', { className: 'choices' }, button('삭제', () => {
      close();
      const mine = id === chat.talk.id;
      state.line.call('chat:delete', [id]).then((l) => { state.convs = l; if (mine && !l.some((x) => x.id === id)) again(); draw(); }, (e) => toast(clean(e)));
    }, 'danger'), button('닫기', () => close())));
    $('form', box).addEventListener('submit', (e) => {
      e.preventDefault();
      if (name.value.trim()) state.line.call('chat:rename', [id, name.value.trim()]).then((l) => { state.convs = l; draw(); }, (x) => toast(clean(x)));
      close();
    });
  });
}

const FROM = { starting: '모델을 켜는 중', error: '모델을 켜지 못했습니다' };
function draw() {
  if ($('#app').hidden) return;
  const { line, prefs, server, convs, view } = state, on = !!line && line.state === 'on', live = !!chat.talk.live, c = convs.find((x) => x.id === chat.talk.id);
  document.body.classList.toggle('jobs', view === 'jobs');
  $('#messages').hidden = $('#composer').hidden = view !== 'chat';
  $('#jobs').hidden = view !== 'jobs';
  $('#where b').textContent = view === 'jobs' ? '맡긴 일' : c ? c.title : state.loaded ? '새 대화' : 'MIR';
  $('#where').classList.toggle('on', on);
  $('#where em').textContent = !on ? (state.loaded ? '다시 잇는 중…' : `${state.me?.name || 'PC'} 찾는 중…`) : !state.loaded ? '불러오는 중…' : (prefs.brain === 'local' && FROM[server.state]) || brainLabel(prefs, server);
  $('#menu').classList.toggle('call', state.asks > 0 || convs.some((x) => x.asks && x.id !== chat.talk.id));
  $('#d-jobs .count').textContent = state.asks ? `${state.asks}` : state.atWork ? `${state.atWork}` : '';
  $('#d-jobs').classList.toggle('call', state.asks > 0);
  const list = convs.map((x) => {
    if (!rows.has(x.id)) rows.set(x.id, talkRow(x.id));
    const r = rows.get(x.id);
    r.classList.toggle('now', x.id === chat.talk.id);
    r.classList.toggle('asks', !!x.asks);
    r.classList.toggle('busy', !!x.busy);
    r.querySelector('.label').textContent = x.title;
    r.querySelector('.dim').textContent = x.asks ? '허락 필요' : x.busy ? '하는 중' : when(x.updated);
    return r;
  });
  const nav = $('#talks');
  if (list.length !== nav.childElementCount || list.some((r, i) => nav.children[i] !== r)) nav.replaceChildren(...list);
  for (const id of rows.keys()) if (!convs.some((x) => x.id === id)) rows.delete(id);
  blank();
  const say = !!input.value.trim() || files.length > 0;
  $('#stop').hidden = !live;
  $('#hand').hidden = live;
  $('#send').textContent = live ? '덧붙이기' : '전송';
  $('#send').disabled = $('#hand').disabled = !on || !say || sending;
}
/** What stands where nothing was said yet. */
function blank() {
  const box = $('#messages'), there = $('.blank', box);
  if (!chat.empty()) { if (there) there.remove(); return; }
  if (!there) {
    const c = el('canvas', { width: 360, height: 360 });
    box.append(el('div', { className: 'blank' }, c, el('p')));
    blank.atom = new Atom(c, 'dark');
  }
  const on = !!state.line && state.line.state === 'on', p = $('.blank p', box), ask = on && state.loaded && !state.hello.off && mayAsk(state.hello);
  blank.atom.set(on ? 'idle' : 'dark');
  p.textContent = on ? '무엇을 할까요?' : 'PC가 켜져 있고 MIR이 서버 모드인지 확인하세요';
  p.hidden = !on && !state.slow;
  const b = $('.blank button', box);
  if (ask && !b) p.after(button('알림 켜기', async () => { await turnOn(state.line, state.hello); draw(); }), el('small', { textContent: '허락이 필요하거나 일이 끝나면 알려줍니다' }));
  if (!ask && b) { b.nextElementSibling.remove(); b.remove(); }
}
setInterval(() => { const off = !!state.line && state.line.state !== 'on'; if (off && !state.off) state.off = Date.now(); if (!off) state.off = 0; const slow = !!state.off && Date.now() - state.off > 9000; if (slow !== state.slow) { state.slow = slow; draw(); } }, 1000);

// ---------- writing ----------
let files = [], sending = false;
function size() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, innerHeight * 0.32)}px`;
}
input.addEventListener('input', () => { size(); store.set('-draft', input.value || null); draw(); if (state.line && state.prefs.brain === 'local' && state.server.state === 'resting' && !input.woke) { input.woke = true; state.line.call('server:wake').catch(() => {}); } });
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#add input').addEventListener('change', async (e) => {
  const list = [...e.target.files];
  e.target.value = '';
  for (const f of list) { const p = await prepare(f).catch(() => null); if (p) files.push(p); }
  drawFiles();
});
function drawFiles() {
  $('#files').hidden = !files.length;
  $('#files').replaceChildren(...files.map((f) => { const b = el('button', { type: 'button', className: 'chip', textContent: `${f.name} ✕` }); b.addEventListener('click', () => { files = files.filter((x) => x !== f); drawFiles(); }); return b; }));
  draw();
}
/** Hands what is written to run(text, files); it comes back when that did not work. */
async function away(run) {
  const text = input.value.trim(), mine = files;
  if ((!text && !mine.length) || sending) return;
  sending = true;
  input.value = ''; files = []; input.woke = false; size(); drawFiles();
  try { await run(text, mine); store.set('-draft', null); } catch (e) { toast(clean(e)); if (!input.value) { input.value = text; files = mine; size(); drawFiles(); } }
  sending = false;
  draw();
}
$('#composer').addEventListener('submit', (e) => { e.preventDefault(); away((text, list) => chat.send(text, list)); });
const aloud = (run) => async (e) => {
  const b = e.currentTarget;
  if (!state.loaded || !state.line || state.line.state !== 'on') return;
  if (!state.hello.voice) { toast(state.hello.voice === false ? 'PC의 MIR에서 음성을 한 번 켜서 먼저 설치해 주세요.' : 'PC의 MIR을 새 버전으로 바꿔 주세요.'); return; }
  b.disabled = true;
  try { await run(); } catch (x) { toast(clean(x), { ms: 7000 }); }
  b.disabled = false;
};
$('#sound').addEventListener('click', aloud(() => voice.hearing(!state.prefs.speak)));
$('#mic').addEventListener('click', aloud(() => voice.talk(!voice.talking())));
$('#aloud-end').addEventListener('click', () => voice.talk(false).catch(() => {}));
$('#stop').addEventListener('click', () => state.line.call('chat:stop').catch((e) => toast(clean(e))));
$('#hand').addEventListener('click', () => away(async (text, list) => {
  if (!text) throw new Error('맡길 일을 적어 주세요.');
  jobs.show(await state.line.call('jobs:add', [text, list]));
  toast('맡았습니다', { tap: () => show('jobs') });
}));

$('#menu').addEventListener('click', () => { if (state.view === 'jobs') show('chat'); else drawer(true); });
$('#shade').addEventListener('click', () => drawer(false));
$('#where').addEventListener('click', () => { if (state.loaded) $('#d-settings').click(); });
$('#fresh').addEventListener('click', newTalk);
$('#d-new').addEventListener('click', newTalk);
$('#d-jobs').addEventListener('click', () => show('jobs'));
$('#d-settings').addEventListener('click', () => {
  drawer(false);
  if (!state.loaded) return;
  settingsSheet(state, { setPrefs: (p) => { state.prefs = p; draw(); }, leave: () => leave(), offPush: (off) => { state.hello.off = off; store.set('-quiet', off || null); draw(); } });
});
{ // the list comes with a pull from the edge and goes with a push back
  let from = null;
  addEventListener('touchstart', (e) => { const t = e.touches[0], open = document.body.classList.contains('drawn'); from = e.touches.length === 1 && (open || t.clientX < 28) ? { x: t.clientX, y: t.clientY, open } : null; }, { passive: true });
  addEventListener('touchmove', (e) => { if (!from) return; const t = e.touches[0], dx = t.clientX - from.x; if (Math.abs(t.clientY - from.y) > 40) from = null; else if (!from.open && dx > 60) { drawer(true); from = null; } else if (from && from.open && dx < -60) { drawer(false); from = null; } }, { passive: true });
}

// The keyboard covers the page instead of making it smaller: what is left of the screen is measured.
function fit() {
  const v = window.visualViewport;
  if (!v) return;
  document.documentElement.style.setProperty('--h', `${v.height}px`);
  document.body.classList.toggle('typing', v.height < screen.height * 0.7 && document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName));
  if (v.offsetTop) scrollTo(0, 0);
}
if (window.visualViewport) for (const ev of ['resize', 'scroll']) visualViewport.addEventListener(ev, fit);

// ---------- looked at again ----------
function awake() {
  if (document.visibilityState !== 'visible') return;
  if (state.line) state.line.wake();
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  if (navigator.serviceWorker) navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((l) => l.forEach((n) => n.close())).catch(() => {});
}
for (const [to, ev] of [[document, 'visibilitychange'], [window, 'online'], [window, 'pageshow']]) to.addEventListener(ev, awake);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.go && state.line) go(e.data.go); });
}
addEventListener('hashchange', () => { if (!state.me) showPairing(); });

const kept = store.get('');
if (kept && kept.secret) start(kept); else showPairing();
