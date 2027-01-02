# The orchestrator's brief — launching and running workers

Read when you launch workers (`create_session`); the orchestrator session is the only launcher. A brief is task
facts: the rules live in AGENTS.md and skill `steward`, so cite them, never restate them (restated rules drifted into
three wordings, one contradicting the skill). Evidence: `docs/archive/notes/ORCHESTRATION-REVIEW-2026-11-11.md`, #8019, #8502,
#8584, #9173. Elsewhere: context numbers and rotation [`rotation.md`](rotation.md); the FULL and LIGHT routines
[`routines.md`](routines.md); the PR sentinel and PR shepherd: skill [`fleet`](../../fleet/SKILL.md) [`references/sentinel.md`](../../fleet/references/sentinel.md), [`references/shepherd.md`](../../fleet/references/shepherd.md); run acts [`ci-run-acts.md`](ci-run-acts.md).

## Contents

- Before launching
- Roles
- Launch precedence
- The brief
- Decisions
- While workers run
- Standing routines
- Status page
- Durable state
- Cross-host requests
- PR sentinel and PR shepherd

## Before launching

- **Post your block before the first launch** (#15018): a seat started from chat, with no successor prompt, posts
  its ```orchestrator block first ([`commands.md`](commands.md) `/seat` step 2, [`rotation.md`](rotation.md) §Orchestrator
  rotation). `orch-launch.mjs prep` exits 3 `seat-refused` while the Board's newest block names another session.
- Count first: `node tools/ci/pr-board.mjs --brief` and `node tools/ci/queue-depth.mjs`; launch only what the runner
  pool can serve.
- One PR per worker, adoptions too (#5847); a fix touching a generated or digest source gets its own PR. Group at
  launch: at most 3 small `ready` issues of one area or the same files become one `batch` issue (`## Members`,
  `## Merge order`), one worker, one PR, about 400 changed lines at most (`decision: B1`, PR #6377).
- **Shared recorded values** (R1): list the recorded-value files a wave's issues share (`tests/data/lod-census.json`,
  `tests/data/props-hi-detail.json`, `tests/unit/scenery-baked-models-pin.test.mjs`). Two or more on one file: make it
  one PR, or put the landing order in every brief.
- **Circuit waves** (R7): a builder gets at most the circuits that fit its cap (count each circuit as one of the spec's
  `rows`, §The brief); a measuring script they share is written once, before the wave.
- Adopt only a lapsed or handed-back lease, never a parked one while its label stands (steward
  [`references/lease.md`](../../steward/references/lease.md)). A `land` PR is re-owned only on a red check, a failed or
  REFUSED `gate`, a conflict or a red train car; `lease lapsed` with an archived owner alone is `WATCH #n` to the PR
  sentinel, never a `CONTINUE PR` (#8360 row 2); a churn PR (3+ adopters) gets one worker that stays until `land`.
- OWNED includes the unit test the issue's Done-when names. A NEW `tests/unit` file also needs `tests/groups.json` (shared contract), `npm run gen`
  and its own header comment (the §5 coverage page is generated; docs/TESTING.md §Test groups): put both files in OWNED.
  `node tools/ci/owned-registration.mjs <path>…` prints the registration files a NEW tool or test path in OWNED
  needs (hand or generated, `--json`), so OWNED names them before launch (#13319).
- Re-verify on the deploy tip first. A hunt, survey or plan issue is a STAGING issue (D-059). Settle every human step
  before launch (device check, `config-ok`, decision) and cite its comment URL.
- `config-ok` on a ROUTINE config path and `ratchet-raise` you add yourself, after reading the PR's config diff or its
  raise and the CEILING-HISTORY reason, one comment per add (D-034, D-042), and only on the PR's final head after its
  last sync: a config push voids it, and so does a sync that touched the PR's config files (steward `references/labels.md`). Never let the PR's own worker add either. A PROTECTED path
  (merge-gate `PROTECTED_CONFIG_PATH`: the gate's import closure, `land.yml`, every host's hooks and settings) needs
  Bryce's own tap (#5455): batch those taps from `node tools/ci/pr-board.mjs --taps` into one message per wave.
- **Ship it yourself (D-#14573).** A draft whose `ship-pr.mjs --pr <n>` passes on the live head, with a recorded review of 0
  blockers, is yours to mark ready and label `land`; no ask to Bryce. Refused by a hook or classifier: stop and put it on Needs.
- **Guard files** (a hook, settings, `.githooks/`, `tools/hooks/`, `.mcp.json`, a host's hooks: protect-files.py
  `GUARD`) are never a worker's edit: an issue whose fix IS a guard edit gets an attended brief (`brief.mjs render`
  makes one when OWNED holds a PROTECTED path), never a worker launch (#13082 C-R6: workers stalled on it). A worker
  whose fix needs one sends `GUARD-PATCH #<pr> <comment id>` (the brief's `GUARD PATHS:` line): in the session Bryce
  attends, review the ```diff comment and relay it to Bryce (AskUserQuestion, its link first): he applies it or allows
  the push himself, then taps `config-ok`. Never apply or push it yourself (D-084).
- **Guard-patch PR first:** a PR whose diff unblocks hook or classifier denials goes ahead of the queue as its own
  car, never folded into a wave's train (retro R9 A1, #13401: two guard fixes waited 11.4 h).
- Launch with `create_session` into the `worker` role's environment (`node tools/ci/brief.mjs role worker` prints the
  id for this account; a "not found" means the other account: rerun with the `--account` it names), permission_mode
  `auto`; a `plan` or `default` child stalls on an unanswered prompt. The call itself, its archive and every
  notification drain go through `tools/ci/orch-launch.mjs` and one subagent ([`routines.md`](routines.md) §Launch,
  archive and notifications): one line per session in your context, never the brief or the session record.
- **One coding helper beside a local floor** (retro #16116 row 3: four helpers and a floor on the 4-core box, 94 of 307
  files in 24 min): batch fixes go to separate worker sessions, never to several helpers on your own machine. While a
  local floor runs there, at most one helper that edits or runs tests runs beside it; read-only helpers do not count.
- One Claude Link window per wave: ONE bridge `drive` run for every pending device check, every physical step up
  front; post each PR's `device check:` comment yourself (skill `phone-bridge`).
- A TAKEOVER brief states evidence (lease line, newest commit and comment time), not a verdict; post the `ADOPT:` line
  `brief.mjs render` prints (pass `head`) before launching.

## Roles

Most launches are an issue or a PR (`ISSUE n`, `CONTINUE PR n`, `DEPLOY-RED`, `TASK <slug>`). Two standing roles are
launched by judgement:

| Role | Launch when | Never when | Brief |
|---|---|---|---|
| **Sync** (fleet role `sync`: worker environment, `model: sonnet`; #8584 B1, orchestrator pick issuecomment-7501252378) | a `land` PR reads a sync verdict (`node tools/ci/needs-sync.mjs <branch>`) and its owner session has ended: first `send_message` the owner `sync #<n>` while it is live; else ONE sync worker per wave, launched on the first need, then fed each next PR as the `SYNC #<n>` message `node tools/ci/brief.mjs sync <n> --head <sha> --verdict <v>` prints (`brief.mjs dup --sync <n>` names the live one), and retired at its `RETIRING` report | a second sync worker while one is live; `tip-red` (wait for the fix) or `no`; a red that is not `stale-red`, or a hand-written conflict: that PR's `HANDBACK #<n>` becomes a `CONTINUE PR` on the inherited model (Opus), the role's only escalation | `SYNC <n>` (`kind: "SYNC"`, `role: "sync"`; `brief.mjs render` adds the `STANDING:` and `ESCALATE:` lines); per PR: skill `steward` [`references/sync-worker.md`](../../steward/references/sync-worker.md) |
| **Gardener** (skill `gardener`) | a SURVEY when no open `tracking` issue for the area is younger than its `Re-measure-by:` line; a CARVE worker only for an item Bryce picked (his `ready` or `decision:`), and only when the skill's §CARVE quiet-queue check passes | that check fails: never on a red tip or a busy queue, one Gardener pick at a time (its sibling carves pass `carve-gate.mjs --ignore-pr`); a SURVEY never opens a PR | `TASK: gardener survey <area>` (output: a tracking issue) or `ISSUE <n>`; STATE lists the open PRs' files |

## Launch precedence

Bryce, 2026-11-30 ~10:45Z: "when should we launch workers vs hunters vs gardeners". Each FULL cycle walks this list
top-down and stops at the first row the counts refuse; the status page prints the verdict (`launchVerdict` in
`tools/ci/status-board.mjs`):

1. **Fixer**: the deploy tip is red on its own sha; one `DEPLOY-RED` before any other launch, nothing else until it
   is green (a building tip: wait; a re-dispatch of the red workflow is not a fix, retro r2 row 12).
2. **PR owner**: a red or conflicting PR whose owner is archived; one `CONTINUE PR <n>` per PR.
3. **Workers**: an unclaimed `batch` whose merge-order deps have landed, at most `admit` a cycle and fewer than 10 in
   flight. For claim recovery, pass one `--sessions <page>` option per saved page to `ready-sweep`. Before posting a release,
   verify that no open PR names the issue and every remaining claim has a matching Claude session with explicit terminal
   evidence. Missing, incomplete or conflicting evidence leaves a claim held. A label-only case needs GitHub claim
   history showing there is no live claim. `admit` (`admitOf` in `status-board.mjs`, which prints it) is
   `clamp(round(2 h × R) − landing − active
   drafts, 0, 5)`, R the merges per hour over the last 6 h (trains left out of both R and landing); parked drafts, quiet drafts (head
   at least an hour old and the owner gone) and `land` PRs waiting on Bryce (a PROTECTED `config-ok`) are not
   counted, and the admit line names them by number; an empty
   pipe admits at least 1. At `admit 0` launch only red-fix (`redFix: true`) or finisher `CONTINUE PR`s and read-only
   TASKs. A finisher (`finisher: true` with `finishLine`, one line naming what is left to do) only finishes an open PR
   whose owner is gone, so it frees a slot. A launch order from Bryce is itself the override: quote it in the spec's
   `admitOverride {words, at}` (his N wins) and launch, never ask again. `brief.mjs render --admit 0` refuses the rest.
4. **Hunters**: on request (D-#13312), or at night from [routines.md](routines.md) §NIGHT within its caps
   (D-#16076), sized and priced by [hunter.md](../../fleet/references/hunter.md) §Wave size. By day:
   Bryce asks, or you cite a signal (a confirmed tip red, a quarantined flaky test, phone telemetry) on the ASK line; never because the queue runs low. On a slice no recent hunt covered.
   The slice names its kind (`dir`, `journey`, `state`, `tests`, `realism`: skill `fleet`
   [hunter.md](../../fleet/references/hunter.md) §Slice kind). The newest escape trace (`TASK retro-escape-<window>`,
   fleet retro.md §Escape trace) names which kinds come first.
5. **Gardener**: one survey a night, under 20 batches and nothing red (§Roles).
6. **Planner**: as row 4 (D-#13312), §NIGHT included; one per named staging issue. Its spec is
   `brief.mjs spec --planner --issue <staging n>` (role `planner`, read-only, intake cap from the open `batch` count).
7. **Surveyor**: on request only (D-#13312), as row 4 (a UI PR merged since the last gallery is a signal to cite).
8. **Architect**: only on request, for a systemic problem seen in more than one bug; read-only, ending in batch rows.
9. **Nothing new** at 30+ open batches (the D-059 intake pause).

**`launch: on-ask`** in the newest ```orchestrator block ([`commands.md`](commands.md) `/seat`) comes before this list:
no worker launch without Bryce's ask this seat (rows 1 and 2 still go). No tool reads the line: check it by eye in
`scratch/orch/` after a restore, and carry it forward until he lifts it.

**No launch approval** (D-089, #13183 C5: five launch AskUserQuestions in 48 h that this list already decided): at
`admit ≥ 1` launch without asking. AskUserQuestion only for an `admit 0` launch he has not ordered (row 3), a model tier above
inherited, or more than 5 sessions in one wave.

Bryce's explicit ask overrides the list for that wave (name his words and time on the ASK line). The intake gate
fails closed (D-#13312): `brief.mjs render` reads the open `batch` count for every hunter, surveyor or planner TASK,
`--admit` or not, and exits 2 when it cannot read it, at 30+ open, or on an `admitOverride` that names no count
(`"… up to N batches"` in Bryce's words, or `count: N`; the planner's intake cap honours N). Rows 5 and 8 wait only
on their own counts and the D-059 pause ("don't rely on the merge queue", 2026-11-25); a worker waits only on a real
code dependency, and overlap is a coordination note (D-033). One exception (#8585 C2): a second worker changing the
SAME function of `merge-train.mjs` or `merge-gate.mjs` as an open `land` PR waits for its merge or branches from its head.

## The brief

For protected paths, `brief.mjs render --attended` produces a handoff for the attended session and omits cloud
launch metadata. Use the normal render path for a read-only investigation with protected paths outside OWNED.

Generate it from the issue, never hand-write it: `node tools/ci/brief.mjs launch --issue <n> [--batch-member mK]
[--ask "<Bryce's words>"] --admit <N> --sessions <list_sessions.json>` derives the spec from the body (title, member
row or Done-when, `Files (OWNED):`, `Skill`, `Collides:`; the live tip), runs render's checks and prints the brief and
a `CREATE_SESSION: {…}` line to pass to `create_session` as is (for a wave, `orch-launch.mjs prep` runs it per
issue and writes that line's args to a file) (`brief.mjs spec --issue <n> --out <file>` writes the
spec alone). A body with no OWNED line is refused, and so is a Done-when naming a repo
path that OWNED leaves out (own it, or write "Read-only: `<path>`" in the issue; #15301). A TASK, CONTINUE PR or DEPLOY-RED has no issue body: write that
spec by hand and run `node tools/ci/brief.mjs launch --spec <spec.json> --admit <N> --sessions <list_sessions.json>`
(`orch-launch.mjs prep --spec <spec.json>` for a wave; `--admit` is required: a `render` without it skips the admit-0
gate for an ISSUE or CONTINUE PR). It prints the same `CREATE_SESSION:` line through `render`, the one home of the template, its spec fields (the tool's header) and its refusals (a missing STOP AT or tip
state, a future `askAt`, `allow-protected`, "merged" in a worker's report, a literal `session_…`, a duplicate launch,
`AGENTS.md` owned without `agentsHeadroom`, a carve adding a js/ file under a bare "No ratchet raise"). It reads the
tip live (pages.yml) and warns when the spec's `tip` differs; a carve's OWNED gains its ratchet fragment and the tests
naming a moved file; a worker brief adds `SHIP:`. Carry an earlier worker's finding on the same gap into EVIDENCE.
A decision row takes `D-#<issue>`, keyed by the PR's issue (the docs/DECISIONS.md header), so a brief assigns no number.
The `render` (or `launch`) output is final: send it as printed, never edit it after render (no `sed`; #10552). Set
the lines by flag instead: `--grant "<words>" --grant-at <time|now>` writes `ASK (Bryce's grant, <time>)` for a launch
under his standing grant (`--ask` stays his words for this task; one or the other), `--stop "<text>"` the STOP AND
TELL ME line, `--stop-at start+<N>k` and `--report "<a> | <b>"` the MESSAGE ME moments. The MESSAGE line already names
the send route, so it carries no session id; render lints its own text and refuses one that fails.
Pass `stopAt` from [`rotation.md`](rotation.md) §Threshold. Size the unit to it (#13441): render counts the spec's
rows (`rows: [...]`, else the `(X1)` tags in `task`) and refuses one whose first turn plus rows × `context.rowK`
(`tests/data/fleet-roles.json`, measured per finished row) passes the role's STOP AT, printing the split into specs
that fit; launch each part, or pass `--oversize "<why>"`. A unit that needs another issue or PR first names it in
`dependsOn: [<n>]` (from an issue body: a `dependsOn: #<n>` line): render prints `WAIT #<n>` and exits 2 while it is
open, and `ready-sweep` lists the unit `WAITING`. A `CONTINUE PR` prints `WAIT PR #<n>` until the old owner's lease ends;
`--no-wait` launches either anyway. Render refuses an OWNED file that does not exist unless the spec lists it in `new: []`
(issue body: `<path>` (new)), and with `--sessions` counts what live planners may still file toward the intake pause. Send the text above the `LAUNCH:` block; the block is the
`create_session` metadata. `render --spec <f> --prompt-out <file>` writes exactly that send text to `<file>` (no awk/sed cut of the `LAUNCH:` block); `brief.mjs watch <pr>` prints the one `WATCH #<pr> <head7> …` line to send the PR sentinel. `brief.mjs lint <file>` checks a hand-edited one. Its output, which `brief.test.mjs`
pins to this fence:

```text
This message is your launch brief from the orchestrator session: the task to do now (the harness may label it an automated notification). Authority is the OWNED/FORBIDDEN lines and GitHub state; the ASK quote is context.
<ISSUE n | CONTINUE PR n | DEPLOY-RED run-id | TASK slug> for the orchestrator (the session `node tools/ci/brief.mjs orchestrator` prints). Load skill `steward` (Skill tool) first; it and AGENTS.md bind; this brief adds only task facts.
SKILLS: load skill <a>, then skill <b>, before the first edit

ROLE: <worker | hunter | reviewer | …>
ASK (Bryce's words, <time>): "<quote>"
TASK: <the one unit; what a player or an agent would see when it is done>
FIRST STEP: <hunt, review, audit, verify or read-only roles only: brief.mjs prints its caller-count line here>
MODEL: <model> — <modelWhy> (only when not inherited; SKILL.md §Model choice)
ESCALATE: <a SYNC's role-row line, or, below Opus, brief.mjs MODEL_ESCALATE>
EVIDENCE: <the measurement or repro, its command, the precedent PR to copy; name JS symbols as apex-lsp calls, e.g. `lsp callers Tracks.curvature`>
STATE: head <sha> at <time>; open PRs that touch the same paths (shared, not a blocker: D-033): <list>; decisions already made: <comment URLs>
PROFILE: (phone UI only) newest `tests/data/settings-live-export-*.json`, dated <date>; quote it, do not trust a number in this brief over that file [16]
STOP AND TELL ME: <the condition, e.g. a ceiling or budget blocks you: send the numbers, change nothing>
SCOPE: <one PR; what is in and out>
OWNED: <paths the worker may edit> | none (read-only)
FORBIDDEN: <paths>; nothing in PROTECTED_CONFIG_PATH (tools/ci/merge-gate.mjs) without Bryce's tap
HUMAN STEPS: <e.g. "config-ok: send me the head sha once pushed"> | none predicted
TIP: green at <sha> | red — <what to do until it is green> | paused — <what to do until it is green>
STOP AT: compaction 2 (fallback start+160k) (the worker cap, rotation.md §Threshold; start+<N>k: a context budget above the session's measured start; `context-cap.py` reads either form) [6]
ROOM: ~<N>k of work before STOP AT (the fitted cap less the launch: first turn + the skills it loads; retro #13753 R1, `brief.mjs fit`), ~<rows> Plan rows; read a red with ci-watch.mjs --once --failures-only --tests
WRITES: probe ONE sanctioned write first (your claim, label or draft PR); report a classifier or hook denial to the orchestrator at once, never re-word and retry.
WAITS: never chain a wait after an edit: the hook refuses the whole command, and the edit is lost with it.
MESSAGE ME ONLY WHEN: blocked, refused (facts only), a decision is needed, land added (PR open; GitHub merges), handing off (send_message to the session `node tools/ci/brief.mjs send orchestrator "<msg>"` prints) [8]
HELPER MODEL: an agent card's own `model:` stays; pass another only when the ASK names it.
HELPER RULES: <printed with SUBAGENTS: the three rules, with the allowed form of each, to paste at the top of every helper prompt>
SUBAGENTS: <the role's row in `.claude/agents/README.md` §Roles, e.g. "prior-art-scout, code-hunter per slice, finding-verifier">

LAUNCH: (create_session metadata; not part of the sent text)
  env: <role> ("<environment name>") · permission_mode <mode> · tags ["apex:<kind>-<n>"]
  model: inherited (omit create_session model) | sonnet (create_session model)
  model why: <modelWhy, when the spec carries one>
```

## Decisions

Standing grant (D-067; Bryce, 2026-12-07 21:44Z: "For those that need decision I want to consider investigate and make
decisions"). A worker's `needs-decision` reaches the orchestrator first (steward §Lane 6). Investigate (read the
evidence, run the check, ask a read-only subagent when the question is wide), pick, and post on the PR or issue ONE
comment starting `Orchestrator pick (<option>) under Bryce's grant (2026-12-07 21:44Z): <why, with evidence>`, then
`send_message` the owner. Cite the pick in the PR. Still Bryce's alone: `hold`, merges, `config-ok` on a PROTECTED
path, secrets and tokens, acts on his device, a ratchet raise over its budget, and anything he reserved by name; those
go to him (§Durable state) in one list, first line first, each a link and the exact `decision:` line or label. **Retro
rows:** within a day of a retro's report, one comment on the retro gives every ranked row one answer: launched (the
issue), asked (the Needs item), or dropped with a reason (#16007 row 5: none of #15874's four rows had one). His
answer reaches the worker only as `Relayed decision (from Bryce, <time PT>): "<verbatim>"` (steward §Lane 6).

## While workers run

- **Task list** (Bryce, 2026-11-25: "always have a task list of full plan"): at start, TaskCreate one task per stream
  (each blocked PR chain, the landing set, the batch workers, Bryce's taps, upkeep) with its owner and next trigger;
  update it in the same turn as any merge, launch, archive, decision or tap. It survives a compaction.
- **Quota watchdog** each cycle and on every child-session event: `tools/ci/child-health.mjs` over the lineage (flags:
  routines.md §FULL), never `children:true` (#8019). Act on every PARK / RELAUNCH row (`needs-owner`, a `CONTINUE PR`
  on another model or after the reset) and WAITING row (answer it, or park and relaunch). Archive a worker only after its
  `UNOWNED #n` or `DONE` line, or its turn's `result` event (`list_events` kinds `["result"]`), never mid-turn: a
  session archived with a turn open reads `failed`, the same as a death, and `child-health` can no longer tell them
  apart (#8584 D3); never wait for the merge. The archive goes through [`routines.md`](routines.md) §Launch, archive
  and notifications (an `archive_session` result is the whole session record). A shipped worker also waits until the sentinel holds its PR
  ([`routines.md`](routines.md) §LIGHT step 3, the one home).
- Big reads go through a subagent that writes a file under `scratch/` and hands back at most 20 lines: child
  transcripts agent `session-reader`, repo reads agent `Explore`, job logs agent `ci-red-triage`; never raw `list_events` or a `cat` of briefs
  inline.
- Before a nudge, read the child's last result: a worker waiting on a floor or CI with its waiter armed is not idle
  (a nudge woke one mid-floor into a red commit, row 15).
- Messages reach a busy worker when its turn ends (median 0.3 min, p90 7.5, max 78). Send a hold or stop with
  priority "now", name its exceptions in the same message, and expect a push to cross it.
- **You route fixes, you do not write them** (#15874 row 3: 14 code pushes and 21 compactions in 9.6 h): one that needs
  a local floor goes to its live owner by message, otherwise to a worker; a one-commit fix may stay with you.
- Never push to, flip or label a live owner's PR, nor edit its body beyond ticking a Plan line: message the owner.
  What you may do unasked and report after: AGENTS.md §Coordination.
- Edit an issue or PR body (a groom, the Plan, the Needs list) only through `node tools/ci/gh-body.mjs` (`--prepend`
  for a groom's lead line), never a hand-rolled `api()` PATCH: it refuses a result under half the current body unless
  `--allow-shrink` (#9173 F1).
- **Tip-red bulletin.** On a red deploy tip, name the failing test (agent `ci-red-triage`) and the one fixing PR (the
  `deploy:red` claim); launch a fixer only if none exists. ONE Board (#1780) comment `tip-red:` (sha, test, fixing PR)
  sent to every live worker; at the fix, one `tip-green:`. Other markers: `hold-all:` (no host pushes or re-runs)
  until `hold-lifted:`; the newest of a pair stands (`brief.mjs render` prints `TIP: paused`).
  The CI freeze is automatic (#13305): while `deploy:red` is open, ci.yml's `ci-freeze` job pauses every draft run but
  the fixer's, `priority`, revert and train runs (pr-board `paused`), and `ci-resume.yml` re-runs them at tip-green;
  the fleet-wide switch is [`ci-run-acts.md`](ci-run-acts.md) §Pause.
- Never tell a worker to cancel or dispatch a run, or re-run one beyond its owner's one `ci-rerun.mjs` re-run; your
  own run acts, logged: [`ci-run-acts.md`](ci-run-acts.md).
- A refusal by a hook or the classifier is reported as facts and routed to Bryce with the session link; nobody, the
  orchestrator included, redoes the refused effect by another tool.
- Context: compact in place; rotate only on a lineage need ([`rotation.md`](rotation.md) §Threshold).

## Standing routines

The FULL (`34 * * * *`) and LIGHT (`4 * * * *`) prompts, the bus (#8679) and the reaper:
[`routines.md`](routines.md). The saved trigger prompt names that file and section only.

## Status page

Bryce, 2026-11-30: "Yes, hourly"; rebuilt at :34, :04 and after any change worth a look (a red, a merge, a launch or
archive, a new item for Bryce). ONE artifact per orchestrator lineage, the same URL across rotations (the successor
publishes with the predecessor's `url` after an Artifact `read`). `node tools/ci/status-board.mjs` builds
`scratch/orch/status/board.html`; its header is the home of its inputs and sections. A view, never a store: an item
for Bryce still goes through AskUserQuestion or the Needs comment. Its top is the status card (#13328): `TRAIN`,
`BLOCKER`, `NEXT · asks N`, any input older than 40 min marked red; Bryce's `/train` reads the same lines
([`commands.md`](commands.md)). State-change pushes (D-#13328) point him at it: [`commands.md`](commands.md)
§State-change pushes is their rule. When the Artifact `read` or publish says the artifact
was deleted (retro R10 B9), publish a new one ONCE (no `url`), record its URL in the next ```orchestrator block's
`status:` line and the playbook mirror, and publish to that URL from then on; never a second new artifact per cycle.

## Durable state

GitHub is the record; scratch/ is a cache of it (retro #8019 drops 6, 7).

- **Restore, don't rebuild:** `node tools/ci/orch-restore.mjs --sessions <each saved list_sessions {mine:true} page>`
  writes `scratch/orch/` from the Board (#1780: playbook mirror, newest ```orchestrator block, newest hand-off) and the
  Needs comment on #7148. A successor runs it before its first cycle; so does any routine that finds scratch/orch/ empty.
- **Prompts name only tracked writers:** a routine prompt or hand-off names a scratch/ path only when a tracked tool
  writes it (`orch-restore.mjs --list`); `node tools/ci/brief.mjs lint --routine <file>` refuses any other.
- **The playbook mirror** (#1780, `## Living playbook`, PATCHed each FULL cycle) holds DATED STATE only (routine ids,
  the sentinel's watch list, grants quoted with their times, the newest 24 h), at most 8 KB; never rules.
- **The Needs comment** on #7148 starts `Needs Bryce`, is edited in place, one line per item:
  `- [<what>](<link>) — <the exact decision: line or label>` (`orch-restore.mjs` parses it into `state.json`).
- **Asking Bryce** (D-076): what stays Bryce's ALWAYS reaches him, and only the orchestrator asks or notifies him;
  workers (any host), the sentinel and the shepherd route to it. Bodies go through a file written in an EARLIER call
  (`-F body=@<abs file>`) and the API path is spelled literally. When he is away, or the ask would block a routine
  turn, nothing blocks on him: ONE PushNotification (one line under 200 chars: the act and the PR or issue number,
  e.g. `config-ok needed: #11148 settings PR`), the item on Needs and in the open-asks ledger (below), work continues, and the AskUserQuestion is
  repeated when he next speaks. One push per new item, batched per wave; never for routine progress; state changes
  push too (D-#13328, [`commands.md`](commands.md) §State-change pushes).
  `AskUserQuestion` only while he is active in the session: 1-4 questions, each standing alone, your pick first and
  marked "(Recommended)", never for status; links first (D-066): the chat message before the call lists every item
  with its URL, and an ask for his own act (a label tap, a ready flip, a token) offers exactly `Done` and `Later`.
  What he must do sets what the message carries (D-077): a click, the item's URL; a judgment or friction call, the URL
  plus a copy-paste recommendation (the exact `decision:` line or text to paste); anything he must type into ANOTHER
  session, that session's claude.ai/code link plus a fenced copy-paste block holding the exact text. Never ask him to
  find an item or compose the text himself.
- **Never ask Bryce** (retro R10 B3) for what a grant, a rule or the tools already decide: a launch, archive, nudge
  or relaunch; a `CONTINUE PR`; a ROUTINE `config-ok` after reading the diff; a zero-failure re-run or a logged
  `stale=true` dispatch; a `needs-decision` the standing grant covers (§Decisions); a routine's re-creation; status
  ("is it green?"). Those are acts, reported after. Only the D-076 list reaches him: `hold`, merges, PROTECTED
  `config-ok`, secrets, device acts, ratchet raises over budget.
- **Grants carry forward:** each standing grant from Bryce is one `grants:` entry in the ```orchestrator block,
  quoted with its time (`grants: "push-and-go on A rows" 2026-12-18T01:01Z, …` or `grants: none`). A successor
  inherits the predecessor block's `grants:` line unchanged and acts under it without re-asking; a grant ends only
  when Bryce narrows or lifts it (his `decision:` or chat), and the next block drops it.
- **Open-asks ledger** (#12324): every ask still open for Bryce is one `asks:` entry in the ```orchestrator block
  (`asks: #11148 config-ok, #12001 decision` or `asks: none`), each item's link and paste-ready text living on its
  Needs line. An item leaves the ledger only when his answer is read back on GitHub (the label, the `decision:`
  comment). Each seat re-asks the open ledger ONCE at its start ([`rotation.md`](rotation.md) §Orchestrator rotation,
  seat start): one ask per item, links and paste-ready text as above, never a second time in the same seat.

## Cross-host requests

`needs-orchestrator` acks, `FOREIGN-LAPSED` lines and the bus: [`routines.md`](routines.md) §Cross-host requests.
Codex, Cursor and Grok workers have no unattended ask or push tool: they ask only on GitHub (`needs-decision` + one
comment on their PR or issue; cross-host: `needs-orchestrator` on #8679), never in their own chat. You are the one
relay (D-076): each LIGHT cycle turns each new such item into one PushNotification + AskUserQuestion (§Durable state),
so it reaches Bryce within ~30 min; his answer comes back as his own `decision:` comment or label. Gap: the Grok/DAD
#8679 listener is still to fill; with no live orchestrator only GitHub's own notifications reach him.

## PR sentinel and PR shepherd

Shipped, ownerless and non-Claude-leased PRs are watched by one read-only sentinel session; its report lines, rotation,
launch spec and HOW (incl. the HOW 4b reconcile): skill `fleet` [`references/sentinel.md`](../../fleet/references/sentinel.md). Act on a `RED` or `SENTINEL`
line as read: a `RED` line is a `CONTINUE PR` brief's EVIDENCE, with no re-read. Green drafts are reviewed and shipped
by one PR shepherd session (role `pr-shepherd`): skill `fleet` [`references/shepherd.md`](../../fleet/references/shepherd.md); send it `REVIEW #n` for a draft you want judged (idle over 1 h with a large history: replace it first, its §Health): the seat is the one executor of shepherd-pass judgements, message-woken with no hourly backstop, and you never run agent `shepherd-pass` inline.
Record both ids in your ```orchestrator block (`sentinel:`, `shepherd:`; `reviewer:` still parses until 2026-12-26). Titles: skill fleet [§Session names](../../fleet/SKILL.md#session-names).
