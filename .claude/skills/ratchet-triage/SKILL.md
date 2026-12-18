---
name: ratchet-triage
description: "Use when `node tools/check/ratchets.mjs` or the pre-commit hook prints RAISED/OVER, merge-gate shows ratchets=FAIL, or a PR red names ratchets. Not for: shrink game code or carve files → slim-bloat; which tests to run → check-changes."
---

# Ratchet triage — read the line, fix or document, one re-check

Ratchets are tree-wide ceilings (`tests/data/ratchets.json`, per-branch fragments under `tests/data/ratchets.d/`). A red means the measured count exceeded the ceiling — not “the test is flaky.”

## Steps

1. **Read the failure** from the hook's `RAISED …` lines, `ratchets=FAIL` in CI, or:
   ```sh
   node tools/check/ratchets.mjs --explain
   ```
   Note metric, ceiling → measured, and the owning fragment path.

2. **Decide intent**
   - **Unintended growth** (dead code left in, debug added): shrink the diff — remove files/lines until under the ceiling.
   - **Intended growth** (new feature, split file): you need a documented raise — still never add `ratchet-raise` yourself (Bryce/orchestrator only). Book the fragment + `docs/notes/CEILING-HISTORY.md` entry before the push that needs it (skill `steward` §Push, [`push.md`](../steward/references/push.md)).

3. **Update fragment** only when the brief owns the metric:
   ```sh
   node tools/check/ratchets.mjs --update --fragment --reason="<one-line why>"
   ```
   Commit the fragment and any `CEILING-HISTORY.md` lines together; ask with `needs-decision` if the raise is over budget or not in your OWNED paths.

4. **Re-check once** after the fix:
   ```sh
   node tools/check/ratchets.mjs
   ```
   Do not loop reads on `ratchets.mjs` source — the explain output is the map.

## Gotchas

- Never widen tolerances in tests to dodge a ratchet (AGENTS.md rule 9).
- Never hand-edit `tests/data/ratchets.json` tree rows without orchestrator grant.
- A sync merge can surface another PR's fragment: `sync-pr` may be the cure, not a local raise ([`cancelled-and-sync.md`](../steward/references/cancelled-and-sync.md)).