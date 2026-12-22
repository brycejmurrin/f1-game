# Fleet groomer and retro roles — should they be official?

Kind: decision note · Re-measure-by: 2027-01-16

Asked by Bryce 2026-12-16 09:54Z: "consider if we should add official groomer and retro roles or skills". This note
weighs three shapes for each job and recommends one. It implements nothing. Evidence is GitHub issues and PRs,
`git log`, the tree at a27528d1, and the GitHub-visible output and launch briefs of the two live sessions
(`Issue groomer w-i · 1`, `Retro w-i · 2026-12-16`). Those two were read once, at about 09:55Z, by a read-only
`session-reader` and were never steered.

## The options

| | Shape | What a launch carries |
|---|---|---|
| **A** | Fleet role: a page `.claude/skills/fleet/references/<role>.md`, a row in the fleet SKILL.md table, a `tests/data/fleet-roles.json` row | the window or scope only; the page holds role, inputs, write powers, output, probe, STOP AT |
| **B** | Standalone skill `.claude/skills/<name>/SKILL.md` | the same, but the skill's description is always on in every session on every host |
| **C** | Status quo: a hand-written `TASK` brief, plus `dispatcher` `references/retro.md` for retros | everything, typed by the orchestrator each time |

## How often each runs

**Grooms.** 4 launches in 9 days, 3 of them in the last 28 h:

| When | Session / output | Write powers the brief gave |
|---|---|---|
| 2026-12-08 | the groomer in the 12-08 friction sample (`docs/archive/notes/agent-friction-2026-12-08.md`) | — |
| 2026-12-15 05:05Z | #12181 `Issue groom 2026-12-15`: one issue, 47 rows in seven buckets, a ledger comment. A planner (`plan-groom-12181`) then filed batches #12192–#12196 from it | read-only; one new issue |
| 2026-12-16 08:38Z | `groom-issues-1216b`: ledger on #12181. Added `ready` to 15 issues and filed batch #12687 | add `ready`; file a batch |
| 2026-12-16 ~09:53Z | `Issue groomer w-i · 1` (live, sonnet, 23-line brief) | close or relabel issues, merge duplicates, split a batch into new issues |

**Retros.** 12 in two months, 6 of them in the last 9 days: 10-17 (#2668), 11-11 (#5424), 11-25 (#6458),
11-30/12-01 (#7837, #8019), 12-04 (#8586), 12-08 ×2 (#9403, #9422), 12-14 (#11889), 12-15 (#12316–#12325), 12-16
06:04Z (#12586), and 12-16 ~09:53Z (the live `Retro w-i · 2026-12-16`). Both jobs now run about daily. That is the
same cadence as the planner and hunter, which already have pages.

## What each launch re-types today

The live groomer's brief is 23 lines and the retro's is 24. About 19 of those lines come from `brief.mjs render`
(STOP AT, WRITES, ESCALATE, MESSAGE ME, LEDGER_END and so on), so they are free. The orchestrator writes the other
4–5 by hand: TASK, FORBIDDEN, STATE and SUBAGENTS, about 700 characters per launch. Those hand-written lines are
where the role is defined, and they are the lines that differ from launch to launch. Under option A they shrink to
one TASK line (the window or the issue set) plus any per-launch scope exclusions.

## Failure modes a role page would prevent (seen, not hypothetical)

1. **Write powers drift from launch to launch (groom).** The three grooms with recorded briefs had three different
   write scopes: read-only plus one issue; add `ready` plus file a batch; close, relabel and split. The newest
   brief is the riskiest (it allows closing issues), and it was written from scratch. A page fixes one set of
   powers, and a launch can only narrow it.
2. **The output shape drifts (retro).** `dispatcher` `references/retro.md` says to post one comment on the retro
   issue. Real retros shipped a docs/notes PR (#9403, #9422, #12586, #2668), ten `retro:` row issues filed in one go
   (#12316–#12325), or a tracking issue plus batches (#11889 → #11894–
   #11897). The fallback `SURVEY_LINE` (`tools/ci/brief.mjs:177`) points a read-only TASK at `labels.md` §Hunt and
   survey output "unless this brief names another output". That section describes a hunt staging issue, and both
   live briefs named some other output, so the default is wrong for both roles every time.
3. **The write probe has nothing to probe (retro).** `WRITE_PROBE_LINE` (`brief.mjs:379`) says "probe ONE
   sanctioned write first (your claim, label or draft PR)". A retro has no claim, label or PR until its filing step
   (the session-reader flagged this tension in the live retro's brief). A role page can name the probe: open the
   retro issue stub first. For a groomer the probe is its first label or comment.
4. **No skill is loaded.** Neither live session called the Skill tool. Both read `steward/references/labels.md`
   (and the retro also read `dispatcher/references/retro.md`) as plain files. `surveyLine()` (`brief.mjs:199-202`)
   gives the fleet load line only to `hunter` and `planner`. Every other read-only TASK gets `SURVEY_LINE` and no
   load line, so the fleet core (§Report lines, §OWNED and FORBIDDEN, §Compaction and STOP AT) never reaches a
   groomer or a retro.
5. **The retro procedure lives in the orchestrator's skill.** `dispatcher` is the orchestrator's skill (fleet
   SKILL.md §1). Yet the session that runs a retro is a launched TASK, and it reads a dispatcher page by path.
   `dispatcher`'s description still routes "or for a retro" there, which is right for asking why and wrong for
   running one.
6. **Tool habits.** The 12-16 friction retro priced the 12-15 groom at $1.39 and noted that it used "sed/cat, no
   Read" (`docs/notes/RETRO-AGENT-FRICTION-2026-12-16.md` §Sessions read). The hunter page's Close-out line
   (`gh-post.mjs`, one call per Write; `is:issue` on every search) is the cure the groomer does not inherit today.
   The live groomer also hit `column: command not found` once.
7. **The model tier is unpinned.** `dispatcher` SKILL.md:65 puts issue grooming on sonnet. Only a fleet-roles.json
   row (`"model": "sonnet"`, like `sync`) makes `brief.mjs` carry that pin.

## Overlap with planner and hunter

- **Hunter** finds new faults in code. **Groomer** re-checks the faults the issues already claim (cites on the tip,
  already fixed, duplicates, coverage by PRs) and acts on issue state. Its measuring tool is
  `tools/ci/ready-sweep.mjs`, which classifies cites as `ok`/`drifted`/`stale`/`none`, flags stale claims and
  never writes. The groomer is the write half that sweep lacks.
- **Planner** turns staging rows into `batch` issues under the intake pause. The 12-15 chain (groom #12181 → planner
  → #12192–#12196) shows the boundary: the groomer files no batches except a split of one oversize batch it then
  links, and it hands rows that need batching to a planner. If the page says that, the `INTAKE_ROLES_RE` pause
  (`brief.mjs:345`) does not need a `groom` entry.
- **Retro** overlaps no fleet role. Its consumer is the orchestrator (`orchestrator-brief.md` §Decisions), and its
  rows go through a planner when they become batches, the same as hunt rows.

## Cost

| | Description budget (1,330/1,500 words, 9,175/11,000 chars) | Maintenance | Code |
|---|---|---|---|
| A | about +3 words on the fleet description ("groomer, retro") | 2 short pages; retro.md moves, it is not new | `surveyLine()` learns two role names; fleet-roles.json gets 2 rows × 3 accounts |
| B | about +60 words and +400 chars always on, in every session on every host, for jobs one launched session runs about once a day. `dispatcher`'s "or for a retro" must be cut or the two collide | 2 skills + README rows + `.agents/skills` symlinks + budget tests | the same brief load-line change as A |
| C | 0 | 0 files; the ~700 hand-written characters every launch, and failure modes 1–7 | 0 |

None of the A or B paths is PROTECTED (`isProtectedConfigPath` is false for the fleet and skill pages,
`fleet-roles.json`, `brief.mjs` and `brief.test.mjs`), so either ships without Bryce's `config-ok`. AGENTS.md (45
bytes of headroom) is untouched under A and B.

## Concrete file lists

**A — fleet roles (recommended)**

- `.claude/skills/fleet/references/groomer.md` (new, ~25 lines on the hunter.md template): role; inputs
  (`ready-sweep.mjs --json`, `finding-verifier` ≤ 15 cites per call); fixed write powers (add or remove `ready`,
  `blocked` and `batched`; close an issue only when a MERGED PR covers it, with the sha as evidence; never close
  one with an open PR; never touch `hold`, `config-ok`, `ratchet-raise` or a Bryce-set label; file a new issue only
  to split one batch); the probe (the first label or comment); output (one ledger comment on the rolling groom
  issue, one row per issue changed); close-out as in hunter.md; STOP AT.
- `.claude/skills/fleet/references/retro.md` (moved from `dispatcher/references/retro.md`, plus role, probe and
  output): the probe is the retro issue stub; the output is one `retro:` tracking issue plus one report comment;
  rows are proposals that a planner batches, never issues filed by the retro; a docs/notes PR only when the brief
  names one.
- `.claude/skills/dispatcher/references/retro.md`: deleted; `dispatcher/SKILL.md:35-36` repoints to the fleet page.
  The dispatcher description keeps "or for a retro" (the question), and the fleet description gains "groomer,
  retro" (the run).
- `.claude/skills/fleet/SKILL.md`: 2 table rows (`apex:task-groom-…`, `apex:task-retro-…`) and the description.
- `tests/data/fleet-roles.json`: a `groomer` row (`env: worker`, `model: sonnet`) and a `retro` row (`env: worker`,
  inherited model) under each of the 3 accounts.
- `tools/ci/brief.mjs`: `surveyLine()` gives `fleetLoadLine` to `groomer` and `retro` too.
- `tests/unit/brief.test.mjs`: the two load lines; `agent-config.test.mjs` already checks that SKILL.md links each
  page.

**B — standalone skills**

- `.claude/skills/groom/SKILL.md`, `.claude/skills/retro/SKILL.md` (new), and the two `.agents/skills/` symlinks.
- `.claude/skills/README.md` (2 rows); the `dispatcher` description (drop "or for a retro") and
  `dispatcher/references/retro.md` (delete, repoint SKILL.md:35-36).
- `tools/ci/brief.mjs` plus `tests/unit/brief.test.mjs` (a load line naming the skill);
  `tests/data/fleet-roles.json` rows for the model pin.

**C — status quo**

- No files. Optionally a hand-kept brief template in `dispatcher/references/orchestrator-brief.md`, which is just a
  role page in the wrong skill.

## Tooling observation (seen while filing this note)

`knowledge-gc.mjs` `dateOf()` dates a note that is staged but not yet committed, and has no date in its filename,
as 1970-01-01 on a shallow clone. That happens because the file is tracked but has no git date. As a result, the
"no stale note" test in `knowledge-retention.test.mjs` refuses the first commit of any undated new note. Either a
launch brief's OWNED note path carries a `YYYY-MM-DD`, or `dateOf()` should treat an index-only path the way it
treats an untracked one (today's date).

## Recommendation

Recommendation: **A for both.** Make groomer and retro fleet roles: two pages in skill `fleet` (the retro page is
moved from `dispatcher`), two `fleet-roles.json` rows, and the `surveyLine()` load line. Do not make them standalone
skills: about daily, orchestrator-launched jobs do not earn always-on description budget. Keeping the status quo
leaves failure modes 1–4 in every launch. If only one can be done, do the groomer: it has no page today, and its
write powers (closing issues) carry the most risk.

Decision: Bryce picked A on 2026-12-16 at about 10:01Z (relayed on #12728 in comment 7766647486). It is implemented on #12728. The groomer
and retro pages are in skill `fleet`, the `groomer` and `retro` rows are in `fleet-roles.json`, the two keys are in
`FLEET_PAGES`, and `surveyLine()` carries the load line.
