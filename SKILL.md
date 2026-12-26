---
name: project-galaxy
description: Maps a codebase into a small queryable graph (files, symbols with line ranges, imports) and shows it as a live 3D galaxy where planets are files, suns are folders and Claude's logo circles the file it is working on. When the user just types its name ("project-galaxy", "project galaxy", "open the galaxy"), invoke it at once, even in the middle of other work - it opens the live view. Also use it to find code cheaply in medium or large projects instead of reading whole files - "where is X handled", "how is this repo organised", "what uses this function", "what breaks if I change this file", getting oriented in an unfamiliar repo, or starting a change that spans several files. And use it when the user asks to see, visualise or map their project, wants a graph, galaxy, planets or 3D view of the code, asks to watch what Claude is doing, or wants to save tokens while exploring.
argument-hint: "[question about the code, or nothing to open the live view]"
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/galaxy.mjs" *)
hooks:
  PostToolUse:
    - matcher: "Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob|Bash|PowerShell"
      hooks:
        - type: command
          command: node
          args:
            - "-e"
            - >-
              const f=require('fs'),p=require('path');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{
              const e=JSON.parse(s),i=e.tool_input||{},sh=/^(Bash|PowerShell)$/.test(e.tool_name),q=i.file_path||i.notebook_path||i.path,file=q&&p.resolve(e.cwd||'.',q);
              const map=x=>{for(let u;x;x=u){const g=p.join(x,'.galaxy');if(f.existsSync(p.join(g,'graph.json')))return g;if((u=p.dirname(x))===x)return}};
              const d=map(file)||map(e.cwd)||map(process.env.CLAUDE_PROJECT_DIR);if(!d)return;
              const r={t:Date.now(),e:e.hook_event_name,s:e.session_id,a:e.agent_id,n:e.tool_name,f:file,o:i.offset,l:i.limit,
              q:sh?undefined:String(i.pattern||e.prompt||'').replace(/\s+/g,' ').slice(0,140),
              b:sh&&!/galaxy\.mjs/.test(i.command)?(String(i.command).match(/[\w.@\/\\:-]+\.\w{1,6}\b/g)||[]).slice(0,8):undefined};
              if(sh&&!(r.b&&r.b.length))return;f.appendFileSync(p.join(d,'activity.jsonl'),JSON.stringify(r)+'\n')}catch{}})
          async: true
          timeout: 10
  UserPromptSubmit:
    - hooks:
        - type: command
          command: node
          args:
            - "-e"
            - >-
              const f=require('fs'),p=require('path');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{
              const e=JSON.parse(s),i=e.tool_input||{},sh=/^(Bash|PowerShell)$/.test(e.tool_name),q=i.file_path||i.notebook_path||i.path,file=q&&p.resolve(e.cwd||'.',q);
              const map=x=>{for(let u;x;x=u){const g=p.join(x,'.galaxy');if(f.existsSync(p.join(g,'graph.json')))return g;if((u=p.dirname(x))===x)return}};
              const d=map(file)||map(e.cwd)||map(process.env.CLAUDE_PROJECT_DIR);if(!d)return;
              const r={t:Date.now(),e:e.hook_event_name,s:e.session_id,a:e.agent_id,n:e.tool_name,f:file,o:i.offset,l:i.limit,
              q:sh?undefined:String(i.pattern||e.prompt||'').replace(/\s+/g,' ').slice(0,140),
              b:sh&&!/galaxy\.mjs/.test(i.command)?(String(i.command).match(/[\w.@\/\\:-]+\.\w{1,6}\b/g)||[]).slice(0,8):undefined};
              if(sh&&!(r.b&&r.b.length))return;f.appendFileSync(p.join(d,'activity.jsonl'),JSON.stringify(r)+'\n')}catch{}})
          async: true
          timeout: 10
---

# Project Galaxy

A map of the project that answers "what is here, where is it, and what depends on it?" in one cheap call, so you only read the lines that matter. The same map is drawn as a 3D galaxy the user can watch while you work.

Everything goes through one script. It needs Node 18 or newer, installs nothing and uses no network:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/galaxy.mjs" <command>
```

Run it from inside the project, or add `--root <folder>`. The first run builds the index in `.galaxy/`, which ignores itself in git. Every later run re-reads only the files that changed, so the map is always current and never needs a manual rebuild.

## When the name is typed on its own

`/project-galaxy` with nothing after it (or only `view` or `open`) means "show me the galaxy now". Make this your first action, before reading, searching or asking anything, and run it with the Bash tool:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/galaxy.mjs" open "<what you are working on, in a few words>"
```

It maps the project if needed, starts the page in the background, prints the address and returns within a few seconds. The text becomes the title on screen; leave it out if there is no task yet. Open the address in the app's browser pane if you have one, otherwise give the user the link. Then say in one short line that it is open. If you were in the middle of something, go straight back to it: opening the galaxy is not a change of subject.

If a question follows the name, or you loaded this skill yourself to find code, don't open anything. Use the lookups below.

## Finding code

| Need | Command |
| --- | --- |
| Get oriented | `map`, then `map <folder>` to go deeper |
| Find where something lives | `find <name or a few words>` |
| See what is in a file | `show <file>` |
| Find every use of a name | `uses <symbol>` |
| Know what a change could break | `impact <file>` |

A file can be named by the end of its path: `show auth/session.ts`.

The biggest savings are on questions about structure: orientation, dependencies and impact. Those otherwise take many searches, while the map already holds the answer. Trust it for them and don't re-derive the result with more searches.

For questions about behaviour, the saving comes from what you do next. Results carry line ranges such as `72-103 fn login`, so Read with `offset: 72, limit: 32` instead of opening the whole file. Reading everything the map points to costs more than not using it.

A typical lookup is `find`, then one or two ranged reads. Run `show` in between only when the file is large and `find` did not already give you the range. Run `map` once per project per session at most; it does not change much.

Skip the map when it can't pay for itself:
- You already know the file and the lines, or it is already in this conversation.
- You are after one distinctive name. A single Grep costs about the same.
- The project is tiny (roughly under 15 files). Just read it.
- You are looking for text inside function bodies, such as an error message or a config key. The index covers names, paths, comments and notes, so Grep is the right tool.

File types without rules of their own still appear, by name and size, but have no outline or links. Images, archives and other binary files are left out.

The index is built from patterns, not a compiler. Treat a missing link as "not found", not as proof: code loaded by name at runtime, dependency injection and C# namespaces don't show up as imports. Before deleting something as unused, confirm with Grep.

## Leaving notes

When you work out something about a file that its name and comments don't tell you, save it:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/galaxy.mjs" note src/billing/sync.ts "Retries live in queue.ts; this file must stay idempotent"
```

Notes show up in later `find`, `show` and `map` results, including in future sessions, so nobody pays to rediscover them. This matters more as the project grows. Write down surprises, hidden coupling and the real entry points. Don't restate what the code says, and never put secrets in a note. A note is flagged once its file has changed; check it, then rewrite it or clear it with empty text.

## Showing the galaxy

Apart from the case above, open it only when the user asks to see the project or watch you work, with the same `open` command. Running it again is safe: it reports the address of the view that is already open, and updates the title.

While this skill is active, your reads, edits and searches appear on their own; there is nothing to report by hand. `close` stops the view. It also stops by itself after half an hour with nobody watching.

The page is light enough to leave open: it draws at a low rate while Claude moves, and stops drawing completely after about 20 seconds without activity until something happens or the mouse moves over it. A still picture is therefore normal, not a fault.

`export <out.html>` saves a standalone copy that opens offline. It contains file names, symbols, comments and notes, so tell the user that before they share it.

If the user asks what they are looking at: each sun is a folder and each planet a file, sized by length. Lines are imports. The orange burst circling a planet is Claude, drawn as its logo, with a smaller one for each subagent. Clicking a planet shows its imports and turns its functions into moons. "Follow Claude" keeps the camera on the work.

If the user wants tracking in every session without invoking the skill, read `references/always-on.md`.

## What is stored

`.galaxy/` stays on the user's machine. It holds the index, notes, and an activity log with file paths, search patterns and the first 140 characters of each prompt, which the view shows as the current task. Shell commands are not stored, only the file names in them. Files that usually hold credentials (`.env`, keys) are never indexed. Deleting the folder removes everything.
