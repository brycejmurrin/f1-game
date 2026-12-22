# Agent transcript review — the fleet day of 2026-12-03

Kind: measurement · Re-measure-by: 2027-01-15

Bryce asked (2026-12-03T23:19Z): "Use one session that uses opus subagents to pull and deeply analyze Claude
transcripts for the last 48 hours look at tool calls commands run prompts used where they got stuck or how we can
improve". He then widened it three times in this session: "Do more passes to look at ways to save common bash commands
as scripts, add more tools, skills fix prompts or encourage task lists", "Brainstorm and consider other lenses or gaps
we should review additionally", and "Launch all". This note is the answer. Nothing outside this note was changed; no
issue was filed (D-059: the orchestrator batches the ranked list). Tip at start: `d6ccdb20`.

## Re-measure (2026-12-18)

The 12-03 numbers below are NOT re-measured and stay as dated: they came from about 370 raw `list_events` pages (97 MB)
and 22 read-only Opus slices, which are not on disk in this container (`scratch/transcript-review/` was never
committed), and a re-read of that corpus is a new multi-agent review, not a note refresh. Do not read any number below
as current. What this container can re-measure from GitHub is the fleet's own queue and merge numbers (right column):

| Finding | 12-03 value | 12-18 value | Status |
|---|---|---|---|
| 2 admission control: merges vs queue | ~5.4 merges/h, queue 18–28 | trains merged 464 cars in 65.5 h = 7.1 cars/h; 48 open `land` PRs; `land-stall.mjs` 23 stalls; see `MERGE-TRAIN-THROUGHPUT-2026-12-03.md` §Re-measure | re-measured; queue still deeper than the drain |
| 1, 3–10 and the cost, wake, brief, tool-mix and denial tables | as below | not re-measured | needs a transcript re-read |
| Retro tallies | n/a | the R10 retros (#13426, plan: issuecomment-7826364336) report 0 denials in all five lanes, shepherd 0 ships for $16.84, sentinel $32 on cache reads, orchestrator seat ~$17/h compacting every 8–20 min, 35 of 73 `@skill` tags wrong | cited from #13426, not measured here |

Re-measure-by moved to 2027-01-15 so the next measure is a full transcript pass.

## The answer in ten lines

1. **The fleet ships, and what it ships holds.** 125 sessions, about $966, 76 content PRs merged ($12.7 each), 1
   confirmed post-merge defect in 77, 0 reverts. Worker discipline is good: lane label 23/23, UNOWNED 30/30, claim
   before commit 14/15.
2. **Agents do GitHub plumbing by hand because the blessed tools are not on the path they walk.** 170 raw PR-body
   edits, 29 guard refusals for them, 17 malformed Plan lines from one `gh-body` bug, 43 sessions running
   `gh-body --help`. Third review in a row to find this.
3. **A third of the turns are wakes that do nothing.** About 240 no-op turns ($30); the orchestrator spent $105 of
   $164 reacting to 372 inbound messages; a session's own ready flip woke it about 37 times.
4. **Launches outran the landing pipeline from 17:45Z.** The pipeline merged about 5 PRs/h; the queue sat at 18–28;
   the last four PR waves merged 4 of 25 by midnight. The coded hold needs two conditions and tripped 3 times where
   the written rule says 9.
5. **Briefs carry wrong provenance.** 57 of 131 carry an ASK time later than the launch, 46 ASK strings cover 131
   launches, 3 launches were classifier-refused for it, 2 workers refused their own brief, 4 launched on finished work.
6. **Only `steward` is ever loaded** (48 of 48 Skill calls). The brief's `PROFILE:` skill was loaded 0 of 29 times.
   Whatever is not in steward, the brief or a refusal message does not reach a worker.
7. **The sentinel watched nothing for 9 h 44 m** and three reds reached nobody. Bryce found seven events by typing a
   bare PR number. The orchestrator has a phone-notification tool and called it 0 times.
8. **Bash is 73 % of worker tool calls**; Read/Edit/Grep 2 %; apex-lsp 0.3 %. The dedicated tools work (0 errors in
   259 calls); agents batch in shell and nothing they load says otherwise.
9. **Shipping a fix is not the bottleneck; use is.** Of 14 issue-backed fixes from the two earlier transcript reviews,
   all merged and 6 hold. A fix held when it changed a gate, a hook or steward text, and failed when it added a CLI.
10. **Three things regressed:** the pre-launch quota gate (gone from the tree; 20 launches after the seven-day limit
    hit warning), the "this is your launch brief" sentence (never written), and archive-mid-turn (89 of 107 archives
    made with no read of that session at any point).

## Method and coverage

- **Inventory.** `list_sessions {mine}` at 23:20Z: every session in the asked window (2026-12-01T23:00Z on) was created
  on 2026-12-03 between 07:11Z and 23:19Z. Nothing was created between 2026-11-28T16:31Z and 12-03T07:11Z, so "48 h" is
  one 16-hour day: 1 orchestrator (`session_01BEw9UGu6Qynre5Q7PMz2tX`), 3 sentinels, 8 takeover/adopt/sync, 19
  CONTINUE, 68 issue workers, 10 tooling tasks, 15 review/triage/env sessions.
- **Three passes, 22 Opus subagents, each read-only, plus 2 second readers.** Pass 1 (8 slices over sessions: the
  orchestrator twice, sentinel and takeovers, CONTINUE, three worker waves, reviews). Pass 2 (5 lenses over the saved
  pages: scripts, tools, skills, prompts, planning). Pass 3 (9 lenses: Bryce's attention, the orchestrator's unread
  morning and all launches, outcomes from GitHub, cost, authority, runtime, wave sizing, longitudinal, issue shape).
- **Corpus.** About 370 raw `list_events` pages (97 MB): 31,280 events after uuid dedupe, 7,224 tool calls, 4,857 Bash
  calls, 67 CLI sessions with pages on disk. The orchestrator was read end to end (07:11–23:24Z, 15,023 events). GitHub
  side: 134 PRs opened since 07:00Z (99 merged), 739 timeline events, 3,279 Actions runs, 60 issues.
- **Verification.** 15 tree claims went to `finding-verifier` on Opus: 15 confirmed, 0 refuted, 0 stale (one half-claim
  about the reviewer card's wording refuted, noted in row 12). Twelve transcript counts went to a second reader; see
  §Verification.
- **Limits.** Result rows are on disk for 53 of 124 sessions, so cost totals mix measured rows with pass-1 tables.
  Thinking text is not in transcripts. Subagent threads are visible only as hand-backs. Cursor and Codex sessions are
  visible only through GitHub. The harness's task-list reminders are not exported by `list_events`. One slice misfiled
  another's saved page and restored a copy; no data was lost. Twice more than the brief's 8 subagents ran at once, on
  Bryce's "Launch all".
- **Evidence ids** are the last characters of a session id plus an event uuid prefix or a UTC time, or a PR or run
  number. The 22 slice reports with full tables live in `scratch/transcript-review/` of the review session
  (`session_01BEw9UK5X3Ae4LVrenM9bZk`) and are not committed; every number used below is restated here.
- **Not re-reported:** the ranked rows of `TRANSCRIPT-MINING-2026-10-16.md`, `TRANSCRIPT-REVIEW-2026-11-19.md`,
  `ROLES-SKILLS-REVIEW-2026-12-03.md` and `CI-PROCESS-REVIEW-2026-12-03.md`, except where a row recurred (marked R).

## Ranked improvements

Ranked by agent-hours a week saved (est. = counted events on this day × 7 × a stated per-event cost), or by stalls
and reds avoided where hours do not capture it. PROTECTED means a path in `PROTECTED_CONFIG_PATH`
(`tools/ci/merge-gate.mjs:140`): it needs Bryce's own `config-ok`. "Use metric" is the done-when to check on
2026-12-17, per finding 9 above.

| # | Improvement | Measured on 12-03 | Est. saved | Owner path | PROTECTED | One-line fix | Use metric |
|---|---|---|---|---|---|---|---|
| 1 | **PR-body plumbing that agents actually reach** (R, third time) | 170 raw body edits in 44 sessions; 29 guard refusals in 21 sessions; 17 `- [ ] [x]` lines on ~9 PRs, ≥ 2 gate plan=FAIL; `--set given twice` ×5; 43 sessions ran `gh-body --help`; 136 hand-typed lease lines | ~10 agent-h/wk; 2 gate refusals/day | `tools/ci/gh-body.mjs:149`, `tools/ci/lib/write-guard.mjs:71`, `.github/pull_request_template.md:12`, steward §Push | no | Accept a bare `[x]`/`[~]` on `--append`; allow repeated `--set`/`--tick`; add `--replace`, `--lease 4h`, `--head`; the template comment shows `gh-body` in place of `gh api -X PATCH … -F body=@`; 3 literal lines in steward | raw PATCH body edits → 0; `--help` runs < 5 |
| 2 | **Admission control for waves** | Queue 18–28 from 18Z; merges 5.4/h vs 61 PRs opened 16–24Z; waves 19:36, 20:07, 22:34, 23:02 merged 4 of 25 at ~$27/merge; 8 sync-only CONTINUE sessions ($17.82) | ~$190/day of late launches; ~14 re-sync sessions/wk | `tools/ci/status-board.mjs:154` (launchVerdict), orchestrator-brief §Launch precedence | no | Replace `landing > 6 && drafts >= 8` with `admit = clamp(round(2h × R) − landQ − activeDrafts, 0, 5)`; parked drafts leave the count; quote `admit` back when Bryce asks for N; at 0 launch red-fix CONTINUEs and read-only TASKs | launches while admit = 0 → 0 without a quoted override |
| 3 | **Briefs: provenance, freshness, kind** (R) | askAt later than launch 57/131; 46 ASK strings for 131 launches; 3 classifier-refused launches (17:45, 18:34, 19:36); 2 briefs refused by their worker (`…H3PVkgH` 225bb436, `…UHLxB8v` e1fe2d8a); 4 stale launches ($2.55) + relaunch; TIP stale 15/128; 19 sent unlinted with a literal orchestrator id; 26 of 27 TASK briefs say load steward; 113 of 117 ask for a "merged" report a worker never sees | ~5 agent-h/wk + 3 refusal round trips/day | `tools/ci/brief.mjs` (render, lint, `dup` :228), orchestrator-brief | no | First line "This message is your launch brief"; `render` stamps askAt from `date -u` and fills STATE and claim state from GitHub with a time; `dup` counts merged PRs that reference the issue; lint refuses future askAt, template ASK, literal id, `allow-protected`; header by kind (TASK and sentinel do not load steward) | lint failures at launch → 0; stale launches → 0 |
| 4 | **Stop paying for wakes that do nothing** | ~240 no-op turns, ~$30; own ready-flip echo ~37 (W1 12, W2 15, REV 8, CONT ~10); sentinel `subscription.created` 33 wakes ($3.39); one wake per failed check job (`…UF9zJa`: 20 turns, $1.56 → $4.24); orchestrator 68 ack-only turns ($13.1) | ~$30/day; ~240 turns/day | steward §Land 3–4, `tools/ci/ship-pr.mjs`, sentinel brief | no | `ship-pr --apply` unsubscribes before the flip; sentinel ignores `subscription.created` and reports once per (PR, head, run); workers ignore check_run events until the run completes | no-op wake share of CONTINUE turns 38 % → < 15 % |
| 5 | **Floor in the background, with the wait line** (R) | 137 foreground floors, 31 of 47 timed ran > 2 min (222 min); `--bg` used 11×; 49 hand `until … sleep` loops vs `wait-for.mjs` 8×; 3 `kill -0` polls refused; ~77 Stop-hook nags in 41 sessions; floor widened to the full ~1,100 files in 23 of 45 runs with no reason printed | ~8 agent-h/wk | `AGENTS.md` loop step 3, steward §Push, `tools/ci/tooling-fast.mjs` | no | Show `--bg` and the `wait-for` line it prints in the loop and in steward; `--quiet` prints why the run widened and the file count | `--bg` runs > foreground runs; hand loops < 10 |
| 6 | **A sentinel that cannot go blind** | Watch list empty 09:58–19:38Z (`…UKZP` c4f9161c → a2bd175a) while 66 UNOWNED arrived; reds on #8431, #8432, #8436 reached nobody; 17 `land` PRs pointed at closed trains for up to 40 min (b355ace1); rotation left a 9.5 min gap; successor ran on Opus ($6.50 in 2 h vs $9.35 in 14 h on Sonnet); 13 PR subscriptions refused with no reason | 3 missed reds/day; ~10 PR-h of stale gates | orchestrator-brief §PR sentinel (→ a small `sentinel` skill), `tools/ci/child-health.mjs` | no | Sentinel subscribes from `pr-board --json` on its own and re-runs the stale-gate sweep when a train closes; worker hands off to the sentinel directly; successor starts before the old one unsubscribes; `model: sonnet`; `child-health` flags "UNOWNED with no watcher within 10 min" | watcher gap ≤ 10 min; missed reds → 0 |
| 7 | **Remove the conflict hot spots** | Sync rate 18 % overall; 46–75 % for PRs touching `sw.js` (13 PRs, 4 train drops), `tools/manifest.cjs`, `js/roster.js`, `tests/data/frozen-globals.json`, `js/core/lazy-bundles.js`; `sync-pr` stopped on "real conflicts" in 12 of 13 launches; #8466 needed 3 sessions, #8428 two | ~8 re-sync sessions/day | `tools/gen/gen-shell.mjs` + `sw.js` (~:1542), `tools/ci/deploy.mjs:530` | no (`tools/check/merge-hygiene.mjs` part: yes) | Generate the `sw.js` lazy-stamp alternation from the manifest; cure each generated path on its own even beside a real conflict; one entry per line for the carve lists | sync rate on those files → the 18 % base |
| 8 | **Push to Bryce, do not wait to be pulled** | 28 of 67 typed messages were status pulls ($22.20); 11 of 11 broad pulls asked for data the system had; 7 bare-number pulls exposed missed events; PushNotification called 0×; 6 question cards closed unanswered; ~24.5 PR-h blocked 10:35–16:16Z; one batched tap list got 5 taps in 3 min | ~35 of 67 messages/day | orchestrator-brief, `tools/ci/status-board.mjs`, `tools/ci/pr-board.mjs` | no | A push digest at each cycle only when a count changed; a "taps due" band listed at a final head; no AskUserQuestion when his last message is > 15 min old | status pulls < 10/day |
| 9 | **Archive, claims and member state** (R) | 107 archives: 5 read that session just before, 18 at any earlier point, 41 followed a `list_sessions` within 10 min; ≥ 10 sessions cut mid-turn, one with unpushed work (7d7d00d6); 21 claims > 2 h with no PR; 41 release comments; no umbrella has a checklist (41 prose rescope comments); 20 umbrellas have 4–12 members against D-059's 3 | ~3 agent-h/wk; 4 stale launches/day | dispatcher §Archive, `tools/ci/open-pr.mjs`, `tools/ci/ready-sweep.mjs` | no | Archive only when `get_session` is not `working` and nothing is unpushed; one claim grammar scoped to a member, released at merge; `ready-sweep --claims` lists stale ones; one state line per member in the umbrella body | cut final turns → 0; stale claims < 3 |
| 10 | **Quota gate and model per role** (R, regressed) | Seven-day utilization 0.01 at 07:29Z → 0.33 at 23:24Z; `allowed_warning` from 19:42Z (f12f11f8), overage rejected, reset 2026-12-10T05:00Z, so at this burn the limit hits around 12-05/06; 20 workers launched after the warning; no launch gate in the tree (only `child-health.mjs:64` classifies after death); 117 of 131 launches inherited Opus though `.claude/agents/README.md:113` says Sonnet; Opus 95 % of spend | a fleet-wide stop avoided; ~$15–40/day | `tools/ci/brief.mjs`, dispatcher §Launch | no | `render` reads the rate-limit state and refuses at warning unless the ASK quotes Bryce's override; LAUNCH block prints the model by brief kind | launches past warning without an override → 0 |

### Next in line

| # | Improvement | Measured | Owner path | PROTECTED | One-line fix |
|---|---|---|---|---|---|
| 11 | Steward lines that cause refusals or stalls | Adopt comment written `adopts PR #n at <sha> —` in 15 sessions, refused by `ADOPT_RE` (`tools/ci/lib/gh-rows.mjs:17`) on 4 PRs; 2 sessions released at STOP AT with green CI ($25.8, 0 lands); a `workflow_dispatch` wait lost 5 h 42 m on #8377 with rule 13 quoted as the reason; config-ok vs `land` order done 2 ways | steward §Lane 3, §Lane 5, §Push; `AGENTS.md` rule 13 | no | Give the literal adopt line (or let the regex accept `at <sha>`); "green draft CI at the cap: review and ship first"; "a dispatch run never wakes you: one `send_later` ≤ 50 min"; one config-ok order |
| 12 | Reviewer hand-backs bounce on a regex | 22 of 31 first hand-backs refused (pr-reviewer 19 of 23); `subagent-contract.py:80` rejects two locations or `:~168` in one cell; the card's skeleton does not say "one location" | `.claude/hooks/subagent-contract.py`, `.claude/agents/pr-reviewer.md` | hook yes, card no | Card says one `path:N` per row with extra sites in the claim; or widen the regex |
| 13 | Protected-edit hatch in briefs | 26 `touch .claude/allow-protected` attempts, 8 classifier-refused; 5 of 5 refused in workers, also after a relay; #8376 parked 440 min until Bryce typed in the worker | `tools/ci/brief.mjs` HUMAN STEPS | no | Never prescribe the hatch; name the worker session Bryce must type in, or post a patch with `needs-decision` |
| 14 | Dedicated tools over shell | 1,173 Bash reads, 1,285 searches (264 in `js/`), 468 edits by heredoc or `sed -i`; Edit ≈ 0; lsp 0.3 % | steward §Push (3 lines) | no | Name Read, Edit and `lsp_references`; steward names `lsp_diagnostics` and 14 of 15 sessions ran it |
| 15 | Trim what every session carries | ~330 never-called tool names per session; browserstack failed in 51 of 52; TinyFish connected twice; steward 19 kB ≈ $17/day; AGENTS.md + memory ≈ $13/day | `.mcp.json`, `.claude/settings.json`, Bryce's connector settings, steward | settings yes | Drop browserstack and the duplicate connector; no browser servers in worker sessions; move ~2.6 kB of orchestrator-only steward text to dispatcher |
| 16 | Red-train follow-through | #8484 (11 cars) red at 22:37, no bisect 72 min later; 20 cars dropped at build for no ready-tier CI run; #8390's 600 s test timeout reddened 2 trains (10.4 car-h) | `tools/ci/merge-train.mjs`, `tools/ci/ready-gate.mjs` | yes | Bisect in the same run; refuse `land` without ready-tier CI; a timeout red re-runs before it bisects (extends CI review rows 4 and 6) |
| 17 | What "final" means | 6 of 22 classifier denials retried: 4 after Bryce's own words, 2 not (#8441 flip 19:23 → 21:22; hatch after a relay); `sync-pr --force-clean-behind` denied to a worker, run by the orchestrator 4× | `AGENTS.md` §Coordination, steward `references/denials.md`, `tools/ci/sync-pr.mjs` | no | "Final, except a new request in Bryce's own words in this chat: retry once and log his words"; the flag takes `--why <decision comment id>` |
| 18 | Label removals read as Bryce's veto | 0 of 37 `unlabeled` and 0 of 98 `ready_for_review` events record an app; ≥ 10 match an agent's call within 3 s (#8436 20:10:37) | `tools/ci/lib/provenance.mjs` | yes | Count an `unlabeled` event as his only with corroboration (extends PR #8392) |
| 19 | Orchestrator start prompt and routines | Start prompt was one sentence (7a9b2966); ~20 later corrections were missing defaults; hourly FULL and LIGHT cost ~$35, LIGHT as much as FULL; routine prompts rewritten 6×; 13 compactions; `ready-sweep` said "1 ready" 17× (issues carry `batch`) | dispatcher skill, orchestrator-brief, `tools/ci/ready-sweep.mjs` | no | A standing start prompt with the defaults; routines read ids at fire time; `ready-sweep` lists `batch` members |
| 20 | Repeated one-liners worth a flag | 167 PR-state one-liners + 145 loops; 131 raw comment posts; 87 raw label writes (7 refused); 59 job-log fetches; 15 throwaway conflict resolvers; 88 of 100 commits hand-type trailers | `pr-board.mjs --snap`, `gh-post.mjs --claims/--adopts/--edit`, new `gh-label.mjs`, `ci-watch --log`, new `conflict-hunks.mjs` | no | Ship as flags on tools steward already names, not as new CLIs (finding 9) |

### Needs Bryce

- **A standing launch grant** (row 8): 16 of 46 question cards asked "launch a CONTINUE or fix worker?" and every
  answer was Launch. A `decision:` naming which launches need no card (sync or red fix on a `land` PR whose owner is
  gone) would remove them and the 3 classifier round trips. Only his own words grant it.
- **Away mode** (row 8): whether "(Recommended) applies at T+2 h unless vetoed" is acceptable. He picked the
  recommended option 35 of 39 times.
- **PROTECTED rows** 12 (hook), 15 (settings), 16, 18: each needs his `config-ok`. Rows 15 and 17 include proposals
  from the authority lens to add allow rules (a ready-flip form, `ship-pr --apply`). Those widen what agents may do
  without a prompt and are listed for his judgement, not recommended here.
- **A keep-alive for parked sessions:** 13 resumes after a 60-minute park cost $23, $17.64 of it cache re-write. A
  55-minute no-op would cost ~$5.8 but contradicts rule 13's "no timed check-ins".

### Proposed batches (D-059: at most 3 rows each, grouped by owner file)

| Batch | Rows | Files |
|---|---|---|
| A | 1 | `gh-body.mjs`, `write-guard.mjs`, PR template |
| B | 3, 10, 13 | `brief.mjs`, orchestrator-brief |
| C | 4, 5, 11 | steward `SKILL.md`, `AGENTS.md` loop and rule 13, `ship-pr.mjs`, `tooling-fast.mjs` |
| D | 2, 8 | `status-board.mjs`, `pr-board.mjs`, orchestrator-brief |
| E | 6, 9, 19 | sentinel skill, dispatcher, `child-health.mjs`, `ready-sweep.mjs`, `open-pr.mjs` |
| F | 7 | `gen-shell.mjs`, `sw.js`, `deploy.mjs` |
| G (Bryce's tap) | 12, 16, 18 | `subagent-contract.py`, `merge-train.mjs`, `ready-gate.mjs`, `provenance.mjs` |
| H | 14, 15, 17, 20 | steward lines, MCP config, `denials.md`, tool flags |

## The day in numbers

### Cost by role

| Role | Sessions | USD | Note |
|---|---|---|---|
| Issue workers | 68 | 379 | median ~$5; launch → first draft PR median 29 min |
| Orchestrator | 1 | 204 | 327 turns; 13 compactions; 131 launches; 107 archives |
| Review / triage / env | 15 | 186 | the two reviews $106; subagents ~$79 |
| Tooling tasks | 10 | 75 | all 10 PRs merged |
| CONTINUE | 19 | 71 | 151 turns, 57 no-op wakes; ~42 % of cost was sync and re-land |
| Takeover / adopt / sync | 8 | 35 | 15 PRs to `land`, $0.46–5.78 each |
| Sentinel | 3 | 17 | 47 of 86 main-sentinel wakes were no-ops |
| **Total** | 124 | **~966** | Opus 95 %; $12.7 per merged content PR |

Cache reads are 59–72 % of cost in every role. A no-op wake costs about $0.03 + $0.039 per 100k tokens of context.
Cost per request rises from $0.048 at 100–150k to $0.085 at 350–400k, so `start+250k` is about right for workers and
`start+500k` never pays; the cap is only checked between turns (`…UKKebw` ran one 192-request turn to 303k, $11.88).

### PR lifecycle (GitHub, 107 non-train PRs opened since 07:00Z)

| Stage | n | p50 | p90 | max |
|---|---|---|---|---|
| open → ready and `land` (Claude lane) | 84 | 33 min | 95 min | 495 min |
| `land` → merge | 62 | 80 min | 157 min | 448 min |
| open → merge | 63 | 121 min | 302 min | 546 min |

Of 240 PR-hours from open to merge, 127 came after `land`. At 23:40Z, 22 PRs held `land` unmerged, waiting 17–353 min,
so the 80-minute median is a floor. 13 PRs took commits after their first `land`. Trains: 22 merged, 4 red, median 3
cars and 30 min; about 36 car-hours lost to red trains.

### Waves

| Launch | Queue / drafts at launch | Merged by 24:00Z | USD per merge |
|---|---|---|---|
| 09:03–09:22 | 9 / 4 | 17 of 17 | 7.1 |
| 16:33 | 2 / 8 | 6 of 6 | 4.8 |
| 17:01 | 5 / 8 | 4 of 6 | 9.8 |
| 17:45 | 11 / 11 | 6 of 7 | 8.5 |
| 18:30 | 18 / 6 | 7 of 12 | 9.9 |
| 19:36 | 22 / 7 | 2 of 7 | 27 |
| 20:07 | 25 / 4 | 2 of 9 | 28 |
| 22:34, 23:02 | 26 / 1–3 | 0 of 9 | — |

From 10:35 to 16:16Z, while Bryce was away, the runner pool was idle and the queue drained to 1, but 4 sessions
launched: 8–9 drafts parked on his taps filled the in-flight cap, and the orchestrator launches on an ask.

### Denials and refusals (about 90 visible)

| Source | n | Next act |
|---|---|---|
| bash-guard: body file written and posted in one command | 29 | all split into two calls |
| subagent-contract (report shape) | 24 | 23 re-sent |
| auto-mode classifier | 22 | 8 complied, 4 routed, 6 retried (4 after Bryce's words), 4 other |
| bash-guard: GraphQL read | 6 | switched to REST |
| bash-guard: kill-by-name on a `kill -0` poll | 3 | 1 wrote another loop |
| other guards and settings rules | ~10 | mostly complied |

No re-worded command got past a classifier. Four sessions correctly refused a relayed decision until it was on the PR
(`…Gdjw` 02e1eeb3, `…FQGo` 12d2aaef, `…Kmsg` 4066e427, `…UGWiGd`). Rule slips nothing stopped: a pr-reviewer subagent
ran `git checkout --detach` in the shared tree twice (`…GRGq` 9d2bc21f, `…H8ZJ` f1caf5ca); a cosmetic commit pushed to
re-trigger CI (`…Gdjw` 2d9791ac); 9 pushes over a live CI run (~1,100 runner-min).

### Tool mix and skills

Worker main threads: Bash 73 %, dedicated file tools 2.1 %, apex-lsp 0.3 %, apex-tools 0.4 %. The dedicated tools had
0 errors in 259 calls and are as fast or faster. `steward` was the only skill loaded; references linked from steward
were followed (15 sessions read `sync-pr.md`). Tools that exist and went unused: `gh-comments.mjs` 0 uses against 107
raw comment reads; `pr-wait.mjs` 0; `wait-for.mjs` 8. Subagents: pr-reviewer returned ~197 findings on 51 PRs, 40
accepted (20 %), one real blocker (#8435).

### Task lists and planning

Only the orchestrator used the task tools (19 created, 146 updates, 11 never completed); 0 calls in 44 worker,
CONTINUE, TASK and sentinel sessions. Worker skipped steps already run low, and the one loss a list might have caught
(the WATCH promise at 09:58) was a standing duty, not an item. Recommendation: keep the PR Plan as the worker's only
list and do not add a worker task list; the orchestrator keeps one task per promise ("I'll X when Y") and prunes wave
tasks; standing duties go to `child-health` (row 6). The prompts lens proposed a task-list line in worker briefs; the
planning lens found no evidence for it, and this note sides with the planning lens. Plan hygiene gaps that are real:
41 % of ticks land in the 15 minutes before `ship-pr`; 5 of 8 plan-open gate refusals were someone else's step copied
into the Plan as `- [ ]`; 14 of 59 pushes skipped the notification read; 13 review skips left no `review: skipped`
line.

### Recurrence against the earlier reviews (36 findings judged)

| Verdict | n | Examples |
|---|---|---|
| HELD | 10 | config-ok re-clicks 40 → 2 → 2; `land` → merge median 192 → 80 min |
| MOVED (changed shape) | 13 | auto permission mode now causes 2 refused launches; the guard is no longer edited, briefs prescribe the hatch |
| SHIPPED, NOT USED | 7 | `gh-body.mjs`, `wait-for.mjs`, the PROFILE/SKILLS line, the reviewer row skeleton |
| REGRESSED | 3 | quota gate, launch brief read as a notification, archive mid-turn |
| NEVER SHIPPED | 3 | a cap for the orchestrator (`context-cap.py:16`: no brief, no cap) |

From today's two reviews, 10 of 10 ranked CI rows merged the same day, but 26 tail rows (11 of 13 CI "next in line",
15 of 24 roles rows) have no issue or PR.

### Runtime

- **Start is healthy:** a warm spare was claimed on 171 of 171 process starts; spawn to first model request median
  4.5 s.
- **Restarts are idle reclaim, not crashes:** 141 across 35 sessions (orchestrator 22), each after a median 15.9 idle
  minutes. No background task was lost (1,120 of 1,120 notified). What a reclaim does cancel is a pending question:
  7 of 36 AskUserQuestion cards (the #8391 owner question was asked three times in 33 minutes). Until the platform
  holds a session with a pending card, the orchestrator mirrors each ask as a Needs line and re-asks on wake.
- **The Stop-hook nag is the platform's, not the repo's** (`~/.claude/stop-hook-git-check.sh`): 76 git-state nags in
  41 sessions, about one extra reply each. The repo-side answer is row 5 (do not sit in a turn while the floor runs).
- **Background limits:** two jobs killed at the 30-minute default (the needs-sync sweep at 23:13, a forced sync at
  17:52); 11 foreground floors hit the 300 or 600 s tool cap (~85 min of blocked turns); 3 of 4 Monitors were bare
  `tail -f` pipes that can only expire, the pattern `.claude/skills/check-changes/SKILL.md:56` recommends.
- **`subscribe_pr_activity`:** 15 of 159 subscribes refused with no holder named; 157 `subscription.created` wakes, 70
  per-job check_run wakes, 26 ready-flip wakes. The refusals and echoes are platform behaviour; the fallback (poll a
  refused PR once per check-in) is the repo's.
- **GitHub quota:** 19 rate-limit hits in 8 sessions; `LAND_TOKEN` ran out at 09:05Z in an hour carrying 439 `gh`
  calls.

## Verification

Tree claims, `finding-verifier` on Opus, 15 of 15 confirmed: `gh-body.mjs:149` (proved by calling `applyOp`: `[x] text`
→ `- [ ] [x] text`); `write-guard.mjs:71`; `subagent-contract.py:80`; `status-board.mjs:154` against
orchestrator-brief :77; `pull_request_template.md:12`; `brief.mjs:163` against orchestrator-brief :120;
`tools/ci/worker-prompt.md:54` ("only through the GitHub MCP tools, never `gh`", against steward :20 and AGENTS.md
:22); no launch quota gate; `context-cap.py:16`; `deploy.mjs:530`; `brief.mjs:228` (`dup` reads open PRs only);
`gh-rows.mjs:17`; `wait-for`, `gh-comments`, `pr-wait` and `--bg` exist and steward names none; `ready-sweep.mjs:98`
(hold above 100 queued) and :88 (`ready` label); `model: sonnet` in `surface-reviewer.md:4` and `finding-verifier.md:4`.

Transcript counts, a second reader on Opus re-deriving 12 from the raw rows: 7 confirmed (Bash 73.3 % / file tools
2.1 % / lsp 0.29 % over 4,431 main-thread calls; 48 of 48 Skill calls are steward; the 3 classifier-refused launches
passing 18–65 s later with only the ASK line changed; no WATCH 09:58–19:38Z against 66 UNOWNED; 30 body-file refusals
in 22 sessions; 287 orchestrator turns, 220 wakes at $105.29, 69 ack-only at $13.28; 67 messages from Bryce and 0
PushNotification calls; a wake at ~$0.02 + $0.043 per 100k). 4 corrected, and corrected above: ASK later than launch
is 57, not 55; "5 of 107 archives preceded by a read" holds only for the 60 events before each archive (18 had a
read at some earlier point, 41 a `list_sessions` within 10 min); `wait-for.mjs` had 8 real uses, not 7; `gh-body
--help` ran in 43 sessions. 1 refuted and left out of the ranking: the cost lens read reviewer subagents pinned to
Sonnet but billed as Opus as a billing fault ($39/day); the lead passed `model: "opus"` on purpose, on Bryce's
standing preference for Opus reviews. The spend is real ($48.78 in that one review); it is a choice, not a bug.

## What worked: keep it

- Briefs whose EVIDENCE named the run, job and failing assertion: fixes in 18–42 min (`…UKaiDJ` db35f0cb).
- Hooks that name the alternative were obeyed on the first refusal: 29 of 29 body-file splits, 6 of 6 GraphQL → REST.
- The PR body as hand-off: both STOP AT successors finished in 4 and 14 min ($1.36, $1.60).
- Workers held the line on relays and on `config-ok` provenance.
- The same-day loop from review to merged fix for ranked rows (10 of 10), and filing side bugs that then got fixed
  (#8420, #8421).
- Batched tap lists for Bryce: one list, 5 taps in 3 minutes.
