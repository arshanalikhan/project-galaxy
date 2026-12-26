// Run by the skill's hooks around Claude's steps. Notes each step in the project's .galaxy folder for the live view.
// A command itself is never written down: only the files it names, the kind of tool it uses, and Claude's one-line description.
import fs from 'node:fs';
import path from 'node:path';

// Where a command does its work. Checked in order: the programs it starts, then what Claude says it is doing.
const PLACES = [
  ['phone', 'adb|fastboot|scrcpy|emulator|avdmanager|simctl|xcrun\\s+simctl|idb|ios-deploy|idevice\\w+',
    /\b(on|to|from|with|the|connected) (the |my |your |a |connected |android |real )*(phone(?! (number|field|format|input|column|regex))|handset|tablet|emulator|simulator|iphone|ipad|android device)\b|\badb\b/i],
  ['vm', 'qemu[\\w-]*|vboxmanage|virtualboxvm|bochs\\w*|vmrun', /\b(qemu|bochs|virtualbox|virtual machine)\b/i],
  ['browser', 'playwright|puppeteer|cypress|msedge|chrome|chromium|google-chrome|firefox|chromedriver', /\b(playwright|puppeteer|headless (browser|chrome|edge))\b|\bin (the |a |hidden |real )*(browser|chrome|firefox)\b/i],
  ['data', 'psql|pg_dump|mysql|mysqldump|mariadb|sqlite3|mongosh?|redis-cli|duckdb|prisma|supabase'],
  ['server', 'ssh|scp|sftp|rsync|docker|docker-compose|podman|kubectl|helm|aws|gcloud|az|vercel|netlify|wrangler|flyctl|heroku|terraform|ansible[\\w-]*'],
  ['build', 'npm|npx|pnpm|yarn|bunx?|deno|gradlew?|mvnw?|make|cmake|ninja|cargo|rustc|go|dotnet|msbuild|tsc|vite|webpack|esbuild|rollup|jest|vitest|mocha|pytest|tox|javac|kotlinc|gcc|g\\+\\+|clang(?:\\+\\+)?|ld|nasm|yasm|swiftc?|xcodebuild|phpunit|composer|bundle|rake|rspec|eslint|prettier|ruff|mypy|pip3?|uv|poetry|aapt2?|d8|apksigner|zipalign'],
  ['git', 'git|gh|glab'],
];
/** Is one of these programs started anywhere in the command, by name, by path, or through a variable such as $ADB? */
const starts = (cmd, names) => new RegExp(`(?:^|[;&|\\n(\`])\\s*(?:\\w+=\\S*\\s+)*(?:(?:sudo|exec|time|timeout\\s+\\S+|npx|bunx|pnpm\\s+(?:exec|dlx))\\s+)*["']?\\$?\\{?(?:[^\\s"']*[\\\\/])?(?:${names})\\}?(?:\\.(?:exe|cmd|bat|sh))?["']?(?=[\\s;|&)]|$)`, 'i').test(cmd);
const placeOf = (cmd, say) => (PLACES.find(([, names, words]) => starts(cmd, names) || words?.test(say))
  || (/\b(curl|wget|Invoke-WebRequest|iwr)\b[^\n]*https?:\/\/(?!localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(cmd) ? ['web'] : ['terminal']))[0];

const host = u => { try { return new URL(u).host; } catch { return ''; } };
const line = (s, n = 140) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The nearest mapped project at or above a path. Nothing is written for projects that were never mapped. */
function mapFor(x) {
  for (let up; x; x = up) { const g = path.join(x, '.galaxy'); if (fs.existsSync(path.join(g, 'graph.json'))) return g; if ((up = path.dirname(x)) === x) return; }
}

try {
  let text = ''; for await (const part of process.stdin) text += part;
  const e = JSON.parse(text), i = e.tool_input || {}, n = e.tool_name || '', named = i.file_path || i.notebook_path || (/^(Grep|Glob)$/.test(n) && i.path);
  const file = named ? path.resolve(e.cwd || '.', named) : undefined, dir = mapFor(file) || mapFor(e.cwd) || mapFor(process.env.CLAUDE_PROJECT_DIR);
  const r = { t: Date.now(), e: e.hook_event_name, s: e.session_id, a: e.agent_id, i: e.tool_use_id, n: n || undefined };
  let keep = !!dir;
  if (r.e === 'UserPromptSubmit') r.q = line(e.prompt);
  else if (/^(Bash|PowerShell)$/.test(n)) {
    const cmd = String(i.command || '');
    if (/galaxy\.mjs/.test(cmd)) keep = false;                       // the map's own commands note themselves
    else if (r.e === 'PreToolUse') { r.d = line(i.description) || undefined; r.c = placeOf(cmd, r.d || ''); r.b = [...new Set((cmd.match(/[\w.@/\\:-]+\.\w{1,6}\b/g) || []).filter(x => x.length < 200 && !/:\/\/|@[^/]*\./.test(x)))].slice(0, 8); }
  } else if (r.e === 'PreToolUse') {
    r.c = /^Web/.test(n) ? 'web' : /computer-use/.test(n) ? 'desktop' : /android|mobile|appium|simulator/i.test(n) ? 'phone' : 'browser';
    r.d = line(i.action_summary || i.actions?.find?.(a => a?.input?.action_summary)?.input.action_summary || i.query || host(i.url) || n.split('__').pop().replace(/_/g, ' '));
    const view = keep && JSON.parse(fs.existsSync(path.join(dir, 'view.json')) ? fs.readFileSync(path.join(dir, 'view.json'), 'utf8') : '{}').port;
    if (view && String(i.url).match(/^https?:\/\/(127\.0\.0\.1|localhost):(\d+)/)?.[2] === String(view)) keep = false;   // opening the galaxy itself
  } else { r.f = file; r.o = i.offset; r.l = i.limit; r.q = line(i.pattern); }
  if (keep) fs.appendFileSync(path.join(dir, 'activity.jsonl'), JSON.stringify(r) + '\n');
} catch { /* tracking is a nicety: never get in the way of the work */ }
