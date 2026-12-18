---
name: check
description: "Use when the user types \"check\" or asks: is my PR green, merged, live or CI still running? Not for: fixing a red PR → steward; tests, local runs → check-changes."
user-invocable: true
---

# /check — one status answer, ≤ 6 lines

Read-only: never start a run, push or re-run anything to answer. One call:

```sh
node tools/ci/check-status.mjs [--pr <n>] [--live-sha <sha>] [--json]
```

It prints this shape; relay it (drop a line that does not apply; no Plan dump, no narration). `--json` adds the
parsed fields for an orchestrator that reads the answer.

```
PR #<n> <draft|ready|merged|none> · <branch>
head <sha7> · <pushed|unpushed|dirty>
CI: <the `= ci …` line>
gate: <success|pending|failure|absent> <age> [STALE] (<its description>)
run: <the newest test-run log's verdict | none>
live: <yes|no|unknown> (<live sha7>)
```

Green = `CI` success AND the `gate` status success on the PR head. "gate" means three things here; only the
third is the ruleset's: `ready-gate.mjs` (the draft→ready receipt), `Structural guards` (the jobs it reads), and
`land.yml`'s `gate` COMMIT STATUS. A `STALE` gate (pending or success older than 45 min, pr-board's threshold) is
parked, not progressing: say so.

**Head mismatch.** When the tool prints `PR head is <x>, local <y>`, the `head` line is the LOCAL sha but CI and
gate are read on the PR head: lead the answer with the mismatch ("local is N ahead / not pushed"), then the PR
head's CI and gate.

**A line says `unknown`** (or the tool fails): read [references/fallbacks.md](references/fallbacks.md), the step
for that line only (session-status, ci-watch, the statuses GET, the log rule, the live merge-base).

**"Why is it still waiting?"** (CI `running`/`queued` or a gate `pending` for long): `node tools/ci/pr-wait.mjs --pr <n>`
names the wait from bounded GETs (read-only, no polling; it never guesses a queue position; exit 2 = incomplete evidence).

**Live** needs the deployed sha: agent `deploy-research` returns it, then pass `--live-sha`. An open, unmerged
PR is `live: no` without it.

A red job: name the failing job and test in the CI line (the check-status line names none: read them with
`node tools/ci/ci-watch.mjs --pr <n> --once --failures-only --tests`, read-only; on a wide red it runs to hundreds of
lines: name only the jobs with a `test:` line, and give the knock-on legs (red or cancelled, no `test:`) as a count) and say the next step is agent
`ci-red-triage`, then `steward`. /check itself only reports; the session that owns the PR still treats the red as
work now (AGENTS.md rule 13). Several PRs → `check-status.mjs --pr <n>` per PR (seconds); the whole board (`node tools/ci/pr-board.mjs`)
is slow, so run it in the background or only when asked for it.

Edits to `tools/ci/check-status.mjs`: `node --test tests/unit/check-status.test.mjs`.
