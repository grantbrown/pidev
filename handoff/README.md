# pi-handoff

`/handoff` — human-gated session handoff via a written handoff brief.

Part of the handoff-brief convention (see CameraProject `AGENTS.md`,
"Handoff briefs"; decision record: DECISIONS.md 2026-12-29). The agent
composes; the human triggers and confirms. An agent-triggered handoff
tool (option B) is deliberately NOT registered — the `/new` boundary is
a human judgment checkpoint.

## What it does

`/handoff [brief]`:

1. Resolves the brief — the argument (absolute path, path relative to
   cwd, or a basename inside `motion-core-tmp/briefs/`), or the newest
   `Brief-*.md` in `<cwd>/motion-core-tmp/briefs/`.
2. Validates it against the AGENTS.md template: all six section
   headings present (`Goal`, `Inputs`, `Constraints`,
   `Definition of done`, `Out of scope`, `Citations`), Goal non-empty.
   Warns (non-blocking) above the 60-line line cap.
3. Composes the four-element kickoff: one-line goal; pointer to the
   brief; "first action: verify the brief's factual claims before
   acting"; fallback to the top STATUS block.
4. Shows brief + kickoff in a confirm dialog.
5. On confirmation, starts a fresh session (parent session recorded)
   and sends the kickoff as its first message.

`REQUIRED_SECTIONS` in `index.ts` must stay in sync with the AGENTS.md
template.

## Install

From this repo's root: `pi install ./handoff` (idempotent; adds the
package to `~/.pi/agent/settings.json`), or re-run `../install.sh` if
this directory is registered as a submodule. `/reload` (or a new pi
session) picks it up.

## Test

```bash
npm test   # node test.mjs — mock ExtensionAPI + fixture briefs; no pi session
```
