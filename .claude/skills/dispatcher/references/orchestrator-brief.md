# A worker brief written by an orchestrator session

Read when you launch workers (`create_session`): the orchestrator session is the only launcher since the dispatch
Action retired (2026-11-25, #6536). The one-line address and the saved worker prompt are `tools/ci/worker-prompt.md`;
this is the longer brief a human-steered orchestrator writes. Every line below rests on a measured cost in `docs/notes/ORCHESTRATION-REVIEW-2026-11-11.md` (rank in
brackets). A brief is task facts; the rules live in AGENTS.md and skill `steward`, so cite them, do not restate them:
restated rules drifted into three wordings and one contradicted the skill [14].

## Contents

- Before launching
- Roles
- The brief
- While workers run
- Standing routines

## Before launching

- Count first: open draft PRs and queued CI jobs (`node tools/ci/pr-board.mjs --json`, the Actions queue). Launch
  only what the runner pool can serve; 25 sessions in 29 minutes produced 45 open PRs and no merge for 111 minutes
  [12]. PRs whose diff selects browser specs wait hours for runners; tooling and docs PRs do not [3].
- One PR per worker, adoptions too: batches of 4-6 adopted PRs landed 3 of ~31 in 2 h 38 min, the one-PR worker in 11
  min (#5847). One issue or batch issue, one PR; a fix touching a generated or digest source gets its own PR [5]. A
  combined unit only for PRs that conflict with each other, three at most, fixed at launch [13].
- Group at launch: at most 3 small `ready` issues of one area or the same files become one `batch` issue
  (`## Members`, `## Merge order`; `tools/ci/lib/gh-rows.mjs` `batchMembers`), one worker, one PR, about 400 changed lines at most
  (Bryce's `decision: B1`, PR #6377); unrelated issues stay one PR each.
- Adopt only a lapsed or handed-back lease, never a parked one (skill `steward` §Lane 3). `pr-board.mjs --brief`
  prints `lease …` and `churn: adopted Nx`; a `land` PR whose until-time passed reads `lease lapsed` (#7837 F2): check
  its owner with `list_sessions` (archived → adopt or `CONTINUE PR`); a churn PR (3+ adopters) gets one worker that stays until `land`.
- Re-verify on the deploy tip first; a worker closes an already-fixed issue with evidence and opens no PR.
- A hunt, survey or plan issue is a STAGING issue: close it once every row is handed off, not when built; parked rows go to the rolling decisions and device-checks issues (D-059).
- Filed issues: one type, `area:*`, `source:*`; a hunt or Gardener reports as a `tracking` issue (steward labels.md).
- Settle every human step before launch (device check, `config-ok`, decision) and cite its comment URL [10].
- `config-ok` on a ROUTINE config path and `ratchet-raise` you add yourself, after you have read the PR's config diff
  or its raise and the CEILING-HISTORY reason, with one comment per add naming them (D-034, D-042); never let the
  PR's own worker add either. A PROTECTED path (merge-gate `PROTECTED_CONFIG_PATH`: the gate's import closure,
  `land.yml`, every host's hooks and settings) needs Bryce's own tap (#5455); `ci.yml`, `pick-tests`, `preflip-probe`
  and the other `tools/ci/` files are routine. The gate cannot tell you from the worker: this half is a rule, not a check.
- Launch with `create_session` into the `worker` role's environment (`node tools/ci/brief.mjs role worker` prints its
  id; roles live in `tests/data/fleet-roles.json`, never as an id in a skill or brief), permission_mode `auto`; the orchestrator stays in auto too. A `plan` or `default` child stalls on an unanswered prompt (retro).
- One Claude Link window per wave: ONE hands-off bridge `drive` run (#6425) for every pending device check, one ask to
  Bryce (~35 of his 115 prompts on 2026-11-24 were link plumbing; memory `phone-checks-via-claude-link.md`).
- A TAKEOVER brief states evidence, not a verdict: the lease line, the newest commit trailer and comment time on the
  PR, never "the owner cannot be reached" [11]. Post the adoption comment yourself before launching.

## Roles

Most launches are an issue or a PR (`ISSUE n`, `CONTINUE PR n`, `DEPLOY-RED`). One standing role is launched by
judgement, not by an issue:

| Role | Launch when | Never when | Brief |
|---|---|---|---|
| **Gardener** (skill `gardener`) | a SURVEY when no open `tracking` issue for the area is younger than its `Re-measure-by:` line; a CARVE worker only for an item Bryce picked (his `ready` or `decision:`), and only when the skill's §CARVE quiet-queue check passes (its one home) | that check fails: never on a red tip or a busy queue, one Gardener PR at a time; a SURVEY never opens a PR | `TASK: gardener survey <area>` (output: a tracking issue, e.g. #6454) or `ISSUE <n>` for the picked item; STATE lists the open PRs' files |

## The brief

Generate it, do not hand-write it: `node tools/ci/brief.mjs render --spec <spec.json> --sessions <list_sessions.json>`
prints the template below. Spec fields: `kind` (`ISSUE` | `CONTINUE PR` | `DEPLOY-RED` | `TASK`), `number` (the issue,
PR or red run id; a TASK's `slug`, `[a-z0-9-]+`), `orchestrator`, `role`, `ask` + `askAt`, `task`, `evidence`, `state`,
`profile`, `stopAndTell`, `scope`, `owned` (`[]` only with `readOnly: true`, printed `OWNED: none`), `forbidden`,
`humanSteps`, `tip` {`state`, `sha`, `note`}, `stopAt`, `report`, `subagents`, `env` (a role) and `permissionMode`. It
predicts the `config-ok` / `ratchet-raise` human steps from the owned paths and refuses a duplicate launch (an open PR
closing the issue, or a live session tagged `apex:issue-<n>` / `apex:pr-<n>` / `apex:deploy-red-<id>` /
`apex:task-<slug>`; PR #6349 was launched twice). Send the text above the `LAUNCH:` block; that block is the
`create_session` env, permission mode and tags, not part of the brief. A hand-edited brief: `brief.mjs lint <file>`
before sending (missing STOP AT or tip state refuses). Exits: the tool's header.

```text
<ISSUE n | CONTINUE PR n | DEPLOY-RED run-id | TASK slug> for orchestrator <session id>. AGENTS.md and skill `steward` bind; this brief adds only task facts.

ROLE: <worker | hunter | reviewer | …>
ASK (Bryce's words, <time>): "<quote>"
TASK: <the one unit; what a player or an agent would see when it is done>
EVIDENCE: <the measurement or repro, its command, the precedent PR to copy; name JS symbols as apex-lsp calls, e.g. `lsp_callers Tracks.curvature`>
STATE: head <sha> at <time>; open PRs that touch the same paths (shared, not a blocker: D-033): <list>; decisions already made: <comment URLs>
PROFILE: (phone UI only) newest `tests/data/settings-live-export-*.json`, dated <date>; quote it, do not trust a number in this brief over that file [16]
STOP AND TELL ME: <the condition, e.g. a ceiling or budget blocks you: send the numbers, change nothing>
SCOPE: <one PR; what is in and out>
OWNED: <paths the worker may edit> | none (read-only)
FORBIDDEN: <paths>; nothing in PROTECTED_CONFIG_PATH (tools/ci/merge-gate.mjs) without Bryce's tap
HUMAN STEPS: <e.g. "config-ok: send me the head sha once pushed"> | none predicted
TIP: green at <sha> | red — <what to do until it is green> | paused — <what to do until it is green>
STOP AT: start+150k (start+<N>k: a context budget above the session's measured start; `context-cap.py` reads this form) [6]
MESSAGE ME ONLY WHEN: blocked, refused (facts only), a decision is needed, land added (PR open; GitHub merges), handing off (send_message session_id <session id>) [8]
SUBAGENTS: <the role's row in `.claude/agents/README.md` §Roles, e.g. "prior-art-scout, code-hunter per slice, finding-verifier">

LAUNCH: (create_session metadata; not part of the sent text)
  env: <role> ("<environment name>") · permission_mode <mode> · tags ["apex:<kind>-<n>"]
```

## While workers run

- Each cycle, and on every child-session event, run the quota watchdog `tools/ci/child-health.mjs` (#5844; usage in
  its header): save `list_sessions {children:true}` and each failed child's `list_events kinds:["result"]` page, then
  act on every PARK / RELAUNCH row it prints (`needs-owner`, a `CONTINUE PR <n>` brief on another model or after the
  reset) and every WAITING row (a child in need_input: answer it, or park and relaunch its PR). Six PRs sat ownerless 7.8–9.1 h on 2026-11-18 because nothing read the children between waves.
- Big reads stay out of your context: session transcripts (`list_events`), `actions_list` and job logs go through a
  subagent, or to a file read with `jq`, never inline. At ~400k context, rotate: skill `handoff` (Orchestrator ending).
- Messages reach a busy worker when its turn ends (median 0.3 min, p90 7.5, max 78). Send a hold or stop with
  priority "now", name its exceptions in the same message, and expect a push to cross it [12].
- Push rules for every worker (D-046): one push per fix round, never while CI runs on that head; flip draft→ready only
  after the draft CI run has finished. A flip or push that cancels a live run is the orchestrator's to name in the PR.
- Never push to, flip or label a live owner's PR, nor edit its body beyond ticking a Plan line: message the owner
  [11, 17]. What you may do unasked and report after: AGENTS.md §Coordination.
- **Tip-red bulletin.** On a red deploy tip, name the failing job and test (agent `ci-red-triage`) and the one fixing
  PR (the `deploy:red` claim, skill `steward` [`references/labels.md`](../../steward/references/labels.md)); launch a
  fixer only if none exists. Then post ONE comment on the Board issue (#1780) starting `tip-red:` (red sha, failing
  test, fixing PR) and send it to every live worker session; when the fix lands, one `tip-green:` comment and message.
  Five workers each archived the same aged note while #6406 fixed it (2026-11-25). After a shared cure lands, each PR syncs once [4, 5].
- What needs Bryce goes in ONE list, first line first, each entry a link and the exact `decision:` line or label
  [8, 10]. Worker status does not go to Bryce.
- Never tell a worker to cancel, re-run or dispatch a run [17]; your own CI acts follow skill `steward` §CI (logged).
- A refusal by a hook or the classifier is reported as facts and routed to Bryce with the session link; nobody, the
  orchestrator included, redoes the refused effect by another tool [10].
- A goal the session cannot finish alone (it waits on Bryce, CI or another session) is answered once with the list
  of blockers and the time of the next check; it is not a reason to keep the turn open [7].

## Standing routines

Bryce, 2026-11-25 (memory `orchestrator-routines.md`): two `create_trigger` tasks bound to your own session, initiation
`human_request`; a successor re-creates both and disables the old ones (`update_trigger enabled:false`), never deletes.
- **FULL `19 * * * *`:** step 0, the routine reaper: save `list_triggers {enabled:true}`, `list_sessions` and the
  orchestration issue's comments, run `node tools/ci/brief.mjs reap --triggers <f> --sessions <f> --blocks <f>`, and
  `update_trigger enabled:false` each `disable trig_…` line it prints (a trigger bound to an archived session, or a
  recurring one not bound to the newest ```orchestrator block's session; skill `handoff`), one logged line per act; then
  notifications to 0; deploy tip (red: the bulletin above, one `DEPLOY-RED` fixer, pause pushes);
  ONE subagent surveys open PRs (CI, gate, conflicts, `owner:`) and live sessions into `scratch/`; act reversibly and
  log it (a `CONTINUE PR` per ownerless red or conflict, nudge idle owners, archive the finished, `rerun_failed_jobs`
  only for infra or a designed cancel, diff read before `config-ok`, protected and `needs-decision` items to Bryce by
  AskUserQuestion); a staging issue whose rows are all handed off is closed with its row ledger (D-059); no new hunt, survey or plan session while 30+ `batch` issues are open (D-059 intake pause); queue health per #6463; one Claude Link window per wave; the task list; rotate at ~400k.
- **LIGHT `49 * * * *`, no subagent:** notifications, deploy tip, open PRs (`ci-watch` on ready+land or new reports),
  `node tools/ci/land-stall.mjs` (one line per `LAND-STALL` / `TRAIN-IDLE` / `LAND-QUEUE`, onto the status page; #7837 F3),
  and the `pr-board --brief` merge-gate flags: `STALE`, `REFUSED <rows>`, `ARM-RACE` on a `→ NONE` row is a stall,
  not "land.yml has it" (#7837 F1); at most 3 orchestrator-requested syncs at once while the CI queue is deep (F4);
  red or conflict → the owner, else one `CONTINUE PR`; green draft 30+ min, idle owner → nudge to land; fixable gate
  row or voided `config-ok` → the owner (Bryce-only: AskUserQuestion); a merge → one line, archive the worker.
