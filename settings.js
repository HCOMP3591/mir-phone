// What the phone may set: the brain, how much is asked, messages, and the line itself.
/* global LEVELS, askLevel, levelOf, planRows */
import { $, el, button, sheet, sure, segments, toast, clean } from './ui.js';

const BRAINS = [['local', '로컬'], ['claude', 'Claude'], ['anthropic', 'Claude API'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['openrouter', 'OpenRouter'], ['groq', 'Groq'], ['cerebras', 'Cerebras'], ['mistral', 'Mistral']];
const DEPTHS = [['auto', '자동'], ['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']];
const nameOf = (list, id) => (list.find((x) => x.id === id) || { name: id }).name;

/** Which brain answers, in a few words. */
export function brainLabel(prefs, server) {
  const b = prefs.brain || 'local';
  return [(BRAINS.find((x) => x[0] === b) || [b, b])[1], b === 'claude' ? nameOf(prefs.claude.models, prefs.claude.model) : b === 'local' ? String(server.model || '').replace(/^hf:|\.gguf$/g, '').split('/').pop() : (prefs.cloudModels || {})[b]].filter(Boolean).join(' · ');
}

// ---------- messages while the page is closed ----------
export const atHome = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const un64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (a, b) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function subscribe(line, key) {
  const reg = await navigator.serviceWorker.ready, mine = un64(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !same(sub.options.applicationServerKey, mine)) { await sub.unsubscribe(); sub = null; } // of another PC
  sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: mine });
  return line.call('phone:push', [sub.toJSON()]);
}
export async function turnOn(line, hello) {
  if (!canPush()) throw new Error('홈 화면에 추가한 MIR에서만 켤 수 있습니다.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('폰의 설정 → 알림 → MIR에서 알림을 켜 주세요.');
  hello.notify = await subscribe(line, hello.push);
}
/** The PC lost the address of this phone, or it changed. */
export async function keepOn(line, hello) {
  if (canPush() && !hello.off && Notification.permission === 'granted' && !hello.notify) hello.notify = await subscribe(line, hello.push).catch(() => false);
}
export const mayAsk = (hello) => canPush() && !hello.notify && Notification.permission === 'default';

// ---------- the sheet ----------
const rowOf = (name, ...kids) => el('div', { className: 's-row' }, el('span', { textContent: name }), ...kids);
const clouds = {};

/** state: { line, me, prefs, server, usage, hello }; how: { setPrefs(prefs), leave(), stopAll(), offPush(off) } */
export function settingsSheet(state, how) {
  return sheet('설정', (box, close) => {
    const rows = el('div', { className: 's-rows' });
    const change = async (patch) => { try { how.setPrefs(await state.line.call('settings:set', [patch])); } catch (e) { toast(clean(e)); } draw(); };
    const picker = (list, now, pick) => {
      const s = el('select', {}, ...list.map(([id, text]) => el('option', { value: id, textContent: text, selected: id === now })));
      s.addEventListener('change', () => pick(s.value));
      return s;
    };
    const flip = (on, set) => { const t = el('input', { type: 'checkbox', className: 'switch', checked: on }); t.setAttribute('role', 'switch'); t.addEventListener('change', () => set(t.checked, t)); return t; };
    function draw() {
      const { prefs, hello, line, usage } = state, b = prefs.brain || 'local', has = prefs.hasKey || {}, out = [];
      out.push(rowOf('두뇌', picker(BRAINS.filter(([id]) => id === 'local' || id === 'claude' || has[id]), b, (id) => change({ brain: id }))));
      if (b === 'claude') {
        const c = prefs.claude;
        out.push(rowOf('모델', picker(c.models.map((m) => [m.id, m.of ? m.name : `${m.name} (최신)`]), c.model, (id) => change({ claudeModel: id }))), rowOf('노력', picker(c.efforts.map((e) => [e.id, e.name]), c.effort, (id) => change({ claudeEffort: id }))));
        for (const r of planRows(usage && usage.plan)) out.push(rowOf(r.name, el('span', { className: r.hot ? 'warn' : 'dim', textContent: `${r.percent}%${r.reset ? ` · ${r.reset}에 다시` : ''}` })));
      } else {
        if (b !== 'local') {
          const now = (prefs.cloudModels || {})[b] || '';
          if (!clouds[b]) { clouds[b] = [now]; line.call('keys:models', [b]).then((l) => { clouds[b] = l; if (rows.isConnected) draw(); }, () => { delete clouds[b]; }); }
          out.push(rowOf('모델', picker([...new Set([now, ...clouds[b]])].map((m) => [m, m]), now, (m) => change({ cloudModels: { [b]: m } }))));
        }
        out.push(rowOf('생각 깊이', picker(DEPTHS, prefs.think || 'auto', (id) => change({ think: id }))));
      }
      out.push(el('div', { className: 's-row tall' }, el('span', { textContent: '허락' }), segments(LEVELS.map((l) => [l.id, l.name]), askLevel(prefs), async (id) => {
        const l = LEVELS.find((x) => x.id === id);
        if (!l.sure || await sure(l.name, '이렇게 하기', `${l.sure} PC의 설정도 함께 바뀝니다.`)) await change(levelOf(id));
      })));
      out.push(rowOf('PC 화면 보기', flip(!!prefs.vision, (on) => change({ vision: on }))));
      const push = flip(!!hello.notify, async (on, t) => {
        try { if (on) await turnOn(line, hello); else hello.notify = await line.call('phone:push', [null]); how.offPush(!on); } catch (e) { toast(clean(e), { ms: 7000 }); }
        t.checked = !!hello.notify;
      });
      out.push(rowOf('알림', push));
      if (!canPush() && !atHome()) out.push(el('p', { className: 'dim', textContent: '알림은 홈 화면에 추가한 MIR에서만 됩니다.' }));
      out.push(el('div', { className: 'choices' }, button('PC의 일 모두 멈추기', async () => { await line.call('stop:all'); close(); }, 'danger'), button('이 폰 연결 끊기', async () => {
        if (await sure('연결을 끊을까요?', '끊기', '다시 쓰려면 PC에서 새 코드를 받아야 합니다.', true)) { close(); how.leave(); }
      }, 'danger')));
      out.push(el('p', { className: 'dim', textContent: `${hello.name || state.me.server} · MIR ${hello.version || ''}` }));
      rows.replaceChildren(...out);
    }
    draw();
    box.append(rows, button('닫기', () => close(), 'wide'));
  });
}
