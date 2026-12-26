// Extracts symbols, imports and a one-line summary from a source file.
// Regex and indentation based: fast, dependency-free, and good enough to point
// at the right lines. It is a locator, not a compiler.

const EXT = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
  vue: 'js', svelte: 'js', astro: 'js',
  py: 'py', pyi: 'py', go: 'go', rs: 'rust', java: 'java', kt: 'java', kts: 'java', scala: 'java',
  cs: 'java', swift: 'java', dart: 'dart', c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', m: 'c',
  rb: 'ruby', php: 'php', sh: 'sh', bash: 'sh', ex: 'elixir', exs: 'elixir', lua: 'lua', sql: 'sql',
  md: 'md', mdx: 'md', html: 'html', htm: 'html', css: 'css', scss: 'css', less: 'css', sass: 'css',
  json: 'data', yaml: 'data', yml: 'data', toml: 'data', xml: 'data', txt: 'text', rst: 'text',
  asm: 'asm', nasm: 'asm', nas: 'asm', s: 'asm', inc: 'asm',
  proto: 'proto', graphql: 'proto', gql: 'proto', prisma: 'proto',
};
export const extOf = p => { const b = p.slice(p.lastIndexOf('/') + 1); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
/** Types without rules of their own still count as text: they show up by name and size, just without an outline. */
export const isKnown = p => Object.hasOwn(EXT, extOf(p));
export const langOf = p => isKnown(p) ? EXT[extOf(p)] : 'text';

// [regex, kind]; group 1 is always the name. Method rules only count inside a class.
const RULES = {
  js: [
    [/^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/, 'fn'],
    [/^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([\w$]+)/, 'class'],
    [/^\s*(?:export\s+)?(?:declare\s+)?interface\s+([\w$]+)/, 'type'],
    [/^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([\w$]+)/, 'type'],
    [/^(?:export\s+)?(?:declare\s+)?type\s+([\w$]+)\s*(?:<[^=]*>)?\s*=/, 'type'],
    [/^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)?\s*(?::[^=]+)?=>|[\w$]+\s*=>|\(\s*$|\(\{\s*$|<\w)/, 'fn'],
    [/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:React\.)?(?:memo|forwardRef|styled|create\w*|define\w*)\b/, 'const'],
    [/^export\s+(?:const|let|var)\s+([\w$]+)/, 'const'],
    [/^\s+(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?(#?[\w$]+)\s*(?:<[^(]*>)?\((?:[^;]*\{\s*(?:.*\})?\s*$|[^)]*$)/, 'method'],
    [/^\s+(?:(?:public|private|protected|static|readonly)\s+)*(#?[\w$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>/, 'method'],
  ],
  py: [
    [/^\s*(?:async\s+)?def\s+(\w+)/, 'fn'],
    [/^\s*class\s+(\w+)/, 'class'],
    [/^([A-Z][A-Z0-9_]{2,})\s*(?::[^=]+)?=/, 'const'],
  ],
  go: [[/^func\s+(?:\([^)]*\)\s*)?(\w+)/, 'fn'], [/^type\s+(\w+)/, 'type']],
  rust: [
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+(\w+)/, 'fn'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|union|type)\s+(\w+)/, 'type'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+(\w+)/, 'class'],
    [/^\s*(?:unsafe\s+)?impl(?:<[^>]*>)?\s+(?:[\w:<>, ']+\s+for\s+)?(\w+)/, 'class'],
    [/^\s*macro_rules!\s*(\w+)/, 'fn'],
  ],
  java: [
    [/^\s*(?:@\w+\s+)*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|data|open|case|inner|fileprivate|readonly)\s+)*(?:class|interface|enum|record|struct|object|protocol|trait|extension|actor)\s+(\w+)/, 'class'],
    [/^\s*(?:@\w+\s+)*(?:(?:public|private|protected|internal|static|final|open|override|suspend|inline|mutating|class|abstract|operator)\s+)*(?:fun|func|def)\s+(?:<[^>]*>\s*)?(?:\w+\.)?(\w+)/, 'fn'],
    [/^\s+(?:(?:public|private|protected|internal|static|final|virtual|override|async|abstract|sealed|synchronized|default|native)\s+)+(?:[\w<>[\],.?]+\s+)*(\w+)\s*\(/, 'method'],
  ],
  dart: [
    [/^\s*(?:abstract\s+)?(?:class|mixin|enum|extension)\s+(\w+)/, 'class'],
    [/^(?:[\w<>?,]+\s+)+(\w+)\s*\([^;]*$/, 'fn'],
    [/^\s+(?:static\s+)?(?:[\w<>?,]+\s+)+(\w+)\s*\([^;]*(?:\{|=>)/, 'method'],
  ],
  c: [
    [/^\s*(?:typedef\s+)?(?:class|struct|enum(?:\s+class)?|union|namespace)\s+(\w+)(?![^{]*;)/, 'class'],
    [/^(?!(?:if|for|while|switch|return|else|using|typedef|case)\b)[A-Za-z_][\w\s*&:<>,]*?[\s*&]([\w:~]+)\s*\([^;]*$/, 'fn'],
  ],
  ruby: [[/^\s*def\s+(?:self\.)?([\w?!]+)/, 'fn'], [/^\s*(?:class|module)\s+([\w:]+)/, 'class']],
  php: [
    [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?(\w+)/, 'fn'],
    [/^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/, 'class'],
  ],
  sh: [[/^\s*(?:function\s+)?([\w-]+)\s*\(\)\s*\{?/, 'fn'], [/^\s*function\s+([\w-]+)/, 'fn']],
  elixir: [[/^\s*defp?\s+(\w+[?!]?)/, 'fn'], [/^\s*defmodule\s+([\w.]+)/, 'class']],
  lua: [[/^\s*(?:local\s+)?function\s+([\w.:]+)/, 'fn']],
  sql: [[/^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:unique\s+)?(?:table|view|function|procedure|index|trigger|type)\s+(?:if\s+not\s+exists\s+)?["`]?([\w.]+)/i, 'type']],
  proto: [[/^\s*(?:message|service|enum|type|input|interface|model|union|scalar)\s+(\w+)/, 'type'], [/^\s*rpc\s+(\w+)/, 'fn']],
};
const NOT_NAMES = new Set('if for while switch catch return function else do try new typeof await with super constructor_ sizeof elif when match using lock foreach'.split(' '));

const indentOf = s => { let n = 0; for (const c of s) { if (c === ' ') n++; else if (c === '\t') n += 4; else break; } return n; };

function endOf(lines, i, ind, lang) {
  let last = i;
  for (let j = i + 1; j < lines.length; j++) {
    const s = lines[j], t = s.trim();
    if (!t) continue;
    if (indentOf(s) > ind) { last = j; continue; }
    if (t[0] === '{' && j <= i + 8 && last - i < 8) { last = j; continue; }          // Allman brace
    if (/^[)\]}]/.test(t)) {
      if (/[{(:[]$|=>$/.test(t) && !(/^\}/.test(t) && lang === 'py')) { last = j; continue; } // ") {" closes a signature, not a body
      return j;
    }
    if (/^end\b/.test(t)) return j;
    if (lang === 'c' && t[0] === '#') continue;
    return last;
  }
  return last;
}

const NOISE = /^tab\s*=\s*\d|copyright|licen[sc]e|eslint|prettier|@ts-|spdx|coding[:=]|generated by|all rights|use strict|pylint|noqa|istanbul|<reference/i;
const clean = s => s.replace(/^\s*(?:\/\*\*?|\*\/?|\/\/[/!]?|#+!?|--|<!--|"""|'''|;+)\s?/, '').replace(/\s*(?:\*\/|-->|"""|''')\s*$/, '').replace(/^@(?:file(?:overview)?|module|description|brief)\s*/, '').trim();
const isComment = (t, lang) => /^(\/\/|\/\*|\*|<!--)/.test(t) || (/^#(?!include|define|if|pragma|import|!)/.test(t) && !['c', 'js', 'css', 'md'].includes(lang)) || (t.startsWith('--') && ['sql', 'lua'].includes(lang)) || (t[0] === ';' && lang === 'asm');
const clip = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
// First sentence only: enough to identify the thing, cheap enough to print in bulk.
const sentence = (s, n) => s.includes('\uFFFD') ? '' : clip((s.match(/^.*?[.!?](?=\s|$)/) || [s])[0].replace(/[.\s]+$/, ''), n);

function summarise(lines, lang, text) {
  if (lang === 'html') return clip((text.match(/<title[^>]*>([^<]+)/i) || [])[1]?.trim() || '', 100);
  if (lang === 'md') {
    let h = '', i = 0;
    if (lines[0]?.trim() === '---') { const e = lines.findIndex((l, k) => k > 0 && l.trim() === '---'); if (e > 0) { const d = lines.slice(1, e).find(l => /^(description|title):/.test(l)); if (d) return clip(d.replace(/^\w+:\s*/, ''), 100); i = e + 1; } }
    for (; i < Math.min(lines.length, 40); i++) { const t = lines[i].trim(); if (/^#\s/.test(t) && !h) h = t.replace(/^#+\s*/, ''); else if (/^[A-Za-z*_`]/.test(t)) return clip((h ? h + ': ' : '') + sentence(t.replace(/[*_`]/g, ''), 100), 110); }
    return clip(h, 100);
  }
  if (['data', 'text'].includes(lang)) return '';
  let buf = '';
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('#!')) { if (buf) break; continue; }
    if (lang === 'py' && /^[rRuU]?("""|''')/.test(t)) { buf = clean(t.replace(/^[rRuU]/, '')) || clean(lines[i + 1] || ''); break; }
    if (/^['"]use \w+['"]/.test(t)) continue;
    if (!isComment(t, lang)) { if (buf) break; if (/^(import|from|package|using|#|<\?php|<script)/.test(t)) continue; break; }
    const c = clean(t);
    if (NOISE.test(c)) { buf = ''; continue; }
    if (/^@\w/.test(c)) { if (buf) break; continue; }
    if (c) buf += (buf ? ' ' : '') + c;
    if (/[.!?]$/.test(c) || buf.length > 140) break;
  }
  return /^[=\-*_#\s]*$/.test(buf) ? '' : sentence(buf, 110);
}

function docFor(lines, i, lang) {
  if (lang === 'py') for (let j = i; j < Math.min(i + 12, lines.length); j++) if (/:\s*(#.*)?$/.test(lines[j])) { const t = (lines[j + 1] || '').trim(); if (/^[rRuU]?("""|''')/.test(t)) return sentence(clean(t) || clean(lines[j + 2] || ''), 90); break; }
  let j = i - 1, out = [];
  while (j >= 0 && /^\s*(@|#\[)/.test(lines[j])) j--; // decorators and attributes
  for (; j >= 0 && i - j < 14; j--) { const t = lines[j].trim(); if (!t || !isComment(t, lang)) break; out.unshift(clean(t)); if (t.startsWith('/*')) break; }
  const s = out.filter(x => x && !x.startsWith('@') && !NOISE.test(x)).join(' ');
  return /\w/.test(s) ? sentence(s, 90) : '';
}

function symbols(lines, lang) {
  const out = [];
  if (lang === 'md') {
    let fence = false;
    lines.forEach((l, i) => { if (/^\s*(```|~~~)/.test(l)) fence = !fence; const m = !fence && l.match(/^(#{1,4})\s+(.+?)\s*#*$/); if (m) out.push({ n: clip(m[2].replace(/[*_`]/g, ''), 70), k: 'h' + m[1].length, a: i + 1, lv: m[1].length }); });
    out.forEach((s, i) => { let j = i + 1; while (j < out.length && out[j].lv > s.lv) j++; s.b = j < out.length ? out[j].a - 1 : lines.length; });
    return out.map(({ lv, ...s }) => s);
  }
  if (lang === 'asm') {
    // Assembly has no nesting: a routine runs from its label to the next one. Dot labels are jump targets inside it.
    const name = '([A-Za-z_?@$][\\w?@$.~#]*)', re = [[`^${name}:(?!=)`, 'fn'], [`^${name}\\s+proc\\b`, 'fn'], [`^\\s*(?:%i?macro|\\.macro|struc)\\s+${name}`, 'macro'], [`^${name}\\s+macro\\b`, 'macro'], [`^${name}\\s+equ\\b`, 'const']].map(([r, k]) => [new RegExp(r, 'i'), k]);
    lines.forEach((l, i) => { for (const [r, k] of re) { const m = l.match(r); if (!m) continue; const s = { n: m[1], k, a: i + 1, b: i + 1 }, d = sentence((l.match(/;+\s*(.+)$/) || [])[1] || '', 90) || docFor(lines, i, lang); if (d) s.d = d; out.push(s); break; } });
    const runs = out.filter(s => s.k !== 'const');
    runs.forEach((s, i) => { s.b = i + 1 < runs.length ? runs[i + 1].a - 1 : lines.length; while (s.b > s.a && /^\s*(;.*)?$/.test(lines[s.b - 1])) s.b--; });
    return out;
  }
  const rules = RULES[lang]; if (!rules) return out;
  const stack = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; if (l.length > 600 || !l.trim() || isComment(l.trim(), lang)) continue;
    const ind = indentOf(l);
    while (stack.length && stack.at(-1).b < i + 1) stack.pop();
    const cls = [...stack].reverse().find(s => s.k === 'class');
    for (const [re, kind] of rules) {
      const m = l.match(re); if (!m || NOT_NAMES.has(m[1])) continue;
      const top = stack.at(-1);
      if (kind === 'method' && !(cls && top === cls && ind === cls.mi)) continue;
      if (top && top.k !== 'class' && (stack.length > 1 || lang !== 'js')) break;     // skip deeply nested helpers
      if (top && top.k !== 'class' && kind !== 'fn') break;
      const s = { n: m[1], k: cls && top === cls && kind === 'fn' ? 'method' : kind, a: i + 1, b: endOf(lines, i, ind, lang) + 1 };
      if (cls && top === cls) s.p = cls.n;
      const d = docFor(lines, i, lang); if (d) s.d = d;
      let j = i + 1; while (j < lines.length && (!lines[j].trim() || indentOf(lines[j]) <= ind)) j++;
      s.mi = j < lines.length ? indentOf(lines[j]) : -1;
      out.push(s); stack.push(s); break;
    }
  }
  out.forEach(s => delete s.mi);
  return out;
}

const all = (text, re, f = m => m[1]) => [...text.matchAll(re)].map(f).filter(Boolean);
function imports(text, lang) {
  switch (lang) {
    case 'js': return [...new Set([
      ...all(text, /^\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"\n]+)['"]/gm),
      ...all(text, /^\s*import\s*['"]([^'"\n]+)['"]/gm),
      ...all(text, /\b(?:require|import)\(\s*['"]([^'"\n]+)['"]\s*\)/g)])];
    case 'py': return [
      ...all(text, /^\s*import\s+([\w., \t]+)/gm).flatMap(s => s.split(',').map(x => x.trim().split(/\s/)[0])).filter(Boolean),
      ...all(text, /^\s*from\s+(\.*[\w.]*)\s+import\s+(\([^)]*\)|[^\n#]+)/gm, m => m[1] + '|' + m[2].replace(/[()]/g, '').replace(/#.*/g, '').split(',').map(x => x.trim().split(/\s/)[0]).filter(Boolean).join(','))];
    case 'go': {
      const specs = [...all(text, /^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm, m => [m[0], m[1]]), ...all(text, /^import\s*\(([^)]*)\)/gm).flatMap(b => all(b, /^\s*(?:[\w.]+\s+)?"([^"]+)"/gm, m => [m[0], m[1]]))];
      return specs.map(([raw, p]) => { const alias = (raw.match(/([\w]+)\s+"/) || [])[1]; const nm = alias && alias !== 'import' ? alias : p.split('/').at(-1); return p + '|' + [...new Set(all(text, new RegExp(`\\b${nm.replace(/\W/g, '\\$&')}\\.([A-Z]\\w*)`, 'g')))].join(','); });
    }
    case 'rust': return [...all(text, /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm, m => 'mod:' + m[1]), ...all(text, /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+((?:crate|super|self)::[\w:]+)/gm)];
    case 'java': return all(text, /^\s*import\s+(?:static\s+)?([\w.]+)/gm);
    case 'c': return all(text, /^\s*#\s*(?:include|import)\s*"([^"]+)"/gm);
    case 'asm': return all(text, /^\s*(?:%include|\.include|#include|include)\s+["']?([\w./\\-]+)/gim, m => m[1].replace(/\\/g, '/'));
    case 'ruby': return [...all(text, /^\s*require_relative\s+['"]([^'"]+)/gm, m => './' + m[1]), ...all(text, /^\s*require\s+['"]([^'"]+)/gm)];
    case 'php': return [...all(text, /^\s*use\s+(?:function\s+)?([\w\\]+)/gm, m => m[1].replace(/\\/g, '/')), ...all(text, /\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)/g, m => './' + m[1].replace(/^\//, ''))];
    case 'dart': return all(text, /^\s*(?:import|export|part)\s+['"]([^'"]+)/gm);
    case 'css': return all(text, /@(?:import|use|forward)\s+(?:url\()?['"]([^'"]+)/g, m => m[1].startsWith('.') ? m[1] : './' + m[1]);
    case 'html': return all(text, /<(?:script|link|img|iframe)\b[^>]*?(?:src|href)=["']([^"'#?]+)/gi).filter(s => !/^(\w+:|\/\/)/.test(s)).map(s => /^[./]/.test(s) ? s : './' + s);
    case 'md': return all(text, /\]\(([^)#\s?]+)/g).filter(s => !/^(\w+:|\/\/|#)/.test(s)).map(s => /^[./]/.test(s) ? s : './' + s);
    case 'sh': return all(text, /^\s*(?:source|\.)\s+["']?([\w./-]+)/gm, m => /^[./]/.test(m[1]) ? m[1] : './' + m[1]);
    default: return [];
  }
}

export function parse(path, text) {
  const lang = langOf(path);
  const lines = text.split(/\r?\n/);
  return { lines: lines.length, sum: summarise(lines, lang, text), syms: symbols(lines, lang), imp: imports(text, lang) };
}
