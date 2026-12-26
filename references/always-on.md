# Tracking in every session

The skill's own hooks start when the skill is invoked and end with the session. To track from the first message without invoking it, copy the same hooks into a settings file.

This changes the user's configuration, so confirm first, and ask which scope they want:

- one project, just them: `.claude/settings.local.json`
- every project: `~/.claude/settings.json`

Steps:

1. Read the target file and keep everything already in it. Add to existing `PreToolUse`, `PostToolUse` and `UserPromptSubmit` arrays instead of replacing them.
2. Take the three entries under `hooks:` in this skill's `SKILL.md` and write them as JSON under the top-level `"hooks"` key.
3. Check that the file still parses as JSON. New hooks apply from the next session.

The hooks do nothing in a project that has no `.galaxy/` folder, so a project joins only once someone has run the map there. To stop tracking, remove the three entries. They run `scripts/log.mjs` from the installed skill, so they do nothing once the skill is deleted. Using the skill in the same session as the settings hooks is fine: steps logged twice are shown once.
