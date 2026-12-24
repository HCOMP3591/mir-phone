'use strict';
// Markdown of an answer -> HTML. What models write is not trusted: every character is escaped, only the tags made here
// get into the page, links are only marked (a click asks the main process), and nothing is fetched from the web.

const escMd = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NUL = '\u0000';
const linkMd = (url, inner) => `<a data-href="${escMd(url)}" title="${escMd(url)}">${inner}</a>`;
const GOES_OUT = /^(https?:\/\/|mailto:)[^\s]/i;

// ---------- inside a line ----------
const MARKS = [
  [/\*\*(?=[^\s*])((?:(?!\*\*)[\s\S])*?[^\s])\*\*/g, 'b'],
  [/(?<![\w가-힣])__(?=[^\s_])((?:(?!__)[\s\S])*?[^\s])__(?!\w)/g, 'b'],
  [/~~(?=[^\s~])((?:(?!~~)[\s\S])*?[^\s])~~/g, 's'],
  [/(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, 'i'],
  [/(?<![\w가-힣])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w가-힣])/g, 'i']
];
// What is marked is put aside as one piece, so two marks that overlap cannot cross.
const emphasis = (t, hold) => MARKS.reduce((s, [mark, tag]) => s.replace(mark, (_m, c) => hold(`<${tag}>${emphasis(c, hold)}</${tag}>`)), t);

function inline(text) {
  const kept = []; // finished pieces; put back at the end, so nothing works on them twice
  const hold = (html) => `${NUL}${kept.push(html) - 1}${NUL}`;
  const back = (s) => s.replace(/\u0000(\d+)\u0000/g, (_m, i) => back(kept[i]));
  const t = text
    .replace(/(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_m, _q, code) => hold(`<code>${escMd(code.replace(/\n/g, ' ').replace(/^ (.+) $/, '$1'))}</code>`))
    .replace(/\b[A-Za-z]:\\[^\s<>"|?*`\u0000]*/g, (p) => { const end = /[)\].,;:]*$/.exec(p)[0]; return hold(escMd(p.slice(0, p.length - end.length))) + end; }) // a path keeps its backslashes
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_m, c) => hold(escMd(c)))
    .replace(/!?\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(\s*<?([^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g,
      (_m, label, url) => { const inner = emphasis(escMd(label || '링크'), hold); return hold(GOES_OUT.test(url) && !url.includes(NUL) ? linkMd(url, inner) : inner); })
    .replace(/<((?:https?:\/\/|mailto:)[^\s<>\u0000]+)>/gi, (_m, url) => hold(linkMd(url, escMd(url))))
    .replace(/https?:\/\/[^\s<>"'`\u0000가-힣]+/gi, (m) => {
      let url = m, cut;
      do { cut = url; url = url.replace(/[.,;:!?*_~]+$/, ''); if (/[)\]]$/.test(url) && url.split(/[)\]]/).length > url.split(/[([]/).length) url = url.slice(0, -1); } while (url !== cut);
      return hold(linkMd(url, escMd(url))) + m.slice(url.length);
    });
  return back(emphasis(escMd(t), hold).replace(/&lt;br\s*\/?&gt;/gi, '<br>').replace(/ *\n/g, '<br>'));
}

// ---------- blocks ----------
const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^`]*)$/;
const HEAD = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
const LINE = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DEEP = 12;

const cells = (l) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isTable = (lines, i) => /\|/.test(lines[i]) && i + 1 < lines.length && /\|/.test(lines[i + 1]) && LINE.test(lines[i + 1]) && cells(lines[i]).length === cells(lines[i + 1]).length;
const indent = (l) => /^\s*/.exec(l)[0].length;
const starts = (lines, i) => FENCE.test(lines[i]) || HEAD.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || isTable(lines, i);

function codeBlock(lang, body) {
  const name = (/^[\w+#.-]{1,20}/.exec(lang.trim()) || [''])[0];
  return `<div class="code"><div class="code-head"><span>${escMd(name)}</span><button type="button" class="copy">복사</button></div><pre><code>${escMd(body.join('\n'))}</code></pre></div>`;
}

function table(lines, i) {
  const side = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? ' class="c"' : /-:$/.test(c) ? ' class="r"' : ''));
  const row = (l, tag) => { const list = cells(l); return `<tr>${side.map((s, k) => `<${tag}${s}>${inline(list[k] || '')}</${tag}>`).join('')}</tr>`; };
  let end = i + 2;
  while (end < lines.length && lines[end].trim() && /\|/.test(lines[end])) end++;
  return [`<div class="table"><table><thead>${row(lines[i], 'th')}</thead><tbody>${lines.slice(i + 2, end).map((l) => row(l, 'td')).join('')}</tbody></table></div>`, end];
}

function list(lines, i, depth) {
  const first = ITEM.exec(lines[i]), base = first[1].length, numbered = /\d/.test(first[2]);
  const items = [];
  let loose = false, inside = 0, blank = false;
  for (; i < lines.length; i++) {
    const l = lines[i], m = ITEM.exec(l), at = indent(l);
    if (!l.trim()) { blank = true; continue; }
    if (m && at < base + 2 && at >= base - 1 && !(inside && at >= inside) && /\d/.test(m[2]) === numbered && !RULE.test(l)) {
      if (blank && items.length) loose = true;
      inside = at + m[2].length + Math.min(Math.max(m[3].length, 1), 4);
      items.push([m[4]]);
    } else if (at >= Math.min(inside, base + 2)) {
      if (blank) { items[items.length - 1].push(''); if (!m) loose = true; }
      items[items.length - 1].push(l.slice(Math.min(at, inside)));
    } else if (!blank && !m && !starts(lines, i)) items[items.length - 1].push(l.trim()); // goes on without being indented
    else break;
    blank = false;
  }
  const from = numbered && Number.parseInt(first[2], 10) !== 1 ? ` start="${Number.parseInt(first[2], 10)}"` : '';
  const html = items.map((body) => {
    const task = /^\[([ xX])\]\s+/.exec(body[0]);
    if (task) body[0] = body[0].slice(task[0].length);
    return `<li${task ? ` class="task${task[1] === ' ' ? '' : ' done'}"` : ''}>${blocks(body, depth + 1, !loose)}</li>`;
  }).join('');
  return [numbered ? `<ol${from}>${html}</ol>` : `<ul>${html}</ul>`, i];
}

function blocks(lines, depth = 0, tight = false) {
  let out = '', i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; continue; }
    if ((m = FENCE.exec(l))) {
      const [, pad, mark, lang] = m, body = [], close = new RegExp(`^\\s*${mark[0]}{${mark.length},}\\s*$`);
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i].slice(Math.min(pad.length, indent(lines[i]))));
      i++;
      out += codeBlock(lang, body);
    } else if ((m = HEAD.exec(l))) { out += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++; }
    else if (RULE.test(l)) { out += '<hr>'; i++; }
    else if (QUOTE.test(l) && depth < DEEP) {
      const body = [];
      for (; i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !starts(lines, i)); i++) body.push(lines[i].replace(QUOTE, ''));
      out += `<blockquote>${blocks(body, depth + 1)}</blockquote>`;
    } else if (isTable(lines, i)) { const [html, next] = table(lines, i); out += html; i = next; }
    else if (ITEM.test(l) && depth < DEEP) { const [html, next] = list(lines, i, depth); out += html; i = next; }
    else {
      const body = [l.trim()];
      for (i++; i < lines.length && lines[i].trim() && !starts(lines, i) && !(depth < DEEP && /^\s*([-*+]|1[.)])\s+\S/.test(lines[i])); i++) body.push(lines[i].trim());
      out += tight ? inline(body.join('\n')) : `<p>${inline(body.join('\n'))}</p>`;
    }
  }
  return out;
}

function renderMarkdown(text) {
  return blocks(String(text).replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
}

if (typeof module === 'object') module.exports = { renderMarkdown };
