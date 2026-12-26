// Serves the 3D view on this machine only, and streams Claude's activity to it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { refresh, slash, tok, dirOf, ensureDir, readJson, writeJson } from './graph.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), CLI = path.join(HERE, '..', 'galaxy.mjs');
const PAGE = path.join(HERE, '..', '..', 'assets', 'viewer.html');
const MAX_PLANETS = 3000, IDLE_MS = 30 * 60e3;

/** The graph in the shape the page draws. Very large projects keep the best-connected files. */
function payload(g) {
  let ps = Object.keys(g.files), hidden = 0, hiddenTok = 0;
  if (ps.length > MAX_PLANETS) {
    ps.sort((a, b) => g.rank[b] - g.rank[a] || g.files[b].z - g.files[a].z);
    const rest = ps.splice(MAX_PLANETS); hidden = rest.length; hiddenTok = rest.reduce((n, p) => n + tok(g.files[p].z), 0);
  }
  ps.sort(); const at = new Map(ps.map((p, i) => [p, i]));
  return {
    name: g.name, hidden, hiddenTok,
    files: ps.map(p => { const f = g.files[p]; return { p, t: tok(f.z), n: f.lines, s: f.sum, r: g.rank[p], note: g.notes[p]?.text, y: f.syms.slice(0, 200).map(s => [s.n, s.k, s.a, s.b, s.p ? 1 : 0]) }; }),
    edges: g.edges.filter(([a, b]) => at.has(a) && at.has(b)).map(([a, b]) => [at.get(a), at.get(b)]),
  };
}

export function exportHtml(root, out) {
  const data = JSON.stringify(payload(refresh(root))).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  fs.writeFileSync(out, fs.readFileSync(PAGE, 'utf8').replace('null/*DATA*/', () => data));
}

let session = 'main'; // latest main-thread session, so map lookups share its comet
const EDIT = /^(Edit|Write|MultiEdit|NotebookEdit)$/, SHELL = /^(Bash|PowerShell)$/;
/** Turn a raw hook record into something the page can show, or null to ignore it. */
function toEvent(raw, g) {
  const root = slash(g.root) + '/', low = root.toLowerCase();
  const rel = f => { if (!f) return null; let s = slash(String(f)).replace(/^\/([a-z])\//i, '$1:/'); if (s.toLowerCase().startsWith(low)) s = s.slice(root.length); else if (/^([a-z]:)?\//i.test(s)) return null; return s.replace(/^\.\//, ''); };
  const known = p => p != null && Object.hasOwn(g.files, p);
  const o = { t: raw.t, who: (raw.s || 'main') + (raw.a || ''), agent: !!raw.a };
  if (raw.s && !raw.a) session = raw.s;
  if (raw.e === 'UserPromptSubmit') { const q = (raw.q || '').replace(/^\/?project-galaxy\b\s*((view|open)\b\s*)?/i, ''); return q && !q.startsWith('<') ? { ...o, kind: 'prompt', label: q } : null; }
  if (raw.e === 'Galaxy') return { ...o, who: session, kind: 'map', files: (raw.fs || []).filter(known), label: raw.n === 'map' && !raw.q ? 'overview' : [raw.n, raw.q].filter(Boolean).join(' '), tok: raw.k };
  const p = rel(raw.f);
  if (raw.n === 'Read' && known(p)) { const f = g.files[p], part = raw.l ? Math.min(1, raw.l / Math.max(1, f.lines)) : raw.o ? Math.max(0, 1 - raw.o / Math.max(1, f.lines)) : 1; return { ...o, kind: 'read', files: [p], tok: Math.round(tok(f.z) * part) }; }
  if (EDIT.test(raw.n) && p) return { ...o, kind: 'edit', files: [p] };
  if (raw.n === 'Grep' || raw.n === 'Glob') return { ...o, kind: 'search', files: known(p) ? [p] : [], dir: known(p) ? undefined : (p || '').replace(/\/$/, ''), label: raw.q };
  if (raw.i && raw.e === 'PostToolUse' && SHELL.test(raw.n)) return { ...o, kind: 'done', id: raw.i };
  const files = [...new Set((raw.b || []).map(rel).flatMap(b => known(b) ? [b] : b ? Object.keys(g.files).filter(f => f.endsWith('/' + b)).slice(0, 1) : []))].slice(0, 6);
  const id = SHELL.test(raw.n) ? raw.i : undefined;                             // only commands report when they are over
  // A command on the project's own files belongs with them. Anything else happens somewhere outside: a phone, a browser, a server.
  if (raw.c && !(raw.c === 'terminal' && files.length)) return { ...o, kind: 'place', place: raw.c, files, label: raw.d, id };
  return files.length ? { ...o, kind: 'run', files, id } : null;
}

// Differs whenever any of the skill's own files do, so an updated skill can tell that a view was started by the old one.
const build = () => Math.max(...[PAGE, CLI, ...fs.readdirSync(HERE).map(f => path.join(HERE, f))].map(f => Math.round(fs.statSync(f).mtimeMs)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ping = port => fetch(`http://127.0.0.1:${port}/ping`, { signal: AbortSignal.timeout(800) }).then(r => r.text()).catch(() => '');

const lockOf = root => path.join(root, '.galaxy', 'view.json');
/** The view already serving this project, if one really answers. */
async function running(root) {
  const { port, pid } = readJson(lockOf(root), {}), t = port ? await ping(port) : '';
  if (t && t === slash(root)) return { root: t, port, pid };                    // the first version answered with the folder alone
  try { const v = JSON.parse(t); return v.root === slash(root) ? v : null; } catch { return null; }
}
/** The running view if it is current. One started by an older version of the skill is stopped, and its address reused. */
async function current(root, port) {
  const v = await running(root);
  if (!v || v.build === build()) return { v, port };
  await close(root); return { v: null, port: v.port };
}

/** Start the view in a background process of its own, and return once it answers. */
export async function open(root, port) {
  const files = Object.keys(refresh(root).files).length;            // index here, so a problem is reported instead of failing unseen
  let v; ({ v, port } = await current(root, port));
  if (!v) {
    // Its working directory is not the project: Windows would then refuse to move or delete that folder.
    spawn(process.execPath, [CLI, 'view', '--root', root, '--port', String(port)], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() }).unref();
    for (let i = 0; i < 100 && !v; i++) { await sleep(100); v = await running(root); }
    if (!v) throw new Error('The view did not start within 10 seconds. Run "view" instead of "open" to see why.');
  }
  return { url: `http://127.0.0.1:${v.port}/`, files };
}

export async function close(root) {
  const v = await running(root);
  if (!v) return false;
  process.kill(v.pid); for (let i = 0; i < 20 && await ping(v.port); i++) await sleep(100);
  fs.rmSync(lockOf(root), { force: true });
  return true;
}

/** Drops repeats: a step is logged twice when the skill was loaded twice, or is also set up in the settings. */
function once() {
  const seen = new Map(), put = (k, v) => { seen.set(k, v); if (seen.size > 400) seen.delete(seen.keys().next().value); };
  return r => {
    const step = JSON.stringify([r.s, r.a, r.n, slash(r.f || '').toLowerCase(), r.q, r.o, r.b?.length ? r.b : 0]), was = seen.get(step), id = r.i && r.e + r.i;
    if (id && seen.has(id)) return false;                                       // the same hooks, loaded twice
    if (id) put(id, 1);
    put(step, { t: r.t, i: r.i });
    return !was || (r.i ? !!was.i || r.t - was.t > 1500 : r.t - was.t > (was.i ? 6e5 : 1500));   // or an older version's hooks, still active beside these
  };
}

export async function serve(root, wanted) {
  const { v: already, port: free } = await current(root, wanted); wanted = free;
  if (already) { console.log(`Already open at http://127.0.0.1:${already.port}/`); return; }
  const dir = ensureDir(root), born = build(), lock = lockOf(root), log = path.join(dir, 'activity.jsonl');
  let g = refresh(root), read = Date.now(), clients = new Set(), idle = Date.now(), port = wanted, timer;
  let at = 0, tail = '', beat = 0; const fresh = once();
  const send = (res, v) => res.write(`data: ${JSON.stringify(v)}\n\n`), all = v => clients.forEach(c => send(c, v));
  const reload = () => { try { g = refresh(root); read = Date.now(); if (g.changed) all({ type: 'graph' }); return g.changed; } catch { return 0; } };
  const parseLog = t => t.split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });

  const server = http.createServer((req, res) => {
    // Refuse anything but a direct local address, so no website can read the map through DNS tricks.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host) || req.method !== 'GET') { res.writeHead(403).end(); return; }
    const u = req.url.split('?')[0], h = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (u === '/') res.writeHead(200, { ...h, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'self'" }).end(fs.readFileSync(PAGE));
    else if (u === '/ping') res.writeHead(200, h).end(JSON.stringify({ root: slash(root), port, pid: process.pid, build: born }));
    else if (u === '/graph') { if (Date.now() - read > 2000) reload(); res.writeHead(200, { ...h, 'Content-Type': 'application/json' }).end(JSON.stringify(payload(g))); }
    else if (u === '/events') {
      res.writeHead(200, { ...h, 'Content-Type': 'text/event-stream' });
      let text = ''; try { text = fs.readFileSync(log, 'utf8'); } catch { /* nothing yet */ }
      if (!clients.size) { at = Buffer.byteLength(text); tail = ''; }            // nobody was watching: the history below covers it
      const past = parseLog(text).filter(e => Date.now() - e.t < 12 * 3600e3).slice(-200).filter(once());
      send(res, { type: 'history', build: born, events: past.map(e => toEvent(e, g)).filter(Boolean) });
      clients.add(res); req.on('close', () => { clients.delete(res); idle = Date.now(); });
    } else res.writeHead(404, h).end();
  });
  await new Promise((ok, no) => {
    let tries = 0;
    server.on('error', e => { if (e.code === 'EADDRINUSE' && ++tries < 30) server.listen(++port, '127.0.0.1'); else no(e); });
    server.listen(port, '127.0.0.1', ok);
  });
  writeJson(lock, { port, pid: process.pid });
  console.log(`Galaxy is live at http://127.0.0.1:${port}/`);

  // Polling a size is steadier than fs.watch across platforms, and costs one stat.
  timer = setInterval(() => {
    if (++beat % 40 === 0) { clients.forEach(c => c.write(': ping\n\n')); if (!clients.size && Date.now() - idle > IDLE_MS) stop(); }
    if (!clients.size) return;                                                  // nobody is watching: don't even look
    let size = 0; try { size = fs.statSync(log).size; } catch { return; }
    if (size < at) { at = size; tail = ''; }
    if (size > at) {
      const b = Buffer.alloc(size - at), fd = fs.openSync(log, 'r'); fs.readSync(fd, b, 0, b.length, at); fs.closeSync(fd); at = size;
      const t = tail + b.toString('utf8'), cut = t.lastIndexOf('\n'); tail = t.slice(cut + 1);
      const raws = parseLog(t.slice(0, cut + 1)).filter(fresh);
      // New files must be on the map before Claude is shown there. A command may have made some too.
      if (raws.some(r => EDIT.test(r.n) || r.n === 'note') || (Date.now() - read > 1500 && raws.some(r => SHELL.test(r.n) && r.e === 'PostToolUse'))) reload();
      for (const r of raws) { const e = toEvent(r, g); if (e) all({ type: 'event', event: e }); }
    }
  }, 250);
  const stop = () => { clearInterval(timer); if (readJson(lock, {})?.pid === process.pid) fs.rmSync(lock, { force: true }); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
