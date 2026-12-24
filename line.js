// The phone's end of the line to the PC: the same questions and news as between two PCs (src/main/link.js), over the pipes
// of the wire (wire/: iroh in the browser). Spoken as HTTP/1.0, so an answer comes in one go and ends when its pipe does.

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // as in src/main/p2p.js
export const cleanCode = (t) => [...String(t).toUpperCase()].filter((c) => LETTERS.includes(c)).join('');

const SAYS = {
  'no-code': 'PC에서 "기기 추가"를 다시 누르고 새 코드를 넣어주세요.',
  wrong: '코드가 맞지 않습니다.',
  unknown: '이 폰은 PC에서 해제되었습니다. 다시 추가해 주세요.'
};
const OFF = 'PC에 연결할 수 없습니다. PC가 켜져 있고 서버 모드인지 확인해 주세요.';
const refused = (message) => Object.assign(new Error(message), { refused: true });

const enc = new TextEncoder(), dec = new TextDecoder();
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));
function within(ms, work, message = OFF) {
  let t;
  return Promise.race([work, new Promise((_ok, no) => { t = setTimeout(() => no(new Error(message)), ms); })]).finally(() => clearTimeout(t));
}
function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/** Sound or bytes inside a question. */
export const bin = (a) => ({ $bin: [a.constructor.name, toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))] });
const inflate = (b) => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();

/** One question over a pipe of its own. onHead(status, heads), then the answer's bytes piece by piece to take(). */
async function ask(pipe, { method = 'GET', path, heads = {}, body }, take, onHead = () => {}) {
  const data = body === undefined ? new Uint8Array() : enc.encode(body);
  const lines = [`${method} ${path} HTTP/1.0`, 'Host: mir', ...Object.entries(heads).map(([k, v]) => `${k}: ${v}`), ...(body === undefined ? [] : [`Content-Length: ${data.length}`])];
  await pipe.write(join([enc.encode(`${lines.join('\r\n')}\r\n\r\n`), data]));
  let first = new Uint8Array(), status = 0;
  for (;;) {
    const c = await pipe.read();
    if (!c) break;
    if (status) { take(c); continue; }
    first = join([first, c]);
    const end = first.findIndex((x, i) => x === 13 && first[i + 1] === 10 && first[i + 2] === 13 && first[i + 3] === 10);
    if (end < 0) continue;
    const [top, ...rest] = dec.decode(first.subarray(0, end)).split('\r\n');
    status = Number(top.split(' ')[1]);
    onHead(status, Object.fromEntries(rest.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()])));
    if (first.length > end + 4) take(first.subarray(end + 4));
  }
  try { pipe.finish(); } catch { /* it is gone */ }
  if (!status) throw new Error(OFF);
  return status;
}
async function answerOf(pipe, question) {
  const parts = [];
  const status = await ask(pipe, question, (c) => parts.push(c));
  return { status, text: dec.decode(join(parts)) };
}

/** Adds this phone with the code the PC shows. -> what it needs from now on; to be kept on the phone. */
export async function pair(wire, code, name, tries = 6) {
  const clean = cleanCode(code);
  if (clean.length !== 12) throw new Error('코드는 12자리입니다.');
  const key = wire.fromCode(clean), secret = wire.newSecret(), ep = await wire.Line.open(secret);
  try {
    let conn = null;
    for (let i = 0; !conn; i++) { // the way to a door that was just opened takes a moment to get around
      try { conn = await within(15000, ep.connect(wire.idOf(key.slice(0, 32)))); } catch { if (i + 1 >= tries) throw new Error('PC를 찾지 못했습니다. 코드와 PC의 인터넷 연결을 확인해 주세요.'); await nap(1200); }
    }
    const { status, text } = await within(30000, answerOf(await conn.pipe(), { method: 'POST', path: '/pair', body: JSON.stringify({ pass: hex(key.slice(32)), name, kind: 'phone' }) }));
    let b = {};
    try { b = JSON.parse(text); } catch { /* not MIR */ }
    if (status !== 200) throw refused(SAYS[b.error] || '연결하지 못했습니다.');
    await nap(300);
    conn.close();
    return { ...b, secret };
  } finally { Promise.resolve(ep.close()).catch(() => {}); }
}

const BEAT = 15000; // the PC says something at least this often
const OUT = /\(code 1\)/; // how p2p.js closes the line of somebody it does not know

export class Line {
  /** me: what pair() gave. onPush(channel, payload), onAsk(what, args) -> value, onState('on' | 'off' | 'refused', why),
   *  onFresh(): the PC lost track of this phone, what is on screen has to be fetched again. */
  constructor({ wire, me, onPush, onAsk, onState = () => {}, onFresh = () => {} }) {
    Object.assign(this, { wire, me, onPush, onAsk, onState, onFresh, state: 'off', why: '', stopped: false, last: 0, met: false, heard: 0, conn: null, ep: null });
    this.heads = { Authorization: `Bearer ${me.id}.${me.token}` };
    this.boot = random();
    this.waits = new Map();
    this.watchers = new Set();
  }

  set(state, why = '') {
    this.state = state; this.why = why;
    for (const f of [...this.watchers]) f();
    this.onState(state, why);
  }
  /** true once there is a line, false after ms or when there will be none. */
  ready(ms) {
    if (this.state !== 'off') return Promise.resolve(this.state === 'on');
    return new Promise((ok) => {
      const end = (v) => { clearTimeout(t); this.watchers.delete(f); ok(v); };
      const f = () => { if (this.state !== 'off') end(this.state === 'on'); };
      const t = setTimeout(() => end(false), ms);
      this.watchers.add(f);
    });
  }

  async pipe() {
    if (!this.conn) {
      const mine = this.conn = (async () => {
        this.ep = this.ep || this.wire.Line.open(this.me.secret);
        const conn = await within(12000, (await this.ep).connect(this.me.server));
        conn.gone().then((why) => { if (OUT.test(why)) this.out = true; if (this.conn === mine) this.drop(); }, () => {});
        return conn;
      })();
      mine.catch(() => { if (this.conn === mine) this.drop(true); });
    }
    return (await this.conn).pipe();
  }
  /** The line is no good any more. whole: neither is what it was made with. */
  drop(whole = false) {
    const { conn, ep } = this;
    this.conn = null;
    if (conn) conn.then((c) => c.close(), () => {});
    if (whole && ep) { this.ep = null; ep.then((e) => e.close(), () => {}).catch(() => {}); }
    if (this.broken) this.broken(new Error(OFF));
  }

  async start() {
    let wait = 700;
    while (!this.stopped) {
      try { await this.listen(() => { wait = 700; }); } catch (e) {
        if (e.refused) { this.drop(true); this.fail(e); this.set('refused', e.message); return; }
      }
      if (this.stopped) return;
      this.drop();
      await nap(50); // the reason comes on its own way
      if (this.out) { this.drop(true); this.fail(new Error(SAYS.unknown)); this.set('refused', SAYS.unknown); return; }
      if (this.state === 'on') this.set('off');
      await Promise.race([nap(wait), new Promise((ok) => { this.hurry = ok; })]);
      wait = Math.min(wait * 2, 15000);
    }
  }
  /** The phone is looked at again: a line that went quiet meanwhile is made anew at once. */
  wake() {
    if (this.stopped || this.state === 'refused') return;
    if (this.state === 'on' && Date.now() - this.heard > BEAT + 3000) this.drop(true);
    else if (this.state === 'on') { const { conn } = this; within(4000, this.post('/call', { id: random(), ch: 'phone:here', args: [] }, 1)).catch(() => { if (this.conn === conn) this.drop(true); }); }
    if (this.hurry) this.hurry();
  }

  async listen(onOpen) {
    const pipe = await this.pipe();
    let parts = [], work = Promise.resolve(), status = 0;
    const over = new Promise((_ok, no) => { this.broken = no; });
    over.catch(() => {});
    const quiet = setInterval(() => { if (Date.now() - this.heard > BEAT * 2.5) this.drop(true); }, 5000);
    this.heard = Date.now();
    const text = new TextDecoder();
    const take = (c) => {
      this.heard = Date.now();
      const t = text.decode(c, { stream: true });
      parts.push(t);
      if (!t.includes('\n')) return; // a big one is still coming in
      const all = parts.join('').split('\n\n');
      parts = [all.pop()];
      if (status !== 200) return;
      for (const block of all) {
        const line = block.split('\n').find((l) => l.startsWith('data: '));
        if (line) work = work.then(() => this.take(JSON.parse(line.slice(6)), onOpen)); // one after the other, also when one has to be unpacked
      }
    };
    try {
      await Promise.race([over, ask(pipe, { path: `/events?boot=${this.boot}&after=${this.last}`, heads: this.heads }, take, (s) => { status = s; })]);
      await work;
      if (status === 401) throw refused(SAYS.unknown);
    } finally { clearInterval(quiet); this.broken = null; try { pipe.stop(); } catch { /* gone */ } }
  }

  async take(e, onOpen) {
    if (e.n) { if (e.n <= this.last) return; this.last = e.n; }
    if (e.z) e = JSON.parse(await inflate(fromBase64(e.z)));
    if (e.t === 'hi') {
      const lost = e.fresh && this.met;
      if (e.fresh) this.last = 0;
      if (lost) this.fail(new Error('연결이 새로 시작되었습니다. 다시 해 주세요.'));
      this.met = true;
      onOpen();
      this.set('on');
      if (lost) this.onFresh();
    } else if (e.t === 'push') this.onPush(e.ch, e.payload);
    else if (e.t === 'reply') {
      const w = this.waits.get(e.id);
      this.waits.delete(e.id);
      if (w) { if (e.error != null) w.no(new Error(e.error)); else w.ok(e.value); }
    } else if (e.t === 'ask') this.answer(e);
  }
  async answer({ id, what, args }) {
    let out;
    try { out = { id, value: await this.onAsk(what, args) }; } catch (e) { out = { id, error: String(e.message || e) }; }
    this.post('/answer', out).catch(() => {});
  }

  fail(e) { for (const w of this.waits.values()) w.no(e); this.waits.clear(); }

  /** Sent again after a hiccup; the PC does not listen to a second copy. */
  async post(path, body, tries = 3) {
    const text = JSON.stringify(body);
    for (let i = 1; ; i++) {
      try {
        if (!(await this.ready(20000))) throw new Error(this.why || OFF);
        const { status } = await within(20000 + text.length / 10, this.pipe().then((p) => answerOf(p, { method: 'POST', path, heads: this.heads, body: text })));
        if (status !== 202) throw new Error(OFF);
        return;
      } catch (e) {
        if (i >= tries || this.stopped || this.state === 'refused') throw e;
        await nap(700);
      }
    }
  }
  call(ch, args = []) {
    const id = random();
    return new Promise((ok, no) => {
      this.waits.set(id, { ok, no });
      this.post('/call', { id, ch, args }).catch((e) => { if (this.waits.delete(id)) no(e); });
    });
  }
  /** Something big. onPart(bytes so far, of). -> { what the PC says about it, bytes } */
  async fetch(ch, args = [], onPart = () => {}) {
    if (!(await this.ready(20000))) throw new Error(this.why || OFF);
    const parts = [];
    let got = 0, of = 0;
    const pipe = await this.pipe();
    const status = await ask(pipe, { method: 'POST', path: '/fetch', heads: this.heads, body: JSON.stringify({ ch, args }) },
      (c) => { parts.push(c); got += c.length; onPart(got, of); }, (_s, heads) => { of = Number(heads['content-length']) || 0; });
    const all = join(parts), end = all.indexOf(10);
    if (end < 0 || all.length < of) throw new Error('받다가 끊겼습니다. 다시 해 주세요.');
    const { error, ...head } = JSON.parse(dec.decode(all.subarray(0, end)));
    if (status !== 200) throw new Error(error || OFF);
    return { ...head, bytes: all.slice(end + 1) };
  }

  stop() { this.stopped = true; this.drop(true); if (this.hurry) this.hurry(); this.fail(new Error('연결을 끊었습니다.')); }
}
