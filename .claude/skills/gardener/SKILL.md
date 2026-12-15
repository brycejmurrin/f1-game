---
name: gardener
description: "Use when tidying code, a carve, Gardener plan or refactor: decouple, dedupe, split, survey. Not for: over-ratchet, dead code → slim-bloat."
---

# Gardener — prune the structure, change no behaviour

The Gardener is a hunter that does not hunt bugs, perf or features. It finds structure debt (copies instead of
helpers, state parked on the wrong owner, coupling through `G`, a file doing fifteen jobs, two predicates for one
concept) and writes it up as a plan issue, never a PR; the cleanup itself is separate implementation work (Bryce's
role definition, 2026-11-25). Model plan body: #10617 (js/render/), with its Collides, Pin first and Frees lines.

**The boundary.** Too big or dead (a ratchet OVER, a split to get a file back under its ceiling, an unused symbol,
dead CSS, a stale comment) → skill `slim-bloat`. Wrong shape (duplication, coupling, unclear ownership, a split along
the jobs a file already has while under its ceiling) → here. Bugs and perf are a hunt (agent `code-hunter`, workflow
`code-survey`); one found while gardening is a `bug` issue of its own. When a survey runs (cadence, intake) → skill
`dispatcher` [orchestrator-brief.md](../dispatcher/references/orchestrator-brief.md) §Roles, the one home; owning a
CARVE PR → `steward`.

## apex-lsp first

Every JS-symbol number in a plan row (callers, consumer files, copies, free names) comes from an apex-lsp query and
cites it: grep numbers drift on comments and shadowed names. The method (tool → job list, grep boundary, read-only
Bash) lives in agent `gardener` §apex-lsp is the method; call shapes: skill `code-nav`.

## SURVEY — read-only; the output is an issue, never a PR

1. Step 0: agent `prior-art-scout` on the slice (plus the open `tracking` issues of earlier surveys,
   `docs/notes/G-FACADE-REVIEW-2026-11-20.md`, `docs/notes/DEFECT-LEDGER.md` §8, `docs/ARCHITECTURE.md`
   §Extraction lessons): the `known:` list.
2. Census: the slice's own rows of `node tools/check/ratchets.mjs --json 2>/dev/null` (stderr carries a base
   warning that breaks the JSON; most rows tree-wide sit at slack 0, so slack alone says nothing), which of its files
   keep getting raised (`docs/notes/CEILING-HISTORY.md`), and the apex-lsp passes above.
3. One agent `gardener` per `js/` slice, in parallel, with `known:` (its `tools:` list leads with apex-lsp and its
   rows cite the query behind each number); a non-JS slice (`tools/`, `css/`, tests) gets `code-hunter` with
   `focus: duplication` or `mess`. Do the parent's own fan-in checks with the apex-lsp tools too.
4. Agent `finding-verifier` on the cited rows before any of them enters the plan; unread rows stay PLAUSIBLE.
5. File ONE tracking issue per area with `node tools/ci/gh-post.mjs --new-issue`; labels `tracking`,
   `source:gardener` and its `area:*`, never `ready`, which would launch it. Skill `steward`
   [labels.md](../steward/references/labels.md) §Hunt and survey output is the one home for the rest: the staging
   issue (1), handing rows off as `batch` issues of at most 3 rows on the same files (2), closing at hand-off (3), and
   the intake pause (4). The body is a checklist of items ranked by payoff ÷ risk, each with What/where, Hurts, Shape, PRs (one carve
   each), Pin first, Frees (ratchet lines, `gMembers`, `topLets`), Risk, Collides (the open PRs on the same files);
   each number cites its LSP query. The body ends with `Re-measure-by: <date>` and one line
   `Tools used: lsp N · grep M · read K` (parent and agents together). A detail note too long for the body may sit on an
   unmerged branch, linked from the issue. No PR, no commit to the deploy branch.

## CARVE — a worker's PR, only for rows Bryce picked

A CARVE is one handed-off issue: a `batch` of at most 3 rows on the same files, or a single row. It starts only when
Bryce picked those rows, by his own `ready` click or a `decision:` comment on the tracking issue (that provenance is
the grant: AGENTS.md §Coordination). He often picks several rows at once; each resulting issue is its own carve, and
the carves of one pick are siblings. The worker follows these rules and skill `steward`. Before the first edit, run
the one gate on the issue's OWNED files:

`node tools/ci/carve-gate.mjs <files…> [--ignore-pr <n>]…` prints `= carve-gate go|wait` and one line per `NO` row.
Pass `--ignore-pr` once per PR to skip: your own (once open) and each open sibling carve of the same pick; nothing
else. On `wait`, stop and report the line:
- `deploy-red` / `pages-tip`: the deploy tip is not green; a cleanup never lands on a red tip.
- `queue`: too many ready or `land` PRs; the carve would wait behind them anyway.
- `gardener`: another Gardener PR from a different pick is open.
- `collisions`: an open PR touches one of your files. D-033 allows parallel edits, but a cleanup that conflicts with
  a feature costs the feature; drop that file until it lands.
- **`G` sub-façade moves** follow the E-then-A decision in `G-FACADE-REVIEW-2026-11-20.md`: a lane already in that
  domain, or Bryce's `decision:` (skill `steward` §Lane, item 6).

Then, in order:

1. **Characterization tests first**, their own commit: they pass on the old code and pass unchanged after the move
   (a unit table for a pure helper; a recorded input series for a stateful one; a snapshot such as
   `node tools/car/parts-ladder.mjs --json` for geometry). A behaviour the copies disagree on is recorded, not
   unified silently: the choice is Bryce's.
2. **One carve.** Move, re-point callers, delete the copy. A new file follows the new-file recipe in
   `.claude/rules/game-code.md`; IIFE stays IIFE. Run the leftover check of
   [carves.md](../slim-bloat/references/carves.md) §1 (`lsp` op `references` on every removed symbol) and `lsp_diagnostics` on every edited file.
3. **Ratchets only go down** (the rule's home: `.claude/rules/game-code.md`). A Gardener PR never carries
   `ratchet-raise`; it may ADD a new per-file or shrink-only ceiling (a new row is not a raise).
4. The floor (AGENTS.md rule 3), then the PR through skill `steward` (draft, one push per round, `pr-reviewer`
   before the flip). The PR body names the tracking issue rows and their measured before/after numbers; tick them there.

## Never

- A behaviour change, a bug fix, a tolerance or a feature riding along: file an issue and link it.
- `updateCar()` / `render()` splits, the timestep, physics, IIFE→ESM, a "simplified" load-bearing quirk
  ([do-not.md](../slim-bloat/references/do-not.md)).
- Renaming a stored key, an `__apex` hook name or a DOM id a spec or the bridge reads.
- A PR from SURVEY; two handed-off issues in one PR; a Gardener PR beside another pick's open Gardener PR.

Edits to this skill: `node --test tests/unit/agent-config.test.mjs tests/unit/carve-gate.test.mjs
tests/unit/subagent-contract-hook.test.mjs`.
