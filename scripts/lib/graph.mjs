// Builds and refreshes the project graph kept in <project>/.galaxy/graph.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { parse, langOf, isKnown } from './parse.mjs';

const VERSION = 3; // bump when parsing or linking changes, so old indexes rebuild
const MAX_PARSE = 768 * 1024;
const SKIP_DIR = new Set('node_modules .git .hg .svn .galaxy dist build out target vendor venv .venv env __pycache__ .next .nuxt .svelte-kit .turbo .cache coverage .idea .vscode .gradle .mypy_cache .pytest_cache .tox bower_components Pods DerivedData obj .terraform .dart_tool'.split(' '));
const SKIP_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum|\.DS_Store)$|\.(min\.(js|css)|map|snap|lock|log|lst|sym|csv|tsv|svg|patch|diff)$/i;
// Never text, so not worth opening. Anything else unknown is opened once and kept only if it reads as text.
const BINARY = /\.(png|jpe?g|gif|webp|avif|bmp|ico|icns|tiff?|psd|ai|eps|pdf|docx?|xlsx?|pptx?|odt|ods|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|lib|o|obj|bin|img|iso|vhdx?|vmdk|qcow2|dmg|msi|deb|rpm|apk|ipa|wasm|py[cod]|whl|egg|woff2?|ttf|otf|eot|mp[34]|m4[av]|mov|avi|mkv|webm|wav|flac|ogg|aac|midi?|db|sqlite3?|mdb|dat|pkl|pickle|np[yz]|pth?|onnx|safetensors|h5|hdf5|parquet|feather|ckpt|gguf|blend|fbx|glb|stl|3ds|dwg|swf|sys|com|efi|rom|elf|pdb|ilk|exp|idb|ncb|suo)$/i;
// Credentials never enter the index, even when they are tracked by mistake.
const SECRET = /(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|ed25519|ecdsa|dsa)|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$|(^|\/)\.(git-credentials|htpasswd)$|\.(pem|key|p12|pfx|keystore|jks|ppk|kdbx|gpg|asc|ovpn|tfstate|tfvars)$/i;

export const slash = p => p.replace(/\\/g, '/');
export const tok = n => Math.ceil(n / 4); // rough, and labelled "~" wherever it is printed
export const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

export function findRoot(explicit) {
  if (explicit) { const r = path.resolve(explicit); if (!fs.existsSync(r) || !fs.statSync(r).isDirectory()) throw new Error(`Not a folder: ${r}`); return r; }
  let d = process.cwd(), git = '';
  for (; ;) {
    if (d !== os.homedir() && fs.existsSync(path.join(d, '.galaxy', 'graph.json'))) return d;
    if (!git && fs.existsSync(path.join(d, '.git'))) git = d;
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  const r = git || process.cwd();
  if (r === os.homedir() || path.dirname(r) === r) throw new Error('This is a home folder or drive root, not a project. Pass --root <project folder>.');
  return r;
}

function listFiles(root) {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
    const l = [...new Set(out.split('\0').filter(Boolean))];
    if (l.length) return l.filter(p => !p.split('/').some(s => s === 'node_modules' || s === '.galaxy' || s === 'vendor'));
  } catch { /* not a git project */ }
  const out = [], walk = (abs, rel) => {
    let es; try { es = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(path.join(abs, e.name), r); }
      else if (e.isFile()) out.push(r);
    }
  };
  walk(root, '');
  return out;
}

const dataDir = root => path.join(root, '.galaxy');
export function ensureDir(root) {
  const d = dataDir(root);
  if (!fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '.gitignore'), '*\n'); }
  return d;
}
export const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
export function writeJson(f, v) { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(v)); try { fs.renameSync(t, f); } catch { fs.copyFileSync(t, f); fs.rmSync(t, { force: true }); } }

/** Load the graph, re-reading only files whose size or mtime changed. */
export function refresh(root, { force = false } = {}) {
  const dir = ensureDir(root), file = path.join(dir, 'graph.json');
  const old = force ? null : readJson(file, null);
  const prev = old?.v === VERSION ? old.files : {}, notText = old?.v === VERSION ? old.bin : {};
  const files = {}, bin = {}; let changed = 0;
  for (const p of listFiles(root)) {
    if (SKIP_FILE.test(p) || BINARY.test(p) || SECRET.test(p)) continue;
    let st; try { st = fs.lstatSync(path.join(root, p)); } catch { continue; }
    if (!st.isFile()) continue;                                   // symlinks could point outside the project
    const m = Math.round(st.mtimeMs), was = prev[p], mark = m + ':' + st.size;
    if (was && was.m === m && was.z === st.size) { files[p] = was; continue; }
    if (notText[p] === mark) { bin[p] = mark; continue; }
    changed++;
    let r = { lines: 0, sum: '', syms: [], imp: [] };
    if (st.size <= MAX_PARSE) { let t; try { t = fs.readFileSync(path.join(root, p), 'utf8'); } catch { continue; } if (t.includes('\0')) { bin[p] = mark; continue; } r = parse(p, t); }
    else if (!isKnown(p)) { bin[p] = mark; continue; }
    files[p] = { m, z: st.size, ...r };
  }
  const removed = Object.keys(prev).filter(p => !files[p]).length;
  let g;
  if (!changed && !removed && old?.v === VERSION) g = old;
  else {
    g = { v: VERSION, name: path.basename(root), files, bin, edges: link(root, files) };
    g.rank = pagerank(Object.keys(files), g.edges);
    writeJson(file, g);
  }
  g.root = root; g.changed = changed + removed;
  g.notes = readJson(path.join(dir, 'notes.json'), {});
  g.out = {}; g.in = {};
  for (const [a, b] of g.edges) { (g.out[a] ??= []).push(b); (g.in[b] ??= []).push(a); }
  return g;
}

const JS_EXT = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'd.ts', 'vue', 'svelte', 'astro', 'json', 'css', 'scss'];
const norm = p => { const o = []; for (const s of p.split('/')) { if (s === '..') { if (!o.length) return null; o.pop(); } else if (s && s !== '.') o.push(s); } return o.join('/'); };
const join = (d, s) => norm((d ? d + '/' : '') + s);
const jsonc = t => JSON.parse(t.replace(/"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\//g, m => m[0] === '"' ? m : '').replace(/,(\s*[}\]])/g, '$1'));

/** Turn raw import strings into file-to-file edges. */
function link(root, files) {
  const has = p => p != null && Object.hasOwn(files, p), paths = Object.keys(files), edges = [], seen = new Set();
  const byBase = new Map(), byDir = new Map();
  for (const p of paths) { const b = p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''); (byBase.get(b) || byBase.set(b, []).get(b)).push(p); const d = dirOf(p); (byDir.get(d) || byDir.set(d, []).get(d)).push(p); }
  const suffix = (s, lang) => { s = s.replace(/^[./]+/, ''); const b = s.split('/').at(-1).replace(/\.[^.]+$/, ''); const c = (byBase.get(b) || []).filter(p => langOf(p) === lang && ('/' + p.replace(/\.[^.]+$/, '')).endsWith('/' + s.replace(/\.(h|hpp|hh|c|cc|cpp|rb|php|asm|nasm|nas|inc|s)$/i, ''))); return c.length && c.length < 4 ? [c.sort((x, y) => x.length - y.length)[0]] : []; };
  const js = base => { if (base == null) return; if (has(base) && base) return base; for (const e of JS_EXT) if (has(`${base}.${e}`)) return `${base}.${e}`; const sw = base.replace(/\.(m|c)?jsx?$/, ''); if (sw !== base) for (const e of ['ts', 'tsx', 'mts', 'cts']) if (has(`${sw}.${e}`)) return `${sw}.${e}`; for (const e of JS_EXT) { const q = (base ? base + '/' : '') + 'index.' + e; if (has(q)) return q; } };
  // tsconfig aliases and workspace packages
  const alias = [], pkgs = new Map(), gomods = [];
  const read = p => fs.readFileSync(path.join(root, p), 'utf8');
  for (const p of paths) {
    const b = p.slice(p.lastIndexOf('/') + 1), d = dirOf(p);
    try {
      if (/^(ts|js)config(\.\w+)?\.json$/.test(b)) { const c = jsonc(read(p)).compilerOptions || {}; const base = c.baseUrl != null ? join(d, c.baseUrl) : d; for (const [k, v] of Object.entries(c.paths || {})) alias.push({ d, k: k.replace(/\*$/, ''), star: k.endsWith('*'), to: v.map(x => join(base, x.replace(/\*$/, ''))) }); if (c.baseUrl != null) alias.push({ d, k: '', star: true, to: [base] }); }
      else if (b === 'package.json') { const j = JSON.parse(read(p)); if (j.name) pkgs.set(j.name, { d, main: j.source || j.module || j.main }); }
    } catch { /* malformed config: relative imports still resolve */ }
  }
  alias.sort((a, b) => b.d.length - a.d.length || b.k.length - a.k.length);
  if (paths.some(p => p.endsWith('.go'))) for (const d of new Set(paths.flatMap(p => { const o = ['']; let x = dirOf(p); while (x) { o.push(x); x = dirOf(x); } return o; }))) { try { const m = fs.readFileSync(path.join(root, d, 'go.mod'), 'utf8').match(/^module\s+(\S+)/m); if (m) gomods.push([m[1], d]); } catch { /* none here */ } }

  const under = (p, d) => !d || p.startsWith(d + '/');
  const R = {
    js(p, s) {
      s = s.replace(/[?#].*$/, '');
      if (/^\.\.?(\/|$)/.test(s)) return [js(join(dirOf(p), s))];
      for (const a of alias) if (under(p, a.d) && (a.star ? s.startsWith(a.k) : s === a.k)) for (const t of a.to) { const r = js(join(t, a.star ? s.slice(a.k.length) : '')); if (r) return [r]; }
      const name = s.startsWith('@') && s[1] !== '/' ? s.split('/').slice(0, 2).join('/') : s.split('/')[0], k = pkgs.get(name);
      if (k) { const sub = s.slice(name.length + 1); return [sub ? js(join(k.d, sub)) || js(join(k.d, 'src/' + sub)) : js(join(k.d, 'src/index')) || (k.main && js(join(k.d, k.main))) || js(k.d)]; }
      if (/^[@~]\//.test(s)) { let d = dirOf(p); for (; ;) { const r = js(join(d, 'src/' + s.slice(2))) || js(join(d, s.slice(2))); if (r) return [r]; if (!d) break; d = dirOf(d); } }
      return [];
    },
    py(p, s) {
      const [mod, names = ''] = s.split('|'), dots = mod.match(/^\.*/)[0].length, rel = mod.slice(dots).replace(/\./g, '/');
      const at = base => { if (base == null) return []; const o = []; for (const n of names.split(',').filter(Boolean)) { const q = join(base, n); if (has(q + '.py')) o.push(q + '.py'); else if (has(q + '/__init__.py')) o.push(q + '/__init__.py'); } const self = has(base + '.py') ? base + '.py' : has(join(base, '__init__.py')) ? join(base, '__init__.py') : null; if (self && (!o.length || o.length < names.split(',').length)) o.push(self); return o; };
      if (dots) { let d = dirOf(p); for (let i = 1; i < dots; i++) d = dirOf(d); return at(join(d, rel)); }
      if (!rel) return [];
      // Absolute imports: project roots first, and never a sibling inside a package (that needs a leading dot).
      const up = []; for (let d = dirOf(p); ; d = dirOf(d)) { if (!has(join(d, '__init__.py'))) up.unshift(d); if (!d) break; }
      for (const d of ['', 'src', ...up]) { const r = at(join(d, rel)); if (r.length) return r; }
      return [];
    },
    go(p, s) {
      const [mod, ids = ''] = s.split('|'), m = gomods.find(([n]) => mod === n || mod.startsWith(n + '/')); if (!m) return [];
      const d = join(m[1], mod.slice(m[0].length)), want = new Set(ids.split(',')), fs_ = (byDir.get(d) || []).filter(f => f.endsWith('.go') && !f.endsWith('_test.go'));
      const hit = fs_.filter(f => files[f].syms.some(y => want.has(y.n))); return hit.length ? hit : fs_.slice(0, 1);
    },
    rust(p, s) {
      const b = p.slice(p.lastIndexOf('/') + 1), own = /^(mod|lib|main)\.rs$/.test(b) ? dirOf(p) : p.replace(/\.rs$/, '');
      const f = q => q == null ? null : has(q + '.rs') ? q + '.rs' : has(q + '/mod.rs') ? q + '/mod.rs' : null;
      if (s.startsWith('mod:')) return [f(join(own, s.slice(4)))];
      const seg = s.split('::').filter(Boolean); let base = own;
      if (seg[0] === 'crate') { const i = ('/' + p).lastIndexOf('/src/'); base = i < 0 ? dirOf(p) : ('/' + p).slice(1, i + 4); seg.shift(); }
      else while (seg[0] === 'super' || seg[0] === 'self') { if (seg.shift() === 'super') base = dirOf(base); }
      for (let n = seg.length; n > 0; n--) { const r = f(join(base, seg.slice(0, n).join('/'))); if (r) return [r]; }
      return [];
    },
    java(p, s) { const q = s.replace(/\./g, '/'); const r = suffix(q, 'java'); return r.length ? r : q.includes('/') ? suffix(dirOf(q), 'java') : []; },
    c(p, s) { const r = join(dirOf(p), s); return has(r) ? [r] : has(s) ? [s] : suffix(s, 'c'); },
    asm(p, s) { const r = join(dirOf(p), s); return has(r) ? [r] : has(s) ? [s] : suffix(s, 'asm'); },
    ruby(p, s) { if (s.startsWith('.')) { const r = join(dirOf(p), s); return [has(r) ? r : r + '.rb']; } return s.includes('/') ? suffix(s, 'ruby') : []; },
    php(p, s) { if (s.startsWith('.')) return [join(dirOf(p), s)]; const q = s.split('/'); return q.length > 1 ? suffix(q.slice(-2).join('/'), 'php') : []; },
    dart(p, s) { if (s.startsWith('package:')) return suffix('lib/' + s.split('/').slice(1).join('/').replace(/\.dart$/, ''), 'dart'); return /^\w+:/.test(s) ? [] : [join(dirOf(p), s)]; },
  };
  R.css = R.html = R.md = R.sh = (p, s) => {
    if (s.startsWith('/')) return [has(s.slice(1)) ? s.slice(1) : 'public' + s];
    const r = join(dirOf(p), s); if (r == null || has(r)) return [r];
    const d = dirOf(r), b = r.slice(d ? d.length + 1 : 0); return ['scss', 'css', 'less'].flatMap(e => [`${r}.${e}`, join(d, `_${b}.${e}`)]);
  };
  for (const p of paths) { const f = R[langOf(p)]; if (f) for (const s of files[p].imp) { let r = []; try { r = f(p, s); } catch { /* odd import string */ } for (const q of r) if (q && q !== p && has(q) && !seen.has(p + '\0' + q)) { seen.add(p + '\0' + q); edges.push([p, q]); } } }
  return edges;
}

/** Importance = how much of the project leans on a file, directly or not. */
function pagerank(paths, edges) {
  const n = paths.length || 1, out = {}, r = Object.fromEntries(paths.map(p => [p, 1 / n]));
  for (const [a] of edges) out[a] = (out[a] || 0) + 1;
  for (let i = 0; i < 25; i++) {
    const nx = Object.fromEntries(paths.map(p => [p, .15 / n]));
    for (const [a, b] of edges) nx[b] += .85 * r[a] / out[a];
    Object.assign(r, nx);
  }
  // Blend with direct importers: PageRank alone overrates a leaf used by one popular file.
  const deg = {}; for (const [, b] of edges) deg[b] = (deg[b] || 0) + 1;
  let max = 1e-9, md = 1; for (const p of paths) { max = Math.max(max, r[p]); md = Math.max(md, deg[p] || 0); }
  for (const p of paths) r[p] = +(.4 * r[p] / max + .6 * Math.log1p(deg[p] || 0) / Math.log1p(md)).toFixed(4);
  return r;
}

/** Record activity for the viewer. Trimmed so it never grows without bound. */
export function logActivity(root, e) {
  const f = path.join(ensureDir(root), 'activity.jsonl');
  try {
    if (fs.existsSync(f) && fs.statSync(f).size > 1 << 20) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').slice(-1000).join('\n'));
    fs.appendFileSync(f, JSON.stringify({ t: Date.now(), ...e }) + '\n');
  } catch { /* activity is cosmetic; never fail a query over it */ }
}
