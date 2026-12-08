---
name: retro
description: "Use when running a fleet retro: needless syncs, queue waits, train boarding, tool tallies. Not for: one worker → session-reader."
---

# Retro — one session and one script, not ten subagents

A retro measures a window (`--since <iso>`, Pacific in prose, UTC on the command line) and files rows on its issue.
The numbers come from `tools/ci/retro-stats.mjs`; never re-derive them by hand (#8584 R2). Read-only until the
filing step.

## Measure

```sh
node tools/ci/retro-stats.mjs conflicts --since <iso>             # each sync merge of a landed PR, replayed with merge-tree
node tools/ci/retro-stats.mjs boarding --since <iso> --save scratch/boarding.json   # land label → first train carrying it
node tools/ci/retro-stats.mjs queue --run <id>,<id>               # Actions job queue waits (or saved jobs pages)
node tools/ci/retro-stats.mjs transcripts <page.txt>... --created <iso> --updated <iso> --cost <usd>   # one session's pages
```

- `conflicts`: a **clean** replay is a sync the merge itself did not need (it may still have refreshed a stale run);
  a conflicted one names its files. `--json` for the rows.
- `boarding`: about 1 GET per car; rerun offline with `--from scratch/boarding.json`.
- `queue`: pick the runs from `node tools/ci/ci-watch.mjs` or the PRs in the window; one GET per run.
- `transcripts`: pages come only through `list_events` (the MCP tool), so save them first. Delegate the page reads
  to agent `session-reader` with `ask: audit`; pass each session's `get_session` `created_at` / `updated_at` / cost,
  and report a `MISATTRIBUTED` session (exit 3) as unread, never as data.

## Report

One comment on the retro issue (`node tools/ci/gh-post.mjs --issue <n> --body-file scratch/<file>`): the window,
each `= …` line verbatim, then the proposed rows (cause, evidence line, fix, done-when). A row with no number behind
it is a note, not a member. Coordination and who places the rows: AGENTS.md §Coordination; skill `dispatcher`.
