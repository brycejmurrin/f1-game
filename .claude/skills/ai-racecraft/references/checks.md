# Checks and field instruments

## Which check for which edit

Node checks, subagent-safe unless marked. Wall time (2026-12-14, quiet box): `ai-drive`, `ai-start`, `ai-pass-complete`
and `ai-band` ~10 s together; `ai-pass-defend-vm` ~6 s; `ai-racecraft-vm` + `ai-stuck-vm` ~75 s together, and minutes
on a loaded box. Two or more of the slow VM files near rule 4's 2-minute line → ONE background task (AGENTS.md rule 4).

| Edit | Gate |
|---|---|
| OT fire, ERS, lane nudge, brake target | `node --test tests/unit/ai-drive.test.mjs` |
| otWant / pass latch / side yield | `ai-racecraft-vm.test.mjs` (read its header) |
| pass / defend / tactics | `ai-pass-complete.test.mjs` + `ai-pass-defend-vm.test.mjs` + `ai-trail-yield-vm.test.mjs` |
| stuck / rescue | `ai-stuck-vm.test.mjs` + `ai-pack-stuck-vm.test.mjs` |
| pace band | `ai-band.test.mjs` |
| field effect | `ai-race.mjs tactics` / `stuck` `--runs 5` (VM, below) |
| `defendPull` straight branch | `node tools/check/defend-duel.mjs --track monza --json artifacts/<f>.json` (staged duels, no field chaos) |

`node tools/ci/pick-tests.mjs` names the browser groups for an `ai-drive.js` edit; the PR run
proves them (never locally); a whole group (`remote-group.mjs`) is Bryce's opt-in.

## Field instruments (VM, no browser)

Race subcommands run minutes (`tools/check/ai-tactics.mjs` header): one background task
logging to `artifacts/logs/` (AGENTS.md rule 4), never a foreground wait.

```sh
# One dispatcher:
node tools/check/ai-race.mjs pace    [--track monza] [--diff normal]
node tools/check/ai-race.mjs solo    [--track monza] [--laps 2]   # each car ALONE: field spread, order vs tier x skill
node tools/check/ai-race.mjs field   [--track monza] [--seconds 240] [--runs 5]
node tools/check/ai-race.mjs tactics [--track monza] [--laps 8] [--runs 5] [--mode human --pace 0.97]  # intervals (s), stuck, swap-backs, lap 1
node tools/check/ai-race.mjs line    [--track monza]
node tools/check/ai-race.mjs human   [--track monza] [--runs 3]   # vs a PLAYER, not itself
node tools/check/ai-race.mjs ratings [--json]                     # Pearson / style zero-mean (no race)
node tools/check/ai-race.mjs stuck   [--track monza] [--seconds 240] [--runs 3]    # per-car stuckT episodes + rescue teleports (not dwell)
node tools/check/ai-race.mjs band    [--track monza] [--diff normal] [--seconds 90]  # catch-up rubber-band profile (forces aiPace=catchup)
# Race subcommands take --wear off|light|real (`--help`; off has no pits/deg, so the pit-lane rescue never runs).
# Direct: ai-pace/ai-solo/ai-field/ai-line/ai-human/ai-ratings/ai-band/ai-stuck.mjs;
# field spread vs real GP gaps (not routed by ai-race.mjs; flags --help): node tools/check/ai-spread.mjs --track monza
# tyre strategy over a race, wear real (flags: --help); AI stint and pit CALLS are race-weekend's (SKILL.md §Do not):
node tools/check/ai-strategy-census.mjs --track redbull --laps 10 [--json]
```
