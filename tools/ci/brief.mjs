#!/usr/bin/env node
// @doc Worker brief: render from a JSON spec, lint a hand-written one (STOP AT, TIP), refuse a duplicate launch.
//
//   node tools/ci/brief.mjs watch <pr>   # the one `WATCH #<pr> <head7> …` line for the PR sentinel
//   node tools/ci/brief.mjs render --spec <spec.json> --comment <issue> [--dry-run] [render's flags]   (#12906: post the brief as ONE comment on a lane:codex issue; --dry-run prints it)
//   node tools/ci/brief.mjs render --spec <spec.json> [--grant <words> --grant-at <time|now>] [--stop <text>] [--stop-at start+<N>k] [--report "<a> | <b>"] [--prompt-out <file>] [--attended] [--sessions <list_sessions.json>] [--no-dup] [--no-hold] [--allow-merged] [--quota=<state>] [--admit <n>] [--oversize <why>] [--no-wait]
//   node tools/ci/brief.mjs spec --issue <n> [--batch-member mK] [--ask "<Bryce's words>" [--ask-at <time>|now]] [--state "<text>"] [--out <spec.json>]
//   node tools/ci/brief.mjs launch --issue <n> [--batch-member mK] [--ask …] --admit <N> [--sessions <file>] [render's flags] [--account <key>]
//   node tools/ci/brief.mjs launch --spec <spec.json> --admit <N> [--sessions <file>] [render's flags] [--account <key>]   (#15018: a hand-written TASK, CONTINUE PR or DEPLOY-RED spec; the same CREATE_SESSION line)
//   node tools/ci/brief.mjs spec --planner --issue <n> [--wave <k>] [--admit-override <words> --admit-override-at <time>] [--sessions <list_sessions.json>] [--no-dup]
//   node tools/ci/brief.mjs lint <brief.txt>
//   node tools/ci/brief.mjs lint --routine <prompt.txt>   (a routine prompt or hand-off: only scratch/ paths a tracked tool writes)
//   node tools/ci/brief.mjs lint --block <block.txt>      (an ```orchestrator block before you post it: parse problems, no anchor:, a partial triggers: list)
//   node tools/ci/brief.mjs dup --issue <n> | --pr <n> | --deploy-red <run id> | --task <slug> | --sync <pr> [--sessions <list_sessions.json>] [--allow-merged]
//   node tools/ci/brief.mjs sync <pr> [--head <sha> --verdict <v> --branch <b>]   (the `SYNC #<n>` message for the standing sync worker, #8584 B1; re-reads needs-sync on the live head, #9552)
//   node tools/ci/brief.mjs role <role> [--account <key>]   (the environment id to pass to create_session; tests/data/fleet-roles.json, per Claude account)
//   node tools/ci/brief.mjs reap [--triggers <list_triggers.json>] [--blocks <comments.json|txt>] [--sessions <list_sessions.json>]
//   node tools/ci/brief.mjs orchestrator [--blocks <comments.json|txt>] [--account <key>]   (the session to message: the newest block's)
//   node tools/ci/brief.mjs lineage [--sessions <list_sessions mine:true>, default scratch/orch/sessions.json] [--blocks <comments.json|txt>] [--json]
//   node tools/ci/brief.mjs lineage --next [--blocks <comments.json|txt>] [--account <key>]   (the `lineage:` the successor writes, D-081)
//   node tools/ci/brief.mjs send <orchestrator|sentinel|shepherd|anchor|session_…> <message…> [--priority now|next|later] [--backup] [--blocks <comments.json|txt>] [--account <key>] [--sessions <list_sessions page>] [--json] [--verbose]   (resolve at send time;
//     a block 24 h old or a Board `DEAD <session>` line warns; --sessions refuses an archived target; an unknown --flag is usage, #15015;
//     --account: the launching orchestrator's account, which every rendered brief's MESSAGE line names; none: the env picks it and an `account:` line after the message names it, #13549)
//   node tools/ci/brief.mjs handover [--poll-only <n,n>] [--out <file>, default scratch/sentinel/handover.txt]   (a rotating
//     sentinel's subscription list: the newest #1780 ```sentinel block minus the poll-only PRs, #13081 A-R9 / #13080 B-R6)
//
// WHY (retro 2026-11-25, item 10). Hand-written briefs dropped STOP AT and the tip state, left the human steps a diff
// would need unpredicted, and PR #6349 was launched twice. This is the template of skill `dispatcher`
// references/orchestrator-brief.md as code: `render` prints it from task facts and refuses a duplicate launch, `lint`
// checks a brief written by hand, `dup` answers "is someone already on it?" alone.
//
// Spec (JSON): { kind: "ISSUE"|"CONTINUE PR"|"DEPLOY-RED"|"TASK", number (issue / PR / run id; a TASK's slug
//   [a-z0-9-]+ goes in `slug` or `number`), orchestrator, role, ask, askAt, skills: [names], task, evidence, state,
//   profile (the phone settings export, never a skill), stopAndTell, scope, owned: [paths] (may be [] only with readOnly: true), readOnly, forbidden: [paths], stopAt: "start+85k" (render fits it to the role cap in tests/data/fleet-roles.json `context`, #13310; a `compactStop` role gets "compaction <N> (fallback start+<M>k)" once the hooks read it, #13441),
//   rows: [ids] (else the `(X1)` tags in task; #13441 B2: render refuses firstTurnK + rows × context.rowK past the role's
//   budget, the k its fitted STOP AT resolves to, printing the split into specs that fit; --oversize "<why>" overrides),
//   dependsOn: [<n>] (#13441 B3: render prints WAIT #<n> and exits 2 while a named issue or PR is open, --no-wait
//   overrides; `spec --issue` copies a body's `dependsOn: #<n>` line; ready-sweep lists that unit as WAITING),
//   new: [paths] (#16676: the owned files this unit creates; any other owned file missing from the tree is refused),
//   humanSteps: [lines], tip: { state: "green"|"red"|"paused", sha, note }, report: [moments], subagents,
//   head (CONTINUE PR: the head sha the ADOPT line prints, #8584 B2), env: "worker", permissionMode: "auto", model: "inherited"|"sonnet"|…, modelWhy (one line; required when model is below or beside Opus and not the role row's), quotaOverride: { words, at },
//   branch (create_session source_revision; a CONTINUE PR boots on the tip and its STATE names the branch, #12831), sourceUrl (default REPO_URL; never empty), redFix (CONTINUE PR: it fixes
//   a red, so admit 0 does not refuse it), finisher (CONTINUE PR: it only finishes an open PR whose owner is gone, so it
//   frees a slot and admit 0 does not refuse it, #15511) with finishLine (one line: what is left to do),
//   admitOverride: { words, at }, split (CONTINUE PR: one line naming how this
//   launch splits a twice-relaunched PR: a smaller OWNED, a decided needs-decision; printed as SPLIT:) }.
// Relaunch cap (#13184 D2: #12672 took 5 serial CONTINUE workers, ≈15 h, each re-capping at ~100k): with --sessions,
// `render` counts the saved sessions (any status, archived too) tagged `apex:pr-<n>` or titled `CONTINUE PR <n>`;
// at RELAUNCH_CAP prior launches a CONTINUE PR spec without `split` is refused (exit 1, relaunchRefusal).
// #9189 (from #9173): the LAUNCH block always carries source_url (F4: two workers launched with no repository) and
// extra_allowed_tools [send_message] (F8: a worker's one report sat on an approval prompt); an owned PROTECTED path
// (isProtectedConfigPath, merge-gate.mjs) requires `--attended` and emits a handoff without launch metadata. The admit gate
// (F5): `--admit <n>` (or a pasted status-board `admit N (…)` line, or APEX_ADMIT) at 0 refuses an ISSUE or a CONTINUE
// PR that is neither a redFix nor a finisher with exit 2, unless the spec quotes Bryce in admitOverride; DEPLOY-RED never
// waits. A hunt,
// survey or planner TASK reads the open `batch` count on every render and fails closed (D-#13312, #13312): exit 2 on an
// unread count, while 30+ are open (D-059, #10511 H8-2), or on an admitOverride that names no count ("up to N batches");
// other TASKs never wait.
// Named cards in `subagents` supply the first report row to pass into each spawn prompt (#8584 E1), under the three
// HELPER RULES to paste at its top (#16121).
// Transcript review 2026-12-03 (#8502) item 10, the quota gate: `--quota=<state>` (or APEX_QUOTA) is the caller's
// rate-limit status; at allowed_warning (or rejected) `render` refuses with exit 2 unless the spec carries
// quotaOverride { words, at }: Bryce's words and time, printed in the LAUNCH block. Opt-in: without the flag or the
// variable nothing is read and nothing blocks (Bryce, 2026-12-04 00:05Z: "Keep current pace"). `model` prints in the
// LAUNCH block (create_session `model`): every spec names one (render refuses none, NO_MODEL; `spec` proposes sonnet
// for docs-only OWNED, else inherited: proposeModel, #10551); the orchestrator may pick any MODELS entry for any role
// (Bryce 2026-12-10, #10182, D-row in docs/DECISIONS.md), but a pick that is not Opus-tier and not the role row's own
// model needs a one-line `modelWhy` (needsModelWhy). The sent brief then carries `MODEL: <model> — <why>`, and a launch
// below Opus an `ESCALATE:` line (MODEL_ESCALATE). Which model fits which task: skill `dispatcher` §Model choice.
// `render` prints the brief (the text to send), a blank line, then a `LAUNCH:` block: the create_session metadata
// (env, permission mode, tags, model, source_url, extra_allowed_tools), which is not part of the sent text (#7472).
// Launches measured 2026-12-03 (131 briefs) set the rules below. LINE 1 is BRIEF_HEADER: the harness delivers a brief
// as a background-task event, so the brief says it is the task and that authority is OWNED/FORBIDDEN and GitHub state,
// never the ASK quote (2 workers refused their own brief). A read-only TASK or a sentinel is not told to load skill
// `steward` (26 of 27 were): its output rule is steward references/labels.md §Hunt and survey output. `skills` prints
// `SKILLS: load skill …` (a skill named on PROFILE: was loaded 0 of 29 times; `render` warns when `profile` names one).
// `askAt` is printed as given and never invented: only the literal "now" is stamped, with the UTC clock at render time.
// Refused, in a spec and by `lint`: an askAt more than 60 s in the future (55 briefs; stamp it with `date -u`), the
// text `allow-protected` (the classifier refuses that hatch in a worker, 5 of 5), a "merged" report moment on an
// ISSUE / CONTINUE PR brief (a worker ends at `land`, 113 of 117 asked), and telling a worker to load a skill listed
// `user-invocable-only` or `off` in `.claude/settings.json` skillOverrides (#13538).
// The rendered text is final (#10552: 15 renders were each patched with `sed -i` after the fact, past `lint`): render
// and launch lint their own output and refuse one that fails, and the lines the orchestrator patched are flags
// (withRenderFlags): `--grant "<words>" --grant-at <time|now>` writes `ASK (Bryce's grant, <time>): "<words>"` (spec
// `grant`; a spec carries ask or grant, not both), `--stop`, `--stop-at` and `--report`. The MESSAGE ME line names the
// worker's send route (MESSAGE_TARGET), so it needs no literal session id.
// `env` is a ROLE from tests/data/fleet-roles.json (or its display name); the brief prints the resolved name, never
// the id. A literal `env_…` id anywhere in a spec or a brief is refused (#7049): `role` prints the id for the launch.
// `reap` is the FULL routine's step 0 (lib/roles.mjs reapActs): one `disable trig_…` line per stale routine trigger.
// A bare `reap` works (2026-12-08 00:19Z it printed usage): without --blocks it reads #1780's comments; without
// --triggers it takes the trigger ids that the ```orchestrator blocks of the last REAP_BLOCK_HOURS name under an older
// session (blockTriggers: a rotated predecessor's routines) and prints them as `candidate`, never `disable` (a block
// id carries no enabled state); without --sessions it reads scratch/orch/sessions.json when present. A saved
// `list_triggers {enabled:true}` page is the full test and the only source of `disable` lines.
// A trigger bound to the newest block's `sentinel:`/`shepherd:` session prints `keep`, never `disable` (#12833 fleetKept).
// `orchestrator` (#8019 A1) prints the newest ```orchestrator block's session on the Board issue (#1780), then its
// lineage line: workers message THAT session, never an id copied into their brief (every rotation re-pointed 14-17
// workers by hand). A brief therefore names no orchestrator session: `render` prints none and `lint` refuses a
// literal `session_…` on the address or MESSAGE ME line. `lineage` (#8019 A2) lists every live session whose parent
// is ANY orchestrator in the block chain (lib/roles.mjs lineageSessions), the view `children:true` loses at each
// rotation. It prints each row CHILD / ORPHAN, a session the newest block's `sentinel:` / `shepherd:` line names as
// FLEET, and the block's `anchor:` sessions as ANCHOR rows (#12654). Without --blocks both read #1780's comments over the GitHub API.
// `send` (#1780 c7405520684 rank 3; retro #8584 D2: a DONE at 07:35Z reached the 5/8 orchestrator four minutes after it
// rotated) resolves the recipient at SEND time, never from an id kept in context: `orchestrator` is the newest block's
// session, and a `session_…` that any OLDER block names is a retired orchestrator, so it resolves to the newest too
// `sentinel` / `shepherd` are the newest block's `sentinel:` / `shepherd:` line; `anchor` (D-081) is its `anchor:`
// line's primary, or with `--backup` its backup (a send to the primary that failed with `inactive session` re-resolves
// so); an anchor id passes through as given, never redirected as a retired orchestrator.
// `lineage --next` prints the `lineage:` the successor writes: its launcher's depth + 1 (lib/roles.mjs nextDepth).
// (a session no block names, e.g. a worker, passes through). It prints the resolved id, a `= brief send`
// line, then the message; --json prints the send_message arguments { session_id, message }. A shell cannot call MCP:
// the caller passes those to send_message in its next call. A predecessor forwards a stray message the same way
// (skill handoff, Orchestrator ending).
// HUMAN STEPS are predicted from `owned`: a CONFIG_PATH (merge-gate.mjs) needs `config-ok` (routine: the orchestrator
// adds it after reading the diff; PROTECTED: Bryce's own tap, so propose instead), a ratchet file needs `ratchet-raise`.
// The prediction is added to `humanSteps`, never replaces it.
// While a HOLD ALL stands on the Board (#1780's newest `hold-all:` marker, prepush-live-run.mjs boardHold), `render`
// prints `TIP: paused` naming the marker, whatever the spec says (host parity G2); `--no-hold` skips the read.
// Duplicates: an OPEN pull request whose body closes the issue (`Closes|Fixes|Resolves #n`) or, for CONTINUE PR, a
// second worker on that PR; and a LIVE session (from a saved `list_sessions` page) tagged `apex:issue-<n>` /
// `apex:pr-<n>` or titled with the same address. `render` prints the tag to pass to create_session so the next check
// sees this launch. Every check also prints a `ZERO-TURN <id>` line per session on the address, live or not, that
// never ran a turn (#13288 R10; child-health zeroTurn): information beside the verdict. `dup --issue` also lists MERGED pull requests that reference the issue (`Closes|Refs #n`, or
// `(#n …)`, in the title or body; merged after the issue was created; the 200 most recently updated closed PRs) as
// `MERGED #<pr> <merged_at> <title>` rows and exits 1 (4 launches went to merged work) unless `--allow-merged`: an
// umbrella issue has merged member PRs, and the rows let the orchestrator check the member. It also refuses (exit 1,
// `= brief claimed`) an issue another owner claimed: a live `claims` comment, or a `claimed` label with no claim
// comment (retro R9 C5, #13401); `launch`/`render` run the same check. The shell cannot call MCP: save the `list_sessions {mine:true}` result to a file and pass it
// (`children:true` misses a rotated predecessor's workers, #8019).
//
// `lint --routine` (#8019 D1): a routine prompt or an orchestrator hand-off may name a scratch/ path only when a tracked
// tool writes it (orch-restore.mjs ORCH_WRITES): on 2026-12-01 the prompts named scratch/orch helpers that existed in one
// container only, and every successor rebuilt them by hand. A brace list (`scratch/orch/{a,b}`) is expanded; a bare
// directory (`scratch/orch/`) passes when a tracked file lives under it.
// Friction retro round 2 (2026-12-08, the agent-friction-2026-12-08-r2 note on draft PR #9422). Every rendered brief but the read-only sentinel's carries
// WRITE_PROBE_LINE (row 3: 7 workers met a sanctioned write the classifier denied, late) and a worker brief SHIP_LINE
// (a ship relayed by message was denied as unrequested). A carve (`carve: true`, or a role or task naming one; R1-6, 17
// occurrences) widens OWNED by the branch's ratchet fragment and the tests that name an owned file (carveOwned), and a
// carve that adds a js/ file may not assert a bare "No ratchet raise" (a new file is eager until the manifest says
// lazy: name the eagerCodeBytes booking). `render` reads the tip live (row 12: briefs stamped green 90 s after a red):
// the newest deploy-branch pages.yml run replaces the spec's `tip`, with a warning when they differ (read after the
// Board's hold: `--no-tip`, `--no-hold` or an unreadable Board skip it; a running or unread run leaves the spec's tip). AGENTS.md in OWNED needs `agentsHeadroom` (row 16: a
// clause found the byte cap at the end of a full floor): the bytes left under tests/data/agent-config-budgets.json
// agentsMdBytes, printed as `AGENTS.md HEADROOM:`; `lint` refuses a brief that owns AGENTS.md without that line.
// `spec` (Bryce, 2026-12-08 23:28Z: "shouldnt we be generated briefs automatically") derives the spec from the issue
// (lib/brief-from-issue.mjs specFromIssue): kind/number, task (title + the member row or the Done-when rows), owned
// (the body's `Files (OWNED):` line or the member's `Files:` list, plus the tests the unit names), skills (`Skill`
// lines), stopAndTell (`Collides:` / STOP lines, else a default), the live tip, ask/askAt from --ask. A body with no
// OWNED line is refused (exit 1): the orchestrator writes that spec by hand; so is one whose Done-when names a path that
// is neither owned nor marked read-only (#15301 doneWhenGaps). `launch` runs spec + render's checks and
// prints the brief, then `CREATE_SESSION: {…}` (title, tags apex:issue-<n>, prompt = the sent text, env, model).
// `spec --planner` (#10219) reads a hunt staging issue (open, `tracking` + `source:hunt`, else refused) as a read-only
// TASK `plan-<area>-<n>` (role and env `planner`, owned []): lib/brief-from-issue.mjs plannerTask is the one task text,
// its intake cap reads the live open `batch` count (0 at 30+, D-059: it parks drafts and files none, unless
// --admit-override quotes Bryce and names "up to N batches", which also caps it: capToOverride),
// and a live planner session on the same slug refuses it (`dup --task`, from --sessions).
// `render` and `launch` also warn when the spec's OWNED files are in an open draft PR's diff or on a claimed batch's
// OWNED line (#16727 m2, sharedWarning): one line, never a refusal; `--no-dup` skips it with the duplicate check.
// Exit: 0 ok, 1 refused (duplicate, or a lint finding), 2 usage (incl. a spec field of the wrong shape: a string where a
// list is expected), 3 cannot judge (no token / API error / bad file).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listOpenPulls } from "./closing-refs.mjs";
import { api as ghApi, urlFor } from "./github-api.mjs";
import { batchGet, loadStore, saveStore } from "../lib/pr-snapshot.mjs";
import { gitRun } from "../lib/git-run.mjs";
import { argReader } from "../lib/cli-args.mjs";
import { boardHoldRead, BOARD } from "./prepush-live-run.mjs";
import { pathsFromOwnedLine, sessionRows } from "./orch-launch.mjs";
import { sessionOwner } from "./lib/write-guard.mjs";
import { closingIssues, getAll, linkedIssues } from "./lib/gh-rows.mjs";
import { claimState } from "./open-pr.mjs";
import { fetchPr } from "./ci-watch.mjs";
import { prRow, fetchSentinel, readerAccount } from "./pr-line.mjs";
import { CODEX_SESSION_RE, findEnvLiterals, resolveRole, loadRoles, loadAccount, pickAccount, accountKeys, parseOrchestratorBlocks, reapActs, reapStop, normalizeSessionBucket, newestBlock, lineageLine, freshRootNeed, lineageSessions, anchorRows, lineageOrchestrators, anchorIds, fleetIds, fleetKey, sessionFleetRole, nextDepth, blockTexts, routableBlocks, trustedAuthor, fleetLoadLine, fleetRef, blockScope, scopeBlocks, blockLint, orchestratorFences, routinesArmed, isArchived, STALE_BLOCK_HOURS, blockAgeHours } from "./lib/roles.mjs";
import { filePaths, isConfigPath, isProtectedConfigPath, RATCHET_FILE, localMergeGenCheck } from "./merge-gate.mjs";
import { ORCH_WRITES } from "./orch-restore.mjs";
import { SYNC_VERDICTS, needsSync } from "./needs-sync.mjs";
import { fragmentName } from "../check/ratchets.mjs";
import { DEPLOY, REPO } from "./github-api.mjs";
import { dependsOnIn } from "./ready-sweep.mjs";
import { handoffLease, leaseOwnerKey, leaseState } from "./lib/lease.mjs";
import { trainManifest } from "./merge-train.mjs";
import { zeroTurn } from "./child-health.mjs";
import { specFromIssue, plannerSpecFromIssue, plannerTask, launchTitle, PLANNER_LABELS, INTAKE_PAUSE_AT, PLANNER_CAP, DUP_SEARCH_RULE, DEFAULT_STOP, intakeStamp, OPEN_BATCH_SEARCH, openBatchCount as countOpenBatches, ownedLine, ownsPath, withoutNotOwned } from "./lib/brief-from-issue.mjs";

const USAGE = "usage: node tools/ci/brief.mjs spec --issue <n> [--batch-member mK | --planner [--wave <k>] [--admit-override <words> --admit-override-at <time>] [--sessions <file>] [--no-dup]] [--ask <words> [--ask-at <time>|now]] [--state <text>] [--out <file>] | launch --issue <n> [--batch-member mK] [--ask <words>] --admit <n> [--sessions <file>] [--no-dup] [--no-hold] [--no-tip] [--account <key>] | launch --spec <spec.json> --admit <n> [render's flags] | render --spec <spec.json> --comment <issue> [--dry-run] [render's flags] | render --spec <spec.json> [--grant <words> --grant-at <time|now>] [--stop <text>] [--stop-at start+<N>k] [--report \"<a> | <b>\"] [--attended] [--sessions <file>] [--no-dup] [--no-hold] [--no-tip] [--no-state] [--allow-merged] [--quota=<state>] [--admit <n>] [--prompt-out <file>] [--account <key>] [--oversize <why>] [--no-wait] (askAt: \"now\" in the spec is stamped with the UTC clock; a missing askAt stays missing) | watch <pr> | lint <brief.txt> | lint --routine <prompt.txt> | lint --block <block.txt> | dup --issue <n>|--pr <n>|--deploy-red <run id>|--task <slug>|--sync <pr> [--sessions <file>] [--allow-merged] | sync <pr> [--head <sha> --verdict <v> --branch <b>] | fit [--role <r>] [--skills a,b] | role <role> [--account <key>] | reap [--triggers <file>] [--blocks <file>] [--sessions <file>] | orchestrator [--blocks <file>] [--account <key>] | lineage [--sessions <file>, default scratch/orch/sessions.json] [--blocks <file>] [--account <key>] [--json] | lineage --next [--blocks <file>] [--account <key>] | send <orchestrator|sentinel|shepherd|anchor|session_…> <message…> [--backup] [--blocks <file>] [--account <key>] [--sessions <file>] [--json] [--verbose] | handover [--poll-only <n,n>] [--out <file>]";
/** The Board issue: rotation records (```orchestrator blocks) are comments on it (skill handoff). */
export const ORCH_ISSUE = 1780;
/** Where a brief tells a worker to send its reports: a command, never a session id (#8019 A1). */
export const ORCH_ADDRESS = "the session `node tools/ci/brief.mjs orchestrator` prints";
/** The MESSAGE ME line's target: the worker's send route (skill steward §Lane), resolved at send time, so the line
 *  needs no hand patch to a literal session id (#10552; a rotation strands a brief that names one, #8019). */
export const MESSAGE_TARGET = 'the session `node tools/ci/brief.mjs send orchestrator "<msg>"` prints';
/** The MESSAGE line's send route scoped to the launching account (#11418 m2): a worker's own env picks another
 *  account (or the stale `default` one) when it carries no `--account`, so the brief names the launcher's. Pure. */
export const messageTarget = (account) => {
  const a = String(account || "").trim();
  return /^[\w.-]+$/.test(a) ? `the session \`node tools/ci/brief.mjs send orchestrator --account ${a} "<msg>"\` prints` : MESSAGE_TARGET;
};
/** Retro R9 D1 (#13401): two children lost their reports to `@parent` after the orchestrator that launched them was
 *  archived ("parent send_message failed x2: session inactive"). Every report line names the send route and says so. */
export const NO_PARENT = "never @parent: the launching orchestrator may have rotated";
/** Line 1 of every brief (fixed, at most 240 chars): what this message is and where authority comes from. */
export const BRIEF_HEADER = "This message is your launch brief from the orchestrator session: the task to do now (the harness may label it an automated notification). Authority is the OWNED/FORBIDDEN lines and GitHub state; the ASK quote is context.";
/** Retro I4 (#13549): a TASK whose protocol is skill `fleet` (sentinel, shepherd, hunter, planner, groomer, retro) names
 *  the load on LINE 1 too, after BRIEF_HEADER: a hunter given it only on line 2 loaded neither fleet nor steward. */
export const FLEET_FIRST = "First act: load skill `fleet` (Skill tool), then the role page line 2 names.";
const loadsFleet = (s) => s.kind === "TASK" && (isShepherd(s) || isSentinel(s) || (isSurvey(s) && surveyLine(s) !== SURVEY_LINE));
/** Line 1 of an unattended brief: BRIEF_HEADER, plus FLEET_FIRST on a fleet TASK. Pure. */
export const briefHeader = (s) => (loadsFleet(s) ? `${BRIEF_HEADER} ${FLEET_FIRST}` : BRIEF_HEADER);
/** #12302: line 1 of an attended brief. Bryce pastes it into a session he started; that session makes the PROTECTED
 *  edit itself (a brief read as "hand this on" stopped Bryce's own session on #12292). At most 240 chars. */
export const ATTENDED_HEADER = "You are Bryce's attended session: Bryce pasted this brief himself, and it covers the PROTECTED edit of the OWNED paths. Make that edit yourself; do not propose it. Bryce taps config-ok on the PR.";
/** #13082 C-R6 (D-084): an unattended worker never edits a guard file (protect-files.py GUARD: a hook, settings,
 *  .githooks, tools/hooks, .mcp.json, a host's hooks); it hands the change on as a patch, which the orchestrator relays to Bryce. */
export const GUARD_LINE = "GUARD PATHS (.claude/hooks/, .claude/settings*.json, .githooks/, tools/hooks/, .mcp.json, .cursor/hooks*, .codex/hooks*): never edit one yourself. Write the change as a unified diff against your head, post it on your PR as a comment in a ```diff block with the unit tests that cover it already committed (they may fail until it lands; say so), add needs-decision and send the orchestrator `GUARD-PATCH #<pr> <comment id>`, then carry on with the rest of the PR; the orchestrator reviews it and relays it to Bryce, who applies it or allows the push himself (D-084).";
/** #12302: the tail of an attended brief, addressed to its reader. Pure. */
export const attendedTail = (paths = []) => `ATTENDED:${paths.length ? ` ${paths.join(", ")}.` : ""} You are Bryce's attended session: make this edit yourself; Bryce taps config-ok on the PR.`;
/** True only for an attended render: ATTENDED_HEADER, an ATTENDED: tail, and config-ok. A worker HUMAN STEPS
 *  config-ok line is not this marker. Pure. */
export function attendedBriefMayNameHatch(text) {
  const t = String(text || "");
  return t.includes(ATTENDED_HEADER) && /^ATTENDED:/m.test(t) && /config-ok/.test(t);
}
/** #12302: an attended brief's STOP AND TELL ME: the default stop loses its PROTECTED clause (the brief owns a
 *  PROTECTED path, so the clause fired every time); any other stop text is kept. Pure. */
export const attendedStop = (stop) => (stop === DEFAULT_STOP ? ATTENDED_STOP : stop);
export const ATTENDED_STOP = "the Done-when cannot be met inside OWNED: send the facts, change nothing";
/** The PR-lifecycle instruction (ISSUE, CONTINUE PR, DEPLOY-RED, a TASK that edits) and the read-only one. */
export const STEWARD_LINE = "Load skill `steward` (Skill tool) first; it and AGENTS.md bind; this brief adds only task facts.";
export const SURVEY_LINE = "Output rule: `.claude/skills/steward/references/labels.md` §Hunt and survey output, unless this brief names another output; AGENTS.md binds; this brief adds only task facts.";
/** #10725 F3: a read-only TASK (hunter, planner, and the other isSurvey tasks) ends on this one line. The sentinel
 *  is a survey too but it does not write a staging ledger, so it does not carry the line. A worker brief does not. */
export const LEDGER_END = "Finish with a message of at most 3 lines and put the detail in the ledger comment.";
const surveyTaskEnd = (s) => isSurvey(s) && s.kind === "TASK" && !/sentinel/i.test(String(s.role || ""));
/** The PR shepherd (#10211 B2; role `pr-shepherd`, was `pr-review-ship` until 2026-12-12: a one-off `pr-reviewer`
 *  review brief stays a count-first survey): a standing read-only reviewer that also ships green drafts by lease
 *  transfer, so it is neither a survey (it ships) nor a worker (it owns no PR of its own): its one protocol is skill
 *  `fleet` references/shepherd.md (lib/roles.mjs fleetLoadLine). Not in MODEL_ROLE_RE on purpose: it decides ship vs blocker on other sessions' PRs, so it inherits
 *  the session model and its pr-reviewer / finding-verifier subagents run sonnet. No COUNT_FIRST line: its subagents
 *  count. The old role `pr-review-ship` still matches (back-compat for one rotation; drop after 2026-12-26). Pure. */
export const SHEPHERD_ROLE = "pr-shepherd";
const SHEPHERD_ROLES = Object.freeze([SHEPHERD_ROLE, "pr-review-ship"]);
export const isShepherd = (s) => SHEPHERD_ROLES.includes(String(s.role || "").trim().toLowerCase());
export const SHEPHERD_LINE = fleetLoadLine("shepherd", " (skill `steward` references/lease.md for an adoption)");
/** The PR sentinel's line 2 (it is a survey, so no SHIP: line and no steward; but it writes no staging ledger, so not
 *  SURVEY_LINE either): its one protocol is skill `fleet` references/sentinel.md (lib/roles.mjs fleetLoadLine). Pure. */
export const SENTINEL_LINE = fleetLoadLine("sentinel");
/** Design B (Bryce 2026-12-12; orchestrator decision 03:47Z): a hunter or planner TASK loads skill `fleet` and reads
 *  its role page, keeping the survey output rule; a groomer or retro TASK (#12728, Bryce 2026-12-16) loads it too, and
 *  its role page names its own output, so no survey clause; any other read-only TASK keeps SURVEY_LINE. Pure. */
export const SURVEY_OUTPUT = "with the output rule `.claude/skills/steward/references/labels.md` §Hunt and survey output unless this brief names another output";
/** #11896 P1: a hunter TASK's TASK: line ends on the owner/duplicate check (the planner's is its plannerTask step 2). */
export const isHunter = (s) => s.kind === "TASK" && String(s.role || "").toLowerCase() === "hunter";
export const surveyLine = (s) => {
  const k = String(s.role || "").toLowerCase();
  if (k === "hunter" || k === "planner") return fleetLoadLine(k, `, ${SURVEY_OUTPUT}`);
  return k === "groomer" || k === "retro" ? fleetLoadLine(k) : SURVEY_LINE;
};
/** A read-only TASK (auditor, hunter, planner, triage) or the sentinel: no PR lifecycle, so no skill `steward`. The
 *  shepherd is not one: it ships (SHEPHERD_LINE). Pure. */
export const isSurvey = (s) => !isShepherd(s) && ((s.kind === "TASK" && s.readOnly === true) || isSentinel(s));
/** The PR sentinel: read-only router (skill `fleet` references/sentinel.md: no GitHub write, no commit), so its brief carries no
 *  WRITE_PROBE_LINE, no ESCALATE line (it pushes nothing and owns no test) and no count-first step (it reads no code)
 *  (#10479 m1). Pure. */
export const isSentinel = (s) => /sentinel/i.test(String(s.role || ""));
/** R10 C2 (#13426): the PR sentinel ROTATES at an absolute cap instead of compacting in place (D-068, #12757): its
 *  cost tracked context, not events (125.6M and 90.2M cache-read tokens bought ~8 lines), and the handover list
 *  (#13081 A-R9) makes a rotation cheap. Still absolute, never `start+<N>k` (start+120k fired 3 min into a launch,
 *  #12757). D-#13836: the cap and its bounds move with the window: SENTINEL_STOP_AT is fleet-roles.json
 *  `context.caps.sentinel` (245k on the 400k pin: autocompactK 285k − 2 × marginK), the ceiling is autocompactK −
 *  marginK so it fires before a compaction, and the floor leaves a first reconcile room (30k) above the first turn. */
const SENTINEL_CTX = (() => {
  try { return JSON.parse(fs.readFileSync(new URL("../../tests/data/fleet-roles.json", import.meta.url), "utf8")).context || {}; } catch { return {}; }
})();
export const SENTINEL_STOP_AT = SENTINEL_CTX.caps?.sentinel || "170k";
export const SENTINEL_STOP_MIN_K = (SENTINEL_CTX.firstTurnK?.sentinel ?? 100) + 30;
export const SENTINEL_STOP_MAX_K = Number.isFinite(SENTINEL_CTX.autocompactK) ? SENTINEL_CTX.autocompactK - (SENTINEL_CTX.marginK ?? 20) : 190;
/** #12757: a sentinel's SCOPE reads the board through `sentinel-reconcile --board`'s act lines; a scope that pipes the
 *  full `pr-board --json` into the session (the first reconcile of ~20 PRs spent its whole cap) is refused. Pure. */
/** R10 C4 (#13426): a groomer launches only on drift, and its SCOPE is that list: the issues `ready-sweep.mjs --json`
 *  reads as drifted or stale (or covered by a merged PR), named `#<n>`, never "every ready issue" (groom-ready-1217c:
 *  40 verifier spawns, 0 acts). Pure. */
export function groomerScopeProblem(s) {
  if (capRole(s) !== "groomer") return null;
  const scope = String(s.scope || "");
  if (/\b(every|all)\b[^.;]*\bready\b/i.test(scope) || !/#\d+/.test(scope)) return "a groomer's scope is the ready-sweep drift list, named #<n> (R10 C4: launch one only when `ready-sweep.mjs --json` shows drifted or stale cites, or merged-PR coverage, > 0; never every ready issue)";
  return null;
}
export function sentinelScopeProblem(s) {
  if (!isSentinel(s) || isShepherd(s)) return null;
  const scope = String(s.scope || "");
  if (/sentinel-reconcile --board/.test(scope) && !/pr-board --json[^|;]*\|/.test(scope)) return null;
  return "a PR sentinel's scope reads only the act lines `sentinel-reconcile --board` prints, never the pr-board JSON whole (#12757; skill fleet references/sentinel.md §Reconcile)";
}
/** The spec problem for a sentinel's stopAt (null when fine or not a sentinel). Pure. */
export function sentinelStopProblem(s) {
  if (!isSentinel(s) || isShepherd(s)) return null;
  const m = /^(start\+)?(\d+)k$/.exec(String(s.stopAt || ""));
  // #13441: `compaction <N>` is the worker form; a sentinel rotates at an absolute cap, so it is refused like a relative cap.
  if (!m && !COMPACT_STOP_RE.test(String(s.stopAt || ""))) return null;
  if (m && !m[1] && Number(m[2]) >= SENTINEL_STOP_MIN_K && Number(m[2]) <= SENTINEL_STOP_MAX_K) return null;
  return `a PR sentinel rotates at an absolute cap (R10 C2, #13426): stopAt must be absolute, ${SENTINEL_STOP_MIN_K}k–${SENTINEL_STOP_MAX_K}k, under autocompact (skill fleet references/sentinel.md §Launch: "${SENTINEL_STOP_AT}"), not "${s.stopAt}"`;
}
/** #13310: per-role caps that fit the window, from fleet-roles.json `context` (Bryce 2026-12-17 ~19:52Z). */
export const CONTEXT_FILE = fileURLToPath(new URL("../../tests/data/fleet-roles.json", import.meta.url));
export function contextCaps(file = CONTEXT_FILE) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).context || null; } catch { return null; }
}
/** The cap role of a spec (or a brief's ROLE/address words): sentinel, shepherd, sync, planner, groomer, retro or worker. Pure. */
export function capRole(s) {
  if (s.capRole) return s.capRole; // `brief.mjs fit --role <r>` names the cap role outright
  if (isShepherd(s)) return "shepherd";
  if (isSentinel(s)) return "sentinel";
  if (s.kind === "SYNC" || /^sync\b/i.test(String(s.role || ""))) return "sync";
  const r = /\b(planner|groomer|retro)\b/i.exec(String(s.role || ""));
  return r ? r[1].toLowerCase() : "worker";
}
/** A STOP AT value resolved to k with `firstK` as the start; null when it does not parse. Pure. */
export function stopAtK(stopAt, firstK) {
  const m = /^(start\+)?(\d+)k$/.exec(String(stopAt || "").trim());
  return m ? Number(m[2]) + (m[1] ? firstK : 0) : null;
}
/** #13441 (D-#13441, amends D-087): a role in fleet-roles.json `context.compactStop` compacts in place and stops at its
 *  Nth compaction: `STOP AT: compaction <N> (fallback start+<M>k)`. The hooks read it: context-cap.py lets it through
 *  (no start+<N>k cap), compact-resume.mjs counts the session's compactions and prints the STOP line at the Nth. */
export const COMPACT_STOP_RE = /^compaction (\d+)\b/;
/** The text both hooks carry once they read the compaction form (the GUARD-PATCH of #13441, D-084). */
export const COMPACT_STOP_MARK = "STOP AT: compaction";
export const COMPACT_STOP_HOOKS = Object.freeze([".claude/hooks/compact-resume.mjs", ".claude/hooks/context-cap.py"]);
/** True when every hook in COMPACT_STOP_HOOKS under `root` reads the compaction form. Until then render writes the
 *  start+<N>k fallback: an unpatched compact-resume would never stop the worker. */
export function compactStopLive(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")) {
  try { return COMPACT_STOP_HOOKS.every((f) => fs.readFileSync(path.join(root, f), "utf8").includes(COMPACT_STOP_MARK)); } catch { return false; }
}
/** The STOP AT a role may carry. A compactStop role with the hooks live: `compaction <N> (fallback <cap>)`, N the
 *  spec's own `compaction <M>` when M ≤ the role's N. Otherwise the spec's own when it resolves at or under
 *  autocompactK − marginK, else the role's cap (a `compaction <N>` spec too: the start+<N>k fallback); a sentinel
 *  keeps its own absolute cap: sentinelStopProblem judges it (R10 C2). Pure given `ctx` and `live`. */
export function fitStopAt(s, ctx = contextCaps(), live = compactStopLive()) {
  const role = capRole(s);
  const cap = ctx?.caps?.[role], n = ctx?.compactStop?.[role];
  if (!ctx || role === "sentinel") return { stopAt: s.stopAt, fitted: false, role };
  const cm = COMPACT_STOP_RE.exec(String(s.stopAt || "").trim());
  if (Number.isInteger(n) && n > 0 && live) {
    const want = cm && Number(cm[1]) >= 1 && Number(cm[1]) <= n ? Number(cm[1]) : n;
    const stopAt = `compaction ${want}${cap ? ` (fallback ${cap})` : ""}`;
    return { stopAt, fitted: String(s.stopAt || "").trim() !== stopAt, role, compactStop: want, fallback: cap || null, from: s.stopAt };
  }
  if (!cap) return { stopAt: s.stopAt, fitted: false, role };
  const ceiling = ctx.autocompactK - ctx.marginK, firstK = ctx.firstTurnK?.[role] ?? 100;
  const k = stopAtK(s.stopAt, firstK);
  // R10 C5 (#13426): a retro's STOP AT never exceeds the retro cap itself (a start+170k retro brief bypassed it); the
  // lead splits the window into successors instead (skill fleet references/retro.md).
  const limit = role === "retro" ? Math.min(ceiling, stopAtK(cap, firstK) ?? ceiling) : ceiling;
  if (k != null && k <= limit) return { stopAt: s.stopAt, fitted: false, role, k, ceiling };
  return { stopAt: cap, fitted: true, role, k, ceiling, from: s.stopAt };
}
/** Retro #13753 R1: a launch is more than the first turn. 4 of 10 perf workers capped before ship at
 *  `soft 200k/200k (start 100k+100k)`: the first turn (~100k: system prompt, tool schemas, AGENTS.md, the brief) is
 *  the cap's start, and the skills the brief loads after it (steward alone ~5.5k) spend the start+N budget before any
 *  work. A role's launch is its measured firstTurnK plus each SKILL.md it loads (context.launchSkills[role] and the
 *  spec's `skills`), at context.charsPerToken; the working room is the fitted STOP AT less that launch. */
export const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.claude/skills");
const round1 = (x) => Math.round(x * 10) / 10;
/** k of context one skill's SKILL.md costs when loaded (0 with no charsPerToken or an unreadable file). */
export function skillK(name, ctx = contextCaps(), read = (p) => fs.readFileSync(p, "utf8")) {
  const cpt = Number(ctx?.charsPerToken);
  if (!(cpt > 0)) return 0;
  try { return round1(read(path.join(SKILLS_DIR, name, "SKILL.md")).length / cpt / 1000); } catch { return 0; }
}
/** The launch of a spec: { role, firstK, skills: [{ name, k }], skillsK, launchK }. Pure given `read`. */
export function launchK(s, ctx = contextCaps(), read) {
  const role = capRole(s), firstK = ctx?.firstTurnK?.[role] ?? 100;
  const names = [...new Set([...(ctx?.launchSkills?.[role] || []), ...(s?.skills || [])])];
  const skills = names.map((name) => ({ name, k: skillK(name, ctx, read) }));
  const skillsK = round1(skills.reduce((n, x) => n + x.k, 0));
  return { role, firstK, skills, skillsK, launchK: round1(firstK + skillsK) };
}
/** The working room under a spec's fitted STOP AT: budgetK − launchK, and the context.rowK rows it holds; null with
 *  no parsable cap (an orchestrator compacts in place). Pure given `read`. */
export function roomK(s, ctx = contextCaps(), read) {
  // A compactStop role (D-#13441) has no k of its own: its room is measured under the fallback cap.
  const L = launchK(s, ctx, read), fit = fitStopAt(s, ctx), stopAt = fit.stopAt;
  const budgetK = stopAtK(fit.compactStop ? fit.fallback : stopAt, L.firstK);
  if (budgetK == null) return null;
  const room = Math.max(0, Math.floor(budgetK - L.launchK)), rowK = Number(ctx?.rowK);
  return { ...L, stopAt, budgetK, roomK: room, rowK: rowK > 0 ? rowK : null, rows: rowK > 0 ? Math.floor(room / rowK) : null };
}
/** The brief's ROOM: line (null without a room). It counts the work budget, not start+N, and names the cheap CI read. */
export function roomLine(r) {
  if (!r) return null;
  const sk = r.skills.length ? ` + skills ${r.skillsK}k (${r.skills.map((x) => x.name).join(", ")})` : "";
  return `ROOM: ~${r.roomK}k of work before STOP AT (${r.stopAt} ≈ ${r.budgetK}k less the launch ~${r.launchK}k = first turn ${r.firstK}k${sk})${r.rows != null ? `, ~${r.rows} Plan rows at ${r.rowK}k` : ""}; read a red with ci-watch.mjs --once --failures-only --tests, never sed/grep re-reads of a log or a big file`;
}
/** #13441 B2: a spec's rows: its `rows: []`, else the distinct `(X1)` tags of its `task` (`(B1)`, `(E10)`, `(m2)`). Pure. */
export const ROW_TAG_RE = /\(([A-Za-z]{1,2}\d{1,2}[a-z]?)\)/g;
export function specRows(s) {
  if (Array.isArray(s?.rows)) return s.rows.map(String);
  return [...new Set([...String(s?.task || "").matchAll(ROW_TAG_RE)].map((m) => m[1]))];
}
/** The context a spec's rows cost against its role's budget (#13441 B2): firstTurnK + rows × rowK (fleet-roles.json
 *  `context.rowK`) against the k its fitted STOP AT resolves to, a compactStop role's fallback (a cap that is not `start+<N>k`/`<N>k`, or no rowK:
 *  null, not judged). `fits` is how many rows one spec of this role holds; `split` the rows chunked to fit. Pure. */
export function sizeSpec(s, ctx = contextCaps(), read) {
  const rows = specRows(s), role = capRole(s), rowK = Number(ctx?.rowK);
  if (!rows.length || !(rowK > 0)) return null;
  // R1 (#13753): the rows fit the working room, so the launch's skill loads count against the budget too. A
  // compactStop role (D-#13441) sizes against its fallback cap: the compaction form carries no k of its own.
  const L = launchK(s, ctx, read), fit = fitStopAt(s, ctx), stopAt = fit.stopAt;
  const budgetK = stopAtK(fit.compactStop ? fit.fallback : stopAt, L.firstK);
  if (budgetK == null) return null;
  const firstK = L.launchK;
  const needK = firstK + rows.length * rowK, fits = Math.max(1, Math.floor((budgetK - firstK) / rowK));
  const split = [];
  for (let i = 0; i < rows.length; i += fits) split.push(rows.slice(i, i + fits));
  return { role, rows, rowK, firstK, needK, budgetK, stopAt, fits, over: needK > budgetK, split };
}
/** The refusal line for an over-budget spec, else null. Pure. */
export function oversizeRefusal(z) {
  if (!z?.over) return null;
  return `= brief oversize — ${z.rows.length} rows × ${z.rowK}k + ${z.firstK}k launch = ${z.needK}k, past the ${z.role} budget ${z.budgetK}k (STOP AT ${z.stopAt}; tests/data/fleet-roles.json context.rowK, #13441): split into ${z.split.length} specs of ≤ ${z.fits} rows: ${z.split.map((g) => `[${g.join(", ")}]`).join(" | ")} (spec rows: […] each), or --oversize "<why>" launches it whole`;
}
/** #13441 B3: a spec's `dependsOn` issue or PR numbers (numbers or "#n"). Pure. */
export const specDeps = (s) => (Array.isArray(s?.dependsOn) ? s.dependsOn.map((x) => Number(String(x).replace(/^#/, ""))) : []);
/** The WAIT lines for the named issues and PRs still open; `error` when one is unreadable. `read(n)` → the issues/<n> JSON,
 *  which answers for both (#16676: pulls/<n> is a 404 for an issue); a pull request's carries `pull_request.merged_at`. */
export function depWaits(s, read) {
  const wait = [], notes = [];
  for (const n of specDeps(s)) {
    const r = read(n);
    if (r?.error || !r?.json) return { error: `#${n}: ${r?.error || "unread"}`, wait, notes };
    const pr = r.json.pull_request;
    if (!pr) { if (r.json.state === "open") wait.push(`WAIT #${n} — an open issue: launch once it closes (or render --no-wait)`); continue; }
    if (pr.merged_at) continue;
    if (r.json.state === "open") wait.push(`WAIT #${n} — open and unmerged: launch once it merges (or render --no-wait)`);
    else notes.push(`dependsOn #${n} closed unmerged: what it carried will not land; re-plan the spec`);
  }
  return { wait, notes };
}
/** The kinds whose session owns a PR and ends at `land`. */
export const WORKER_KINDS = Object.freeze(["ISSUE", "CONTINUE PR"]);
export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9:-]*$/;
/** skillOverrides values that forbid telling a worker to load a skill (#13538, Retro I11). */
export const WORKER_SKILL_LOAD_BLOCKED = Object.freeze(new Set(["user-invocable-only", "off"]));
/** `.claude/settings.json` skillOverrides (empty when unreadable). Pure. */
export function loadSkillOverrides(root = REPO_ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.json"), "utf8")).skillOverrides || {};
  } catch { return {}; }
}
/** One lint/spec refusal when a brief names a skill the worker cannot load. Pure. */
export const workerSkillLoadRefusal = (name, setting) =>
  `skill \`${name}\` is skillOverrides "${setting}" in .claude/settings.json: a worker brief must not tell the worker to load it (load skill / SKILLS: / Skill lines)`;
/** Skill names a brief instructs the worker to load (`load skill`, SKILLS:, or `Skill \`…\``). Reference-only
 *  mentions (`skill \`steward\` references/…`) are excluded. Pure. */
export function briefLoadSkills(text) {
  const out = [];
  const add = (raw) => {
    const n = String(raw || "").trim();
    if (SKILL_NAME_RE.test(n) && !out.includes(n)) out.push(n);
  };
  const t = String(text || "");
  for (const m of t.matchAll(/\b(?:Load|load)\s+skill\s+(?:`([^`]+)`|([a-z0-9][a-z0-9:-]*))/g)) add(m[1] || m[2]);
  for (const line of t.split("\n")) {
    if (/^SKILLS:/i.test(line)) for (const m of line.matchAll(/\bskill\s+`([^`]+)`/gi)) add(m[1]);
  }
  for (const m of t.matchAll(/\bSkill\s+(?!tool\b)(?:`([^`]+)`|([a-z0-9][a-z0-9:-]*))/g)) add(m[1] || m[2]);
  return out;
}
/** Refusals for skills named in a brief that skillOverrides blocks for workers. Pure. */
export function workerSkillLoadProblems(text, overrides = loadSkillOverrides()) {
  return briefLoadSkills(text).flatMap((name) => {
    const setting = overrides[name];
    return WORKER_SKILL_LOAD_BLOCKED.has(setting) ? [workerSkillLoadRefusal(name, setting)] : [];
  });
}
/** An ASK time this far past the clock is a wrong stamp, not skew. */
export const ASK_SKEW_MS = 60_000;
export const KINDS = Object.freeze(["ISSUE", "CONTINUE PR", "DEPLOY-RED", "TASK", "SYNC"]);
/** The kinds that end each PR at `land` (a "merged" report moment is refused for these). */
export const LAND_KINDS = Object.freeze([...WORKER_KINDS, "SYNC"]);
/** #8584 B1: the wave's ONE standing sync worker carries this tag whatever PR it started on, so `dup` finds it. */
export const SYNC_TAG = "apex:sync-worker";
/** The line a SYNC launch adds: the session stays up for the next `SYNC #<n>` message (orchestrator pick 2026-12-08 00:55Z). */
export const STANDING_LINE = "STANDING: you are this wave's one sync worker: this PR first, then each `SYNC #<n>` message the orchestrator sends, one PR at a time, until STOP AT (skill `steward` references/sync-worker.md); never a code fix: a red that is not stale-red, or a hand-written conflict, goes back as `HANDBACK #<n> <why>`";
export const SLUG_RE = /^[a-z0-9-]+$/;
/** The default MESSAGE ME ONLY WHEN moments. A worker ends at `land` and never sees the merge (#7409, #7472). */
export const DEFAULT_REPORT = Object.freeze(["blocked", "refused (facts only)", "a decision is needed", "land added (PR open; GitHub merges)", "handing off"]);
export const TIP_STATES = Object.freeze(["green", "red", "paused"]);
export const STOP_AT_RE = /^STOP AT:\s*(start\+\d+k|\d+k|compaction \d+)\b/m;
export const TIP_RE = /^TIP:\s*(green|red|paused)\b/m;
/** The lines a brief must carry, as [label, regex]; order is print order. */
export const REQUIRED = Object.freeze([
  ["address line (ISSUE <n> | CONTINUE PR <n> | DEPLOY-RED <run id> | TASK <slug> | SYNC <pr>)", /^(?:(?:ISSUE|CONTINUE PR|DEPLOY-RED|SYNC) \d+\b|TASK [a-z0-9-]+(?![\w-]))/m],
  ["ROLE:", /^ROLE:\s*\S/m],
  ["SCOPE:", /^SCOPE:\s*\S/m],
  ["OWNED:", /^OWNED:\s*\S/m],
  ["FORBIDDEN:", /^FORBIDDEN:\s*\S/m],
  ["HUMAN STEPS:", /^HUMAN STEPS(?: ARRANGED)?:\s*\S/m],
  ["TIP: green|red|paused (the deploy tip's state at launch)", TIP_RE],
  ["STOP AT: start+<N>k or compaction <N> (context-cap.py reads these forms)", STOP_AT_RE],
  ["MESSAGE ME ONLY WHEN:", /^MESSAGE ME ONLY WHEN:\s*\S/m],
]);

/** The models a launch may name (or a `claude-…` id); any role may take any of them (#10182; skill `dispatcher` §Model
 *  choice says which fits which task). */
export const MODELS = Object.freeze(["inherited", "opus", "sonnet", "haiku", "fable"]);
/** The model a launch passes to create_session: the spec's, else its role row's (`sync`: sonnet), else inherited. Pure. */
export const modelOf = (s, env = null) => String(s.model || env?.model || "inherited").trim();
/** Opus-tier: the inherited model (the orchestrator's own, Opus) or an explicit opus. Pure. */
export const isOpusTier = (model) => model === "inherited" || /opus/.test(String(model));
/** Below Opus: a sonnet or haiku launch (or such a claude-… id); fable is unmeasured, not ranked (#10182). Pure. */
export const isBelowOpus = (model) => /sonnet|haiku/.test(String(model));
/** A pick that needs a spec `modelWhy`: not Opus-tier and not the role row's own model (#10182 m1). Pure. */
export const needsModelWhy = (s, env = null) => { const m = modelOf(s, env); return !isOpusTier(m) && m !== env?.model; };
/** The sent brief's ESCALATE line for a launch below Opus with no role-row escalation of its own (#10182 m1). */
export const MODEL_ESCALATE = "you run below Opus: at a STOP, a second red on the same test, or a hook or classifier denial, push nothing more; hand back to the orchestrator (send_message `HANDBACK #<n> <why>`) for a relaunch on the inherited model";
/** The sent brief's `MODEL: <model> — <why>` line (null when the spec and its role name no model): the worker knows its
 *  tier. Pure. */
export function modelLine(s, env = null) {
  const m = modelOf(s, env);
  if (!namesModel(s, env)) return null;
  const why = String(s.modelWhy || "").trim() || (m === env?.model ? `the ${env.role} role's model (tests/data/fleet-roles.json)` : m === "inherited" ? INHERITED_WHY : "");
  return `MODEL: ${m}${why ? ` — ${why}` : ""}`;
}
/** #10551: a launch names its model: the spec's own `model` (inherited included), or its role row's. Pure. */
export const namesModel = (s, env = null) => Boolean(String(s?.model || "").trim() || env?.model);
/** The MODEL line's why for an explicit inherited pick. */
export const INHERITED_WHY = "the orchestrator's own model (Opus-tier)";
/** #10551: `render` refuses a spec that names no model, so every sent brief carries a `MODEL:` line. */
export const NO_MODEL = '= brief no-model — the spec names no model: set "model" (inherited, sonnet, …; skill dispatcher §Model choice) so the sent brief carries a MODEL: line (#10551)';
/** An OWNED path that is prose: under docs/ or a .md file. Pure. */
export const isDocsPath = (p) => { const s = String(p).replace(/^\.\//, ""); return s.startsWith("docs/") || /\.md$/i.test(s); };
export const DOCS_MODEL_WHY = "every OWNED path is under docs/ or ends in .md: docs-only fits sonnet (skill dispatcher §Model choice, #10551)";
/** #10551: the model `spec`/`launch` proposes when the spec and its role name none: sonnet (with its why) when every
 *  OWNED path is prose, else inherited. Pure. */
export function proposeModel(spec, env = null) {
  if (namesModel(spec, env)) return spec;
  const owned = spec.owned || [];
  return owned.length && owned.every(isDocsPath) ? { ...spec, model: "sonnet", modelWhy: DOCS_MODEL_WHY } : { ...spec, model: "inherited" };
}
/** A spec's environment role: `env`, else `sync` for a SYNC launch, else `worker`. */
export const envRoleOf = (s) => s.env || (s.kind === "SYNC" ? "sync" : "worker");
/** A role to its environment, as lib/roles.mjs resolveRole, except a row with `env` (the `sync` role, #8584 B1; `planner`, #10219) runs
 *  in that role's environment and adds its own `model` and `escalate`. Null when unknown. Pure. */
export function roleEnv(nameOrRole, roles = loadRoles()) {
  const k = String(nameOrRole ?? "").trim(), row = Object.hasOwn(roles, k) ? roles[k] : null;
  if (!row?.env) return resolveRole(k, roles);
  const base = roles[row.env]?.env ? null : resolveRole(row.env, roles);
  if (!base) return null;
  return { ...base, role: k, permissionMode: row.permissionMode || base.permissionMode, model: row.model || "inherited", escalate: row.escalate || "" };
}
/** The repository every launch checks out (create_session source_url, #9189 F4). */
export const REPO_URL = "https://github.com/brycejmurrin/f1-game";
/** Tools a worker may call without a prompt: its one report (#9189 F8). */
export const EXTRA_ALLOWED_TOOLS = Object.freeze(["mcp__claude-code-remote__send_message"]);
/** Resolve OWNED paths and Git pathspecs against the same protected-path policy as the merge gate. */
export function attendedPaths(owned = []) {
  const protectedPaths = new Set();
  const scopes = [];
  for (const value of owned || []) {
    const file = path.posix.normalize(String(value).replace(/\\/g, "/")).replace(/\/$/, "") || ".";
    if (path.posix.isAbsolute(file) || /^(?:\.\.(?:\/|$)|:|[a-z]:)/i.test(file) || isProtectedConfigPath(file) || isProtectedConfigPath(`${file}/`)) {
      protectedPaths.add(file);
    } else {
      const wildcard = file.search(/[*?\[]/);
      // Expand a directory wildcard from its fixed parent; the intended leaf may be a new, untracked file.
      const parent = file.slice(0, file.lastIndexOf("/", wildcard) + 1);
      scopes.push(wildcard >= 0 && wildcard < file.lastIndexOf("/") ? parent || "." : file);
    }
  }
  if (scopes.length) {
    const tracked = gitRun(["ls-files", "-z", "--", ...scopes], { trim: false });
    const matches = tracked.code === 0 ? tracked.out.split("\0").filter(isProtectedConfigPath) : scopes;
    for (const file of matches) protectedPaths.add(file);
  }
  return [...protectedPaths];
}
/** Is an OWNED entry a directory or wildcard pathspec (not one file)? A trailing `/`, a glob character, or a directory on
 *  disk. Pure given `isDir`. */
export const isDirEntry = (p, isDir = (f) => { try { return fs.statSync(path.join(REPO_ROOT, f)).isDirectory(); } catch { return false; } }) =>
  /\/$/.test(p) || /[*?\[]/.test(p) || isDir(p);
/** The tracked files one directory or wildcard pathspec names (`git ls-files`); [] when none or git fails. */
export function lsOwned(spec) {
  const r = gitRun(["ls-files", "-z", "--", spec], { trim: false });
  return r.code === 0 ? r.out.split("\0").filter(Boolean) : [];
}
/** Each OWNED entry with the files it names (#12576): a file entry is itself; a directory or wildcard entry is its
 *  tracked files (`ls`), or itself when it names none yet (a new directory). Pure given `ls` and `isDir`. */
export function expandOwned(owned = [], { ls = lsOwned, isDir } = {}) {
  return (owned || []).map((p) => String(p).replace(/^\.\//, "")).map((entry) => {
    if (!isDirEntry(entry, isDir)) return { entry, files: [entry] };
    const files = ls(entry);
    return { entry, files: files.length ? files : [entry] };
  });
}
export const ADMIT_ENV = "APEX_ADMIT";
/** The admit count the caller passed: --admit=<n> / --admit <n> (a bare number or status-board's `admit N (…)` line),
 *  else $APEX_ADMIT; null when neither (no gate), NaN when unreadable. Pure. */
export function admitArg(argv, env = {}) {
  const i = argv.findIndex((a) => a === "--admit" || a.startsWith("--admit="));
  const v = i < 0 ? env[ADMIT_ENV] : argv[i].includes("=") ? argv[i].slice(8) : argv[i + 1];
  if (v == null || String(v).trim() === "") return i < 0 ? null : NaN;
  const m = /^\s*(?:admit\s+)?(\d+)\b/i.exec(String(v));
  return m ? Number(m[1]) : NaN;
}
/** #10511 H8-2: the TASK roles the D-059 intake pause stops (they file new batches), matched in the role or slug. */
export const INTAKE_ROLES_RE = /\b(?:hunt|survey|plan)/i;
/** Is a spec an intake TASK (a hunter, surveyor or planner)? Pure. */
export const isIntakeTask = (s) => s?.kind === "TASK" && !isShepherd(s) && INTAKE_ROLES_RE.test(`${s.role || ""} ${s.slug || s.number || ""}`);
const overridden = (o) => !!(o && String(o.words || "").trim() && String(o.at || "").trim());
/** #13312 m3 (D-#13312): the batch count an admitOverride names: its `count` (a positive integer), else `up to N
 *  batch(es)` in Bryce's words; null when it names none. Pure. */
export function overrideCount(o) {
  if (!overridden(o)) return null;
  if (o.count != null) return Number.isInteger(o.count) && o.count > 0 ? o.count : null;
  const m = /\bup\s+to\s+(\d{1,3})\s+(?:new\s+)?batch(?:es)?\b/i.exec(String(o.words));
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}
/** The refusal for an intake override that names no count (#13312 m3, D-#13312). */
export const OVERRIDE_UNCOUNTED = "= brief override-uncounted — an admitOverride on a hunter, surveyor or planner TASK must name a count: \"up to N batches\" in Bryce's words, or count: N (D-#13312, #13312)";
/** #16676 (#16494 row 2): the batches live planning sessions may still file: for each `list_sessions` row at work, its
 *  `apex:cap-<n>` tag (launchTags; PLANNER_CAP with none),
 *  whose TASK slug (its `apex:task-<slug>` tag, else its `TASK <slug>` title) is a planner's, less the open batches whose
 *  body names that slug (`Planned by \`<slug>\``). A review_ready row ended its turn: it adds nothing. Pure.
 *  @returns {{ pending: number, slugs: string[] }} the sessions with room left */
export function livePlanners(sessions = [], batches = []) {
  const left = new Map();
  for (const s of sessions) {
    if (!isLive(s) || normalizeSessionBucket(s.status_bucket) === "review_ready") continue;
    const tag = (s.tags || []).find((t) => /^apex:task-/.test(t));
    const slug = tag ? tag.slice("apex:task-".length) : (/(?:^|\W)TASK\s+([a-z0-9-]+)/.exec(String(s.title || "")) || [])[1];
    if (!slug || !/^plan(?:ner)?(?:-|$)/.test(slug)) continue;
    const filed = batches.filter((b) => new RegExp(`(?<![\\w-])${slug}(?![\\w-])`).test(String(b?.body || ""))).length;
    const capTag = (s.tags || []).map((t) => /^apex:cap-(\d+)$/.exec(t)).find(Boolean), cap = capTag ? Number(capTag[1]) : PLANNER_CAP;
    if (filed < cap) left.set(slug, cap - filed);
  }
  return { pending: [...left.values()].reduce((a, b) => a + b, 0), slugs: [...left.keys()] };
}
const pendingText = (live) => (live?.pending ? `, and up to ${live.pending} more from ${live.slugs.length} live planning session(s) (${live.slugs.join(", ")})` : "");
/** The admit gate (orchestrator-brief §Launch precedence row 3): null when the launch may go, else the refusal line.
 *  Only an ISSUE, or a CONTINUE PR that is neither a redFix nor a finisher (#15511), waits at admit 0.
 *  An intake TASK (hunt, survey, planner)
 *  fails closed (D-#13312): it refuses on an unread `openBatches` (null), on an admitOverride that names no count, and
 *  while `openBatches`, plus what live planners may still file (`live`, livePlanners), >= INTAKE_PAUSE_AT (D-059,
 *  #10511 H8-2) unless a counted admitOverride lifts it. Pure. */
export function admitRefusal(spec, admit, { openBatches = null, live = null } = {}) {
  if (isIntakeTask(spec)) {
    if (!Number.isInteger(openBatches)) return `= brief intake-unread — the open \`batch\` count could not be read: the D-059 intake gate fails closed (D-#13312); retry when GitHub answers`;
    if (spec.admitOverride && overrideCount(spec.admitOverride) == null) return OVERRIDE_UNCOUNTED;
    if (openBatches + (live?.pending || 0) >= INTAKE_PAUSE_AT && !overridden(spec.admitOverride))
      return `= brief intake-paused — ${openBatches} open \`batch\` issues${pendingText(live)} (D-059 pauses intake at ${INTAKE_PAUSE_AT}): no hunter, surveyor or planner TASK launches unless Bryce says so; quote his words, time and a count as admitOverride: { "words": "… up to N batches", "at": "…" } (--admit-override on \`spec --planner\`)`;
  }
  if (admit !== 0 || !WORKER_KINDS.includes(spec.kind) || (spec.kind === "CONTINUE PR" && (spec.redFix === true || spec.finisher === true))) return null;
  if (overridden(spec.admitOverride)) return null;
  return `= brief admit-refused — status-board reads admit 0: launch only red-fix CONTINUE PRs (redFix: true), finisher CONTINUE PRs (finisher: true and finishLine: what is left to do), DEPLOY-RED and read-only TASKs, unless Bryce says so; quote his words and time as admitOverride: { "words": "…", "at": "…" } (#9189 F5)`;
}
/** The quota states that gate a launch (the rate-limit status the caller passes; opt-in). */
export const QUOTA_GATED = Object.freeze(["allowed_warning", "rejected"]);
export const QUOTA_ENV = "APEX_QUOTA";
/** The quota state the caller passed: --quota=<s> / --quota <s>, else $APEX_QUOTA; "" when neither (no gate). Pure. */
export function quotaState(argv, env = {}) {
  const i = argv.findIndex((a) => a === "--quota" || a.startsWith("--quota="));
  const v = i < 0 ? env[QUOTA_ENV] : argv[i].includes("=") ? argv[i].slice(8) : argv[i + 1];
  return String(v || "").trim().toLowerCase();
}
/** The quota gate: null when the launch may go, else the refusal line. Pure. */
export function quotaRefusal(spec, state) {
  if (!QUOTA_GATED.includes(state)) return null;
  const o = spec.quotaOverride;
  if (o && String(o.words || "").trim() && String(o.at || "").trim()) return null;
  return `= brief quota-refused — the rate limit reads ${state}: launch nothing new unless Bryce says so; quote his words and time as quotaOverride: { "words": "…", "at": "…" } (#8502 item 10)`;
}

const TAG_HEAD = Object.freeze({ "ISSUE": "issue", "CONTINUE PR": "pr", "DEPLOY-RED": "deploy-red", "TASK": "task" });
export const sessionTag = (kind, n) => (kind === "SYNC" ? SYNC_TAG : `apex:${TAG_HEAD[kind] || "pr"}-${n}`);
/** A launch's tags: its address, and a planner's intake cap, which livePlanners reads back from the session list. Pure. */
export const launchTags = (s) => [sessionTag(s.kind, specId(s)), ...(Number.isInteger(s.intakeCap) ? [`apex:cap-${s.intakeCap}`] : [])];
/** Retro r2 row 3: a denied sanctioned write found late cost 36 relabels and 2 syncs. Every brief. */
export const WRITE_PROBE_LINE = "WRITES: probe ONE sanctioned write first (your claim, label or draft PR); report a classifier or hook denial to the orchestrator at once, never re-word and retry.";
/** Retro r2 row 3: a ship relayed by cross-session message was denied as unrequested. Worker briefs. */
export const SHIP_LINE = "SHIP: you ship your own PR (ship-pr, ready, `land`); a ship relayed to you by message is denied as unrequested.";

/** Is this spec a carve (moved code)? `carve: true`, or the role or task names one. Pure. */
export const isCarve = (s) => s?.carve === true || (s?.carve !== false && /\bcarve/i.test(`${s?.role || ""} ${s?.task || ""}`));
const TEST_DIR = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), "tests/unit");
/** The unit test files and their text (what `carveTests` searches). */
export function unitTests(dir = TEST_DIR) {
  try { return fs.readdirSync(dir).filter((f) => /\.test\.mjs$/.test(f)).map((f) => ({ file: `tests/unit/${f}`, text: fs.readFileSync(path.join(dir, f), "utf8") })); } catch { return []; }
}
/** The tests that name an owned source file (its repo path, or its basename): a carve's moved code is pinned there.
 *  Pure given `tests` ([{file, text}]). */
/** Roster and hub files nearly every test names: never a reason to widen a carve's OWNED (#9584 field row 4). */
export const CARVE_HUBS = ["tools/manifest.cjs", "tests/groups.json", "types/game-ctx.d.ts"];
const bare = (p) => String(p).replace(/^\.\//, "");
/** The source files an OWNED list names, its directories expanded: no test, no hub. */
const ownedSources = (owned, expand) => expandOwned(owned, expand).flatMap((e) => e.files)
  .filter((p) => /\.(m?js|cjs)$/.test(p) && !/^tests\//.test(p) && !CARVE_HUBS.includes(p));
export function carveTests(owned = [], tests = unitTests(), expand = {}) {
  const src = ownedSources(owned, expand);
  const needles = [...new Set(src.flatMap((p) => [p, path.basename(p)]))];
  return tests.filter((t) => needles.some((n) => t.text.includes(n))).map((t) => t.file).filter((f) => !owned.includes(f));
}
/** The carve's OWNED widening: the branch's ratchet fragment, then the tests naming a moved file (at most `max`,
 *  else a pointer to them). Pure given `tests`. */
export function carveOwned(s, tests = unitTests(), max = 12) {
  const frag = `tests/data/ratchets.d/${fragmentName(s.branch) || "<your branch, / as -->.json"}`;
  const t = carveTests(s.owned, tests);
  const extra = [frag, ...(t.length > max ? [...t.slice(0, max), `(+${t.length - max} more tests naming an owned file)`] : t)];
  return extra.filter((x) => !(s.owned || []).includes(x));
}
/** Retro R10 A8: any PR worker's OWNED widening, the unit tests that name an owned source file by its repo path
 *  (not its basename: a carve moves code, a plain edit does not), at most `max`, else a pointer. Pure given `tests`. */
export function ownedTests(s, tests = unitTests(), max = 12, expand = {}) {
  const owned = s.owned || [], src = ownedSources(owned, expand);
  if (!src.length) return [];
  const t = tests.filter((x) => src.some((p) => x.text.includes(p))).map((x) => x.file).filter((f) => !owned.includes(f));
  return t.length > max ? [...t.slice(0, max), `(+${t.length - max} more tests naming an owned file)`] : t;
}
/** #16676 (#16591 row 17): the docs the unit tests pin to an owned source file: a `.md` path quoted in a test that names
 *  the file, whose own text names the file too. At most `max`, else a pointer. AGENTS.md (its byte cap is stated by hand),
 *  the `.agents/` mirror and config paths (a config-ok the brief would not predict) are left out. Pure given `tests` and `read`. */
export function pinnedDocs(s, tests = unitTests(), max = 12, expand = {}, read = (p) => { try { return fs.readFileSync(path.join(REPO_ROOT, p), "utf8"); } catch { return ""; } }) {
  const owned = s.owned || [], src = ownedSources(owned, expand), out = new Set();
  for (const t of tests) {
    const named = src.filter((p) => t.text.includes(p));
    if (!named.length) continue;
    for (const [, d] of t.text.matchAll(/["'`](?:\.{1,2}\/)*((?:[\w.-]+\/)*[\w.-]+\.md)["'`]/g)) {
      if (out.has(d) || owned.includes(d) || d === "AGENTS.md" || d.startsWith(".agents/") || isConfigPath(d)) continue;
      const text = read(d);
      if (named.some((p) => text.includes(p))) out.add(d);
    }
  }
  const docs = [...out].sort();
  return docs.length > max ? [...docs.slice(0, max), `(+${docs.length - max} more docs those tests pin)`] : docs;
}
/** Is the file in this checkout, or on the deploy tip this checkout last fetched? */
const inTree = (p) => fs.existsSync(path.join(REPO_ROOT, p))
  || spawnSync("git", ["cat-file", "-e", `origin/${DEPLOY}:${p}`], { cwd: REPO_ROOT, stdio: "ignore" }).status === 0;
/** #16676 (#16591 row 17): the OWNED files that do not exist and that the spec's `new: []` does not mark. Not judged: a
 *  directory, a wildcard or a `<placeholder>`, a PR's own fragments, and a CONTINUE PR or SYNC (its branch may hold the
 *  file already). Pure given `exists`. */
export function missingOwned(s, exists = inTree) {
  if (["CONTINUE PR", "SYNC"].includes(s?.kind)) return [];
  const fresh = (s?.new || []).map(bare);
  return (s?.owned || []).map(bare).filter((p) => /^[\w./-]*[\w-]$/.test(p) && /[./]/.test(p) && !/^(?:docs\/changelog\.d|tests\/data\/ratchets\.d)\//.test(p)
    && !fresh.includes(p) && !exists(p));
}
/** The word must mark the PATH: `new \`p\``, `one new test file \`p\``, `new \`a\`, \`p\``; never "a new line in \`p\`" or "no new". */
const NEW_NOUN = "(?:\\s+(?:(?:unit|test|js|docs?)\\s+)?(?:file|module|test|doc|page)s?)?";
const NEW_BEFORE = new RegExp(`(?<!\\b(?:no|not|never)\\s+(?:an?\\s+)?)\\bnew${NEW_NOUN}:?\\s*(?:\`[^\`\\n]+\`(?:,\\s*(?:and\\s+)?|\\s+and\\s+))*\`?$`, "i");
const NEW_AFTER = new RegExp(`^\`?\\s*\\((?:(?:both|all|an?|one)\\s+)?(?:new${NEW_NOUN}|created?(?:\\s+(?:it|this|file))?)\\s*[),;:]`, "i");
/** The derived OWNED files an issue body marks as new (`one new \`path\``, `\`path\` (new)`), or never names (a test
 *  specFromIssue implied from the Done-when). Pure. */
export function newInBody(owned, body) {
  const text = String(body || "");
  return owned.filter((p) => {
    const at = [];
    for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + p.length)) at.push(i);
    return !at.length || at.some((i) => NEW_BEFORE.test(text.slice(Math.max(0, i - 300), i)) || NEW_AFTER.test(text.slice(i + p.length)));
  });
}
/** A carve that adds a js/ file (absent on disk) and asserts a bare "No ratchet raise": refused (R1-6, d05dd1ae). */
export function carveRatchetProblem(s, exists = (p) => fs.existsSync(path.join(REPO_ROOT, p)), expand = {}) {
  if (!isCarve(s)) return null;
  // A directory entry counts by its files; a js/ directory not on disk yet adds files too (#12576).
  const added = expandOwned(s.owned, expand).flatMap((e) => e.files)
    .filter((p) => (/^js\/.*\.js$/.test(p) || (/^js\//.test(p) && isDirEntry(p, () => false))) && !exists(p));
  const text = [s.scope, s.task, s.state, s.evidence, ...(s.humanSteps || [])].join(" ");
  if (!added.length || !/no ratchet raise/i.test(text) || /eagerCodeBytes|\blazy\b/i.test(text)) return null;
  return `a carve that adds ${added.join(", ")} asserts "No ratchet raise": a new js/ file is eager until the manifest says lazy; name its eagerCodeBytes booking in the branch fragment (or say it loads lazy)`;
}

/** Retro r2 row 16: AGENTS.md's byte cap (tests/unit/agent-config.test.mjs) and its headroom now. */
export function agentsHeadroom(root = REPO_ROOT) {
  try {
    const cap = JSON.parse(fs.readFileSync(path.join(root, "tests/data/agent-config-budgets.json"), "utf8")).agentsMdBytes;
    return cap - fs.statSync(path.join(root, "AGENTS.md")).size;
  } catch { return NaN; }
}
const ownsAgents = (owned) => (owned || []).some((p) => String(p).replace(/^\.\//, "") === "AGENTS.md");
export const HEADROOM_RE = /^AGENTS\.md HEADROOM:\s*-?\d+/m;

/** The live tip from the newest deploy-branch pages.yml run: { state, sha, run, why } or null (unread / running).
 *  `run` is that run's row. Pure. */
export function liveTip(run) {
  if (!run || run.status !== "completed") return null;
  const state = run.conclusion === "success" ? "green" : "red";
  return { state, sha: run.head_sha || "", run: run.id, why: `pages.yml run ${run.id} ${run.conclusion}` };
}
/** #14039 m3: every spec field (dotted path) whose text carries an unexpanded `$(`: a brief built from a shell heredoc
 *  that never ran its substitution would send the literal command as task text. Pure. */
export function unexpandedShellFields(spec, at = "") {
  if (typeof spec === "string") return spec.includes("$(") ? [at || "spec"] : [];
  if (!spec || typeof spec !== "object") return [];
  return Object.entries(spec).flatMap(([k, v]) => unexpandedShellFields(v, at ? `${at}.${k}` : k));
}

/** #14039 m3: the live STATE parts of a CONTINUE PR or SYNC brief, read at render from the open pulls: the PR's
 *  Hand-off lease and any open train whose manifest carries it. `pulls` = open PR rows (body, head). Pure. */
export function liveStateParts(spec, pulls = []) {
  if (!["CONTINUE PR", "SYNC"].includes(spec?.kind)) return [];
  const n = Number(spec.number), out = [];
  const pr = pulls.find((p) => p.number === n);
  if (!pr) return [`live: PR #${n} not open`];
  const { owner, until } = handoffLease(pr.body);
  out.push(`live lease: ${owner}${until ? ` until ${until}` : ""}`);
  for (const t of pulls) {
    const car = trainManifest(t.body)?.cars.find((c) => c.pr === n);
    if (car) out.push(`live train: #${t.number} carries #${n} at ${car.head.slice(0, 7)} (never push while it runs)`);
  }
  return out;
}

/** #16676 (#16591 row 14): the WAIT line while another owner's lease still holds a CONTINUE PR's pull request, else null:
 *  `gh-body --adopt` refuses until it ends. Only a `cloud:` lease holds by time alone: a Codex, Cursor
 *  or Grok one can be adoptable while ahead (quiet, host-out, foreign-green: steward lease.md), which `--adopt` judges. A
 *  released, landing, parked or lapsed lease and an owner the saved `sessions` read archived hold nothing. Pure. */
export function leaseHold(spec, pulls = [], { now = Date.now(), sessions = [] } = {}) {
  const pr = spec?.kind === "CONTINUE PR" && pulls.find((p) => p.number === Number(spec.number));
  if (!pr) return null;
  const { owner, until } = handoffLease(pr.body), key = leaseOwnerKey(owner);
  const labels = (pr.labels || []).map((l) => (typeof l === "string" ? l : l?.name));
  if (leaseState({ owner, until, labels }, now) !== "live" || !/^cloud:/i.test(key)) return null;
  if (sessions.some((s) => s?.id && isArchived(s) && leaseOwnerKey(s.id) === key)) return null;
  return `WAIT PR #${pr.number} — ${owner} holds it until ${until}: an adoption is refused before then; launch after it, once the owner releases it, or with a --sessions page that reads the owner archived (or render --no-wait)`;
}

/** The spec with the live STATE parts appended (a stale spec STATE stays, the live read follows it). Pure. */
export function withLiveState(spec, parts) {
  if (!parts.length) return spec;
  return { ...spec, state: [spec.state, ...parts].filter(Boolean).join("; ") };
}

/** The spec with its tip replaced by the live one; `warn` names a difference. Pure. */
export function withLiveTip(spec, live) {
  if (!live) return { spec, warn: null };
  const was = spec.tip || {};
  const differs = was.state !== live.state || (was.sha && live.sha && !String(live.sha).startsWith(String(was.sha).slice(0, 7)));
  const note = live.state === "green" ? (was.state === "green" ? was.note : "") : (was.state === live.state && was.note) || `live ${live.why}: a DEPLOY-RED fix lands first; work on, and sync onto the tip once it does`;
  const tip = { state: live.state, sha: live.sha || was.sha, ...(note ? { note } : {}) };
  return { spec: { ...spec, tip }, warn: differs ? `the spec's tip (${was.state || "?"}${was.sha ? ` ${String(was.sha).slice(0, 8)}` : ""}) differs from the live tip (${live.state} ${String(live.sha).slice(0, 8)}, ${live.why}): TIP printed live` : null };
}
/** The newest deploy-branch pages.yml run over the API (null on an error). */
export function readTipRun({ api = ghApi } = {}) {
  const r = api(`actions/workflows/pages.yml/runs?branch=${encodeURIComponent(DEPLOY)}&per_page=1`);
  return r?.error ? null : r?.json?.workflow_runs?.[0] || null;
}

/** The newest deploy-branch pages.yml run with a verdict (`spec`: a building tip still has a last verdict); a
 *  cancelled or skipped run is no verdict (AGENTS.md rule 8), so it is passed over. Null on an error or none. */
export function readDoneTipRun({ api = ghApi } = {}) {
  const r = api(`actions/workflows/pages.yml/runs?branch=${encodeURIComponent(DEPLOY)}&status=completed&per_page=10`);
  return r?.error ? null : (r?.json?.workflow_runs || []).find((x) => ["success", "failure", "timed_out"].includes(x.conclusion)) || null;
}

/** The address id: a TASK's slug (`slug`, else `number`), every other kind's number. Pure. */
export const specId = (s) => (s.kind === "TASK" ? (s.slug ?? s.number) : s.number);
export const address = (kind, n) => `${kind} ${n}`;

/** Human steps the owned paths predict. A directory entry is judged by its files (#12576): PROTECTED names each
 *  protected file in it, routine and ratchet name the entry. Pure given `expand` ({ ls, isDir }). */
export function predictSteps(owned = [], { attended = false, expand = {} } = {}) {
  const entries = expandOwned(owned, expand);
  const isRoutine = (f) => isConfigPath(f) && !isProtectedConfigPath(f);
  const prot = [...new Set(entries.flatMap((e) => e.files.filter(isProtectedConfigPath)))];
  const routine = entries.filter((e) => e.files.some(isRoutine)).map((e) => e.entry);
  const ratchet = entries.filter((e) => e.files.some((f) => RATCHET_FILE.test(f))).map((e) => e.entry);
  const out = [];
  if (routine.length) out.push(`config-ok (routine: ${routine.join(", ")}): the orchestrator adds it after reading the diff; send the head sha once pushed`);
  if (prot.length) out.push(attended
    ? `PROTECTED (${prot.join(", ")}): make the edit; Bryce's own config-ok tap on the PR covers it (#12302)`
    : `PROTECTED (${prot.join(", ")}): only Bryce's own config-ok tap covers it; propose the change instead of making it`);
  if (ratchet.length) out.push(`ratchet-raise (${ratchet.join(", ")}): Bryce's own click; send the raise and its CEILING-HISTORY reason`);
  return out;
}

/** The spec's list fields and the shape each must have (#8055: `"humanSteps": "none predicted"` crashed render). */
export const LIST_FIELDS = Object.freeze(["owned", "forbidden", "humanSteps", "report", "skills", "rows", "new"]);
/** Shape problems: a non-list where a list of strings is expected, a non-object tip. Checked before anything reads
 *  the spec, so a wrong shape is a usage error naming the field (exit 2), never a TypeError. Pure. */
export function specShapeProblems(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return ["spec must be a JSON object"];
  const p = [];
  for (const k of LIST_FIELDS) {
    if (s[k] == null) continue;
    if (!Array.isArray(s[k])) p.push(`${k} must be a list of strings (got ${typeof s[k]}${typeof s[k] === "string" ? ` "${s[k].slice(0, 40)}"` : ""}); e.g. "${k}": [${k === "humanSteps" ? "" : '"…"'}]`);
    else if (s[k].some((x) => typeof x !== "string")) p.push(`${k} must be a list of strings (an item is not a string)`);
  }
  if (s.tip != null && (typeof s.tip !== "object" || Array.isArray(s.tip))) p.push('tip must be an object: { "state": "green"|"red"|"paused", "sha": "…", "note": "…" }');
  if (s.dependsOn != null && (!Array.isArray(s.dependsOn) || s.dependsOn.some((x) => !/^#?\d{1,7}$/.test(String(x))))) p.push('dependsOn must be a list of issue or PR numbers: "dependsOn": [13437]');
  return p;
}

/** An ASK time as epoch ms: `YYYY-MM-DD[ T]HH:MM[:SS][Z|UTC|±HH:MM]` (no zone reads as UTC) or a bare date; NaN for
 *  anything else ("now", "~00:35Z"), which is then not judged. Pure. */
export function parseAskAt(v) {
  const m = /(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?)?/i.exec(String(v ?? ""));
  if (!m) return NaN;
  const zone = !m[3] || /^(z|utc)$/i.test(m[3]) ? "Z" : m[3].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const hm = m[2] || "00:00";
  return Date.parse(`${m[1]}T${hm.indexOf(":") === 1 ? `0${hm}` : hm}${zone}`);
}
/** The UTC stamp `render` writes for askAt: "now". Pure. */
export const stampUtc = (now) => `${new Date(now).toISOString().slice(0, 16).replace("T", " ")}Z`;
/** The spec with askAt: "now" replaced by the clock's UTC stamp; any other askAt (or none) is left as it is. Pure. */
export const stampAskAt = (s, now) => {
  if (!s) return s;
  const out = s.askAt === "now" ? { ...s, askAt: stampUtc(now) } : s;
  return out.grant?.at === "now" ? { ...out, grant: { ...out.grant, at: stampUtc(now) } } : out;
};
const futureAsk = (v, now) => { const t = parseAskAt(v); return Number.isFinite(t) && t > now + ASK_SKEW_MS; };
const ASK_FUTURE = (v) => `askAt is in the future: stamp it with date -u (got "${v}"; or askAt: "now")`;
const NO_HATCH = "`allow-protected` in a brief: the classifier refuses that hatch in a worker; name the session Bryce must type in, or post a patch with needs-decision";
const NO_MERGED = 'a "merged" report moment: a worker ends at land and never sees the merge; report "land added"';

/** The skill directories under .claude/skills (what a `profile` must not name). */
export function skillNames(dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.claude/skills")) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
}
/** Non-fatal spec findings: a `profile` that names a skill (PROFILE is the phone settings export). Pure given `skills`. */
export function specWarnings(s, skills = skillNames()) {
  const profile = String(s?.profile || "");
  const words = profile.toLowerCase().match(/[a-z0-9][a-z0-9-]*/g) || [];
  const hit = skills.filter((k) => words.includes(k));
  if (!hit.length || /settings-live-export/.test(profile)) return [];
  return [`profile names a skill (${hit.join(", ")}): PROFILE is the phone settings export; use \`skills\`: ${JSON.stringify(hit)}`];
}

/** #13081 A-R12: 1 of 29 PR workers loaded a domain skill (scenery, HUD, i18n and audio batches included), because the
 *  SKILLS: line named only what the issue body spelled. The domain skill a path routes to, first match wins; the
 *  order puts the narrower prefix first. Each target is a skill directory (brief.test.mjs pins that). */
export const DOMAIN_SKILL_ROUTES = Object.freeze([
  [/^js\/(?:circuits|track)\/scenery\//, "scenery-dress"],
  [/^js\/(?:circuits|track|editor)\//, "new-track"],
  [/^js\/physics\/ai-/, "ai-racecraft"],
  [/^js\/physics\//, "tune-physics"],
  [/^js\/race\/(?:damage|incident|flag|safety|debris|reliab)/, "race-incidents-control"],
  [/^js\/race\//, "race-weekend"],
  [/^js\/(?:camera|fx)\//, "f1-animation-cameras"],
  [/^js\/(?:garage|car)\//, "garage-parts-livery"],
  [/^js\/career\//, "career-mode"],
  [/^js\/lighting\//, "lighting-tuner"],
  [/^js\/(?:render|xr)\//, "renderer-debug"],
  [/^js\/audio\//, "audio-debug"],
  [/^js\/net\//, "multiplayer-debug"],
  [/^js\/input\//, "input-controls"],
  [/^js\/data\//, "data-hub"],
  [/^js\/ui\//, "ui-menu-a11y"],
  [/^css\//, "css-play"],
  [/^(?:sw\.js|version\.json|manifest\.json)$/, "pwa-cache-service-worker"],
  [/^assets\/pack\//, "asset-pack"],
]);
/** At most this many routed skills on one brief: a batch over many areas names its two most-owned. */
export const DOMAIN_SKILL_MAX = 2;
/** The domain skills an OWNED list routes to, most-owned first, at most DOMAIN_SKILL_MAX. Pure. */
export function domainSkills(owned = []) {
  const count = new Map();
  for (const raw of owned) {
    const p = String(raw || "").trim().replace(/^\.\//, "");
    const hit = DOMAIN_SKILL_ROUTES.find(([re]) => re.test(p));
    if (hit) count.set(hit[1], (count.get(hit[1]) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, DOMAIN_SKILL_MAX).map(([k]) => k);
}
/** The spec with its routed domain skills appended to `skills` (after any the issue named), and the ones added.
 *  A read-only TASK, a sentinel and a shepherd edit nothing, so they get none. Pure. */
export function withDomainSkills(s) {
  if (!s || s.readOnly || !WORKER_KINDS.includes(s.kind)) return { spec: s, added: [] };
  const have = new Set(s.skills || []);
  const added = domainSkills(s.owned).filter((k) => !have.has(k));
  return added.length ? { spec: { ...s, skills: [...(s.skills || []), ...added] }, added } : { spec: s, added };
}
/** The render warning for a PR-worker spec whose OWNED routes to a domain skill its `skills` lacks. Pure. */
export function domainSkillWarning(s) {
  const { added } = withDomainSkills(s);
  return added.length ? `owned routes to ${added.map((k) => `skill \`${k}\``).join(", ")} (DOMAIN_SKILL_ROUTES), not on skills: add ${JSON.stringify(added)} so the SKILLS: line names it` : null;
}

/** Validate a spec; returns the problems (empty = good). Pure given `now` (epoch ms; the default is the clock). */
export function specProblems(s, roles = loadRoles(), { now = Date.now(), attended = false } = {}) {
  const p = [];
  if (!s || typeof s !== "object") return ["spec is not an object"];
  const shape = specShapeProblems(s);
  if (shape.length) return shape;
  if (!KINDS.includes(s.kind)) p.push(`kind must be one of ${KINDS.join(" | ")}`);
  if (s.kind === "TASK") { if (!SLUG_RE.test(String(specId(s) ?? ""))) p.push("a TASK needs a slug ([a-z0-9-]+) in slug or number"); }
  else if (s.kind === "DEPLOY-RED") { if (!/^\d{1,12}$/.test(String(s.number ?? ""))) p.push("number must be the red run's id"); }
  else if (!/^\d{1,7}$/.test(String(s.number ?? ""))) p.push("number must be the issue or PR number");
  for (const k of ["role", "task", "scope"]) if (!String(s[k] || "").trim()) p.push(`${k} is required`);
  if (!/^(start\+\d+k|\d+k|compaction [1-9]\d*)$/.test(String(s.stopAt || ""))) p.push('stopAt must read "start+<N>k" (or "<N>k", or "compaction <N>")');
  for (const q of [sentinelStopProblem(s), sentinelScopeProblem(s), groomerScopeProblem(s)]) if (q) p.push(q);
  if (!TIP_STATES.includes(s.tip?.state)) p.push(`tip.state must be one of ${TIP_STATES.join(" | ")}`);
  if (s.tip?.state && s.tip.state !== "green" && !String(s.tip?.note || "").trim()) p.push("tip.note is required when the tip is not green (what to do until it is)");
  if (!Array.isArray(s.owned) || (!s.owned.length && s.readOnly !== true)) p.push("owned must list the paths the worker may edit (owned: [] only with readOnly: true)");
  if (s.forbidden != null && !Array.isArray(s.forbidden)) p.push("forbidden must be a list");
  const roleRow = roleEnv(envRoleOf(s), roles);
  const model = modelOf(s, roleRow);
  if (!MODELS.includes(model) && !/^claude-[a-z0-9.-]+$/.test(model)) p.push(`model must be one of ${MODELS.join(" | ")} or a claude-… id`);
  else if (needsModelWhy(s, roleRow) && !String(s.modelWhy || "").trim()) p.push(`model "${model}" needs modelWhy: one line on why this task fits ${model} (skill dispatcher §Model choice; the default stays inherited)`);
  if (s.modelWhy != null && (typeof s.modelWhy !== "string" || /\n/.test(s.modelWhy))) p.push("modelWhy must be one line of text");
  for (const k of ["quotaOverride", "admitOverride"]) if (s[k] != null && (typeof s[k] !== "object" || !String(s[k].words || "").trim() || !String(s[k].at || "").trim())) p.push(`${k} must quote Bryce: { "words": "<his words>", "at": "<time>" }`);
  if (s.split != null && (typeof s.split !== "string" || !s.split.trim() || /\n/.test(s.split) || s.kind !== "CONTINUE PR")) p.push("split must be one line of text, and only on a CONTINUE PR (how this launch splits a twice-relaunched PR)");
  if (s.redFix != null && (typeof s.redFix !== "boolean" || (s.redFix && s.kind !== "CONTINUE PR"))) p.push("redFix must be true or false, and true only on a CONTINUE PR that fixes a red");
  if (s.finisher != null && (typeof s.finisher !== "boolean" || (s.finisher && s.kind !== "CONTINUE PR"))) p.push("finisher must be true or false, and true only on a CONTINUE PR that finishes an open PR whose owner is gone");
  if (s.finisher === true && s.finishLine == null) p.push("finisher: true needs finishLine: one line naming what is left to do on the PR (a sync, a re-record, the ready flip)");
  if (s.finishLine != null && (typeof s.finishLine !== "string" || !s.finishLine.trim() || /\n/.test(s.finishLine) || s.finisher !== true)) p.push("finishLine must be one line of text naming what is left to do, and only with finisher: true");
  if ("sourceUrl" in s && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(String(s.sourceUrl ?? ""))) p.push(`sourceUrl must be a GitHub repository URL (default ${REPO_URL}); a launch without one has no checkout (#9189 F4)`);
  if (s.branch != null && !/^[\w./-]+$/.test(String(s.branch))) p.push("branch must be a branch name (create_session source_revision; a CONTINUE PR's STATE fetch line)");
  const badSkill = (s.skills || []).filter((k) => !SKILL_NAME_RE.test(k));
  if (badSkill.length) p.push(`skills must be skill names (${badSkill.map((k) => `"${k}"`).join(", ")}): e.g. "skills": ["tune-physics"]`);
  const skillOverrides = loadSkillOverrides();
  for (const k of s.skills || []) {
    const setting = skillOverrides[k];
    if (WORKER_SKILL_LOAD_BLOCKED.has(setting)) p.push(workerSkillLoadRefusal(k, setting));
  }
  if (futureAsk(s.askAt, now)) p.push(ASK_FUTURE(s.askAt));
  if (s.grant != null) {
    if (typeof s.grant !== "object" || !String(s.grant.words || "").trim() || !String(s.grant.at || "").trim()) p.push(`grant must quote Bryce's standing grant: { "words": "<his words>", "at": "<time>" } (render --grant "<words>" --grant-at <time>)`);
    else if (futureAsk(s.grant.at, now)) p.push(ASK_FUTURE(s.grant.at).replace("askAt", "grant.at"));
    if (String(s.ask || "").trim()) p.push("one ASK line: a spec carries ask (Bryce's words for this task) or grant (the standing grant it launches under), not both");
  }
  if (/allow-protected/.test(JSON.stringify(s))) {
    let rendered = "";
    if (attended) { try { rendered = renderBrief(s, roles, { attended: true }); } catch { rendered = ""; } }
    if (!(attended && attendedBriefMayNameHatch(rendered))) p.push(NO_HATCH);
  }
  if (LAND_KINDS.includes(s.kind) && (s.report || []).some((r) => /\bmerged\b/i.test(r))) p.push(`report: ${NO_MERGED}`);
  const missing = missingOwned(s);
  if (missing.length) p.push(`owned names ${missing.length} file(s) that do not exist (${missing.join(", ")}): fix the path, or mark a file this unit creates in the spec's "new": ["<path>"] (in an issue body: \`<path>\` (new))`);
  const carve = carveRatchetProblem(s);
  if (carve) p.push(carve);
  if (ownsAgents(s.owned) && !Number.isInteger(s.agentsHeadroom)) p.push(`owned lists AGENTS.md: state its byte-cap headroom as agentsHeadroom (now ${agentsHeadroom()} B under agentsMdBytes, tests/data/agent-config-budgets.json); a clause that does not fit is found only at the end of a full floor`);
  const ids = findEnvLiterals(JSON.stringify(s));
  if (ids.length) p.push(`a literal environment id (${ids.join(", ")}): name the role (env: "worker"); brief.mjs role <role> prints the id`);
  else if (!roleRow) p.push(`env "${envRoleOf(s)}" is not a role in tests/data/fleet-roles.json (${Object.keys(roles).join(" | ")})`);
  return p;
}

/** #7432 U3: in role tests, the task's SHAPE moved tool choice more than card wording did: a hunt or review brief
 *  whose first step is a count ("list the symbols and their caller counts") drew lsp calls; "read the diff" drew grep.
 *  So a hunter, reviewer, auditor or verifier (or any read-only brief) gets that count as its first step. Pure. */
export const COUNT_FIRST = "FIRST STEP: list the changed or in-scope JS symbols and their caller counts (MCP lsp {op: callers, symbol}, or lsp {op: references, symbol, files: true}) before reading bodies; the counts pick what to read first, and each finding cites the query behind its number.";
/** #8584 B3: apex-lsp resolves js/ only (`symbol not found … covers js/ only: grep those`), so a scope outside js/
 *  counts with grep, and a scope that spans both names both routes. */
export const COUNT_FIRST_GREP = "FIRST STEP: list the changed or in-scope symbols and their caller counts (`grep -rnw <symbol> tools/ tests/ | wc -l`, per file with `grep -rcw`; apex-lsp covers js/ only) before reading bodies; the counts pick what to read first, and each finding cites the query behind its number.";
export const COUNT_FIRST_MIXED = "FIRST STEP: list the changed or in-scope symbols and their caller counts (js/: MCP lsp {op: callers, symbol}, or lsp {op: references, symbol, files: true}; elsewhere `grep -rnw <symbol> tools/ tests/ | wc -l`, since apex-lsp covers js/ only) before reading bodies; the counts pick what to read first, and each finding cites the query behind its number.";
/** Retro R9 R8 (#13401): a retro, groomer or planner TASK (or any other read-only role) reads issues and sessions, not
 *  symbols, so its brief gets the count only when it OWNS a js/ path; a hunter, reviewer, auditor or verifier always does. */
export const NO_SYMBOL_ROLE_RE = /retro|groom|plan/i;
export const ownsJs = (s) => (s.owned || []).some((p) => /^js\//.test(String(p)));
export const countFirst = (s) => {
  if (isShepherd(s) || isSentinel(s)) return false;
  const role = String(s.role || "");
  if (NO_SYMBOL_ROLE_RE.test(role)) return ownsJs(s);
  return /hunt|review|audit|verif/i.test(role) || (s.readOnly === true && ownsJs(s));
};
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const isRepoDir = (seg) => { try { return fs.statSync(path.join(REPO_ROOT, seg)).isDirectory(); } catch { return false; } };
/** The repo paths a spec's scope, owned list and task name (a token whose first segment is a top-level repo dir). */
export function scopePaths(s, isDir = isRepoDir) {
  const text = [s.scope, ...(s.owned || []), s.task].map((x) => String(x || "")).join(" ");
  return [...text.matchAll(/(?<![\w./-])(\.?[A-Za-z][\w.-]*)\/[\w./*{},-]*/g)].filter((m) => isDir(m[1])).map((m) => m[0]);
}
/** The FIRST STEP line for a count-first brief: lsp for js/ (or no path named), grep outside it, both when mixed. */
export function countFirstLine(s, isDir = isRepoDir) {
  const ps = scopePaths(s, isDir), js = ps.filter((p) => /^js\//.test(p)).length;
  if (!ps.length || js === ps.length) return COUNT_FIRST;
  return js ? COUNT_FIRST_MIXED : COUNT_FIRST_GREP;
}
/** #8584 B2: the adoption comment as lib/gh-rows.mjs ADOPT_RE reads it, the owner right after the dash and the head
 *  sha after the owner (32 of 60 adoptions put `at <sha>` before the dash and named no owner). Pure. */
/** #12831 (#12724 fix A): the create_session source_revision of a spec. A CONTINUE PR boots on the deploy tip, so the
 *  worker runs the tip's tools/ci (a branch that predates a tools fix once lacked `gh-body --foreign-green`); its
 *  brief's STATE names the branch to fetch instead (continueFetch). Every other kind keeps the spec's `branch`. Pure. */
export const sourceRevision = (s) => (s?.kind === "CONTINUE PR" ? null : s?.branch || null);
/** The STATE clause a CONTINUE PR brief carries when its spec names the branch (null otherwise). Pure. */
export const continueFetch = (s) => (s?.kind === "CONTINUE PR" && s.branch
  ? `you boot on the deploy tip: \`git fetch origin ${s.branch} && git switch ${s.branch}\`, and run tools/ci from the tip copy when the branch's is older (skill steward references/lease.md)`
  : null);

export const adoptLine = (n, owner = "<host>:<session id>", head = "<head sha7>") =>
  `adopts PR #${n} — ${owner} head ${/^[0-9a-f]{7,40}$/i.test(String(head)) ? String(head).slice(0, 7) : head}`;
/** Retro R10 A1 (#13426): the one command that adopts a PR. It writes the lease, then posts the adoption comment
 *  (`adoptLine`) itself, so a brief never tells a worker to hand-post it (#13048: the hand post went out with no lease,
 *  then the lease write was classifier-denied). A SYNC worker adopts through sync-step (references/sync-worker.md). */
export const adoptCommand = (n) => `node tools/ci/gh-body.mjs --adopt --pr ${n} --lease 4h`;
export const syncAdoptCommand = (n) => `node tools/ci/sync-step.mjs --pr ${n} --adopt`;
/** The brief's `ADOPT:` line for a CONTINUE PR or SYNC spec. Pure. */
export function adoptBriefLine(s) {
  const head = /^[0-9a-f]{7,40}$/i.test(String(s.head || "")) ? String(s.head).slice(0, 7) : null;
  const cmd = s.kind === "SYNC" ? syncAdoptCommand(s.number) : adoptCommand(s.number);
  return `ADOPT: unless the newest adoption comment on PR #${s.number} is already yours, run \`${cmd}\` (off Claude add \`--owner <host>:<id>\`): it writes your lease, then posts the \`${adoptLine(s.number, "<owner>", head || "<head sha7>")}\` comment itself; never hand-post that comment${head ? `; a head other than ${head} means the PR moved: re-read it with \`node tools/ci/pr-line.mjs ${s.number}\`` : ""}`;
}
/** A misshapen adoption in a hand-written brief: `adopts PR #n` not followed by ` — `. */
export const BAD_ADOPT_RE = /\badopts PR #\d+(?!\d)(?! — )(?=[^\n]*—)/;

/** Retro #16116 row 5 (193 refused calls, about 3 a session): the three commonest refusals of a helper (a subagent),
 *  each with the form the hooks allow. Printed above SUBAGENTS, to paste at the top of every helper prompt. */
export const HELPER_RULES = Object.freeze([
  "1. Read-only helper: write no file outside scratch/ or artifacts/, and never `cp` or `mv`. Allowed: `mkdir -p scratch/<dir>`, then in the next call `cat > scratch/<dir>/<file> <<'EOF'`; a file already saved is read at its own path.",
  "2. A node, npm, python3, bash or script command has `export APEX_SUBAGENT=1` alone on its first line. Allowed: that line, then the command on the next line. A read-only helper runs code inline with `node -e` or `node --test`, never a script saved in scratch/.",
  "3. No wait loops: no `sleep`, `until`, `while` or `--watch` polling. Allowed: read the state once and report it as pending; the parent waits.",
]);
export const HELPER_RULES_LEAD = "HELPER RULES: paste these three lines at the top of every helper (subagent) prompt you write:";

/** #16494 row 3: seven read-only sessions ran their helpers on Opus though no brief asked for it. */
export const HELPER_MODEL_LINE = "HELPER MODEL: an agent card's own `model:` stays; pass another only when the ASK names it.";
/** #16591 row 9: 16 commands in 14 sessions ended in a wait and were refused whole, losing the edit in front of it. */
export const WAIT_LINE = "WAITS: never chain a wait after an edit: the hook refuses the whole command, and the edit is lost with it.";

/** Quote the report example from the card itself so the spawn prompt can use the current format. */
function subagentReportRows(subagents) {
  // Role lists put prose such as "worker status" in parentheses and use backticks for card names there.
  const requested = String(subagents).replace(/\([^)\n]*\)/g, (note) => (note.match(/`[A-Za-z0-9_-]+`/g) || []).join(" "));
  const names = new Set(requested.match(/[A-Za-z0-9_-]+/g) || []);
  const rows = [];
  for (const name of names) {
    let card;
    try {
      card = fs.readFileSync(path.join(REPO_ROOT, ".claude/agents", `${name}.md`), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const returnFormat = card.split(/^##[ \t]+/m).find((section) => /^Return\b/.test(section));
    // These two cards put their report fence inline instead of under a Return heading.
    const example = returnFormat ?? (["worker", "physics-contract-auditor"].includes(name) ? card : "");
    const row = /^```(?:text)?[ \t]*\r?\n([^\r\n]+)/m.exec(example)?.[1];
    if (row) rows.push(`  ${name} — paste this first report row into its spawn prompt: ${row}`);
  }
  return rows;
}

/** skill fleet SKILL.md §Session names: the create_session title of a standing role, `PR sentinel <account> · <k>` or
 *  `PR shepherd <account> · <k>` (k = the slug's rotation number, `pr-shepherd-3` → 3; a bare slug is 1); null for
 *  any other spec (a worker keeps launchTitle). `account`: the fleet-roles account key. Pure. */
export function roleTitle(s, account) {
  const kind = isShepherd(s) ? "shepherd" : isSentinel(s) && s.kind === "TASK" ? "sentinel" : null;
  if (!kind) return null;
  const k = Number((/-(\d+)$/.exec(String(s.slug ?? "")) || [0, 1])[1]);
  return `PR ${kind} ${String(account || "").trim() || "<account>"} · ${k}`;
}
/** The account key `render` titles a standing role with: the spec's `account`, else the picked fleet-roles account. */
const titleAccount = (s) => { if (s.account) return s.account; try { return loadAccount().key || ""; } catch { return ""; } };

/** The brief text, then a blank line and the `LAUNCH:` block (create_session metadata, not sent). */
export function renderBrief(s, roles = loadRoles(), { attended = false } = {}) {
  const env = roleEnv(envRoleOf(s), roles);
  const carve = isCarve(s) && !s.readOnly;
  const docs = s.readOnly || s.kind === "SYNC" ? [] : pinnedDocs(s);
  const owned = [...s.owned, ...(carve ? carveOwned(s) : s.readOnly || s.kind === "SYNC" ? [] : ownedTests(s)), ...docs];
  const protectedPaths = attendedPaths(s.owned);
  const att = attended || protectedPaths.length > 0;
  const steps = [...(s.humanSteps || []), ...predictSteps(s.owned, { attended: att }).filter((x) => !(s.humanSteps || []).some((h) => h.startsWith(x.split(" ")[0])))];
  const tip = s.tip;
  const stop = att ? attendedStop(s.stopAndTell) : s.stopAndTell;
  const lines = [
    att ? ATTENDED_HEADER : briefHeader(s),
    `${address(s.kind, specId(s))} for the orchestrator (${ORCH_ADDRESS}). ${isShepherd(s) ? SHEPHERD_LINE : isSentinel(s) ? SENTINEL_LINE : isSurvey(s) ? surveyLine(s) : STEWARD_LINE}`,
    ...((s.skills || []).length ? [`SKILLS: load ${s.skills.map((k) => `skill \`${k}\``).join(", then ")}, before the first edit`] : []),
    "",
    `ROLE: ${s.role}`,
    ...(s.ask ? [`ASK (Bryce's words${s.askAt ? `, ${s.askAt}` : ""}): "${s.ask}"`] : []),
    ...(s.grant ? [`ASK (Bryce's grant, ${s.grant.at}): "${s.grant.words}"`] : []),
    `TASK: ${s.task}${isHunter(s) && !String(s.task).includes(DUP_SEARCH_RULE) ? ` Owner check: ${DUP_SEARCH_RULE}.` : ""}`,
    ...(Array.isArray(s.rows) && s.rows.length ? [`ROWS: ${s.rows.join(", ")} (push at each finished row)`] : []),
    ...(specDeps(s).length ? [`DEPENDS ON: ${specDeps(s).map((n) => `#${n}`).join(", ")} — once it closes or merges, sync onto it (sync-pr.mjs); never copy its change`] : []),
    ...(countFirst(s) ? [countFirstLine(s)] : []),
    ...(s.kind === "CONTINUE PR" || s.kind === "SYNC" ? [adoptBriefLine(s)] : []),
    ...(s.kind === "SYNC" ? [STANDING_LINE] : []),
    ...(modelLine(s, env) ? [modelLine(s, env)] : []),
    ...(isSentinel(s) ? [] : env.escalate ? [`ESCALATE: ${env.escalate}`] : isBelowOpus(modelOf(s, env)) ? [`ESCALATE: ${MODEL_ESCALATE}`] : []),
    ...(s.evidence ? [`EVIDENCE: ${s.evidence}`] : []),
    ...(s.state || continueFetch(s) ? [`STATE: ${[s.state, continueFetch(s)].filter(Boolean).join("; ")}`] : []),
    ...(s.profile ? [`PROFILE: ${s.profile}`] : []),
    ...(stop ? [`STOP AND TELL ME: ${stop}`] : []),
    `SCOPE: ${s.scope}`,
    ...(s.split ? [`SPLIT: ${s.split} (this PR's third or later launch: work only this part, then hand off)`] : []),
    `OWNED: ${owned.length ? owned.join(", ") : "none"}${owned.length > s.owned.length ? (carve ? ` (a carve: its ratchet fragment and the tests that name a moved file${docs.length ? " and the docs they pin" : ""})` : ` (with the tests that name an owned file${docs.length ? " and the docs they pin" : ""})`) : ""}`,
    ...(ownsAgents(s.owned) ? [`AGENTS.md HEADROOM: ${s.agentsHeadroom} B under the byte cap (agentsMdBytes); slim what you replace, never raise it`] : []),
    `FORBIDDEN: ${(s.forbidden || []).length ? s.forbidden.join(", ") : "everything outside OWNED"}; ${att ? "no PROTECTED_CONFIG_PATH (tools/ci/merge-gate.mjs) file outside OWNED; Bryce taps config-ok for the OWNED ones" : "nothing in PROTECTED_CONFIG_PATH (tools/ci/merge-gate.mjs) without Bryce's tap"}`,
    ...(att || s.readOnly ? [] : [GUARD_LINE]),
    `HUMAN STEPS: ${steps.length ? steps.join(" | ") : "none predicted"}`,
    `TIP: ${tip.state}${tip.sha ? ` at ${String(tip.sha).slice(0, 8)}` : ""}${tip.note ? ` — ${tip.note}` : ""}`,
    `STOP AT: ${fitStopAt(s).stopAt}`,
    ...(roomLine(roomK(s)) ? [roomLine(roomK(s))] : []),
    ...(isSentinel(s) ? [] : [WRITE_PROBE_LINE, WAIT_LINE]),
    ...(isSurvey(s) || isShepherd(s) ? [] : [SHIP_LINE]),
    `MESSAGE ME ONLY WHEN: ${(s.report || DEFAULT_REPORT).join(", ")} (send_message to ${messageTarget(s.account)}; ${NO_PARENT})`,
    ...(s.subagents ? [HELPER_MODEL_LINE, HELPER_RULES_LEAD, ...HELPER_RULES.map((r) => `  ${r}`), `SUBAGENTS: ${s.subagents}`, ...subagentReportRows(s.subagents)] : []),
    ...(surveyTaskEnd(s) ? [LEDGER_END] : []),
    "",
  ];
  if (att) {
    lines.push(attendedTail(protectedPaths));
    return lines.join("\n");
  }
  lines.push(
    "LAUNCH: (create_session metadata; not part of the sent text)",
    ...(roleTitle(s, titleAccount(s)) ? [`  title: ${roleTitle(s, titleAccount(s))}`] : []),
    `  env: ${env.role} ("${env.name}") · permission_mode ${s.permissionMode || env.permissionMode} · tags ${JSON.stringify(launchTags(s)).replaceAll('","', '", "')}`,
    `  model: ${modelOf(s, env) === "inherited" ? "inherited (omit create_session model)" : `${modelOf(s, env)} (create_session model)`}`,
    ...(String(s.modelWhy || "").trim() ? [`  model why: ${String(s.modelWhy).trim()}`] : []),
    `  source_url: ${s.sourceUrl || REPO_URL}${sourceRevision(s) ? ` · source_revision ${sourceRevision(s)}` : s.kind === "CONTINUE PR" && s.branch ? " · deploy tip (no source_revision; STATE names the branch)" : ""}`,
    `  extra_allowed_tools: ${JSON.stringify(EXTRA_ALLOWED_TOOLS)}`,
    ...(s.finisher ? [`  finisher (frees a slot, passes admit 0): ${s.finishLine.trim()}`] : []),
    ...(s.quotaOverride ? [`  quota override (Bryce's words, ${s.quotaOverride.at}): "${s.quotaOverride.words}"`] : []),
    ...(s.admitOverride ? [`  admit override (Bryce's words, ${s.admitOverride.at}): "${s.admitOverride.words}"`] : []),
  );
  return lines.join("\n");
}

/** #8584 B1: the message that hands the standing sync worker its next PR (send_message, never a new launch). The
 *  orchestrator runs `needs-sync` first: only a sync verdict is sent (`tip-red` waits for the fix; `no` has nothing
 *  to sync). Pure. @returns {{ text: string } | { error: string }} */
export function syncMessage({ number, head, verdict, branch } = {}) {
  if (!/^\d{1,7}$/.test(String(number ?? ""))) return { error: "the PR number" };
  if (!/^[0-9a-f]{7,40}$/i.test(String(head ?? ""))) return { error: "--head <sha> (the PR head the sync starts from)" };
  if (!SYNC_VERDICTS.includes(verdict)) return { error: `--verdict must be a needs-sync sync verdict (${SYNC_VERDICTS.join(" | ")}); got "${verdict ?? ""}": tip-red waits for the fix, no has nothing to sync` };
  if (branch != null && !/^[\w./-]+$/.test(String(branch))) return { error: "--branch must be a branch name" };
  const h = String(head).slice(0, 7);
  return { text: [
    `SYNC #${number} — head ${h} · needs-sync ${verdict}${branch ? ` · branch ${branch}` : ""}`,
    `ADOPT: run \`${syncAdoptCommand(number)}\` (it posts the adoption and writes your lease unless the newest adoption is already yours; never hand-post it); then skill \`steward\` references/sync-worker.md §Per PR; report \`UNOWNED #${number} <head7>\` or \`HANDBACK #${number} <why>\` (send_message to ${MESSAGE_TARGET}; ${NO_PARENT}).`,
  ].join("\n") };
}

/** #9552 m1: the PR's live head, branch and needs-sync verdict at render time, read as sync-pr reads it (merge check
 *  on), so a stale verdict never reaches the sync worker. @returns {{ head, branch, verdict } | { error: string }} */
export function liveSync(number, { api = ghApi, check = needsSync } = {}) {
  const pr = api(`pulls/${number}`);
  const branch = pr?.json?.head?.ref;
  if (pr?.error || !branch) return { error: `cannot read PR #${number}: ${pr?.error || "no head branch"}` };
  const v = check(branch, { fetch: true, mergeCheck: localMergeGenCheck });
  return v.ok ? { head: v.head || pr.json.head.sha, branch, verdict: v.verdict } : { error: `needs-sync could not decide: ${v.error}` };
}

/** The one `WATCH #<pr> <head7> <state> mergeable=… labels=…` line the PR sentinel is sent (pr-line.mjs's row, one read). Pure. */
export function watchLine(pr) {
  const row = prRow(pr);
  return `WATCH #${row.number} ${row.head.slice(0, 7)} ${row.state} mergeable=${row.mergeable} labels=${row.labels.join(",") || "-"}`;
}

/** Split rendered output into the text to send and its `LAUNCH:` block. Pure. */
export function splitLaunch(text) {
  const t = String(text || ""), i = t.search(/^LAUNCH:/m);
  return i < 0 ? { brief: t, launch: "" } : { brief: t.slice(0, i).replace(/\n+$/, ""), launch: t.slice(i) };
}

/** A line that addresses the orchestrator: the address line, MESSAGE ME, or any line naming the orchestrator or a
 *  send_message / hand-off / report target (#10551: a patched final prompt carried the id on an added line). */
const ORCH_LINE_RE = /orchestrator|send_message|^MESSAGE ME ONLY WHEN:|hand(?:ing)?[ -]?(?:off|back)|report to/i;
/** #10551: the session ids on lines that address the orchestrator, once each; an id elsewhere (STATE, EVIDENCE) is
 *  data. Pure. */
export function orchSessionLiterals(text) {
  const ids = new Set();
  for (const line of String(text || "").split("\n")) {
    if (!ORCH_LINE_RE.test(line) && !REQUIRED[0][1].test(line)) continue;
    for (const m of line.matchAll(/\b(?:session|cse)_[A-Za-z0-9]{6,}\b/g)) ids.add(m[0]);
  }
  return [...ids];
}

/** Lint a written brief: the missing required lines, any literal env id or orchestrator session, an ASK time in the
 *  future, the `allow-protected` hatch, and a "merged" moment on a worker brief. Pure given `now` (epoch ms). */
export function lintBrief(text, { now = Date.now() } = {}) {
  const t = String(text || "");
  const missing = REQUIRED.filter(([, re]) => !re.test(t)).map(([label]) => label);
  const tip = TIP_RE.exec(t);
  const ids = findEnvLiterals(t);
  if (ids.length) missing.push(`no literal environment id (${ids.join(", ")}): name the role (env: "worker"); brief.mjs role <role> prints the id`);
  for (const id of orchSessionLiterals(t)) {
    const onMessage = t.split("\n").some((l) => /^MESSAGE ME ONLY WHEN:/.test(l) && l.includes(id));
    missing.push(`no literal orchestrator session (${id}): write "${onMessage ? MESSAGE_TARGET : ORCH_ADDRESS}"; the orchestrator rotates (#8019)`);
  }
  const ask = /^ASK \(([^)\n]*)\)/m.exec(t), askAt = ask ? ask[1].split(",").slice(1).join(",").trim() : "";
  if (futureAsk(askAt, now)) missing.push(`no future ASK time: ${ASK_FUTURE(askAt)}`);
  if (/allow-protected/.test(t) && !attendedBriefMayNameHatch(t)) missing.push(`no ${NO_HATCH}`);
  const bad = BAD_ADOPT_RE.exec(t);
  if (bad) missing.push(`an adoption line ADOPT_RE reads: \`${adoptLine(/\d+/.exec(bad[0])[0])}\` (owner right after the dash, sha after it; #8584 B2)`);
  const kind = (REQUIRED[0][1].exec(t) || [""])[0].replace(/ [\w-]+$/, "");
  if (LAND_KINDS.includes(kind) && /^MESSAGE ME ONLY WHEN:.*\bmerged\b/im.test(t)) missing.push(`no ${NO_MERGED}`);
  if (/^OWNED:.*(?<![\w/.-])AGENTS\.md\b/m.test(t) && !HEADROOM_RE.test(t)) missing.push(`AGENTS.md HEADROOM: <bytes> (OWNED lists AGENTS.md; ${agentsHeadroom()} B left now under agentsMdBytes)`);
  if (tip && tip[1] !== "green" && !/^TIP:\s*\S+.*\S\s*[—-]\s*\S/m.test(t)) missing.push("TIP: a red or paused tip names what to do until it is green (`TIP: red — …`)");
  missing.push(...workerSkillLoadProblems(t));
  return missing;
}

/** #13310: the advisory for a hand-written brief whose STOP AT resolves past its role's cap (null when it fits). Advisory,
 *  not a lint refusal: context-cap.py clamps a start+<N>k cap below autocompact anyway; render writes the fitted cap. Pure. */
export function stopAtAdvice(text, ctx = contextCaps(), live = compactStopLive()) {
  const t = String(text || ""), stop = STOP_AT_RE.exec(t);
  if (!stop) return null;
  const kind = (REQUIRED[0][1].exec(t) || [""])[0].replace(/ [\w-]+$/, "");
  const fit = fitStopAt({ kind, role: (/^ROLE:\s*(.*)$/m.exec(t) || ["", ""])[1], stopAt: stop[1] }, ctx, live);
  if (fit.compactStop) {
    return fit.compactStop === Number((COMPACT_STOP_RE.exec(stop[1]) || [])[1]) ? null
      : `STOP AT: ${fit.stopAt} fits (a ${fit.role} compacts in place and stops at compaction ${fit.compactStop}; tests/data/fleet-roles.json context.compactStop, D-#13441, #13441)`;
  }
  if (COMPACT_STOP_RE.test(stop[1]) && fit.fitted) return `STOP AT: ${fit.stopAt} fits (${stop[1]} needs the compact-stop hooks live and a ${fit.role} compactStop; tests/data/fleet-roles.json context, #13441)`;
  return fit.fitted ?`STOP AT: ${fit.stopAt} fits (${stop[1]} resolves to ~${fit.k}k, past the ${fit.role} cap ${fit.ceiling}k = autocompact ${ctx.autocompactK}k − ${ctx.marginK}k; tests/data/fleet-roles.json context, #13310)` : null;
}

/** Expand one `a{b,c}d` brace list (one level, repeated). Pure. */
export function expandBraces(p) {
  const m = /\{([^{}]*)\}/.exec(p);
  return m ? m[1].split(",").flatMap((x) => expandBraces(p.slice(0, m.index) + x.trim() + p.slice(m.index + m[0].length))) : [p];
}
/** Every scratch/ path a text names, braces expanded, trailing punctuation dropped, once each. Pure. */
export function scratchPaths(text) {
  const out = new Set();
  for (const m of String(text || "").matchAll(/(?<![\w./-])scratch\/[\w.@/{},*-]*/g)) {
    for (const p of expandBraces(m[0])) out.add(p.replace(/[.,;:)]+$/, ""));
  }
  return [...out];
}
/** A routine prompt's scratch/ paths that no tracked tool writes (`writes`: ORCH_WRITES). A directory passes when a
 *  written file lives under it. Pure. @returns {string[]} one finding per path */
export function lintRoutine(text, writes = ORCH_WRITES) {
  const ok = (p) => writes.includes(p) || (p.endsWith("/") && writes.some((w) => w.startsWith(p)));
  return scratchPaths(text).filter((p) => !ok(p)).map((p) => `${p}: no tracked tool writes it (commit the helper under tools/, or rebuild state with node tools/ci/orch-restore.mjs; it writes ${writes.length} paths: --list)`);
}

/** #13184 D2: prior CONTINUE launches on one PR before a third needs a `split`. */
export const RELAUNCH_CAP = 2;
/** The sessions (any status) launched on `CONTINUE PR <n>`: tag `apex:pr-<n>` or the address in the title. Pure. */
export function priorLaunches(number, sessions = []) {
  const n = Number(number), tag = sessionTag("CONTINUE PR", n), titleRe = new RegExp(`(^|\\W)CONTINUE\\s+PR\\s+#?${n}(\\D|$)`, "i");
  const ids = new Set();
  for (const s of sessions) if (s && ((s.tags || []).includes(tag) || titleRe.test(String(s.title || "")))) ids.add(s.id || JSON.stringify(s));
  return ids.size;
}
/** null when the launch may go, else the refusal line: a CONTINUE PR with RELAUNCH_CAP prior launches and no split. Pure. */
export function relaunchRefusal(spec, sessions = []) {
  if (spec?.kind !== "CONTINUE PR" || String(spec.split || "").trim()) return null;
  const k = priorLaunches(specId(spec), sessions);
  if (k < RELAUNCH_CAP) return null;
  return `= brief relaunch-refused — PR #${specId(spec)} already had ${k} CONTINUE launch(es): a third re-caps the same way (#13184 D2); name the split in the spec as split: "<a smaller OWNED, or the decided needs-decision>", or park the PR with needs-decision`;
}

const LIVE_BUCKETS = new Set(["working", "blocked", "review_ready"]);
/** Is a session (list_sessions row) live? Archived / completed / failed rows are not. Pure. */
export const isLive = (s) => s && !s.archived && (s.status_bucket
  ? LIVE_BUCKETS.has(normalizeSessionBucket(s.status_bucket))
  : !/archived|completed|failed/i.test(String(s.status || "")));

/** The launch tag, the address and a session-row matcher (its tag, else its title) for an address. Pure. */
function addressMatch(kind, n) {
  const tag = sessionTag(kind, n), addr = address(kind, n);
  const esc = addr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(" ", "\\s+");
  const titleRe = new RegExp(`(^|\\W)${esc}${kind === "TASK" ? "(?![\\w-])" : "(\\D|$)"}`, "i");
  return { tag, addr, on: (s) => (s.tags || []).includes(tag) || titleRe.test(String(s.title || "")) };
}

/** #13288 R10 (launch waste: a `PLACEHOLDER` archived at birth, rows whose updated_at equals created_at): the
 *  sessions on an address, live or not, that never ran a turn (child-health zeroTurn). Information, not a verdict: a
 *  live one still counts in duplicates(). Pure. @returns {string[]} `ZERO-TURN <id> …` lines */
export function zeroTurnLines({ kind, number, sessions = [], now = Date.now() }) {
  const { addr, on } = addressMatch(kind, kind === "TASK" ? String(number) : Number(number));
  return sessions.filter((s) => s && on(s)).flatMap((s) => {
    const why = zeroTurn(s, { now });
    if (!why) return [];
    return [`ZERO-TURN ${s.id} (${s.status_bucket || s.status || "?"}; ${why}) on ${addr}: a launch that never ran a turn → ${isLive(s) ? "archive it, then relaunch" : "relaunch (it did no work)"} or drop the address`];
  });
}

/** Duplicate launches for an address. `pulls`: open PR rows (number, body, draft); `sessions`: list_sessions rows. Pure.
 *  @returns {string[]} one line per duplicate */
export function duplicates({ kind, number, pulls = [], sessions = [], self = "" }) {
  const n = kind === "TASK" ? String(number) : Number(number);
  const out = [];
  if (kind === "ISSUE") {
    for (const p of pulls) {
      if (closingIssues(p.body).includes(n)) out.push(`open PR #${p.number} already closes issue #${n}: launch CONTINUE PR ${p.number} (if its lease lapsed), not a second ISSUE ${n}`);
    }
  }
  const { tag, addr, on } = addressMatch(kind, n);
  for (const s of sessions) {
    if (!isLive(s) || (self && s.id === self)) continue;
    if (on(s)) out.push(`live session ${s.id} (${s.status_bucket || s.status || "?"}) is already on ${addr}${(s.tags || []).includes(tag) ? ` (tag ${tag})` : " (title)"}: message it instead of launching${kind === "SYNC" ? ` (\`brief.mjs sync ${n}\` prints the \`SYNC #${n}\` message)` : ""}`);
  }
  return out;
}

/** Does a PR's title or body reference issue `n` as work on it: a closing keyword, `Refs #n`, or `(#n …)`? Pure. */
export function refsIssue(p, n) {
  const text = `${p.title || ""}\n${p.body || ""}`;
  return closingIssues(p.body).includes(Number(n))
    || new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\\b:?\\s+#${n}(?!\\d)`, "i").test(text)
    || new RegExp(`\\(#${n}(?!\\d)[^)\\n]*\\)`).test(text);
}
/** MERGED pull requests that reference issue `number`, merged after the issue was created (`createdAt`; unknown:
 *  every merge counts), newest merge first. `pulls`: closed PR rows (number, title, body, merged_at). Pure.
 *  @returns {string[]} `MERGED #<pr> <merged_at> <title>` rows */
export function mergedRefs({ number, pulls = [], createdAt = "" }) {
  const since = Date.parse(createdAt);
  return pulls.filter((p) => p && p.merged_at && !(Date.parse(p.merged_at) <= since) && refsIssue(p, number))
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))
    .map((p) => `MERGED #${p.number} ${p.merged_at} ${String(p.title || "").replace(/\s+/g, " ").trim()}`);
}
/** How many pages of closed PRs (100 each, most recently updated first) `dup` reads. */
export const MERGED_PAGES = 2;
/** The issue's creation time and the recent closed PRs, GET only. @returns {{ createdAt: string, pulls: object[] } | { error: string }} */
export function fetchMerged(number, { api = ghApi } = {}) {
  const issue = api(`issues/${number}`);
  if (issue.error) return { error: `issue #${number}: ${issue.error}` };
  const pulls = [];
  for (let page = 1; page <= MERGED_PAGES; page++) {
    const r = api(`pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    if (r.error) return { error: `closed pulls: ${r.error}` };
    pulls.push(...(r.json || []));
    if ((r.json || []).length < 100) break;
  }
  return { createdAt: issue.json?.created_at || "", pullRequest: !!issue.json?.pull_request, labels: (issue.json?.labels || []).map((l) => (typeof l === "string" ? l : l?.name)), pulls };
}
/** The batch member a rendered ISSUE spec is for (`m2 of batch #n …`, specFromIssue), else null. Pure. */
export const specMember = (s) => /^(m\d+) of batch #\d+/.exec(String(s?.task || ""))?.[1] ?? null;
/** Retro R9 C5 (#13401): two launches landed on issues another host had claimed first. null when issue `number` may be
 *  launched, else the refusal line: a live `claims` comment that blocks (open-pr claimState: releases, scoped member
 *  claims, claims voided by a merged PR and `(launching claude)` hops do not), or a `claimed` label with no claim
 *  comment at all (ask its owner first). `merged`: numbers of merged PRs. Pure. */
export function claimRefusal({ number, labels = [], comments = [], merged = new Set(), member = null }) {
  const n = Number(number);
  const st = claimState(comments, n, { merged, mergedTags: new Set(), member, owner: "claude:brief-launch" });
  if (st.blocking) return `= brief claimed — ISSUE ${n}${member ? ` ${member}` : ""}: claimed by ${st.blocking.owner} ${st.blocking.url}; do not launch (message that owner, or wait for its release comment)`;
  if (labels.includes("claimed") && !st.live.length && !st.released.length) return `= brief claimed — ISSUE ${n}: the \`claimed\` label stands with no claims comment; do not launch (find its owner, or clear the label with evidence first)`;
  return null;
}

/** A saved list_sessions result, in any shape orch-launch `sessionRows` reads (a bare array, `{data}` / `{sessions}`,
 *  the raw `{ccr:{data}}` page, a content-block array or its envelope); an unknown shape throws, which every caller
 *  prints as cannot-judge, exit 3 (#15019 R10: a raw page read as zero sessions let a live duplicate pass). */
export function readSessions(file) {
  return readSessionsText(fs.readFileSync(file, "utf8"));
}
/** The same from its text. Pure. */
export function readSessionsText(text) {
  return sessionRows(text);
}

const BOARD_PAGE_SIZE = 100;
const BOARD_MAX_PAGES = 20;

/** How often a Board read is tried whole: a busy Board (#11616 m2: ~1000 comments, many posts an hour) can take a new
 *  comment between the count read and the last page, which reads as an incomplete page or a changed count. */
const BOARD_READ_TRIES = 3;

/** #1780 comment bodies and their authors (`user.login`, H5-1) in GitHub's ascending comment-ID order. An older
 * page can contain a newer declared rotation, so none is skipped within BOARD_MAX_PAGES; past it (#10511 H5-7) the
 * NEWEST BOARD_MAX_PAGES pages are read and `warning` says how many comments were left unread, never a silent cut.
 * A page whose request errors is asked once more; a read the Board outgrew mid-way (an incomplete page, a changed
 * count) starts over, at most BOARD_READ_TRIES times, and the last error is returned (#11616 m2). */
export function fetchBoardTexts({ api = ghApi, prefetch = api === ghApi ? boardPrefetch : null } = {}) {
  let r;
  for (let i = 0; i < BOARD_READ_TRIES; i++) {
    r = readBoardOnce(api, prefetch);
    if (!r.error || r.final) break;
  }
  return r.error ? { error: r.error } : r;
}

/** The Board pages' own ETag store (#13685 1): pages past the newest are immutable, so each revalidates as a free 304;
 *  kept apart from pr-snapshot's store so ~20 large Board pages never evict the PR rows. */
export const BOARD_ETAGS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../artifacts/pr-snapshot/board-etags.json");

/** The live prefetch (#13685 1): every comment page in ONE `curl --parallel` round with the Board ETag store, where the
 *  serial read was 20 round trips (11.8 s per `send orchestrator`). Map(path → { json }) of the 200/304 answers only;
 *  null when it cannot run. A page it misses is read serially by readBoardOnce, with the same checks. */
export function boardPrefetch(paths, { batch = batchGet, file = BOARD_ETAGS, load = loadStore, save = saveStore } = {}) {
  const store = load(file);
  const got = batch(paths.map(urlFor), { store });
  if (!got) return null;
  save(store, file);
  return new Map(paths.filter((p) => got.has(urlFor(p))).map((p) => [p, got.get(urlFor(p))]));
}

/** One whole Board read; `final` marks an error a re-read cannot cure (no issue, a bad count, a page that errored twice).
 *  `prefetch(paths)` (boardPrefetch live) answers the pages up front; every page still passes the same checks, so a
 *  stale or short prefetched page reads as incomplete and starts the read over, as a serial one would. */
function readBoardOnce(api, prefetch = null) {
  const issuePath = `issues/${ORCH_ISSUE}`;
  const issue = api(issuePath);
  if (issue.error) return { error: issue.error, final: true };
  const count = issue.json?.comments;
  if (!Number.isSafeInteger(count) || count < 0) return { error: "invalid Board comment count", final: true };
  const pages = Math.ceil(count / BOARD_PAGE_SIZE);
  const first = Math.max(1, pages - BOARD_MAX_PAGES + 1);
  const texts = [], authors = [];
  let lastId = 0;
  const pageUrl = (page) => `${issuePath}/comments?per_page=${BOARD_PAGE_SIZE}&page=${page}`;
  let pre = null;
  if (prefetch && pages >= first) {
    try { pre = prefetch(Array.from({ length: pages - first + 1 }, (_, i) => pageUrl(first + i))); } catch { pre = null; }
  }
  for (let page = first; page <= pages; page++) {
    const url = pageUrl(page);
    let r = pre?.get(url) || api(url);
    if (r.error) r = api(url);
    if (r.error) return { error: `Board comment page ${page}: ${r.error}`, final: true };
    if (!Array.isArray(r.json) || r.json.length !== Math.min(BOARD_PAGE_SIZE, count - (page - 1) * BOARD_PAGE_SIZE))
      return { error: `incomplete Board comment page ${page}` };
    for (const c of r.json) {
      if (!Number.isSafeInteger(c?.id) || c.id <= lastId || typeof c.body !== "string")
        return { error: `invalid or unordered Board comment on page ${page}` };
      lastId = c.id;
      texts.push(c.body);
      authors.push(String(c.user?.login || ""));
    }
  }
  const after = api(issuePath);
  if (after.error) return { error: after.error, final: true };
  if (after.json?.comments !== count) return { error: "Board comment count changed while reading" };
  const unread = (first - 1) * BOARD_PAGE_SIZE;
  return { texts, authors, ...(unread ? { warning: `#${ORCH_ISSUE} has ${count} comments, over the ${BOARD_MAX_PAGES}-page read: read the newest ${count - unread}, the oldest ${unread} left unread (a rotation block there is not seen)` } : {}) };
}

/** Routing follows the declared at-time, then Board order for a tie, over the routable blocks only (#10511 H5-1):
 * a block by a non-Board login, or a malformed or unparsable one, is skipped with a `skipped` line, never an error,
 * so one forged or broken comment cannot steer or stall `send orchestrator` for every worker. */
function rotationVerdict(texts, authors = null, scope = null) {
  const r = routableBlocks(texts, { authors });
  const blocks = scopeBlocks(r.blocks, scope), skipped = [...r.skipped];
  // Parallel orchestrators (one per Claude account): another account's blocks never route here.
  if (blocks.length < r.blocks.length) skipped.push(`${r.blocks.length - blocks.length} block(s) of another account (this one: ${scope.key})`);
  // D-083: a Codex orchestrator's block never routes a send_message; it is listed beside the Claude one.
  return { blocks, newest: newestBlock(blocks), codex: newestBlock(blocks, { host: "codex" }), skipped };
}

/** The Board texts for a router: the --blocks file's bodies, else the live read; `notes` (the read's warning and the
 *  skipped blocks) are printed AFTER the verdict lines, so line 1 stays the id or the JSON a script reads. */
function boardFor(bf, { read, api, prefetch }) {
  if (bf) {
    try { return { texts: blockTexts(read(bf)), authors: null }; } catch (e) { return { error: e.message }; }
  }
  const r = fetchBoardTexts({ api, ...(prefetch !== undefined ? { prefetch } : {}) });
  if (r.error) return { error: `#${ORCH_ISSUE} comments: ${r.error}` };
  return r;
}
/** The note lines after a router's verdict: the read's warning, then each skipped block. Pure. */
const boardNotes = (board, skipped) => [...(board.warning ? [`warning: ${board.warning}`] : []), ...skipped.map((x) => `skipped: ${x}`)];
/** #13989 m3 (#13401 E5): `send`'s notes. The per-block `skipped:` lines read as a failed send, so a resolved send
 *  folds them into ONE `note:` line (--verbose lists them); a failed send keeps each, since they may say why. Pure. */
export const sendNotes = (board, skipped, { ok = true, verbose = false } = {}) => (!ok || verbose || !skipped.length ? boardNotes(board, skipped)
  : [...boardNotes(board, []), `note: ${skipped.length} Board block(s) passed over (not this send's target; the send above resolved; --verbose lists them)`]);

// Space form only; the next token is the value even when it is a flag, and a flag at the end reads undefined.
const flag = (argv, name) => argReader(argv, { eq: false, stop: "", missing: "next" })(name);
/** `send`'s `account:` line, after the message (the `= brief send` line stays as pinned), naming the account it
 *  routed by (#13549 I7); a default pick hints the brief's --account. Pure. */
export const accountNote = (scope) => (!scope?.key ? "" : `account: ${scope.key} (${scope.why || "default"}${scope.why === "default" ? ": no --account, APEX_ACCOUNT or APEX_ORCH_ENV; pass the brief's --account if it names another" : ""})`);
/** The block scope for `send` / `orchestrator` / `lineage`: `--account <key>` (the launching orchestrator's, from the
 *  brief's MESSAGE line) beats the caller's own env (#11418 m2). An unknown key is an error, never a silent default. */
function scopeFor(account, env) {
  if (!account) {
    // #13549 I7: no --account: the session's env picks it (APEX_ACCOUNT, APEX_ORCH_ENV, else the file's default), and
    // `send` says which, so a worker routed by the default account can see it and pass the brief's --account.
    const scope = blockScope({ env });
    let why = "";
    try { why = scope.json ? pickAccount(scope.json, { env })?.why || "" : ""; } catch (e) { return { error: e.message }; }
    return { ...scope, why };
  }
  try { if (!accountKeys().includes(account)) return { error: `account "${account}" is not in tests/data/fleet-roles.json (${accountKeys().join(" | ")})` }; }
  catch (e) { return { error: `fleet roles: ${e.message}` }; }
  return { ...blockScope({ account, env }), why: "--account" };
}

/** #12833 T4: split reapActs' rows into those still to act on and those `kept` because the bound session is a fleet
 *  session. Such a session outlives the orchestrator that launched it (#12654), so its hourly backstop is never "not
 *  the newest orchestrator's"; a trigger bound to an ARCHIVED fleet session is dead and stays an act. Retro R10 B1
 *  (#13426): the fleet test is lib/roles.mjs sessionFleetRole, the one child-health uses: the newest block's
 *  `sentinel:` / `shepherd:` line OR the session row's own launch tag or title (`sessions`), so a successor the block
 *  does not name yet (shepherd 6 under a block naming shepherd 4) keeps its backstop. Pure.
 *  @returns {{ acts: object[], kept: object[] }} */
export function fleetKept(acts, blocks, sessions = []) {
  const fleet = fleetIds(newestBlock(blocks));
  const byKey = new Map((sessions || []).filter((s) => s?.id).map((s) => [fleetKey(s.id), s]));
  const out = { acts: [], kept: [] };
  for (const a of acts || []) {
    const role = sessionFleetRole(byKey.get(fleetKey(a.session)) || { id: a.session }, { fleet });
    const named = [...fleet.keys()].some((id) => fleetKey(id) === fleetKey(a.session));
    if (role && !/^bound to archived session/.test(a.why)) out.kept.push({ ...a, fleet: role.toLowerCase(), via: named ? "block" : "tag" });
    else out.acts.push(a);
  }
  return out;
}

/** The orchestrator's saved sessions (status-board's input), the default --sessions of a bare `reap`. */
export const REAP_SESSIONS = "scratch/orch/sessions.json";
/** How far back a bare `reap` reads the block chain for a predecessor's routine triggers. */
export const REAP_BLOCK_HOURS = 24;
/** Trigger rows for reapActs from the ```orchestrator blocks alone: each `triggers:` id a block of the last `hours`
 *  (before the newest block's `at`) names under a session other than the newest block's, as a recurring trigger bound
 *  to that session; ids the newest block names are never listed. Pure. */
export function blockTriggers(blocks, { hours = REAP_BLOCK_HOURS } = {}) {
  const newest = newestBlock(blocks);
  if (!newest) return [];
  const keep = new Set(newest.triggers), since = (Date.parse(newest.at) || 0) - hours * 3600e3, out = new Map();
  for (const b of blocks) {
    if (b.session === newest.session || (Date.parse(b.at) || 0) < since) continue;
    for (const id of b.triggers) if (!keep.has(id) && !out.has(id)) out.set(id, { id, name: `named by the block at ${b.at}`, enabled: true, persistent_session_id: b.session, cron_expression: "(block)" });
  }
  return [...out.values()];
}

function dupCheck({ kind, number, sessionsFile, log, listOpen, api, allowMerged = false, member = null }) {
  let sessions = [];
  if (sessionsFile) {
    try { sessions = readSessions(sessionsFile); } catch (e) { log(`= brief cannot-judge — ${sessionsFile}: ${e.message}`); return 3; }
  } else log(`warning: no --sessions file: live sessions NOT checked (save list_sessions {mine:true} and pass it)`);
  const l = listOpen();
  if (l.error) { log(`= brief cannot-judge — open pulls: ${l.error}`); return 3; }
  zeroTurnLines({ kind, number, sessions }).forEach((x) => log(x));
  const d = duplicates({ kind, number, pulls: l.json || [], sessions });
  if (d.length) { d.forEach((x) => log(x)); log(`= brief duplicate — ${address(kind, number)}: ${d.length} already on it; do not launch`); return 1; }
  let merged = [];
  if (kind === "ISSUE") {
    const m = fetchMerged(number, { api });
    if (m.error) { log(`= brief cannot-judge — merged pulls: ${m.error}`); return 3; }
    // #15019 R42: issues/<n> answers for a pull request too; an ISSUE address on one is a usage error, never clear.
    if (m.pullRequest) { log(`= brief not-an-issue — #${number} is a pull request: \`dup --pr ${number}\` checks a CONTINUE PR launch`); return 2; }
    let comments;
    try { comments = getAll(api, `issues/${number}/comments`); } catch (e) { log(`= brief cannot-judge — claims on #${number}: ${e.message}`); return 3; }
    const claimed = claimRefusal({ number, labels: m.labels, comments, member, merged: new Set(m.pulls.filter((p) => p?.merged_at).map((p) => p.number)) });
    if (claimed) { log(claimed); return 1; }
    merged = mergedRefs({ number, pulls: m.pulls, createdAt: m.createdAt });
    merged.forEach((x) => log(x));
    if (merged.length && !allowMerged) { log(`= brief duplicate — ${address(kind, number)}: ${merged.length} merged PR(s) reference it; do not launch (an umbrella issue with work left: check each row, then --allow-merged)`); return 1; }
  }
  log(`= brief clear — no open PR or live session on ${address(kind, number)}${merged.length ? ` (${merged.length} merged PR(s) allowed: --allow-merged)` : ""}`);
  return 0;
}

/** `send --priority` values: send_message's own queue hints (now interrupts the running turn). */
export const SEND_PRIORITIES = ["now", "next", "later"];
const BUS_ISSUE = 8679;
/** How to reach a Codex orchestrator (D-083): GitHub only, never send_message. Pure. */
export const codexReach = (id) => `${id} is a Codex orchestrator (D-083): no send_message; post on GitHub (an \`orchestrator:\` comment on your PR, or a \`TO: codex\` block on bus #${BUS_ISSUE})`;

/** Who a message to `to` goes to NOW (#1780 c7405520684 rank 3): `orchestrator` → the newest block's session; `sentinel` → its `sentinel:` line (#10211 A1; none → code `no-sentinel`); `shepherd` → its `shepherd:` line; a
 *  `session_…` an older block names (a retired orchestrator) → the newest block's too; any other session passes
 *  through. Pure. @returns {{ session: string, why: string } | { error: string, code: string }} */
export function resolveRecipient(to, blocks, { backup = false } = {}) {
  const newest = newestBlock(blocks);
  // D-083 (#12917): a Codex orchestrator has no session to send_message; GitHub is its bus.
  if (CODEX_SESSION_RE.test(to)) return { error: codexReach(to), code: "codex-orchestrator" };
  const where = newest ? `block at ${newest.at || "?"}` : "";
  if (to === "anchor") {
    if (!newest?.anchor) return { error: `the newest \`\`\`orchestrator block on #${ORCH_ISSUE} names no \`anchor:\`: launch the successor with create_session (dispatcher references/rotation.md step 4)`, code: "no-anchor" };
    if (!backup) return { session: newest.anchor, why: `the orchestrator anchor (${where}); on \`inactive session\` re-run with --backup` };
    if (!newest.anchorBackup) return { error: `the newest \`\`\`orchestrator block on #${ORCH_ISSUE} names no backup anchor (\`anchor: … ; backup session_…\`): launch the successor with create_session`, code: "no-anchor" };
    return { session: newest.anchorBackup, why: `the backup orchestrator anchor (${where})` };
  }
  if (to === "sentinel") {
    if (!newest?.sentinel) return { error: `the newest \`\`\`orchestrator block on #${ORCH_ISSUE} names no \`sentinel:\`: no PR sentinel is live, so keep (or re-take) subscribe_pr_activity on your PR and stay until its ready run concludes (a red is yours, skill \`steward\` §Red; green → unsubscribe and end)`, code: "no-sentinel" };
    return { session: newest.sentinel, why: `the live PR sentinel (${where})` };
  }
  if (to === "shepherd") {
    if (!newest?.shepherd) return { error: `the newest \`\`\`orchestrator block on #${ORCH_ISSUE} names no \`shepherd:\`: no PR shepherd is live; the orchestrator launches one (${fleetRef("shepherd")} §Launch)`, code: "no-shepherd" };
    return { session: newest.shepherd, why: `the live PR shepherd (${where})` };
  }
  if (to === "orchestrator") {
    if (!newest?.session) {
      const codex = newestBlock(blocks, { host: "codex" });
      if (codex?.session) return { error: `the only orchestrator on #${ORCH_ISSUE} is Codex: ${codexReach(codex.session)}`, code: "codex-orchestrator" };
      return { error: `no \`\`\`orchestrator block with a session on #${ORCH_ISSUE}`, code: "no-orchestrator" };
    }
    return { session: newest.session, why: `the newest orchestrator (${where})` };
  }
  if (!/^(?:session|cse)_[A-Za-z0-9]{6,}$/.test(to)) return { error: `recipient must be \`orchestrator\` or a session id, got ${to}`, code: "usage" };
  if (anchorIds(blocks).has(to)) return { session: to, why: "an orchestrator anchor (D-081): sent as given" };
  if (newest?.session && to !== newest.session && lineageOrchestrators(blocks).has(to))
    return { session: newest.session, why: `${to} is a retired orchestrator; its successor (${where})` };
  return { session: to, why: to === newest?.session ? `the newest orchestrator (${where})` : "not an orchestrator in the block chain: sent as given" };
}

/** #15015 m2: why a resolved `send` target may be a dead seat, one line each: the block that names it is
 *  STALE_BLOCK_HOURS old or more (newestBlock compares `at:` only), or a Board comment carries a `DEAD <session>` line
 *  (child-health's) for it. Empty when neither. Pure. */
export function sendWarnings(session, blocks, texts, now = Date.now()) {
  const out = [];
  const key = (id) => String(id || "").replace(/^(?:session|cse)_/, "");
  const block = newestBlock((blocks || []).filter((b) => [b.session, b.sentinel, b.shepherd, b.anchor, b.anchorBackup].some((x) => x && key(x) === key(session))));
  const age = block ? blockAgeHours(block, now) : null;
  if (age != null && age >= STALE_BLOCK_HOURS) out.push(`warning: the block naming ${session} is ${age} h old (at ${block.at}; ${STALE_BLOCK_HOURS} h or more reads as a seat that left no successor): check it with get_session, or pass --sessions <list_sessions page>, before trusting the send`);
  const dead = (texts || []).some((t) => String(t || "").split("\n").some((l) => { const m = /^\s*(?:[-*]\s+)?`?DEAD\s+((?:session|cse)_[A-Za-z0-9]+)/.exec(l); return m && key(m[1]) === key(session); }));
  if (dead) out.push(`warning: #${ORCH_ISSUE} holds a \`DEAD ${session}\` line: that seat was reported dead; check it with get_session before trusting the send`);
  return out;
}
/** The flags `send` takes; any other `--word` token is usage, not message text (#15015 m2: `--sessions f.json` was
 *  appended to the message body). */
const SEND_VALUED = Object.freeze(["--blocks", "--account", "--sessions", "--priority"]);
const SEND_BOOLS = Object.freeze(["--json", "--backup", "--verbose"]);

/** Retro R10 A4 (#13426): 6 of 6 workers at 18–19Z on 2026-12-17 got `no-orchestrator` ("not a complete orchestrator
 *  record") from `send orchestrator` and improvised a raw send_message. The one fallback: the newest Claude block of this
 *  scope that names a session and a timestamp, complete or not (by a Board login). null when none does. Pure. */
export function fallbackOrchestrator(texts, authors = null, scope = null, { logins } = {}) {
  const items = [].concat(texts || []), found = [];
  for (let i = 0; i < items.length; i++) {
    if (!trustedAuthor(authors?.[i], logins)) continue;
    for (const b of parseOrchestratorBlocks([items[i]]).blocks) if (b.session && Number.isFinite(Date.parse(b.at))) found.push(b);
  }
  const b = newestBlock(scopeBlocks(found, scope));
  return b ? { session: b.session, source: "fallback", why: `the newest block naming a session (block at ${b.at}); no complete orchestrator record routes for this account, so confirm the session is live (get_session) before send_message` } : null;
}

/** The spec with its tip set to paused while `hold` (a Board comment) stands; unchanged otherwise. Pure. */
export function withHold(spec, hold) {
  if (!hold || spec.tip?.state === "paused") return spec;
  const where = hold.html_url || `Board #${BOARD} comment ${hold.id}`;
  return { ...spec, tip: { state: "paused", sha: spec.tip?.sha, note: `HOLD ALL (${where}): push nothing until a hold-lifted: marker${spec.tip?.note ? `; then: ${spec.tip.note}` : ""}` } };
}

/** `lint --block` (retro R10 B6): every problem in the ```orchestrator block(s) of `text`: none found, a parse problem
 *  (parseOrchestratorBlocks), no `anchor:` or a partial `triggers:` list (lib/roles.mjs blockLint). Pure. */
export function lintBlockText(text, roles = null) {
  const fences = orchestratorFences(text);
  if (!fences.length) return ["no ```orchestrator block in the file"];
  const { blocks, problems } = parseOrchestratorBlocks(text, roles);
  return [...problems, ...blocks.flatMap((b, i) => blockLint(b, fences[i]).map((x) => `block ${i}: ${x}`))];
}

export function main(argv, { readDoneTip = null, log = console.log, read = (f) => fs.readFileSync(f, "utf8"), write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, listOpen = listOpenPulls, api = ghApi, readHold = () => { const r = boardHoldRead({ get: api }); if (r.unread) throw new Error(r.unread); return r.hold; }, readTip = () => readTipRun({ api }), now = Date.now, env = process.env, readSync = (n) => liveSync(n, { api }), postComment = (n, body) => ghComment(n, body), prefetch = undefined } = {}) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") { log(USAGE); return cmd ? 0 : 2; }
  if (cmd === "lint" && rest[0] === "--routine") {
    if (!rest[1]) { log(USAGE); return 2; }
    let text;
    try { text = read(rest[1]); } catch (e) { log(`= brief cannot-judge — ${e.message}`); return 3; }
    const m = lintRoutine(text);
    m.forEach((x) => log(`untracked: ${x}`));
    log(m.length ? `= brief lint-refused — ${m.length} untracked scratch path(s)` : "= brief lint-ok (routine)");
    return m.length ? 1 : 0;
  }
  if (cmd === "lint" && rest[0] === "--block") {
    if (!rest[1]) { log(USAGE); return 2; }
    let text;
    try { text = read(rest[1]); } catch (e) { log(`= brief cannot-judge — ${e.message}`); return 3; }
    const m = lintBlockText(text);
    m.forEach((x) => log(`block: ${x}`));
    log(m.length ? `= brief lint-refused — ${m.length} block problem(s)` : "= brief lint-ok (block)");
    return m.length ? 1 : 0;
  }
  if (cmd === "lint") {
    if (!rest[0]) { log(USAGE); return 2; }
    let text;
    try { text = read(rest[0]); } catch (e) { log(`= brief cannot-judge — ${e.message}`); return 3; }
    const m = lintBrief(text, { now: now() });
    m.forEach((x) => log(`missing: ${x}`));
    const adv = stopAtAdvice(text);
    if (adv) log(`advisory: ${adv}`);
    log(m.length ? `= brief lint-refused — ${m.length} missing line(s)` : "= brief lint-ok");
    return m.length ? 1 : 0;
  }
  if (cmd === "dup") {
    const issue = flag(rest, "--issue"), pr = flag(rest, "--pr"), red = flag(rest, "--deploy-red"), slug = flag(rest, "--task"), sync = flag(rest, "--sync");
    if (sync != null) {
      if (!/^\d{1,7}$/.test(sync)) { log(USAGE); return 2; }
      return dupCheck({ kind: "SYNC", number: sync, sessionsFile: flag(rest, "--sessions"), log, listOpen, api });
    }
    if (slug != null) {
      if (!SLUG_RE.test(slug)) { log(USAGE); return 2; }
      return dupCheck({ kind: "TASK", number: slug, sessionsFile: flag(rest, "--sessions"), log, listOpen, api });
    }
    const number = issue || pr || red;
    if (!(red && !issue && !pr ? /^\d{1,12}$/ : /^\d{1,7}$/).test(number || "")) { log(USAGE); return 2; }
    return dupCheck({ kind: issue ? "ISSUE" : pr ? "CONTINUE PR" : "DEPLOY-RED", number, sessionsFile: flag(rest, "--sessions"), log, listOpen, api, allowMerged: rest.includes("--allow-merged") });
  }
  if (cmd === "sync") {
    if (!/^\d{1,7}$/.test(rest[0] || "")) { log(`sync: the PR number\n${USAGE}`); return 2; }
    const live = readSync(rest[0]); // #9552 m1: the verdict sync-pr will read, never the one the caller remembers
    if (live.error) { log(`= brief sync-refused #${rest[0]} — ${live.error}`); return 3; }
    if (!SYNC_VERDICTS.includes(live.verdict)) { log(`= brief sync-refused #${rest[0]} — needs-sync reads \`${live.verdict}\` on ${String(live.head).slice(0, 7)}: sync-pr would refuse it; send nothing`); return 1; }
    const said = flag(rest, "--verdict");
    if (said && said !== live.verdict) log(`note: --verdict ${said} is stale; needs-sync now reads ${live.verdict}`);
    const m = syncMessage({ number: rest[0], ...live });
    if (m.error) { log(`sync: ${m.error}\n${USAGE}`); return 2; }
    log(m.text);
    log(`= brief sync #${rest[0]} — send_message the text above to the live standing sync worker (\`dup --sync ${rest[0]}\` names it; none live: render a SYNC launch)`);
    return 0;
  }
  if (cmd === "fit") {
    // R1 (#13753): each role's launch (first turn + the skills it loads) and the working room its STOP AT leaves.
    const ctx = contextCaps(), role = flag(rest, "--role"), extra = (flag(rest, "--skills") || "").split(",").filter(Boolean);
    if (!ctx) { log("= brief cannot-judge — tests/data/fleet-roles.json has no context"); return 3; }
    const roles = role ? [role] : Object.keys(ctx.caps || {});
    for (const r of roles) {
      const spec = { capRole: r, role: r, skills: extra, stopAt: ctx.caps?.[r] || undefined };
      const z = roomK(spec, ctx);
      const L = z || launchK(spec, ctx);
      log(`= brief fit ${r} — launch ~${L.launchK}k (first turn ${L.firstK}k + skills ${L.skillsK}k${L.skills.length ? `: ${L.skills.map((x) => `${x.name} ${x.k}k`).join(", ")}` : ""})${z ? ` · STOP AT ${z.stopAt} ≈ ${z.budgetK}k · room ${z.roomK}k${z.rows != null ? ` · ~${z.rows} rows at ${z.rowK}k` : ""}` : " · no STOP AT (compacts in place)"}`);
    }
    return 0;
  }
  if (cmd === "role") {
    let r;
    let acct;
    try { acct = loadAccount(undefined, { account: flag(rest, "--account") || "" }); r = roleEnv(rest[0], acct.roles); } catch (e) { log(`= brief cannot-judge — fleet roles: ${e.message}`); return 3; }
    if (!r) { log(`= brief role-unknown — "${rest[0] ?? ""}" (name a role from tests/data/fleet-roles.json)`); return rest[0] ? 1 : 2; }
    log(`${r.id}`);
    const others = acct.key ? accountKeys().filter((k) => k !== acct.key) : [];
    log(`= brief role ${r.role} — environment "${r.name}", permission_mode ${r.permissionMode}${r.model ? `, model ${r.model}` : ""}` +
      (acct.key ? ` — account ${acct.key} (${acct.why})${others.length ? `; create_session "not found": rerun with --account ${others.join(" | ")}` : ""}` : ""));
    return 0;
  }
  if (cmd === "reap") {
    const tf = flag(rest, "--triggers"), bf = flag(rest, "--blocks");
    let sf = flag(rest, "--sessions");
    if (!sf) { try { if (read(REAP_SESSIONS)) sf = REAP_SESSIONS; } catch { /* none saved */ } }
    let triggers = null, texts, sessions = [];
    try {
      if (tf) { const tj = JSON.parse(read(tf)); triggers = Array.isArray(tj) ? tj : tj.triggers || tj.data || []; }
      if (bf) texts = blockTexts(read(bf));
      if (sf) { const sj = JSON.parse(read(sf)); sessions = Array.isArray(sj) ? sj : sj.data || sj.sessions || []; }
    } catch (e) { log(`= brief cannot-judge — ${e.message}`); return 3; }
    if (!texts) {
      const r = boardFor(null, { read, api, prefetch });
      if (r.error) { log(`= brief cannot-judge — ${r.error}`); return 3; }
      if (r.warning) log(`warning: ${r.warning}`);
      // #10511 H5-1: a block by a non-Board login names no trigger to reap.
      texts = r.texts.filter((_, i) => trustedAuthor(r.authors[i]));
    }
    let roles = null;
    try { roles = loadRoles(); } catch { /* the block's env-role is then unchecked */ }
    const parsed = parseOrchestratorBlocks(texts, roles);
    parsed.problems.forEach((x) => log(`block: ${x}`));
    // Only this account's blocks: another account's newest block would mark this account's routines stale.
    const scope = blockScope({ env }), blocks = scopeBlocks(parsed.blocks, scope);
    if (blocks.length < parsed.blocks.length) log(`note: ${parsed.blocks.length - blocks.length} block(s) of another account left out (this one: ${scope.key})`);
    const derived = !triggers;
    if (derived) {
      triggers = blockTriggers(blocks);
      log(`note: no --triggers file: ${triggers.length} trigger id(s) from the blocks of the last ${REAP_BLOCK_HOURS} h, each a \`candidate\` (may already be disabled), never an act; pass --triggers <saved list_triggers {enabled:true}> for \`disable\` lines`);
    }
    if (!sf) log("warning: no --sessions file: archived sessions NOT detected (save list_sessions and pass it)");
    else if (sf === REAP_SESSIONS && !flag(rest, "--sessions")) log(`note: sessions from ${REAP_SESSIONS} (archived rows are dropped there: pass a fresh list_sessions page for the archived rule)`);
    if (!blocks.length) log("warning: no ```orchestrator block found: only the archived rule applies");
    // #15019 R5: a seat whose block is not the newest would be told to disable its own routines; it reaps nothing.
    const self = String(sessionOwner(env) || "").replace(/^cloud:/, "");
    const stopped = reapStop({ blocks, triggers, sessions, self });
    if (stopped) { log(`= brief reap-stopped — ${stopped}`); return 1; }
    const { acts, kept } = fleetKept(reapActs({ blocks, triggers, sessions }), blocks, sessions);
    // #12833 T4: the sentinel's / shepherd's backstop routine is bound to that fleet session, not the orchestrator.
    kept.forEach((a) => log(a.via === "block" ? `keep ${a.trigger} — bound to the newest block's ${a.fleet}: ${a.session}`
      : `keep ${a.trigger} — bound to a live ${a.fleet} the block does not name: ${a.session} (board-log.mjs --fleet ${a.fleet} ${a.session})`));
    // 2026-12-08: a bare reap re-printed 8 `disable` lines for triggers disabled at 10:25Z and 16:59Z (block ids carry no state).
    acts.forEach((a) => log(derived ? a.line.replace(/^disable /, "candidate ") : a.line));
    if (blocks.length) log(lineageLine(newestBlock(blocks)));
    // R10 B7: one routine count; the enabled page says how many of the newest block's ids are still armed.
    const armed = derived ? null : routinesArmed(newestBlock(blocks), triggers);
    if (armed) log(armed.line);
    log(derived ? `= brief reap — 0 trigger(s) to disable, ${acts.length} candidate(s) (may already be disabled): save list_triggers {enabled:true} and pass --triggers`
      : `= brief reap — ${acts.length} trigger(s) to disable (update_trigger enabled:false; log each act)`);
    return 0;
  }
  if (cmd === "send") {
    const bf = flag(rest, "--blocks"), account = flag(rest, "--account") || "", sf = flag(rest, "--sessions");
    const words = rest.filter((a, i) => !SEND_BOOLS.includes(a) && !SEND_VALUED.includes(a) && !SEND_VALUED.includes(rest[i - 1]));
    const unknown = words.find((a) => /^--[a-z][\w-]*$/i.test(a));
    if (unknown) { log(`= brief usage — send: unknown flag ${unknown} (takes ${[...SEND_VALUED.map((f) => `${f} <v>`), ...SEND_BOOLS].join(", ")}); nothing resolved\n${USAGE}`); return 2; }
    if (rest.at(-1) === "--sessions" || (sf && SEND_BOOLS.concat(SEND_VALUED).includes(sf))) { log(`= brief usage — send: --sessions needs a saved list_sessions page\n${USAGE}`); return 2; }
    const [to, ...msg] = words;
    const message = msg.join(" ").trim();
    if (!to || !message) { log(USAGE); return 2; }
    // #15019 R7: a STOP, cap or hold steer is sent with priority "now" (other-hosts.md §Claude); the flag carries it to the call.
    const priority = rest.includes("--priority") ? flag(rest, "--priority") || "" : null;
    if (priority != null && !SEND_PRIORITIES.includes(priority)) { log(`send: --priority takes ${SEND_PRIORITIES.join(" | ")}\n${USAGE}`); return 2; }
    const prio = priority ? `, priority: "${priority}"` : "";
    const board = boardFor(bf, { read, api, prefetch });
    if (board.error) { log(`= brief cannot-judge — ${board.error}`); return 3; }
    const scope = scopeFor(account, env);
    if (scope.error) { log(`= brief cannot-judge — ${scope.error}`); return 3; }
    const { blocks, skipped } = rotationVerdict(board.texts, board.authors, scope);
    const notes = (ok = true) => { if (!rest.includes("--json")) sendNotes(board, skipped, { ok, verbose: rest.includes("--verbose") }).forEach((x) => log(x)); };
    let res = resolveRecipient(to, blocks, { backup: rest.includes("--backup") });
    if (res.code === "no-orchestrator") res = fallbackOrchestrator(board.texts, board.authors, scope) || res;
    if (res.error) { log(`= brief ${res.code} — ${res.error}`); notes(false); return res.code === "usage" ? 2 : 1; }
    // #15015 m2: a target the saved pages read archived refuses messages; an old block or a DEAD line only warns.
    if (sf) {
      let sessions;
      try { sessions = readSessionsText(read(sf)); } catch (e) { log(`= brief cannot-judge — ${sf}: ${e.message}`); return 3; }
      const key = (id) => String(id || "").replace(/^(?:session|cse)_/, "");
      const row = sessions.find((x) => x?.id && key(x.id) === key(res.session));
      if (isArchived(row)) {
        log(`= brief archived-target — ${res.session} (${res.why}) is archived on ${sf}: it refuses messages, nothing to send; the seat has no live successor on #${ORCH_ISSUE} (a worker: note it on your PR and carry on; an orchestrator: post your block first)`);
        notes(false);
        return 1;
      }
    }
    const warns = sendWarnings(res.session, blocks, board.texts, now());
    if (rest.includes("--json")) { log(JSON.stringify({ session_id: res.session, message, ...(priority ? { priority } : {}) })); warns.forEach((w) => log(w)); return 0; }
    log(res.session);
    log(`= brief send ${res.session} — ${res.why} [source: ${res.source || "board"}]; call send_message {session_id: "${res.session}"${prio}} with the message below`);
    log(message);
    if (accountNote(scope)) log(accountNote(scope));
    warns.forEach((w) => log(w));
    notes();
    // Retro #11889 T1: callers pipe this to `tail -3`; the notes above used to bury the id, so the id closes the output.
    log(`NEXT: send_message {session_id: "${res.session}"${prio}}`);
    return 0;
  }
  if (cmd === "orchestrator" || cmd === "lineage") {
    const bf = flag(rest, "--blocks"), account = flag(rest, "--account") || "";
    // `orchestrator` takes only --blocks <file> and --account <key>: an unknown flag (the retired legacy startup flag
    // among them, #10731) is a usage error before any Board read.
    const valued = ["--blocks", "--account"];
    if (cmd === "orchestrator" && rest.some((a, i) => a.startsWith("--") && !valued.includes(a) && !valued.includes(rest[i - 1]))) { log(USAGE); return 2; }
    const next = cmd === "lineage" && rest.includes("--next");
    let sf = next ? null : flag(rest, "--sessions");
    // A bare `lineage` reads the saved sessions like a bare `reap` (surface audit S6); none saved is still a usage error.
    if (cmd === "lineage" && !sf && !next) {
      try { if (read(REAP_SESSIONS)) sf = REAP_SESSIONS; } catch { /* none saved */ }
      if (!sf) { log(`no --sessions file and no ${REAP_SESSIONS}: save list_sessions {mine:true} and pass it\n${USAGE}`); return 2; }
      if (!rest.includes("--json")) log(`note: sessions from ${REAP_SESSIONS} (pass --sessions <fresh list_sessions page> for the current state)`);
    }
    let sessions = [];
    try { if (sf) sessions = readSessionsText(read(sf)); } catch (e) { log(`= brief cannot-judge — ${e.message}`); return 3; }
    const board = boardFor(bf, { read, api, prefetch });
    if (board.error) { log(`= brief cannot-judge — ${board.error}`); return 3; }
    const scope = scopeFor(account, env);
    if (scope.error) { log(`= brief cannot-judge — ${scope.error}`); return 3; }
    const { blocks, newest, codex, skipped } = rotationVerdict(board.texts, board.authors, scope);
    const notes = () => { if (!rest.includes("--json")) boardNotes(board, skipped).forEach((x) => log(x)); };
    const codexLine = () => { if (codex?.session && !rest.includes("--json")) log(`codex: ${codex.session} — block at ${codex.at || "?"}; ${codexReach(codex.session)}`); };
    if (cmd === "orchestrator" && !newest?.session && codex?.session) {
      // D-083: a Codex-only Board. Line 1 is its id; the verdict says it takes no send_message.
      log(codex.session);
      log(`= brief orchestrator ${codex.session} — block at ${codex.at || "?"}; host codex: ${codexReach(codex.session)}`);
      notes();
      return 0;
    }
    if (!newest?.session) { log(`= brief no-orchestrator — no \`\`\`orchestrator block with a session on #${ORCH_ISSUE}`); notes(); return 1; }
    if (next) {
      // D-081: the successor's depth is its launcher's + 1 (the anchor's when the block names one).
      const nd = nextDepth(newest);
      if (!nd) { log(`= brief lineage-unknown — the newest block (${newest.session}) has no lineage: line and no anchor: line`); notes(); return 1; }
      log(`${nd.depth}/${nd.cap}`);
      log(`= brief lineage-next ${nd.depth}/${nd.cap} — launcher: ${nd.launcher === "anchor" ? `the anchor ${nd.session} (SPAWN ORCH via \`brief.mjs send anchor\`)` : `this orchestrator ${nd.session} (create_session)`}; the successor writes \`lineage: ${nd.depth}/${nd.cap}\``);
      notes();
      return 0;
    }
    if (cmd === "orchestrator") {
      log(newest.session);
      log(`= brief orchestrator ${newest.session} — block at ${newest.at || "?"}; ${lineageLine(newest)}`);
      const need = freshRootNeed(newest);
      if (need) log(`needs: ${need}`);
      codexLine();
      notes();
      return 0;
    }
    const rows = lineageSessions({ blocks, sessions });
    // #12654: anchors (D-081) are orchestrators, never lineage rows; list them on their own lines.
    const anchors = anchorRows({ blocks, sessions });
    if (rest.includes("--json")) { log(JSON.stringify({ orchestrator: newest.session, rows, anchors }, null, 1)); return 0; }
    const title = (t) => t.replace(/\s+/g, " ").slice(0, 70);
    for (const a of anchors) log(`ANCHOR ${a.id} ${a.slot} ${a.state === "live" ? a.bucket : a.state.toUpperCase()}${a.title ? ` — ${title(a.title)}` : ""}`);
    // A fleet session's link is the block's sentinel:/shepherd: line, not its parent (#12654): FLEET, never ORPHAN.
    for (const r of rows) log(`${r.role === "fleet" ? "FLEET " : r.current ? "CHILD " : "ORPHAN"} ${r.id} ${r.bucket} ${r.role === "fleet" ? `${r.fleet} (block line)` : `parent ${r.parent}`} — ${title(r.title)}`);
    const orphans = rows.filter((r) => !r.current && r.role !== "fleet").length;
    const fleet = rows.filter((r) => r.role === "fleet").length;
    log(`= brief lineage — ${rows.length} live session(s) under the block chain, ${orphans} under a predecessor (message them as the newest block's ${newest.session})${fleet ? `, ${fleet} fleet` : ""}${anchors.length ? `, ${anchors.length} anchor(s)${anchors.some((a) => a.state !== "live") ? " — one is gone: name a new anchor in the block and tell Bryce" : ""}` : ""}`);
    notes();
    return 0;
  }
  if (cmd === "launch" && rest.includes("--spec")) {
    // #15018 R8: a hand-written spec (a TASK, CONTINUE PR or DEPLOY-RED) launches by render's checks and launchArgs,
    // as an issue does; --admit is required here, so leaving it out never turns the admit-0 gate off.
    const specFile = flag(rest, "--spec");
    if (!specFile || specFile.startsWith("--") || rest.includes("--issue") || rest.includes("--attended") || rest.includes("--comment")) { log(USAGE); return 2; }
    if (admitArg(rest, env) == null) { log(`launch --spec needs --admit <n> (status-board's admit line): without it the admit-0 gate is off\n${USAGE}`); return 2; }
    let spec;
    try { spec = JSON.parse(read(specFile)); } catch (e) { log(`= brief cannot-judge — ${specFile}: ${e.message}`); return 3; }
    let rendered = "";
    const code = renderChecked(spec, rest, { log, listOpen, api, readHold, readTip, now, env, emit: (t) => { rendered = t; } });
    if (code) return code;
    log(rendered);
    log("");
    const unit = `${spec.kind} ${specId(spec)}`;
    log(`CREATE_SESSION: ${JSON.stringify(launchArgs(spec, `${unit}: ${String(spec.task || "").replace(/\s+/g, " ").trim()}`.slice(0, 120), rendered, { account: flag(rest, "--account") }))}`);
    log(`= brief launch ${unit} — pass CREATE_SESSION to create_session as is (prompt = the text above the LAUNCH: block)`);
    return 0;
  }
  if (cmd === "spec" || cmd === "launch") {
    const n = flag(rest, "--issue"), member = flag(rest, "--batch-member"), planner = rest.includes("--planner"), wave = flag(rest, "--wave");
    if (!/^\d{1,7}$/.test(n || "") || (member != null && !/^m\d+$/.test(member)) || (planner && member != null) || (cmd === "launch" && rest.includes("--attended"))) { log(USAGE); return 2; }
    // #11896 T3: --wave <k> (planners launched together) divides the room under the intake pause by k.
    if (wave != null && (!planner || !/^[1-9]\d{0,2}$/.test(wave))) { log(`--wave takes the count of planners launched together (1-999) and goes with --planner\n${USAGE}`); return 2; }
    const issue = api(`issues/${n}`);
    if (issue.error) { log(`= brief cannot-judge — issue #${n}: ${issue.error}`); return 3; }
    let tip = null;
    try { tip = liveTip((readDoneTip || (() => readDoneTipRun({ api })))()); } catch { /* unread: specFromIssue marks the tip paused */ }
    let askAt = flag(rest, "--ask-at") || (flag(rest, "--ask") ? "now" : undefined);
    if (askAt === "now") askAt = stampUtc(now());
    const tipArg = tip && { state: tip.state, sha: tip.sha, ...(tip.state === "green" ? {} : { note: `live ${tip.why}: a DEPLOY-RED fix lands first; work on, and sync onto the tip once it does` }) };
    let r;
    if (planner) {
      const words = flag(rest, "--admit-override"), at = flag(rest, "--admit-override-at");
      if (!words !== !at) { log(`--admit-override takes Bryce's words and --admit-override-at his time, both\n${USAGE}`); return 2; }
      if (words && overrideCount({ words, at }) == null) { log(OVERRIDE_UNCOUNTED); return 2; }
      const labels = (issue.json?.labels || []).map((l) => (typeof l === "string" ? l : l.name));
      const staging = PLANNER_LABELS.every((l) => labels.includes(l)) && issue.json?.state === "open" && !issue.json?.pull_request;
      r = plannerSpecFromIssue(issue.json, { openBatches: staging ? openBatchCount({ api }) : null, wave: wave == null ? 1 : Number(wave), admitOverride: words ? { words, at } : undefined, ask: flag(rest, "--ask"), askAt, tip: tipArg });
      if (!r.error && words) r = { ...r, spec: capToOverride(r.spec, overrideCount({ words, at }), wave == null ? 1 : Number(wave), issue.json?.title) };
    } else {
      r = specFromIssue(issue.json, { member, ask: flag(rest, "--ask"), askAt, skills: skillNames(), state: flag(rest, "--state"), tip: tipArg });
      if (r.error && /planner shape is missing/.test(r.error) && PLANNER_LABELS.every((l) => (issue.json?.labels || []).some((x) => (x.name || x) === l)))
        log(`note: #${n} is a hunt staging issue: brief.mjs ${cmd} --planner --issue ${n}`);
    }
    if (r.error) { log(`= brief spec-refused — ${r.error}`); return r.code; }
    const deps = dependsOnIn(issue.json?.body);
    if (deps.length) { r.spec.dependsOn = deps; r.notes.push(`dependsOn ${deps.map((d) => `#${d}`).join(", ")} from the body: render WAITs while one is open`); }
    const fresh = missingOwned({ ...r.spec, new: [] }), marked = newInBody(fresh, issue.json?.body);
    if (marked.length) r.spec.new = marked;
    r.spec = proposeModel(r.spec, roleEnv(envRoleOf(r.spec)));
    const routed = withDomainSkills(r.spec);
    r.spec = routed.spec;
    if (routed.added.length) r.notes.push(`SKILLS: routed ${routed.added.map((k) => `\`${k}\``).join(", ")} from the OWNED paths (DOMAIN_SKILL_ROUTES, #13081 A-R12)`);
    r.notes.forEach((x) => log(`note: ${x}`));
    // #10219 m1: a live planner on the same staging issue refuses the spec (the slug is the issue's, so `dup --task`).
    if (planner && cmd === "spec" && !rest.includes("--no-dup")) {
      const code = dupCheck({ kind: "TASK", number: r.spec.slug, sessionsFile: flag(rest, "--sessions"), log, listOpen, api });
      if (code) return code;
    }
    if (cmd === "spec") {
      const out = flag(rest, "--out"), text = `${JSON.stringify(r.spec, null, 2)}\n`;
      if (out) { write(out, text); log(`= brief spec #${n}${member ? ` ${member}` : ""} — wrote ${out}; next: brief.mjs render --spec ${out} (or brief.mjs launch)`); }
      else log(text.trimEnd());
      return 0;
    }
    let rendered = "";
    const code = renderChecked(r.spec, rest, { log, listOpen, api, readHold, readTip, now, env, emit: (t) => { rendered = t; } });
    if (code) return code;
    log(rendered);
    log("");
    log(`CREATE_SESSION: ${JSON.stringify(launchArgs(r.spec, planner ? `TASK ${r.spec.slug}: plan #${n}`.slice(0, 120) : launchTitle(n, issue.json.title, member), rendered, { account: flag(rest, "--account") }))}`);
    log(`= brief launch #${n}${member ? ` ${member}` : ""} — pass CREATE_SESSION to create_session as is (prompt = the text above the LAUNCH: block)`);
    return 0;
  }
  if (cmd === "render") {
    const specFile = flag(rest, "--spec");
    if (!specFile) { log(USAGE); return 2; }
    let spec;
    try { spec = JSON.parse(read(specFile)); } catch (e) { log(`= brief cannot-judge — ${specFile}: ${e.message}`); return 3; }
    const promptOut = flag(rest, "--prompt-out");
    if (rest.includes("--comment")) return commentBrief(spec, rest, { log, listOpen, api, readHold, readTip, now, env, postComment, promptOut });
    if (!promptOut) return renderChecked(spec, rest, { log, listOpen, api, readHold, readTip, now, env, emit: log });
    let rendered = "";
    const code = renderChecked(spec, rest, { log, listOpen, api, readHold, readTip, now, env, emit: (t) => { rendered = t; } });
    if (code) return code;
    write(promptOut, `${splitLaunch(rendered).brief.trimEnd()}\n`);
    log(`= brief prompt-out — wrote ${promptOut} (the send text, no LAUNCH: block); pass its content as create_session prompt`);
    log(splitLaunch(rendered).launch.trimEnd());
    return 0;
  }
  if (cmd === "handover") {
    const out = flag(rest, "--out") || HANDOVER_FILE;
    const poll = flag(rest, "--poll-only");
    if (poll != null && !/^#?\d{1,7}(,#?\d{1,7})*$/.test(poll)) { log(`handover: --poll-only takes PR numbers, comma-separated\n${USAGE}`); return 2; }
    let account;
    try { account = readerAccount(flag(rest, "--account") || "", env); } catch (e) { log(`${e.message}\n${USAGE}`); return 2; }
    const got = fetchSentinel((p) => api(p), { account });
    if (got.error) { log(`= brief handover cannot-judge — ${got.error}`); return 3; }
    const h = handoverList(got.sentinel, poll ? poll.split(",") : []);
    write(out, h.text);
    log(`= brief handover ${h.entries.length} PR(s) → ${out} (the ${got.sentinel.session} block at ${got.sentinel.at})` +
      (h.skipped.length ? `; poll-only, never subscribed: ${h.skipped.map((n) => `#${n}`).join(" ")}` : ""));
    log("NEXT: the successor copies the file to scratch/sentinel/watch.txt, subscribes only to the open trains and the PRs whose CI runs, then runs the board reconcile (skill fleet sentinel.md HOW 0)");
    return 0;
  }
  if (cmd === "watch") {
    const n = (rest[0] || "").replace(/^#/, "");
    const r = fetchPr(n, (p) => api(p));
    if (r.error) { log(`= brief watch cannot-judge — ${r.error}`); return 3; }
    log(watchLine(r.pr));
    return 0;
  }
  log(USAGE);
  return 2;
}

/** #12906: the first line of a brief posted on an issue; a Codex lane reads the newest comment that starts with it
 *  (skill steward references/vendors.md §Codex start). */
export const BRIEF_COMMENT_MARK = "<!-- apex:brief -->";
/** The comment body: the marker, one line naming the issue, the brief in a text fence. Pure. */
export const briefCommentBody = (brief, n) =>
  `${BRIEF_COMMENT_MARK}\nBRIEF for \`ISSUE ${n}\` (\`brief.mjs render --comment\`; the newest such comment binds):\n\n\`\`\`\`text\n${String(brief).trimEnd()}\n\`\`\`\`\n`;
/** POST one issue comment through `gh api` REST (body on stdin). `gh` and `run` are injectable: tests never write. */
export function ghComment(n, body, { gh = "gh", run = spawnSync } = {}) {
  const r = run(gh, ["api", "-X", "POST", `repos/${REPO}/issues/${n}/comments`, "--input", "-"], { input: JSON.stringify({ body }), encoding: "utf8" });
  if (r?.error || r?.status !== 0) return { error: String(r?.error?.message || r?.stderr || `exit ${r?.status}`).trim() };
  try { return { url: JSON.parse(r.stdout || "{}").html_url || "" }; } catch { return { url: "" }; }
}
/** `render --comment <issue>`: render with every render check, then post the send text (no LAUNCH: block) on the issue. */
function commentBrief(spec, rest, { postComment, promptOut, ...o }) {
  const n = String(flag(rest, "--comment") || "").replace(/^#/, "");
  if (!/^\d{1,7}$/.test(n) || promptOut) { o.log(USAGE); return 2; }
  if (spec?.kind === "ISSUE" && String(spec.number) !== n) { o.log(`= brief comment-mismatch — the spec is ISSUE ${spec.number}; --comment names #${n}`); return 2; }
  let rendered = "";
  const code = renderChecked(spec, rest, { ...o, emit: (t) => { rendered = t; } });
  if (code) return code;
  const body = briefCommentBody(splitLaunch(rendered).brief, n);
  if (rest.includes("--dry-run")) { o.log(body.trimEnd()); o.log(`= brief comment dry-run — would POST repos/${REPO}/issues/${n}/comments (nothing written)`); return 0; }
  const r = postComment(n, body);
  if (r?.error) { o.log(`= brief comment-failed — #${n}: ${r.error}`); return 3; }
  o.log(`= brief comment — posted the brief on #${n}${r?.url ? ` (${r.url})` : ""}; Bryce pastes only \`ISSUE ${n}\` into Codex`);
  return 0;
}

/** Where a rotating sentinel's subscription list goes (gitignored scratch, read by its successor). */
export const HANDOVER_FILE = "scratch/sentinel/handover.txt";

/** #13081 A-R9 / #13080 B-R6: the published watch list (pr-line `parseSentinelBlock`) minus the poll-only PRs, as
 *  watch.txt lines (`#<n> <sha8>`), so the successor subscribes each held PR once and never a poll-only one
 *  (5 sentinels retried #11958's refused subscribe). Pure. */
export function handoverList(sentinel, pollOnly = []) {
  const skip = new Set(pollOnly.map((n) => Number(String(n).replace(/^#/, ""))));
  const all = [...(sentinel?.watch || new Map()).entries()].sort((a, b) => a[0] - b[0]);
  const entries = all.filter(([n]) => !skip.has(n));
  const skipped = all.filter(([n]) => skip.has(n)).map(([n]) => n);
  return { entries, skipped, text: entries.map(([n, sha]) => `#${n} ${sha}`).join("\n") + (entries.length ? "\n" : "") };
}

/** #10219 m1: the live count of open `batch` issues, read with this tool's API by default; the reader itself lives in
 *  lib/brief-from-issue.mjs so gh-post.mjs gates a filing on the same count (#15015 m1). null when unread. */
export const openBatchCount = ({ api = ghApi, maxPages = 5 } = {}) => countOpenBatches({ api, maxPages });

/** #13312 m3 (D-#13312): a planner spec's intake cap honours the count Bryce's admitOverride names: at most `count`
 *  batches across the wave (floored per planner), never over the cap the spec already holds. The task text and the
 *  STATE line are rebuilt with the lower cap. Pure. */
export function capToOverride(spec, count, wave = 1, title = "") {
  if (!spec || !Number.isInteger(count)) return spec;
  const k = Number.isInteger(wave) && wave > 0 ? wave : 1;
  const cap = Math.min(spec.intakeCap ?? PLANNER_CAP, Math.floor(count / k));
  if (cap === spec.intakeCap) return spec;
  const openBatches = Number((/(\d+) open batch issue/.exec(spec.state || "") || [])[1]);
  return {
    ...spec, intakeCap: cap,
    task: plannerTask({ number: spec.number, title: title || "", cap, openBatches: Number.isFinite(openBatches) ? openBatches : null, wave: k, override: true }),
    state: String(spec.state || "").replace(/intake cap \d+/, `intake cap ${cap} (Bryce's override: up to ${count} batches)`),
  };
}

/** The create_session arguments for a rendered brief: title, tags, prompt (the sent text), environment, mode, model,
 *  source and the extra allowed tools. `environment_id` comes from the fleet roles of this account (`role`). */
export function launchArgs(spec, title, rendered, { account = "", roles } = {}) {
  let env = null;
  try { env = roleEnv(envRoleOf(spec), roles || loadAccount(undefined, { account: account || "" }).roles); } catch { /* unresolved: omitted */ }
  const model = modelOf(spec, env);
  return {
    title, tags: launchTags(spec), prompt: splitLaunch(rendered).brief.trimEnd(),
    ...(env?.id ? { environment_id: env.id } : {}),
    permission_mode: spec.permissionMode || env?.permissionMode || "auto",
    ...(model === "inherited" ? {} : { model }),
    source_url: spec.sourceUrl || REPO_URL, ...(sourceRevision(spec) ? { source_revision: sourceRevision(spec) } : {}),
    extra_allowed_tools: [...EXTRA_ALLOWED_TOOLS],
  };
}

/** The render flags that set brief lines (#10552: 15 renders were each followed by a `sed -i` of the ASK, STOP and
 *  MESSAGE lines, which bypassed `lint`): `--grant <words> --grant-at <time|now>` (the ASK line for a launch under
 *  Bryce's standing grant), `--stop <text>` (STOP AND TELL ME), `--stop-at start+<N>k` (STOP AT) and
 *  `--report "<a> | <b>"` (the MESSAGE ME moments). Returns { spec } or { error } (a usage error). Pure. */
export const RENDER_FLAGS = Object.freeze(["--grant", "--grant-at", "--stop", "--stop-at", "--report", "--oversize"]);
export function withRenderFlags(spec, argv) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return { spec };
  const v = {};
  for (const f of RENDER_FLAGS) {
    if (!argv.includes(f)) continue;
    const x = flag(argv, f);
    if (x == null || !String(x).trim() || RENDER_FLAGS.includes(x)) return { error: `${f} needs a value` };
    v[f] = String(x).trim();
  }
  if (!v["--grant"] !== !v["--grant-at"]) return { error: "--grant takes Bryce's words and --grant-at his time (or now), both" };
  const out = { ...spec };
  if (v["--grant"]) out.grant = { words: v["--grant"], at: v["--grant-at"] };
  if (v["--stop"]) out.stopAndTell = v["--stop"];
  if (v["--stop-at"]) out.stopAt = v["--stop-at"];
  if (v["--oversize"]) out.oversize = v["--oversize"];
  if (v["--report"]) out.report = v["--report"].split("|").map((x) => x.trim()).filter(Boolean);
  return { spec: out };
}

/** A PR's own fragments: every PR adds one, so a shared directory is no conflict. */
const FRAGMENT_DIR_RE = /^(?:docs\/changelog\.d|tests\/data\/ratchets\.d)(?:\/|$)/;
/** #16727 m2: the paths two OWNED lists (files, `dir/` or globs) have in common, the narrower spelling of each, without
 *  the fragment directories. Pure given `isDir`. */
export function sharedPaths(a = [], b = [], isDir) {
  const norm = (xs) => xs.map(bare).map((p) => (!/[*?\[]|\/$/.test(p) && isDirEntry(p, isDir) ? `${p}/` : p)).filter((p) => !FRAGMENT_DIR_RE.test(p));
  const mine = norm(a), out = new Set();
  for (const q of norm(b)) for (const p of mine) if (ownsPath([p], q)) out.add(q); else if (ownsPath([q], p)) out.add(p);
  return [...out].sort();
}
/** The live prefetch of sharedWarning's first files pages: one parallel round; null when it cannot run. */
const filesPrefetch = (paths) => {
  const got = batchGet(paths.map(urlFor));
  return got && new Map(paths.filter((p) => got.has(urlFor(p))).map((p) => [p, got.get(urlFor(p))]));
};
/** #16727 m2: the one warning line that names the spec's OWNED files also in an open draft PR's diff or on a claimed
 *  open batch's OWNED line, and every read that failed ("unread"); null when nothing is shared and all was read. The
 *  spec's own issue or PR, and the issues that PR links, are left out. It judges `spec.owned` as written, before
 *  renderBrief adds tests and docs. Advisory: a failed read is named in the line, never thrown. */
export function sharedWarning(spec, { listOpen, api, prefetch = api === ghApi ? filesPrefetch : null } = {}) {
  const owned = (Array.isArray(spec?.owned) ? spec.owned : []).filter((p) => !FRAGMENT_DIR_RE.test(bare(p)));
  if (!owned.length) return null;
  const self = Number(spec.number), own = new Set([self]), hits = [], unread = [];
  const pick = (j) => { if (!Array.isArray(j)) throw new Error("no list"); return j; };
  const attempt = (what, fn) => { try { return fn(); } catch (e) { unread.push([what, e?.message || e]); return []; } };
  const hit = (who, paths) => { const both = sharedPaths(owned, paths); if (both.length) hits.push([who, both.join(", ")]); };
  const drafts = attempt("open PRs", () => {
    const l = listOpen();
    if (l?.error || !Array.isArray(l?.json)) throw new Error(l?.error || "no list");
    if (spec.kind !== "ISSUE") l.json.filter((p) => p.number === self).forEach((p) => linkedIssues(p.body).forEach((n) => own.add(n)));
    return l.json.filter((p) => p.draft && p.number !== self);
  });
  let pre = null;
  if (prefetch && drafts.length) { try { pre = prefetch(drafts.map((p) => `pulls/${p.number}/files?per_page=100&page=1`)); } catch { /* read one by one */ } }
  for (const p of drafts) hit(`PR #${p.number}`, attempt(`PR #${p.number} files`, () => filePaths(getAll((x) => pre?.get(x) || api(x), `pulls/${p.number}/files`, { pick }))));
  const batches = attempt("claimed batches", () => getAll(api, "issues?labels=batch,claimed&state=open", { pick }));
  for (const b of batches) if (!b.pull_request && !own.has(b.number)) hit(`issue #${b.number}`, pathsFromOwnedLine(withoutNotOwned(ownedLine(b.body) || "")));
  if (!hits.length && !unread.length) return null;
  // Names first, detail after: orch-launch prep keeps only the first 200 characters of a warning.
  const names = (xs) => xs.map(([who]) => who).join(", ");
  const head = [unread.length && `unread ${names(unread)}`, hits.length && `also in ${names(hits)}`].filter(Boolean).join("; ");
  return `warning: shared OWNED files: ${head} — ${[...hits, ...unread].map(([who, what]) => `${who} (${what})`).join("; ")}`.replace(/\s*\n\s*/g, " ");
}

/** `render`'s checks and print on a parsed spec: shape, problems, attended, quota, admit, dup, hold, live tip. The
 *  rendered brief goes to `emit`; refusals go to `log`. Returns the exit code. */
function renderChecked(spec, rest, { log, listOpen, api, readHold, readTip, now, env, emit: send }) {
  {
    const flagged = withRenderFlags(spec, rest);
    if (flagged.error) { log(`${flagged.error}\n${USAGE}`); return 2; }
    spec = flagged.spec;
    // The MESSAGE line names the launching account (#11418 m2): `--account`, else this env's pick (APEX_ACCOUNT, …).
    if (spec && typeof spec === "object" && !Array.isArray(spec) && !spec.account) { try { const k = loadAccount(undefined, { account: flag(rest, "--account") || "", env }).key; if (k) spec = { ...spec, account: k }; } catch { /* unresolved: the bare route */ } }
    // The rendered text is final (#10552): lint it here, so a brief that would fail `lint` is never printed to send.
    let linted = 0;
    const emit = (text) => {
      const m = lintBrief(splitLaunch(text).brief, { now: now() });
      if (m.length) { m.forEach((x) => log(`lint: ${x}`)); log(`= brief lint-refused — the rendered brief misses ${m.length} line(s)`); linted = 1; return; }
      send(text);
    };
    const shape = specShapeProblems(spec);
    if (shape.length) { shape.forEach((x) => log(`spec: ${x}`)); log(`= brief spec-shape — ${shape.length} field(s) of the wrong shape`); return 2; }
    const shell = unexpandedShellFields(spec);
    if (shell.length) { log(`= brief spec-refused — unexpanded \`$(\` in ${shell.join(", ")}: run the substitution and paste its output`); return 1; }
    spec = stampAskAt(spec, now());
    const attended = rest.includes("--attended");
    const p = specProblems(spec, undefined, { now: now(), attended });
    if (p.length) { p.forEach((x) => log(`spec: ${x}`)); log(`= brief spec-refused — ${p.length} problem(s)`); return 1; }
    if (!namesModel(spec, roleEnv(envRoleOf(spec)))) { log(NO_MODEL); return 1; }
    // #13441 B2: rows × rowK past the role's budget refuses with the split; --oversize "<why>" launches it whole.
    const size = sizeSpec(spec), oversize = oversizeRefusal(size);
    if (oversize && !spec.oversize) { log(oversize); return 1; }
    if (oversize) log(`warning: oversize launch (${size.needK}k > ${size.budgetK}k) on --oversize: ${spec.oversize}`);
    // #13441 B3: dependsOn — WAIT while a named issue or PR is open; --no-wait launches anyway.
    if (specDeps(spec).length && !rest.includes("--no-wait")) {
      const d = depWaits(spec, (n) => api(`issues/${n}`));
      if (d.error) { log(`= brief cannot-judge — dependsOn ${d.error} (--no-wait launches without the read)`); return 3; }
      d.notes.forEach((x) => log(`warning: ${x}`));
      if (d.wait.length) { d.wait.forEach((x) => log(x)); log(`= brief waiting — ${d.wait.length} dependsOn issue(s) or PR(s) still open; ready-sweep lists the unit as WAITING`); return 2; }
    }
    if (attended) {
      emit(renderBrief(spec, undefined, { attended }));
      return linted;
    }
    if (attendedPaths(spec.owned).length) {
      log("= brief attended-required — protected edits need an attended session; use --attended to prepare a handoff, or assign read-only research");
      return 2;
    }
    const q = quotaState(rest, env), refused = quotaRefusal(spec, q);
    if (refused) { log(refused); return 2; }
    if (QUOTA_GATED.includes(q)) log(`warning: the rate limit reads ${q}; launching on Bryce's override (${spec.quotaOverride.at})`);
    const admit = admitArg(rest, env);
    if (Number.isNaN(admit)) { log(`--admit takes a number or status-board's \`admit N (…)\` line\n${USAGE}`); return 2; }
    let openBatches = null, live = null;
    // #13312 m2 (D-#13312): an intake TASK reads the open-batch count on every render, --admit or not; unread refuses below.
    if (isIntakeTask(spec)) {
      const batches = [], sf = flag(rest, "--sessions");
      openBatches = openBatchCount({ api: (p) => { const x = api(p); if (Array.isArray(x?.json)) batches.push(...x.json); return x; } });
      // Without --sessions the live planners are unknown: dupCheck below says the sessions were not checked.
      if (sf) { try { live = livePlanners(readSessions(sf), batches); } catch (e) { log(`= brief cannot-judge — ${sf}: ${e.message}`); return 3; } }
      if (openBatches != null && openBatches + (live?.pending || 0) >= INTAKE_PAUSE_AT && overrideCount(spec.admitOverride) != null) log(`warning: ${openBatches} open batches${pendingText(live)} (D-059 intake pause); launching on Bryce's override (${spec.admitOverride.at}), up to ${overrideCount(spec.admitOverride)} batches`);
    }
    const noAdmit = admitRefusal(spec, admit, { openBatches, live });
    if (noAdmit) { log(noAdmit); return 2; }
    // #15019 R6: the count the gate just read goes into the brief, with its time and the re-read command.
    if (isIntakeTask(spec) && Number.isInteger(openBatches)) spec = { ...spec, task: `${String(spec.task || "").trim().replace(/([^.!?])$/, "$1.")} ${intakeStamp(openBatches, now(), { reread: !String(spec.task || "").includes(OPEN_BATCH_SEARCH) })}` };
    if (admit === 0 && spec.admitOverride && WORKER_KINDS.includes(spec.kind)) log(`warning: status-board reads admit 0; launching on Bryce's override (${spec.admitOverride.at})`);
    [...specWarnings(spec), domainSkillWarning(spec)].filter(Boolean).forEach((x) => log(`warning: ${x}`));
    if (!rest.includes("--no-dup")) {
      const code = dupCheck({ kind: spec.kind, number: specId(spec), sessionsFile: flag(rest, "--sessions"), log, listOpen, api, allowMerged: rest.includes("--allow-merged"), member: specMember(spec) });
      if (code) return code;
      let shared;
      try { shared = sharedWarning(spec, { listOpen, api }); } catch (e) { shared = `warning: shared OWNED files: unread (${e?.message || e})`; }
      if (shared) log(shared);
    }
    if (spec.kind === "CONTINUE PR" && flag(rest, "--sessions")) {
      let sessions;
      try { sessions = readSessions(flag(rest, "--sessions")); } catch (e) { log(`= brief cannot-judge — ${flag(rest, "--sessions")}: ${e.message}`); return 3; }
      const no = relaunchRefusal(spec, sessions);
      if (no) { log(no); return 1; }
    }
    let boardRead = false;
    if (!rest.includes("--no-hold")) {
      let hold = null;
      // #15019 R11: an unread Board is said out loud; the spec's tip stands, and the caller reads the Board before sending.
      try { hold = readHold(); boardRead = true; } catch (e) { log(`warning: the Board #${BOARD} HOLD ALL read FAILED (${e?.message || "unread"}): a hold may stand and this brief does not say so; read the Board before sending, or re-run`); }
      if (hold && spec.tip?.state !== "paused") log(`warning: HOLD ALL stands on Board #${BOARD}: TIP printed as paused`);
      spec = withHold(spec, hold);
    }
    // The tip is read with the Board: --no-hold (or an unreadable Board) leaves the spec's tip, like --no-tip.
    if (boardRead && !rest.includes("--no-tip") && spec.tip?.state !== "paused") {
      let run = null;
      try { run = readTip(); } catch { /* unreadable: the spec's tip stands */ }
      const live = liveTip(run);
      if (!live) log(`warning: live tip unread${run ? " (pages.yml run still running)" : ""}: TIP printed from the spec`);
      const r = withLiveTip(spec, live);
      if (r.warn) log(`warning: ${r.warn}`);
      spec = r.spec;
    }
    // #14039 m3: STATE carries the live lease and train read at render (--no-state keeps the spec's STATE alone).
    const noState = rest.includes("--no-state"), judgeHold = spec.kind === "CONTINUE PR" && !rest.includes("--no-wait");
    if (judgeHold || (!noState && ["CONTINUE PR", "SYNC"].includes(spec.kind))) {
      let l = null;
      try { l = listOpen(); } catch { /* unreadable: the spec's STATE stands */ }
      if (!l || l.error) log("warning: live STATE unread (open pulls): STATE printed from the spec, the owner's hold not judged");
      else if (judgeHold) {
        let sessions = [];
        try { if (flag(rest, "--sessions")) sessions = readSessions(flag(rest, "--sessions")); } catch { /* judged above */ }
        const hold = leaseHold(spec, l.json || [], { now: now(), sessions });
        if (hold) { log(hold); log(`= brief waiting — PR #${spec.number}'s old owner holds it until ${handoffLease(l.json.find((p) => p.number === Number(spec.number)).body).until} (or --no-wait)`); return 2; }
      }
      if (l && !l.error && !noState) spec = withLiveState(spec, liveStateParts(spec, l.json || []));
    }
    emit(renderBrief(spec));
    return linted;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
