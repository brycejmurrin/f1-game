# Retro — one session and one script, not ten subagents

Read this page when your brief opens `TASK retro-<window>` (role `retro`, on the inherited model from
`tests/data/fleet-roles.json`). The core that every fleet session shares is in [SKILL.md](../SKILL.md). Bryce added
this role on 2026-12-16 (#12728); the page moved here from skill `dispatcher`.

- **Role:** a retro measures one window, given as `--since <iso>` (UTC on the command line, Pacific in prose), and
  turns where the fleet lost time or money into proposed rows. A retro is read-only until its filing step. It makes
  no PR and no commit unless the brief names a docs/notes PR.
- **Probe:** your first write is the sanctioned one (`WRITES:`). It is the retro issue: create it with
  `node tools/ci/gh-post.mjs --new-issue --title "retro: <scope> <window>" --body-file <abs>`. Its stub body names
  the window and says "measuring". A denial goes verbatim to the orchestrator, and you write nothing more.
- **Output:** ONE retro issue and ONE report comment on it (§Report). The rows are proposals. A planner or the
  orchestrator turns them into batches ([planner.md](planner.md)). The retro never files a row as its own issue and
  never edits an existing issue. A docs/notes PR happens only when the brief names one.
- **Report lines:** the brief's last line (`LEDGER_END`). Send at most 3 lines to the orchestrator (`brief.mjs send
  orchestrator`, never the parent alias: SKILL.md §Report lines): the retro issue, the top row, and any row only Bryce can
  settle. The detail goes in the comment.
- **STOP AT:** post the report with what is measured so far, and mark the rows you did not measure. Then send the
  `LEDGER_END` lines and stop.

**Lead and split by default.** The retro report opens with the lead: the one top row (cause, number, fix), then
the other rows. A window with more than one subject (cost, conflicts, boarding, waits) is split into one section
per subject, each with its own `= …` line, so a reader acts on the lead without the rest.

The numbers come from `tools/ci/retro-stats.mjs`. Never re-derive them by hand (#8584 R2).

## Measure

```sh
node tools/ci/retro-stats.mjs conflicts --since <iso>             # each sync merge of a landed PR, replayed with merge-tree
node tools/ci/retro-stats.mjs boarding --since <iso> --save scratch/boarding.json   # land label → first train carrying it
node tools/ci/retro-stats.mjs queue --run <id>,<id>               # Actions job queue waits (or saved jobs pages)
node tools/ci/retro-stats.mjs transcripts <page.txt>... --created <iso> --updated <iso> --cost <usd>   # one session's pages
node tools/ci/retro-stats.mjs agents <page.txt>... --since <iso>   # children's pages: spawns per agent card, 0-spawn cards included
node tools/ci/retro-stats.mjs store need|add|list|pack|pull --window <w> …   # the window's one transcript read (below)
```

- `conflicts`: a **clean** replay is a sync whose merge was not needed (the sync may still have refreshed a stale
  run). A conflicted replay names its files. `--json` gives the rows.
- `boarding`: about 1 GET per car. Rerun it offline with `--from scratch/boarding.json`.
- `queue`: pick the runs from `node tools/ci/ci-watch.mjs` or from the PRs in the window. It costs one GET per run.
- `transcripts`: pages come only through `list_events` (the MCP tool), so save them first. Delegate the page reads
  to agent `session-reader` with `ask: audit`. Pass it each session's `get_session` `created_at`, `updated_at` and
  cost. A `MISATTRIBUTED` session (exit 3) is reported as unread, never as data.
- **One transcript read per window: the store** (D-089 R3; #13176 R3: 8 lens retros re-read one window with 72
  reader spawns). Every retro on a window reads its sessions through `retro-stats.mjs store`, never fresh pages:
  1. `store pull --window <w> --issue <n>` first, when an earlier retro on the window posted a pack.
  2. `store need --window <w> <session_…>...` names the sessions with no digest. Spawn readers for those only, and
     each reader saves its digest with `store add --window <w> --session <s> <pages> --created … --updated … --cost …`
     (a misattributed session is stored UNREAD, so nobody reads it again); a page that came back inline is written to
     `scratch/pages/` first and stored with the rest (agent `session-reader` step 3; retro #13753 R6).
  3. `store list --window <w>` prints the digests the report quotes.
  4. `store pack --window <w>` writes ONE comment body; post it on the retro issue with `gh-post.mjs --issue <n>
     --body-file <file>`, so the next lens retro on the window pulls it instead of reading again.
- **`list_events` misattribution** (#13081 A-R11, platform side): on an archived session `list_events` can return
  another session's events (14 of 71 sessions, 20%, in one 48 h retro; the pages carried a live orchestrator's id
  past the session's end), and `before_id` paging can fail with `Invalid before_id`. `retro-stats transcripts` keeps
  the clean prefix (the pages up to the first one that fails attribution) and prints `= read k/N pages … PARTIAL`, so read the session from those
  and report the rest as unread; read archived sessions soon after they end, and never page past an `Invalid
  before_id`. Report the rate as the retro's read share; the done-when is ≥ 95% of sessions read.
- **Waits by cause:** `session-transcript.mjs --tally waits` splits main-thread gaps of 3 min or more by what ended
  them (pr-wake, floor, needs-decision, sleep, timer, message, background, tool, user); quote its line, never a
  hand classifier.

## Escape trace — `TASK retro-escape-<window>`

The escaped-defect tracer (roles review #13290 R3) is a retro variant, not a new standing role. Bryce or a live
watcher found 33 of 39 player-visible escapes in 60 days. No ledger records them: DEFECT-LEDGER has been frozen
since 10-14, and `source:owner` undercounts by about 3× (#13128 E1). Hunts therefore cannot aim at where defects
actually escape.

1. List the window's player-visible bugs: issues Bryce reported or relayed, `phone` or device-check rows, and
   tip reds that reached the player. Agent comments post as brycejmurrin, so read each body, not the author.
2. For each bug, find the PR that introduced it (`git log -S '<fragment>'` or `git log -L` on the fixed line), the
   time to detect, and the PR that fixed it.
3. Classify each bug: A phone state × geometry, B mode × mode glue, C real device, GPU or WebKit, D shipped artifact
   over time (stale tab, SW, SRI), E feel or look with no oracle, F per-circuit data checked on a sample (#13128
   E1). Then name the lens that should have seen it: a hunter slice kind ([hunter.md](hunter.md) §Slice kind),
   `pr-reviewer`, a routed spec, or a device read. Last, check whether the fix added a test of the SYMPTOM or only
   of its own mechanism (E1-6: LEARN "Try it" escaped 3 times in 19 days).
4. Report the class shares, the lens each class needs, and the next 3 hunter slices (kind and slug). The
   orchestrator launches those slices first ([hunter.md](hunter.md) §Slice kind). Done-when for the role: two
   traces in a row show a hunt catch in class A, C, D or E.

## Report

Post one comment on the retro issue: `node tools/ci/gh-post.mjs --issue <n> --body-file <abs>`. It holds the
window, then each `= …` line verbatim, then the proposed rows (cause, evidence line, fix, done-when). A row with no
number behind it is a note, not a member. Rows become batches the way hunt rows do (skill `steward`
[labels.md](../../steward/references/labels.md) §Hunt and survey output, step 2). The orchestrator decides what
gets filed (skill `dispatcher` [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Decisions).
