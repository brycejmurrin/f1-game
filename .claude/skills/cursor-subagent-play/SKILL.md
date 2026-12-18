---
name: cursor-subagent-play
description: "Use when on Cursor you spawn read-only subagents, paste skill rules into children, or recover from unchecked paths in a child report. Not for: owning the PR loop → steward; multi-slice round workflow → round."
---

# Cursor subagent play — threshold, brief, verify

## When to spawn

- **No subagents** for a single-file edit, a docs-only read, or a fix under three files.
- **Two read-only children in parallel** when the task crosses two+ subsystems or three+ source files — one child per subsystem, not one mega-grep.

Subagents never start a browser, never push, never edit guard/hook paths (AGENTS.md rules 10–11).

## Child prompt (clean context)

Paste **3–5 tool/command rules** from the domain skill you loaded (apex-lsp before bare grep on symbols, debug surfaces, allowed paths). Children do not see the parent brief. End every child task with:

`CHILD_TOOLS: lsp=<n> grep=<n> read=<n>`

## Reviewer

Run `pr-reviewer` **in the foreground** when you wait for its verdict before push (steward §Push). On Cursor, spawn from `.cursor/agents/pr-reviewer.md` (procedure in `.claude/agents/pr-reviewer.md`) — not a Claude `sonnet` pin.

## Parent `VERIFIED_PATHS`

Before citing or editing any `path:line` a child returned, confirm on disk (`Read`, `Glob`, or `test -f`). List checked paths in the Plan as `VERIFIED_PATHS: …`. Unchecked paths stay **not covered** — do not fix from memory.

## Denials

A subagent command without `export APEX_SUBAGENT=1` on its own first line is refused — resend exactly as the hook prints. A parent hook BLOCKED ends the subagent leg; do not spawn a writer child to bypass it.