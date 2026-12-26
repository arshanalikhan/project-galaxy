#!/usr/bin/env node
// Project Galaxy: a queryable map of a codebase, and a live 3D view of it.
import fs from 'node:fs';
import path from 'node:path';
import { findRoot, refresh, slash, tok, dirOf, ensureDir, readJson, writeJson, logActivity } from './lib/graph.mjs';
import { langOf } from './lib/parse.mjs';

const HELP = `galaxy <command> [--root <folder>]
  map [folder] [--tokens 1200]   overview: folders, sizes, key files
  find <words...> [--n 8]        files and symbols matching a name or idea
  show <file>                    outline with line ranges, imports, importers
  uses <symbol>                  every place a name appears, by enclosing function
  impact <file> [--depth 3]      what could break if this file changes
  note <file> "<text>"           remember something about a file (empty text removes it)
  open ["<task>"] [--port N]     start the live 3D view in the background and print its address
  close                          stop the live 3D view
  view ["<task>"] [--port N]     the same view in the foreground (keeps running)
  export <out.html>              save the 3D view as one standalone file
  build                          re-index everything from scratch`;

const argv = process.argv.slice(2), opt = {}, pos = [];
for (let i = 0; i < argv.length; i++) { if (/^--(root|tokens|n|depth|port)$/.test(argv[i])) opt[argv[i].slice(2)] = argv[++i]; else pos.push(argv[i]); }
const cmd = pos.shift();
const num = (k, d) => { const v = Number(opt[k]); return Number.isFinite(v) && v > 0 ? v : d; };
const K = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 9950 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const range = s => s.b > s.a ? `${s.a}-${s.b}` : `${s.a}`;
const base = p => p.slice(p.lastIndexOf('/') + 1);
const fail = m => { console.error(m); process.exit(1); };

let g; const lines = []; const say = s => lines.push(s);
const size = p => tok(g.files[p].z);
const noteOf = p => { const n = g.notes[p]; return n ? n.text + (n.z !== g.files[p]?.z || n.m !== g.files[p]?.m ? ' [file changed since this note]' : '') : ''; };
const about = p => { const f = g.files[p]; if (f.sum) return f.sum; const s = f.syms.filter(s => !s.p).slice(0, 4).map(s => s.n); return s.length ? 'defines ' + s.join(', ') : ''; };

/** Accept a full path, an absolute path, or any unambiguous ending of one. */
function resolve(q) {
  if (!q) fail('Which file? Pass a path or the end of one.');
  let s = slash(q); const r = slash(g.root) + '/';
  if (s.toLowerCase().startsWith(r.toLowerCase())) s = s.slice(r.length);
  s = s.replace(/^\.\//, '');
  if (Object.hasOwn(g.files, s)) return s;
  const c = Object.keys(g.files).filter(p => ('/' + p).toLowerCase().endsWith('/' + s.toLowerCase()) || base(p).replace(/\.[^.]+$/, '').toLowerCase() === s.toLowerCase());
  if (c.length === 1) return c[0];
  if (c.length) fail(`"${q}" matches ${c.length} files. Be more specific:\n` + c.slice(0, 12).map(x => '  ' + x).join('\n'));
  fail(`No indexed file matches "${q}". Try: find ${q}`);
}

const commands = {
  map() {
    const under = slash(pos[0] || '').replace(/^\.?\/+|\/+$/g, ''), budget = num('tokens', 1200) * 4;
    const paths = Object.keys(g.files).filter(p => !under || p.startsWith(under + '/'));
    if (!paths.length) fail(under ? `No indexed files under "${under}".` : 'No source files found here.');
    const dirs = new Map();
    for (const p of paths) for (let d = dirOf(p); ; d = dirOf(d)) { const e = dirs.get(d) || dirs.set(d, { n: 0, t: 0, own: [], kids: new Set() }).get(d); e.n++; e.t += size(p); if (d === dirOf(p)) e.own.push(p); if (d === under || !d) break; const u = dirOf(d); (dirs.get(u) || dirs.set(u, { n: 0, t: 0, own: [], kids: new Set() }).get(u)).kids.add(d); }
    const total = paths.reduce((n, p) => n + size(p), 0);
    say(`${g.name}${under ? '/' + under : ''}: ${plural(paths.length, 'file')}, ~${K(total)} tokens if read whole`);
    const imp = p => (g.in[p] || []).length;
    const hubs = paths.filter(p => imp(p) > 1).sort((a, b) => g.rank[b] - g.rank[a]).slice(0, 8);
    if (hubs.length) { say('\nMost depended on:'); for (const p of hubs) say(`  ${p} (${imp(p)} importers)${about(p) ? ': ' + about(p) : ''}`); }
    const entry = paths.filter(p => /(^|\/)(main|index|app|server|cli|manage|__main__|lib|layout|page)\.\w+$/i.test(p) && !imp(p) && !['md', 'data', 'css'].includes(langOf(p)) && g.out[p]).sort((a, b) => g.out[b].length - g.out[a].length).slice(0, 5);
    if (entry.length) { say('\nLikely entry points:'); for (const p of entry) say(`  ${p}${about(p) ? ': ' + about(p) : ''}`); }
    const noted = paths.filter(p => g.notes[p]).slice(0, 8);
    if (noted.length) { say('\nNotes:'); for (const p of noted) say(`  ${p}: ${noteOf(p)}`); }
    say('\nFolders (files, ~tokens):');
    // Breadth first, so a tight budget drops depth rather than whole areas.
    let used = lines.join('\n').length; const keep = new Set(); let cut = 0;
    const row = d => { const e = dirs.get(d), top = [...e.own].sort((a, b) => g.rank[b] - g.rank[a] || size(b) - size(a)); return `${d === under ? './' : base(d) + '/'} ${e.n}, ${K(e.t)}${top.length ? ' · ' + top.slice(0, 4).map(base).join(' ') + (top.length > 4 ? ` +${top.length - 4}` : '') : ''}`; };
    for (let level = [under]; level.length;) { const next = []; for (const d of level.sort((a, b) => dirs.get(b).t - dirs.get(a).t)) { const s = row(d).length + 8; if (used + s > budget && d !== under) { cut++; continue; } used += s; keep.add(d); next.push(...dirs.get(d).kids); } level = next; }
    const walk = (d, i) => { say('  '.repeat(i + 1) + row(d)); [...dirs.get(d).kids].filter(k => keep.has(k)).sort((a, b) => dirs.get(b).t - dirs.get(a).t).forEach(k => walk(k, i + 1)); };
    walk(under, 0);
    if (cut) say(`  (${plural(cut, 'folder')} left out to stay in budget; use "map <folder>" to look inside one)`);
  },

  find() {
    if (!pos.length) fail('Find what? Pass a name or a few words.');
    const split = s => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(w => w.length > 1);
    const stop = new Set('the a an of in on to for is are and or with how does do where what which when that this it'.split(' '));
    const stem = w => w.length > 4 ? w.replace(/(ations?|ing|ers?|ed|es|s|e)$/, '') : w;
    const raw = pos.join(' ').trim(), want = [...new Set(split(raw).filter(w => !stop.has(w)).map(stem))], exact = raw.toLowerCase();
    if (!want.length) fail('Use a more specific word.');
    const known = new Map(), words = t => { let v = known.get(t); if (!v) known.set(t, v = split(t).map(stem)); return v; };   // the same names and folders come up again and again
    const hit = (text, w) => { let b = 0; if (text) for (const s of words(text)) { b = Math.max(b, s === w ? 1 : s.startsWith(w) || (s.length > 3 && w.startsWith(s)) ? .6 : w.length > 3 && s.includes(w) ? .3 : 0); } return b; };
    const paths = Object.keys(g.files), per = paths.map(p => {
      const f = g.files[p];
      const where = want.map(w => Math.max(stem(base(p).replace(/\.[^.]+$/, '').toLowerCase()) === w ? 5 : 0, hit(base(p).replace(/\.[^.]+$/, ''), w) * 3, hit(dirOf(p), w) * 1.4, hit(f.sum, w) * 1.6, hit(g.notes[p]?.text, w) * 2.5));
      const syms = f.syms.map(s => { const v = want.map(w => Math.max(hit(s.n, w) * 3, hit(s.d, w) * 1.3, hit(s.p, w))); return { s, v, x: s.n.toLowerCase() === exact ? 12 : 0 }; });
      return { p, where, syms, v: want.map((_, i) => Math.max(where[i], ...syms.map(y => y.v[i]), 0)) };
    });
    const idf = want.map((_, i) => Math.log(1 + paths.length / (1 + per.filter(x => x.v[i] > 0).length)));
    const res = per.map(x => {
      const ss = x.syms.map(y => ({ s: y.s, sc: y.x + y.v.reduce((n, v, i) => n + v * idf[i], 0) })).filter(y => y.sc > 0).sort((a, b) => b.sc - a.sc);
      const cover = x.v.filter(v => v > 0).length / want.length;
      const sc = (x.v.reduce((n, v, i) => n + v * idf[i], 0) * (.4 + cover * .6) + (x.syms.some(y => y.x) ? 12 : 0)) * (1 + .25 * (g.rank[x.p] || 0)) * (/(^|[/._-])(tests?|spec|__tests__|fixtures?|mocks?)([/._-]|$)/i.test(x.p) && !/test|spec/i.test(raw) ? .55 : 1);
      return { p: x.p, sc, cover, ss, x: x.syms.some(y => y.x) };
    }).filter(x => x.sc > 0).sort((a, b) => b.sc - a.sc);
    if (!res.length) { say(`Nothing indexed matches "${raw}". The map covers names, paths, comments and notes, not code bodies, so use Grep for text inside functions.`); return; }
    const named = res.some(x => x.x); // the query is a symbol's exact name: show only where it is defined
    const shown = res.filter(x => named ? x.x : x.sc > res[0].sc * .3).slice(0, num('n', 8));
    for (const x of shown) {
      say(`${x.p} (~${K(size(x.p))} tok)${about(x.p) ? ': ' + about(x.p) : ''}`);
      if (g.notes[x.p]) say(`  note: ${noteOf(x.p)}`);
      for (const { s } of x.ss.filter(y => y.sc >= x.ss[0].sc * (named ? .9 : .5)).slice(0, 4)) say(`  ${range(s)} ${s.k} ${s.p ? s.p + '.' : ''}${s.n}${s.d ? ': ' + s.d : ''}`);
    }
    if (shown[0] && res[0].cover < .5) say('Weak matches: only some of the words were found. Grep may do better.');
    return shown.map(x => x.p);
  },

  show() {
    const p = resolve(pos[0]), f = g.files[p];
    say(`${p}: ${f.lines} lines, ~${K(size(p))} tok${f.sum ? '\n' + f.sum : ''}`);
    if (g.notes[p]) say(`note: ${noteOf(p)}`);
    const list = (t, a) => { if (a?.length) say(`${t}: ${a.slice(0, 15).join(', ')}${a.length > 15 ? ` +${a.length - 15} more` : ''}`); };
    list('imports', g.out[p]); list('imported by', g.in[p]);
    if (f.syms.length) say('');
    for (const s of f.syms.slice(0, 120)) say(`${s.p ? '  ' : /^h[2-4]$/.test(s.k) ? '  '.repeat(s.k[1] - 1) : ''}${range(s)} ${s.k} ${s.n}${s.d ? ': ' + s.d : ''}`);
    if (f.syms.length > 120) say(`+${f.syms.length - 120} more symbols`);
    return [p];
  },

  uses() {
    const n = pos[0]; if (!n) fail('Which symbol?');
    const re = new RegExp(`(?<![\\w$])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`); let total = 0; const hits = [];
    for (const p of Object.keys(g.files)) {
      if (['data', 'md'].includes(langOf(p)) || /\.(txt|rst)$/i.test(p) || g.files[p].z > 768 * 1024) continue;
      let t; try { t = fs.readFileSync(path.join(g.root, p), 'utf8'); } catch { continue; }
      if (!t.includes(n)) continue;
      const by = new Map();
      t.split(/\r?\n/).forEach((l, i) => { if (!re.test(l)) return; total++; const s = g.files[p].syms.filter(s => s.a <= i + 1 && s.b >= i + 1).at(-1); const def = s && s.a === i + 1 && s.n === n; const k = def ? 'defined here' : /^\s*(import\b|from\b|export\s.*from|use\s|#include)/.test(l) ? 'import' : s ? 'in ' + (s.p ? s.p + '.' : '') + s.n : 'top level'; (by.get(k) || by.set(k, []).get(k)).push(i + 1); });
      if (by.size) hits.push([p, by]);
    }
    if (!total) { say(`"${n}" does not appear in any indexed file.`); return; }
    hits.sort((a, b) => b[1].has('defined here') - a[1].has('defined here') || g.rank[b[0]] - g.rank[a[0]]);
    say(`${n}: ${plural(total, 'line')} in ${plural(hits.length, 'file')} (text match, so same-named things are included)`);
    for (const [p, by] of hits.slice(0, 30)) say(`${p}  ` + [...by].slice(0, 10).map(([k, v]) => `${k} ${v.slice(0, 6).join(',')}${v.length > 6 ? '…' : ''}`).join('; '));
    if (hits.length > 30) say(`+${hits.length - 30} more files`);
    return hits.slice(0, 12).map(h => h[0]);
  },

  impact() {
    const p = resolve(pos[0]), max = num('depth', 3), seen = new Set([p]); let level = [p], n = 0;
    for (let d = 1; d <= max && level.length; d++) {
      const next = [...new Set(level.flatMap(x => g.in[x] || []))].filter(x => !seen.has(x)); next.forEach(x => seen.add(x));
      if (next.length) say(`${d === 1 ? 'Imports it directly' : `${d} steps away`} (${next.length}): ${next.sort((a, b) => g.rank[b] - g.rank[a]).slice(0, 25).join(', ')}${next.length > 25 ? ` +${next.length - 25} more` : ''}`);
      n += next.length; level = next;
    }
    if (!n) say(`No indexed file imports ${p}. Dynamic or framework-driven loading would not show up here.`);
    else lines.unshift(`${p}: ${plural(n, 'file')} could be affected`);
    return [...seen].slice(0, 12);
  },

  note() {
    const p = resolve(pos.shift()), text = pos.join(' ').replace(/\s+/g, ' ').trim(), f = path.join(ensureDir(g.root), 'notes.json'), all = readJson(f, {});
    if (text) all[p] = { text: text.slice(0, 400), m: g.files[p].m, z: g.files[p].z }; else delete all[p];
    writeJson(f, all); say(text ? `Noted on ${p}` : `Note removed from ${p}`);
    return [p];
  },

  build() {
    const ps = Object.keys(g.files);
    say(`Indexed ${plural(ps.length, 'file')}, ${plural(ps.reduce((n, p) => n + g.files[p].syms.length, 0), 'symbol')}, ${plural(g.edges.length, 'link')}. ~${K(ps.reduce((n, p) => n + size(p), 0))} tokens of source.`);
  },
};

try {
  if (!cmd || cmd === 'help' || cmd === '--help') { console.log(HELP); process.exit(0); }
  if (!['open', 'close', 'view', 'export'].includes(cmd) && !Object.hasOwn(commands, cmd)) fail(`Unknown command "${cmd}".\n${HELP}`);
  const root = findRoot(opt.root);
  if (['open', 'close', 'view'].includes(cmd)) {
    const v = await import('./lib/serve.mjs'), title = pos.join(' ').trim().slice(0, 140);
    if (cmd === 'close') console.log(await v.close(root) ? 'Galaxy closed.' : 'No galaxy is open for this project.');
    else {
      if (title) logActivity(root, { e: 'UserPromptSubmit', q: title });
      if (cmd === 'view') await v.serve(root, num('port', 4747));
      else { const { url, files } = await v.open(root, num('port', 4747)); console.log(`Galaxy is open at ${url} (${files ? plural(files, 'file') : 'no source files yet; they appear as they are created'})`); }
    }
  }
  else if (cmd === 'export') { const { exportHtml } = await import('./lib/serve.mjs'); const out = path.resolve(pos[0] || 'galaxy.html'); exportHtml(root, out); console.log(`Saved ${out}`); }
  else {
    g = refresh(root, { force: cmd === 'build' });
    const touched = commands[cmd]() || [], out = lines.join('\n');
    console.log(out);
    logActivity(root, { e: 'Galaxy', n: cmd, fs: touched, q: pos.join(' ').slice(0, 80), k: tok(out.length) });
  }
} catch (e) { fail(e.message); }
