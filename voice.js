// Speaking with MIR: what it says is played here, and what the user says goes to the PC while they are still speaking.
/* global packSound, unpackSound */
import { $, toast, clean } from './ui.js';
import { bin } from './line.js';
import { Atom } from './atom.js';

const RATE = 16000, FRAME = 1024;                 // of the microphone, as on the PC (src/renderer/media.js)
const PIECE = 8;                                  // frames sent at once: half a second
const HM = 1900, WAIT = 6500;                     // ms without a word until MIR makes a sound, and says that it takes longer
const STOP = /^(미르야?,?\s*)?(그만|멈춰|스톱|정지|중지|조용히)(\s?(해|해줘|해 줘|요|줘))?[.!~]*$/;

let line = null, how = {}, prefs = {}, ctx = null, out = null, meter = null;
/** l: the line. h: { send(text), live(): is an answer being written, changed() } */
export function setup(l, h) { line = l; how = h; lines.clear(); }
export const talking = () => mic.on;

// ---------- the sound of this phone ----------
/** Has to be called from a tap the first time: before that a phone plays nothing. */
function unlock() {
  if (navigator.audioSession) { try { navigator.audioSession.type = mic.on || mic.starting ? 'play-and-record' : 'playback'; } catch { /* an older one */ } }
  if (!ctx || ctx.state === 'closed') {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    meter = ctx.createAnalyser();
    meter.fftSize = 512;
    out = ctx.createGain();
    out.connect(meter);
    meter.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
const wanted = () => !!(prefs.speak || mic.on);
addEventListener('click', () => { if (wanted() && (!ctx || ctx.state !== 'running')) unlock(); }, true);

const player = { gen: 0, next: 0, on: [], open: false, spoke: false, goesOn: false, said: [], own: false };
const speaking = () => !!ctx && ctx.currentTime < player.next - 0.05;
function play(pcm, sr, gap = 0) {
  if (!ctx || !pcm.length) return;
  const b = ctx.createBuffer(1, pcm.length, sr), s = ctx.createBufferSource();
  b.copyToChannel(pcm, 0);
  s.buffer = b;
  s.connect(out);
  // The line is not even: a little is kept in hand before the first word.
  const at = Math.max(ctx.currentTime + (player.next > ctx.currentTime ? 0.02 : 0.15), player.next + gap);
  s.start(at);
  player.next = at + b.duration;
  player.on.push(s);
  s.onended = () => { player.on = player.on.filter((x) => x !== s); draw(); };
  draw();
}
function hush() {
  for (const s of player.on) { try { s.stop(); } catch { /* it is over */ } }
  player.on = [];
  player.next = 0;
}
const heardSoFar = () => player.said.filter((s) => ctx && s.at < ctx.currentTime).map((s) => s.text).join(' ');
const soundOf = (m) => unpackSound(m.a.$bin ? Uint8Array.from(atob(m.a.$bin[1]), (c) => c.charCodeAt(0)) : m.a);

/** News of the voice from the PC. */
export function news(m) {
  if (m.type === 'start') {
    hush();
    Object.assign(player, { gen: m.gen, open: true, spoke: false, goesOn: false, said: [] });
    clearTimeout(player.hm); clearTimeout(player.wait);
    if (mic.on) { player.hm = setTimeout(() => bridge('filler'), HM); player.wait = setTimeout(() => bridge('think'), WAIT); }
  } else if (m.type === 'stop') { player.gen = m.gen; player.open = false; hush(); } else if (m.gen !== undefined && m.gen !== player.gen) return;
  else if (m.type === 'audio') {
    const pcm = soundOf(m), gap = player.spoke && !player.goesOn ? 0.06 : 0;
    play(pcm, m.sr, gap);
    if (m.text) player.said.push({ at: player.next - pcm.length / m.sr, text: m.text });
    player.spoke = true;
    player.goesOn = !!m.open;
  } else if (m.type === 'end') player.open = false;
  else if (m.type === 'wait' && m.kind === 'tool') { clearTimeout(player.hm); bridge('tool'); }
  draw();
}

// The short lines for the waiting come one by one, when nothing else is on the line.
const lines = new Map();
async function fetchLines() {
  const mine = line;
  for (const kind of ['filler', 'tool', 'think']) {
    for (let i = (lines.get(kind) || []).length, of = 3; i < Math.min(of, 3); i++) {
      while (mic.on && (how.live() || speaking() || mic.rec)) await new Promise((ok) => setTimeout(ok, 700));
      if (!mic.on || line !== mine) return;
      const l = await mine.call('phone:line', [kind, i]);
      of = l.of;
      if (l.a) lines.set(kind, [...(lines.get(kind) || []), { pcm: soundOf(l), sr: l.sr }]);
    }
  }
}
let last = null;
function bridge(kind) {
  const all = lines.get(kind) || lines.get('filler') || [];
  if (!all.length || !player.open || player.spoke || speaking() || mic.rec) return;
  const left = all.filter((x) => x !== last);
  last = (left.length ? left : all)[Math.floor(Math.random() * (left.length || all.length))];
  play(last.pcm, last.sr);
}

/** Reads one answer aloud. Called from a tap. */
export async function read(text) {
  if (speaking()) { quiet(); return; }
  unlock();
  await line.call('voice:say', [text]);
}
function quiet(heard = '') { hush(); player.open = false; line.call('voice:stop', [heard]).catch(() => {}); draw(); }

// ---------- the microphone ----------
const mic = { on: false, starting: false, rec: null, floor: 0.01, loud: 0, quiet: 0, pre: [], busy: false, barge: 0 };

async function listen() {
  mic.starting = true;
  unlock();
  try {
    mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (ctx.state !== 'running') await ctx.resume();
    const src = ctx.createMediaStreamSource(mic.stream), node = ctx.createScriptProcessor(2048, 1, 1), mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    const slow = slower(ctx.sampleRate, onFrame);
    node.onaudioprocess = (e) => slow(e.inputBuffer.getChannelData(0));
    Object.assign(mic, { on: true, src, node, mute, rec: null, floor: 0.01, loud: 0, quiet: 0, pre: [], busy: false, barge: 0 });
    for (const t of mic.stream.getTracks()) t.onended = () => { if (mic.on) talk(false); };
  } finally { mic.starting = false; }
}
function deaf() {
  mic.on = false;
  if (mic.node) { mic.node.onaudioprocess = null; mic.src.disconnect(); mic.node.disconnect(); mic.mute.disconnect(); }
  if (mic.stream) for (const t of mic.stream.getTracks()) { t.onended = null; t.stop(); }
  Object.assign(mic, { stream: null, node: null, src: null, rec: null, pre: [] });
}
/** From the rate of the phone to frames at 16000: each sample is the mean of those it stands for. */
export function slower(rate, take) {
  const by = rate / RATE;
  let frame = new Float32Array(FRAME), n = 0, sum = 0, count = 0, left = by;
  return (block) => {
    for (const x of block) {
      sum += x; count++; left--;
      if (left > 0) continue;
      frame[n++] = sum / count;
      sum = count = 0; left += by;
      if (n === FRAME) { take(frame); frame = new Float32Array(FRAME); n = 0; }
    }
  };
}

/** What is being said, on its way to the PC piece by piece. */
class Phrase {
  constructor(frames) { this.id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; this.n = 0; this.all = frames.length; this.wait = [...frames]; }
  add(frame) { this.all++; this.wait.push(frame); if (this.wait.length >= PIECE) this.go(); }
  go(end = false) {
    const pcm = new Float32Array(this.wait.length * FRAME);
    this.wait.forEach((f, i) => pcm.set(f, i * FRAME));
    this.wait = [];
    const args = [this.id, this.n++, bin(packSound(pcm))];
    if (end) return line.call('phone:hear', [...args, this.n]);
    line.call('phone:hear', args).catch(() => {}); // a missing piece is told at the end
    return undefined;
  }
}
const secs = (frames) => frames * FRAME / RATE;

function onFrame(frame) {
  let sum = 0;
  for (const x of frame) sum += x * x;
  const rms = Math.sqrt(sum / frame.length);
  mic.level = rms;
  if (mic.busy) { mic.rec = null; mic.loud = 0; return; }
  const keep = () => { mic.pre.push(frame); if (mic.pre.length > 8) mic.pre.shift(); };
  if (speaking()) { // loud and clear over MIR's own voice: the user cuts in
    mic.rec = null;
    keep();
    mic.barge = rms > Math.max(0.06, mic.floor * 9) ? mic.barge + 1 : 0;
    if (mic.barge < 6) return;
    mic.barge = 0;
    quiet(heardSoFar());
    begin();
    return;
  }
  const loud = Math.max(0.012, mic.floor * 3.2);
  if (!mic.rec) {
    mic.floor = mic.floor * 0.97 + Math.min(rms, 0.05) * 0.03;
    keep();
    mic.loud = rms > loud ? mic.loud + 1 : 0;
    if (mic.loud >= 3) begin();
    return;
  }
  mic.rec.add(frame);
  mic.quiet = rms > loud * 0.8 ? 0 : mic.quiet + 1;
  const still = secs(mic.quiet), said = secs(mic.rec.all) - still;
  if (!mic.quiet) mic.early = null;
  else if (still > 0.35 && !mic.early && said >= 0.35) { mic.early = mic.rec.go(true); mic.early.catch(() => {}); } // understood by the time the pause is long enough
  if (still <= 0.7 && secs(mic.rec.all) <= 30) return;
  const { rec, early } = mic;
  mic.rec = mic.early = null;
  if (said >= 0.35) understand(early || rec.go(true)); else draw();
}
function begin() {
  mic.rec = new Phrase(mic.pre);
  mic.pre = []; mic.quiet = 0; mic.loud = 0; mic.early = null;
  if (!how.live()) line.call('voice:wake').catch(() => {});
  draw();
}
async function understand(words) {
  mic.busy = true;
  draw();
  try {
    const text = String(await words || '').trim();
    if (text && mic.on) { if (STOP.test(text) && how.live()) line.call('chat:stop').catch(() => {}); else if (!STOP.test(text)) how.send(text); }
  } catch (e) { toast(clean(e)); } finally { mic.busy = false; draw(); }
}

// ---------- the switches ----------
/** The settings of this phone as the PC has them. */
export function told(p) { prefs = p; draw(); }
async function set(patch) {
  const p = await line.call('settings:set', [patch]);
  for (const [k, v] of Object.entries(patch)) if (!!p[k] !== v) throw new Error('PC의 MIR을 새 버전으로 바꿔 주세요.');
  how.prefs(p);
}
/** MIR's answers aloud, or not. Called from a tap. */
export async function hearing(on) {
  if (on) unlock(); else if (!mic.on) quiet();
  await set({ speak: on });
}
let lock = null;
const awake = async () => { try { if (mic.on && navigator.wakeLock && !(lock && !lock.released)) lock = await navigator.wakeLock.request('screen'); } catch { /* it goes dark after a while */ } };
/** A talk aloud in the chat that is open. Called from a tap. */
export async function talk(on) {
  if (!on) {
    deaf(); quiet();
    if (lock) { lock.release().catch(() => {}); lock = null; }
    if (navigator.audioSession) { try { navigator.audioSession.type = prefs.speak ? 'playback' : 'auto'; } catch { /* an older one */ } }
    draw();
    await set({ voiceOn: false });
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('이 브라우저에서는 마이크를 쓸 수 없습니다.');
  try { await listen(); } catch (e) { deaf(); throw /NotAllowed|Permission/.test(`${e.name}`) ? new Error('마이크가 막혀 있습니다. 아이폰 설정 → 앱 → Safari → 마이크에서 허용해 주세요.') : e; }
  draw();
  try { await set({ voiceOn: true }); } catch (e) { deaf(); draw(); throw e; }
  awake();
  line.call('voice:wake').catch(() => {});
  fetchLines().catch(() => {});
}
// Out of sight a phone neither hears nor plays.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { awake(); if (wanted() && ctx) ctx.resume().catch(() => {}); } else if (mic.on) talk(false).catch(() => {});
});

// ---------- what is seen of it ----------
const bar = $('#aloud'), says = $('#aloud span'), orb = new Atom($('#aloud canvas'), 'idle');
let level = 0;
function state() {
  if (!line || line.state !== 'on') return ['dark', '다시 잇는 중…'];
  if (mic.rec) return ['busy', '듣는 중…'];
  if (mic.busy) return ['busy', '알아듣는 중…'];
  if (speaking()) return ['idle', '말하는 중 · 누르면 멈춤'];
  if (how.live()) return ['busy', '생각하는 중…'];
  return ['idle', '말씀하세요'];
}
export function draw() {
  $('#sound').setAttribute('aria-pressed', String(!!prefs.speak));
  $('#mic').setAttribute('aria-pressed', String(mic.on || mic.starting));
  bar.hidden = !mic.on;
  if (!mic.on) return;
  const [mode, text] = state();
  orb.set(mode);
  if (says.textContent !== text) says.textContent = text;
}
const wave = new Uint8Array(512);
setInterval(() => { // it swells with whoever is speaking
  if (bar.hidden) return;
  let now = mic.rec ? Math.min(1, mic.level * 9) : 0;
  if (speaking()) { meter.getByteTimeDomainData(wave); let far = 0; for (const x of wave) far = Math.max(far, Math.abs(x - 128)); now = far / 90; }
  level += (Math.min(1, now) - level) * 0.35;
  $('canvas', bar).style.transform = `scale(${(1 + level * 0.35).toFixed(3)})`;
  draw();
}, 60);
$('#aloud .what').addEventListener('click', () => { if (speaking()) quiet(heardSoFar()); });
