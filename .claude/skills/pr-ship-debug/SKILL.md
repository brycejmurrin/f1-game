---
name: pr-ship-debug
description: "Use when open-pr, gh-body, ready-gate, ship-pr, or a stop-gate nag blocks progress on a Cursor-owned PR. Not for: red CI tests → steward §Red; ratchet text → ratchet-triage."
---

# PR ship debug — CLI lines and first-body shape

## PR body (Cursor)

Line 1 (above `## Goal`): `SKILLS: load skill steward before the first edit.`  
Line 2: `OWNED: <comma paths>, tests/unit/<x>.test.mjs` — full test paths, no `(green: …)` parenthetical (stop-gate drops it and nags "no tests/unit file").  
Write the full body to an absolute file; PATCH with `gh api … -F body=@/abs/path` or `node tools/ci/gh-body.mjs` / `gh-post.mjs` — never a write loop.

## Commands (copy; do not read --help in session)

```sh
node tools/ci/open-pr.mjs --issue <n> --title "…" --body-file <abs> --lane cursor --owner cursor:<bc-id> --footer cursor
node tools/ci/gh-body.mjs --pr <n> --set "next: …"
node tools/ci/gh-body.mjs --pr <n> --tick "<prefix>" --evidence "<sha8>: <verdict>"
node tools/ci/ready-gate.mjs --pr <n>          # every Plan item ticked; draft PR before ready flip
node tools/ci/ship-pr.mjs --pr <n>             # Cursor: no --apply; exit 0 then ManagePullRequest draft:false
```

Draft read: `gh api repos/brycejmurrin/f1-game/pulls/<n> --jq .draft`. Draft→ready on Cursor: `ManagePullRequest` `update_pr` `draft:false` after `ship-pr` exits 0 — not `gh pr ready`.

## Stop-gate nags (one line, end turn)

- **OWNED-tests “no pass in this session”** — rerun the named unit file once, or note not run; do not re-litigate the hook.
- **Stop-gate follow-up** — reply in one line and stop; do not open `stop-gate.py`.
- **Guard BLOCKED** — quote the refusal verbatim, stop; no alternate route.

## When stuck

| Symptom | Check |
|---|---|
| open-pr refused claim | Older/scoped claim on issue — read comments; stand down or match scope |
| ready-gate plan row | Open `- [ ]` or stale `**now:**` — tick or move work into `land:` |
| ship-pr non-zero | Run `preflip-probe` output / sync need ([`steward`](../steward/SKILL.md) §Red) |