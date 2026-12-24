'use strict';
// Small pure helpers of the page: sizes, times, what is used of the Claude plan, how much MIR asks.

function fmtSize(b) {
  if (b < 1000) return `${b} B`;
  const [n, unit] = b < 1e6 ? [b / 1e3, 'KB'] : b < 1e9 ? [b / 1e6, 'MB'] : [b / 1e9, 'GB'];
  return `${n.toFixed(1)} ${unit}`;
}

/** When something starts over, as short as it can be said. */
function resetText(t, now = Date.now()) {
  if (!t) return '';
  const d = new Date(t), day = (x) => new Date(x).setHours(0, 0, 0, 0);
  const away = Math.round((day(t) - day(now)) / 86400e3);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (away <= 0) return time;
  if (away === 1) return `내일 ${time}`;
  return away < 7 ? `${'일월화수목금토'[d.getDay()]} ${time}` : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
}

const HOT = 80;
/** plan: what claude.js reports. -> one row per limit. */
function planRows(plan, now = Date.now()) {
  const name = { session: () => '5시간', weekly_all: () => '이번 주', weekly_scoped: (l) => `이번 주 ${l.model}` };
  return ((plan && plan.limits) || []).filter((l) => name[l.kind])
    .map((l) => ({ name: name[l.kind](l).trim(), percent: l.percent, reset: resetText(l.resetsAt, now), hot: l.percent >= HOT }));
}
const planLine = (plan, now) => planRows(plan, now).filter((r, i) => i < 2 || r.hot).map((r) => `${r.name} ${r.percent}%`).join(' · ');

// How much MIR asks before it acts. sure: what the user reads before choosing it.
const LEVELS = [
  { id: 'all', name: '바꾸는 일은 묻기' },
  { id: 'hands', name: '클릭은 알아서', sure: '클릭과 글자 입력을 묻지 않고 합니다. 창 닫기(Alt+F4)와 삭제 키는 계속 묻습니다.' },
  { id: 'final', name: '위험한 것만 묻기', sure: '클릭, 파일 만들기와 고치기, 프로그램 실행까지 묻지 않고 합니다. 지우기, 보내기, 설치, 시스템 설정, 되돌릴 수 없는 일은 계속 묻습니다. 맡긴 일에도 똑같이 적용됩니다.' }
];
const askLevel = (p) => (p.onlyFinal ? 'final' : p.handsAuto ? 'hands' : 'all');
const levelOf = (id) => ({ handsAuto: id !== 'all', onlyFinal: id === 'final' });

const ICONS = [[/\.(png|jpe?g|webp|gif|bmp|svg|ico)$/i, '🖼'], [/\.(mp4|webm|mov|mkv|avi)$/i, '🎬'], [/\.(mp3|wav|m4a|flac|ogg)$/i, '🎵'], [/\.(xlsx?|csv)$/i, '📊'],
  [/\.(glb|gltf|blend|obj|stl|fbx|3mf|step|stp)$/i, '🧊'], [/\.(zip|7z|rar|tar|gz)$/i, '🗜'], [/\.([mc]?jsx?|tsx?|py|html?|css|json|ps1|bat|c|cc|cpp|h|cs|java|go|rs|sh|sql)$/i, '📜']];
const fileIcon = (name) => (ICONS.find(([re]) => re.test(name)) || ['', '📄'])[1];

if (typeof module === 'object') module.exports = { fmtSize, resetText, planRows, planLine, LEVELS, askLevel, levelOf, fileIcon };
