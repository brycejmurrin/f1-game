---
name: slim-bloat
description: "Use when files or docs are too big: ratchet blocks a commit, dead code, unused CSS, stale comments, extract carve. Not for: read a ratchet failure line first → ratchet-triage; duplication → gardener. Never ratchets.mjs --auto-raise."
---

# Cut bloat — shrink, split, dedupe, prove dead

Remove code and docs bloat with evidence. Too big or dead → here; wrong shape (duplicated helpers, coupling, a split
of a file still under its ceiling) → **gardener**, which shares these carve rules; a fat skill, description, hook or
AGENTS.md budget → **agent-config**; a long session → **handoff**.

Scan first, let `code-hunter` (`focus: dead-code`) name candidates, and apply **one carve** yourself. Preserve
behaviour and only lower ratchets. A load-bearing quirk that looks like bloat is listed in
[references/do-not.md](references/do-not.md): read it before deleting or "simplifying".

## Entry

```sh
node tools/check/bloat-scan.mjs --json              # size + ratchet slack (evidence, NOT candidates)
node tools/check/ratchets.mjs --json                # per-metric lines/codeLines/gMembers/topLets slack
node tools/check/ratchets.mjs --failing [--explain]  # triage: only OVER/LOOSE rows, each with its cure and ONE command
node tools/check/extract-module.mjs --rank js/game.js --min-lines N [--top N]  # top-level functions, fewest crossings first; N ≥ the lines you are over
node tools/check/extract-module.mjs js/game.js <start> <end>   # free refs of ONE whole function (range from --rank), each tagged let/const/function/global
#   write mode: … [--mutable a,b] [--out <file>] [--g-out <file>]  (carves.md §1)
```

`ratchets.mjs` is the verdict; `bloat-scan` only ranks (it reads the `lines` ceilings, not the other metrics).

**Over the ceiling** (an `OVER` row; the commit is blocked until the carve lands; the absorb cap and the raise ban
live in `.claude/rules/game-code.md`): run `node tools/check/ratchets.mjs --base origin/claude/f1-game-project-26h3ng`
(your own raise vs an inherited one), then carve until value ≤ ceiling. Without `--min-lines` the cheapest rows are
1-line helpers that cannot clear the ceiling; a carve that is too small prints `SKIP RAISE` and the row stays OVER.

Slack 0 on every row = saturated: the scan names no block. First the same `--base` run (a blocked commit may be a
raise, not saturation). Seed the hunter's `known:` with
`docs/notes/DEFECT-LEDGER.md` §8 and `docs/ARCHITECTURE.md` §Extraction lessons (sort by boundary crossings). Candidates come
only from `code-hunter` `focus: dead-code` (a cohesive block with few free names — `extract-module` prints them as
`name×count:kind` and ends `= mutable N (--mutable …)`: those `let`/`var`s are the `G` accessors the carve costs; it
counts only names coming IN, so grep what the range defines against the rest of the file before calling it cohesive).
Done = `ratchets.mjs` ends `all at or under` after the lowered ceiling (carves.md §1 step 4).
No cohesive block (every candidate crosses too many `G` boundaries) = stop: report that the ratchet
is the limit, with the hunter's top three rows and their crossing counts — never force a carve.

The range is parsed, not sliced: pass whole functions (`--rank` prints their ranges).

Spawn `code-hunter` with `focus: dead-code` and a named `slice:` (one file, one skill, or
`HEAD` / last-touched). It returns `FINDING` rows plus `covered:` / `not covered:` lines; a `not covered:`
file is not clean — re-spawn on the remainder. Seed its `known:` with `prior-art-scout`
(rejected / already-fixed items) and run `finding-verifier` on dead-code rows before the carve. The parent edits and
locksteps; if `tools/manifest.cjs` changed, run `npm run gen`
([shell/cache](../check-changes/references/bump.md)).

## Hard don'ts (always)

1. **One carve per commit.** Extraction leftovers are the measured failure
   (`ARCHITECTURE.md` §Reorg — copied constants, leftover `_cautionOn`).
2. **Ratchets only go down here** (`.claude/rules/game-code.md`), in the same commit as the extract (carves.md §1).
3. **Never convert IIFE → ESM**; a carved-out file follows the new-file recipe in
   `.claude/rules/game-code.md`.
4. **Never hand the hunter a browser run** (AGENTS.md rule 10, `bash-guard.sh`).
   Dead `__apex` hooks: the parent confirms with **mcp-probe**.
5. **Never "simplify" physics, the timestep, or `updateCar`/`render()`.**
   See do-not.md.

A rule repeated across AGENTS.md and `docs/` → **agent-config**; a duplicated helper → **gardener**. Dead CSS
selectors/tokens are proved here (carves.md §4); restructuring screens/DOM/tokens → **css-play**. Pre-push →
**check-changes** / `verify-agent`.

## Load on demand

- Measured "do not simplify" table → [references/do-not.md](references/do-not.md)
- Carve recipes (extract / tree / comments / dead proof) → [references/carves.md](references/carves.md)

Editing this skill: `node --test tests/unit/skill-progressive.test.mjs` pins what it names.
