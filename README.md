# Project Galaxy

A live 3D map of your codebase for Claude Code. Every file is a planet, every folder is a sun, and you can watch Claude fly from file to file as it works, or out to your phone or browser while it tests there.

The same map also saves Claude some reading. It can ask "what depends on this file?" and get the answer in one step, instead of searching through your code.

![npm's source code as a galaxy. Claude is editing auth.js while a subagent tests on a phone](docs/map.png)

## Install

You need [Claude Code](https://code.claude.com/docs/en/overview) and [Node.js](https://nodejs.org) 18 or newer. Nothing else gets installed.

Windows, in PowerShell:

```powershell
git clone https://github.com/arshanalikhan/project-galaxy "$HOME\.claude\skills\project-galaxy"
```

macOS or Linux:

```bash
git clone https://github.com/arshanalikhan/project-galaxy ~/.claude/skills/project-galaxy
```

If `/project-galaxy` doesn't show up in a session that is already open, start a new one. To update later, run `git pull` in that folder.

## Use

| Type this | What you get |
| --- | --- |
| `/project-galaxy` | The live map. The desktop app opens it in the side panel; in a terminal you get a link. |
| `project-galaxy`, without the slash, while Claude is busy | The same map, without waiting for Claude to finish. |
| `/project-galaxy what breaks if I change auth.js?` | An answer from the map, without opening it. |

Claude also uses the map by itself when you ask how a project is organised or what a change could affect.

## Reading the map

- **Suns** are folders. **Planets** are files, sized by length.
- **Lines** are imports. Click a planet to see what it uses and what uses it. Its functions appear as moons.
- **The orange burst** is Claude, circling the file it is working on. Subagents get a smaller one.
- **Round signs** are places outside your files: phone, browser, builds and tests, Git, web, database, server and a few more. Each appears the first time Claude works there.
- Drag to rotate, scroll to zoom, press `/` to search. "Follow Claude" keeps the camera on the work.

![A selected file, with everything that imports it](docs/file.png)

## Does it save tokens?

For questions about how things connect, yes. For simple lookups, no, and the skill tells Claude to use a normal search for those.

| Question | Without the map | With the map |
| --- | --- | --- |
| What depends on this file? | $0.014 to $0.017, 53 to 58 s | $0.003 to $0.006, 7 to 10 s |
| Give me an overview | $0.011 to $0.020, 27 to 62 s | $0.004 to $0.007, 8 to 13 s |
| Where is this logic? | $0.007 to $0.008, 11 to 13 s | $0.007 to $0.008, 11 to 14 s |
| How does this feature work? | $0.007 to $0.008, 9 to 10 s | $0.008 to $0.009, 14 to 18 s |

Each question was asked three times with Claude Haiku, on a Python project of about 1,000 files. For the first question, every run named the same 32 files. In the overview runs without the map, a few shell commands were blocked, which may have slowed them down.

## What it understands

- **Functions, classes and imports:** JavaScript, TypeScript, Vue, Svelte, Astro, Python, Go, Rust, Java, Kotlin, Scala, C, C++, Ruby, PHP, Dart, assembly and shell.
- **Functions and classes only:** C#, Swift, Elixir, Lua, SQL, Protocol Buffers, GraphQL and Prisma.
- **Links between files only:** HTML and CSS. Markdown gets its headings and links.
- Any other text file still appears as a planet.

It reads code by pattern, not with a compiler, so code that is loaded by name at runtime won't show up as a link. On Python's standard library it found 99.9% of functions and classes and 99.8% of imports. The other languages have only had small tests.

## How heavy is it?

It draws only when something moves, and stops completely after about 20 quiet seconds. On a laptop with Intel Iris Xe graphics and a project of about 1,000 files, it used 20% of one CPU core and 9% of the graphics chip while Claude was working, and practically nothing when idle.

## Privacy

Everything stays on your computer, in a `.galaxy` folder inside each project that Git ignores. It holds the index, notes that Claude saves about files, and a log of recent activity: file paths, search patterns, the short descriptions Claude gives its commands, and the first 140 characters of each prompt. The commands themselves are not stored. `.env` files, keys and similar are never indexed. The map is served to your own machine only.

To remove everything, delete `.galaxy` from your projects and `project-galaxy` from `~/.claude/skills`.

---

Released under the [MIT licence](LICENSE).

This is an unofficial project, not affiliated with Anthropic. Claude and its logo are trademarks of Anthropic.
