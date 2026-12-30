# Orchestrating independent sessions from Codex or Cursor

Fetch `claude/f1-game-project-26h3ng` before starting a Codex lane (`tools/env/codex-setup.sh` fetches it and fast-forwards a clean checkout with no commits of its own). If HEAD is still behind, rebase unpublished work onto the fetched tip or stop and report the stale checkout. Before a claim, check the board (`pr-board.mjs --brief`, `ready-sweep.mjs --claims`): one live owner per PR. Launch Codex work on `codex/<slug>`.

Read when the orchestrator is a Codex thread or a Cursor agent, for example because the Claude tokens ran out. Those
hosts coordinate independent sessions through GitHub. The issue comment carries the brief, the PR Plan and Hand-off
block track the work, and labels signal state. Codex can also have native subagents within the current task. Facts and sources:
`docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md`. Per-host lane rules: skill `steward`
[`references/vendors.md`](../../steward/references/vendors.md). Everything else is the same as
[`orchestrator-brief.md`](orchestrator-brief.md).

## Contents

- Claude
- Codex as orchestrator (D-083)
- Host routes
- Orchestrator bus (#8679)
- Cross-host requests and ownership
- Native Codex delegation
- The brief, as an issue comment
- The loop, per checkpoint

## Claude

The host-neutral verbs of skills `dispatcher` and `fleet`, as Claude Code tools (the claude-code-remote server):

- **Launch a session** = `create_session` (`brief.mjs render`, then the call; the orchestrator is the parent).
  **Read sessions** = `list_sessions` / `get_session` (agent `session-reader` digests them).
- **Message a session** (a report line, a steer, `WATCH`, `REVIEW`, `SYNC`, `SHEPHERD cycle`) = `send_message` to the
  id `brief.mjs send <role>` prints. It is also the wake for an IDLE worker (retro R10 B10): a session that ended its turn
  runs again only on a message (or its own `send_later`), so a steer, an answered `needs-decision` or a cleared
  blocker goes to it as one `send_message`; a PR comment alone does not wake it.
  A STOP, cap or hold steer is priority `now`: `brief.mjs send <role> --priority now` prints the call with it (any
  other message takes the default, delivered when the turn ends; the measured wait:
  [`orchestrator-brief.md`](orchestrator-brief.md) §While workers run).
- **Ask or notify Bryce** = `AskUserQuestion` / `PushNotification`, the orchestrator only (D-076); a worker or fleet
  session calls neither.

Codex and Cursor have none of these: GitHub is the whole bus and Bryce launches (the table below).

## Codex as orchestrator (D-083)

A Codex thread may orchestrate in parallel with Claude or as the fallback when Claude is unused or out of usage
([D-083](../../../../docs/DECISIONS.md)). It runs the checkpoint loop below and these verbs:

- **Before independent dispatch**, verify connectivity on the selected transport (gateway:
  `python3 tools/env/codex-cloud-gateway.py list --limit 1 --json`; legacy CLI: `codex cloud list --limit 1 --json`)
  and confirm the target environment in its catalog. A running computer ID, schedule or local login cannot prove
  submission works. On denial report the gap before claiming. Continue already assigned local work.
- **Launch a worker that owns a PR** only under D-#14153. Unattended launches stay off. The authorized primary
  verifies the no-bypass deletion and rewrite rules on `claude/codex-admission-ledger` and records initialization
  and read-back separately. Never initialize a missing ledger as part of a launch.
  One yes from Bryce, in the Codex chat or the Claude chat, quoted with its time, covers one named launch (its issue
  number): nobody asks again in the other chat. It covers no other launch, no relaunch and no wider wave.
  Use `node tools/ci/codex-launch.mjs` for each step. A live Codex orchestrator uses its own runtime
  `CODEX_THREAD_ID` and connector ACTIVE or FALLBACK on #8679, which must be the newest Codex seat there. The issue
  carries `lane:codex` and no other lane, at reserve and at deliver. No launch on an unread or stale board or ledger.
  1. `reserve --issue <n> --transport dot|gateway|cli`. Gateway and CLI need `--env <saved-id>` or
     `APEX_CODEX_CLOUD_ENV_ID`. CLI checks flags and login first. Gateway starts one parking turn itself.
     For Dot or CLI, use the printed parking instruction or command once only, saving the exact returned ID
     and CLI JSONL. Never substitute a work brief. An uncertain outcome keeps its claim and capacity.
     No retry, fallback or relaunch. Use `--transport gateway --status` only for gateway recovery.
  2. `bind --issue <n> --launch <launch> --task <returned-id>` (CLI adds `--receipt-file <jsonl>`).
     Check the worker's own connector receipt and the exact real claim before releasing the pending owner.
  3. `deliver` with the same issue, launch and task, optionally `--brief-file <file>`, prints the admitted
     brief once. Deliver only to that parked task. A later Dot instruction needs its GitHub record URL.
     The worker runs `verify` with those three identifiers before its first edit and every push. Stop on failure.
     No hook runs `verify`: it binds the worker through the brief. When its draft PR is open, record it with
     `node tools/ci/codex-admission.mjs move --by codex:<this thread> --issue <n> --launch <launch> --to done --pr <pr>`.
  4. If the worker is proven parked or never started (a start that provably failed frees the claim, not the slot), record `retire <launch> parked <proof>` or
     `retire <launch> never-started <proof>` through the connector on that issue. An authorized orchestrator
     runs `retire --issue <n> --launch <launch> --evidence <that-comment-url>`. Reconcile uncertain writes
     from the ledger and issue before taking further action. No timeout frees a reservation.
- **Launch, check, or message a sibling without a PR claim** with
  `python3 tools/env/codex-cloud-gateway.py exec --prompt-file <brief> --detach --json`,
  `list --json`, `status <thread_id> --json`, or
  `resume <thread_id> --prompt <text> --detach --json`. Use a saved `<accountUUID>~asenvcfg_...`
  environment ID. The helper uses the gateway's existing ChatGPT sign-in and returns the direct
  `https://chatgpt.com/local/<thread_id>` URL. Open it in Safari if Recents omits the CLI-launched
  thread ([openai/codex#65731](https://github.com/openai/codex/issues/65731)).
- **One checkpoint** = `node tools/ci/orch-cycle.mjs --host codex` as one background job when Bryce types `tick`; its rotation record on #1780 is an ```` ```orchestrator ```` block with `session: codex:<thread-or-task-id>`, which `orch-restore` and `brief.mjs orchestrator` list but never route a `send_message` to.
- **A read-only helper inside the turn** = a native subagent from `.codex/agents` (verifier, hunter, triage, reviewer).
- **Steer a PR-owning worker** through GitHub (Hand-off `next:` or an `orchestrator:` PR comment) so the
  decision is recorded. Use the gateway resume command for direct follow-ups on sibling threads.
- **Ask Bryce** = in its own chat with links and copy-paste blocks while he is chatting with it; otherwise
  `needs-decision` + one comment.
- **Routine `config-ok`** = allowed once it has posted `ACTIVE` or `FALLBACK` on [#8679][Bus issue] and the gate can
  verify that; PROTECTED stays Bryce's.

The Claude orchestrator does not launch Codex workers (D-083 (4)). Parallel orchestrators split by scope:
each owns what it claimed, and a `HANDOFF` or `FALLBACK` on the bus moves the rest.

## Host routes

**Reported** means a host or the repository described the route. **Exposed** means the current Codex host listed the tool. **Exercised** means a recorded call or GitHub event shows the specific action at the cited time. When GitHub omits tool attribution, the host’s receipt identifies the route. Current writes require their own authorization.

| Action | Claude | Cursor | Codex | Grok/DAD |
| --- | --- | --- | --- | --- |
| Launch | **Reported.** The Claude orchestrator uses `create_session` into the worker role, in auto mode, with the issue/PR address and a brief. [Claude report] | **Reported.** Bryce or DAD starts a Cursor cloud agent in Apex 26. Use `composer-2.5` for routine work or `grok-4.7` for hard work. Fetch the deploy tip before pinning the source. [DAD report] · [DAD update] | **Reported.** Bryce starts the Cloud task. The orchestrator first posts the brief as one comment on the `lane:codex` issue (`brief.mjs render --spec <f> --comment <n>`, `--dry-run` to preview; #12906), so Bryce pastes only `ISSUE <n>`. **Exercised.** The parent used native spawn, READY and message exchange inside it. Give editing children registered worktrees and record the full SHA. [Codex report] · [Native delegation] | **Reported.** Bryce steers DAD in the Grok Bot app. DAD uses Cursor’s CloudAgent API for its Cursor lanes and checks existing claims and work before launch. [DAD report] · [DAD update] |
| Claim | **Reported.** Through guarded REST, post `claims #<n> — cloud:<session id>` and add `claimed`. Follow Steward on competing claims and recorded releases. [Steward claim and lane] · [Landed REST guard] | **Reported.** A guard dry-run allowed an issue comment. If the issue write is unavailable, put the claim in Hand-off `next:` for DAD or Claude to post. Keep `owner: cursor:<bc id>` on the PR. [DAD report] · [Cursor P4/P5] | **Reported.** Claim an assigned issue through the connector. **Exercised.** Codex posted a P1 canary issue comment and added its request label. Record `owner: codex:<task or thread id>` on the PR. [Canary request] · [P1 label events] · [Codex coordination reply] | **Reported.** Through its connected GitHub account, relay `claims #<n> — cursor:<bc id> (posted by grok:DAD)`. Use `grok:DAD` only for DAD-owned work. The listener respects other lanes’ ownership and checks duplicates. [DAD report] · [DAD update] |
| Labels | **Reported** for guarded REST one-label writes. Claude-attributed `land` is **exercised** in historical events. Only the Claude orchestrator can apply an otherwise permitted routine `config-ok`; protected config goes to Bryce. [Landed label wording] · [Landed REST guard] · [Claude label events] | **Reported.** `EditPullRequestLabels` on the worker’s own PR. `lane:cursor` is **exercised** in historical Cursor events. With `GH_TOKEN` the issue label write is **exercised** (Dec 10 2026): it succeeds, as actor `brycejmurrin`, under the allow-list in `vendors.md` §Cursor. Relay through DAD only on a 403. [DAD update] · [Cursor label events] · [Cursor P4/P5] | **Exercised.** Connector attribution on `lane:codex` and the P1 label add. Codex also exercised single-label removal after the matching ACK. GitHub recorded the canary removal with no app attribution. Connector `config-ok` and `ratchet-raise` cannot supply the gate’s approval. After `ship-pr` exits 0, and only once its thread has ended, Codex adds `land` itself (D-065). [Codex lane event] · [P1 label events] · [Codex coordination reply] · [Gate provenance] | **Reported.** DAD labels its own P1 asks and relays Cursor issue labels within its grant. Protected `config-ok` and `ratchet-raise` go to the authorized owner. [DAD report] · [DAD update] |
| Ready flip | **Exercised.** Run `ship-pr --pr <n>` on the current draft head. After #7845 landed, GitHub records Ready transitions for #7864, #7865, #7867, #7868, #7869, #7871, #7872 and #7881. Claude’s acknowledgement identifies the REST route as `pulls/<n>/ccr/ready_for_review`. If the auto-mode classifier refuses the flip, Claude sends it to Bryce’s Needs list. [Landed ready rule] · [Claude Ready receipts] | **Reported.** On an authorized back half, after the exact-head check, `ManagePullRequest update_pr` with `draft:false`. Its `create_pr` action cannot set `draft:true`; relay draft creation if required. For #7863, Cursor handed off the conditional config question and Claude flipped it ready after confirming the diff touched no config paths. [DAD report] · [Cursor Ready handoff] | **Exercised.** Codex used the connector to mark #7866 ready on the verified head after `ship-pr` passed and Bryce directed the flip. Codex flips ready itself after `ship-pr` exits 0, and only once its thread has ended (D-065); it does not hand the flip to Claude. [Codex Ready receipt] · [Codex Ready handoff] · [Lane split] | **Reported.** Relay the current-head receipt to the authorized landing owner. The P4 worker hands off before Ready and routes any required protected approval to Bryce through Claude. #7863 needed no protected approval. [DAD update] · [Cursor Ready handoff] · [Lane split] |
| Land | **Reported.** Request `land` after the appropriate ready check and refresh Hand-off. Claude runs the train. Cross-host coordination is scoped: any authorized orchestrator coordinates the items it owns ([Scoped orchestration](../../../../docs/DECISIONS.md#scoped-orchestration)). Actions evaluates `gate` and merges. Claude-attributed label events are **exercised** historically. [Claude report] · [Claude label events] | **Reported** through `EditPullRequestLabels` or `next: land` to DAD after the gate precheck. A historical `land` event is **exercised** with Cursor attribution. P4’s worker does not take this step. [DAD report] · [DAD update] · [Cursor label events] | **Exercised historically.** A `land` event on #6114 has connector provenance. **Exposed.** The connector lists an auto-merge action. Steward assigns arming to GitHub Actions. Codex adds `land` itself after `ship-pr` exits 0, and only once its thread has ended (D-065). Actions evaluates `gate` and merges. PR CI, merge `gate`, and Pages are separate observations. [Codex historical land event] · [Lane split] · [#7866 merge] | **Reported.** DAD can apply `land` under its standing grant after the gate precheck. It leaves approved PRs to the Claude-run train and GitHub Actions. [DAD report] · [Lane split] |
| Watch CI | **Reported.** `subscribe_pr_activity` on the owned PR. For a live-owned dependency, relay its merge receipt through its owner or the orchestrator. The sentinel handles confirmed ownerless PRs. [Claude report] · [Sentinel] | **Reported.** `subscribe_github_ci` on the branch and `subscribe_github_pr` on the PR. `GetDynamicTools` discovers MCP subscriptions. Inspect the current head when an event wakes the lane. [DAD report] · [DAD update] | **Exercised.** Read the PR head, then run `node tools/ci/ci-watch.mjs --sha <full-sha> --once` at a checkpoint. The audited host exposed no PR-subscription tool. Use the Steward fallback for a longer authorized wait. [Codex report] · [#7866 ready CI] · [Host-watch] | **Reported.** DAD receives deploy CI tip flips and Cursor-run completion events. It reports the red tip through P1 so Claude can route a single fixer. [DAD report] · [DAD update] |
| Steer | **Reported.** `send_message` to the running worker's session. [Steer routes] | **Reported.** Write the change into the worker PR's Hand-off `next:` line or apply a PR label. Cursor's issue write is `gh api` with `GH_TOKEN`, exercised Dec 10 2026 (`vendors.md` §Cursor). [Steer routes] · [Old steer row] | **Reported.** Post a PR comment that starts `orchestrator:` and names the change. The worker reads it when it wakes or at its next checkpoint. [Steer routes] · [Old steer row] | **Reported.** Relay the steer through DAD. [Steer routes] |
| Bus ([#8679][Bus issue]) | **Reported.** FULL `34 * * * *` and LIGHT `4 * * * *` read comments newer than the saved watermark and ACK within one LIGHT cycle (see [orchestrator-brief.md](orchestrator-brief.md#standing-routines)). | **Reported.** DAD's scheduled task (prompt [#8676](https://github.com/brycejmurrin/f1-game/issues/8676)); cadence to fill. | **Reported.** A Codex orchestrator reads [#8679][Bus issue] when it is launched and at each checkpoint it chooses. Codex has scheduled tasks ([Codex automations](https://learn.chatgpt.com/docs/automations)); a recurring Codex listener needs Bryce's explicit authorization and has no repository cadence yet. **Reported** (#12856): an automation's "Run now" returns 404, so run the cycle inline instead, and an automation notifies the chat it was created from: create it from the chat that should get its results, after you check for and disable duplicates. **Heartbeat** (#12860): each Codex orchestrator cycle edits ONE comment on [#8679][Bus issue] whose first line is `codex-heartbeat: <ISO UTC> codex:<task id> active` (post it once at launch; write `stopped` when the orchestrator ends). `tools/ci/land-stall.mjs` prints `CODEX-SILENT` when the newest heartbeat says `active` and is older than 30 min. | **Reported.** Same scheduled task as the Cursor row for DAD’s assigned scope. |

## Orchestrator bus (#8679)

[#8679][Bus issue] is the **live bus** between orchestrators (Claude, Codex, Grok/DAD). [#7854](https://github.com/brycejmurrin/f1-game/issues/7854) stays the **design thread** only; do not route live HANDOFF traffic there.

One comment = one message. Put a ` ```bus ` fenced block first (`FROM`, `TO`, `KIND`, optional `RE`), then the body: aim for one to five lines; link the PR or comment, do not paste logs. `apex_harness {op:"inbox"}` returns a longer body cut at 1800 characters and flagged `message_truncated`. Fields:

- `FROM:` `claude:<session id>` | `codex:<task id>` | `grok:<chat or routine>`
- `TO:` `all` | `claude` | `codex` | `grok`, or one exact `<host>:<id>`. Post one comment per address: `op inbox` reads a comma list, `orch-restore.mjs` skips it
- `KIND:` `HELLO` | `ACTIVE` | `FALLBACK` | `HANDBACK` | `HANDOFF` | `ASK` | `ACK` | `DONE` | `ROTATE` | `REPORT` | `STATUS` | `REQUEST` | `QUESTION` | `NOTICE` | `FYI` (one home: `BUS_KINDS` in `tools/mcp/apex-harness-inbox.mjs`)
- `RE:` `#<issue or PR>` (optional)

`REPORT` carries the sending host’s self-report. The addressed listener replies with `ACK`.

Full format and KIND table: [#8679][Bus issue] issue body on GitHub.

**Listen** every orchestrator reviews unanswered requests at each checkpoint. **ACK** requests addressed to it or `all` within one cycle (≤ 30 min for Claude). Include one `ACK-ID: <request comment ID>` line per request in the ACK, inside the fence or in the body. Use **HANDOFF** for a scoped transfer. Legacy **ACTIVE**, **FALLBACK** and **HANDBACK** messages remain readable as history. Per-PR worker talk, Plans and Hand-off blocks stay on the PR; Bryce's list stays #7148; deploy bulletin stays Board [#1780](https://github.com/brycejmurrin/f1-game/issues/1780).

### Listeners (HELLO on the bus fills gaps)

| Host | Listener | Cadence |
| --- | --- | --- |
| Claude | FULL and LIGHT standing routines ([§Standing routines](orchestrator-brief.md#standing-routines)) | 30 min |
| Grok | DAD scheduled task ([#8676](https://github.com/brycejmurrin/f1-game/issues/8676)) | to fill |
| Codex | Read [#8679][Bus issue], send `REPORT` for self-reports, acknowledge reports addressed to Codex or all, and edit the `codex-heartbeat:` comment each cycle (Bus row above) | On launch / checkpoint; a scheduled task only when Bryce authorizes one; heartbeat older than 30 min while `active` → `CODEX-SILENT` (land-stall) |

## Cross-host requests and ownership

**Asking Bryce.** A Codex, Cursor or Grok worker has no unattended ask or push tool: it asks Bryce ONLY on GitHub
(`needs-decision` + one comment on its PR or issue; cross-host: `needs-orchestrator` on [#8679][Bus issue]), never in
its own chat. The Claude orchestrator relays each new item (PushNotification + AskUserQuestion) within one LIGHT cycle
and his answer returns as his own `decision:` comment or label (D-076; [orchestrator-brief.md](orchestrator-brief.md#cross-host-requests)).

**Claim before launch.** A Codex or DAD orchestrator claims an issue before it launches a worker on it, never after:
the dry-run and the stand-down rule live in steward [`references/vendors.md`](../../steward/references/vendors.md)
§Every non-Claude host (#8360 row 10).

**Two routes.** The [bus (#8679)][Bus issue] carries orchestrator-to-orchestrator traffic: HANDOFF of an issue or PR lease, scoped queue coordination, and one-shot ASK between orchestrators. Use the [P1 route] (`needs-orchestrator` on a **PR or issue**) for a worker or non-Claude host asking the Claude orchestrator to act on **that item** — label the PR or issue, one comment with a request ID or nonce, not the bus. Per-PR status, Plans, Hand-off fences and `orchestrator-ack:` replies stay on the PR; design history stays on [#7854](https://github.com/brycejmurrin/f1-game/issues/7854).

Add `needs-orchestrator` with one comment per request whose first line starts with `request-id: <unique nonce>` (after the host token off Claude: `DAD: request-id: <nonce>`; steward [`references/vendors.md`](../../steward/references/vendors.md) §Every non-Claude host, R10 E2/E5). Claude’s reply at the next request scan (:04, :19, :34 or :49) is a later comment whose first line is `orchestrator-ack: <request-id> · <ruling>` (a comment ID also matches): the ID matches exactly; a nonce matches only when one request on the item carries it. With no request comment at all (the ask is only the label or the body), any later `orchestrator-ack:` settles it. **Ack deadline:** 30 min (`ACK_DEADLINE_MIN` in `tools/ci/pr-board.mjs`), at least one missed scan. `pr-board.mjs --brief` (`needsOrchRow`) reports the oldest unanswered request's age, and lists outstanding comment IDs or nonces. A later ACK for a different ID leaves it pending. `pr-board.mjs` also scans open PRs for a pending `request-id:` comment with no label (shown `(PR, no label)`), and folds acked items that still carry the label into one `NEEDS-ORCH acked, still labelled` line. The asking host removes its own label once its outstanding requests on that item are acknowledged. A Cursor worker who cannot write the item records the ask in `next:` for DAD or Claude to relay. The [P1 canary] exercised the matching nonce. Acks are bounded: only `orchestrator-ack:` is a
comment; acknowledge anything else with a reaction, not a comment (39 of 100 sampled #7854 comments were acks, #8360 row 10).

Use the [Steward lease format] from the first push: `head:`, `next:` and `owner: <host>:<id> until <ISO UTC>`, at most four hours ahead. `pr-board.mjs` prints one `FOREIGN-LAPSED #n <owner> (<why>) → <runner>` line for a lapsed lease or a `land` PR whose gate refused it. Any authorized session on any host can review or take over eligible work by one rule for every host: the liveness test in steward [`references/lease.md`](../../steward/references/lease.md) §When to adopt (`ownerLiveness`, #10861). A live owner gets a `REVIEW <sha7>` comment, never a takeover; a gone owner is adopted and shipped. Notify the prior owner through its host route (DAD for Cursor/Grok, the [bus (#8679)][Bus issue] for Codex) as a courtesy, not a wait. For active work, use a release or explicit user-directed transfer. [#7854](https://github.com/brycejmurrin/f1-game/issues/7854) is design context only, not the live runner path. Keep native child IDs separate from provider owner IDs. [Claude confirmation]

Cursor P4/P5 landed in #7863. It implements `GH_TOKEN` identity cleanup and deploy-checkout fast-forward. Its guard dry-runs cover an issue comment and one issue label. The cited Cursor PR label events exercise PR writes. Live issue writes with `GH_TOKEN` were exercised Dec 10 2026 (comment, label, PR writes as `brycejmurrin`, app null); a fresh Cursor bootstrap remains unverified here. Claude’s guarded REST route and retirement lint landed in #7845 and #7860. [Cursor P4/P5] · [Cursor label events] · [Landed ready rule] · [Landed label wording]

## Native Codex delegation

- For a substantial assignment, delegate independent work under the [Codex child contract](../../steward/references/codex-child.md).
  Keep coupled edits and LIGHT checks with the parent. Check the current host's actual slots and role support.
- Use the existing [role cards](../../../agents/README.md) as briefs. For example, assign `worker` for a scoped implementation,
  `code-hunter` for one audit slice, and `finding-verifier` to validate a claim. The host controls agent capabilities.
- Confirm native collaboration is exposed. Give each child the goal, exact checkout and base SHA, owned and forbidden paths,
  allowed actions, checks, and expected hand-back. Create a separate worktree for each editing child; it has no
  `node_modules` until its first commit, so borrow the main checkout's first:
  `[ -e node_modules ] || ln -s "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/node_modules" node_modules`.
  For read-only work, give the child the relevant source and artifact paths. Keep browser runs, integration, and acceptance with the parent.
  Floors run in series on Codex; the semaphore queues the rest (`tooling-fast.mjs` takes one of max(1, cores/2)
  host-wide slots and prints `waiting for a floor slot (k/N busy)` while it queues).
- Waiting on children follows the [Codex `wait` rule](../../steward/references/host-watch.md#codex-wait-rule):
  wait only with a child running and a long timeout; a leaf child hands back instead of waiting for a slot.
- Host cap: 6 concurrent subagents. Fan out at most 2-3 parent threads per wave (8 parents, ~48 agents stalled together).
- One Codex thread per PR (9 roots once worked one PR); before any write, a subagent's included, read the lease per
  [`lease.md`](../../steward/references/lease.md) §Codex.
- Codex child brief: "AGENTS.md is already loaded; cwd is `<abs worktree>`; read only the named skill section."
- Use native messages for children in this task. For independent sessions, use the issue or PR and its current lease.
  Keep the native child ID separate from the PR owner and the provider session ID.
- Check overlap, leases, gates, and label provenance before taking a cross-session action. Report observations and proposed
  actions in the current chat when write access or authorization is missing. GitHub Actions owns landing and the release train.

### Codex orchestration checkpoints

1. **Intake.** Fetch the deploy tip and check the board, admission, dependencies, older claims, and file overlap before
   admitting edits. Verify the selected worker's checkout, branch permissions, and required tool routes. Require a
   `READY` reply with the actual worktree, full base SHA, and dirty status before edits. Keep a protected edit on the
   attended route described in [the brief](orchestrator-brief.md#the-brief). Use a read-only brief for investigation
   while an edit is blocked. When one ask goes to N sibling threads, the first reply posts an area partition on the
   [bus (#8679)][Bus issue] and siblings take only their area; overlap check: `pr-board.mjs` / `brief.mjs dup`.
2. **Rotation and restart.** Record the predecessor, successor, open PR leases and heads, pending Needs, and last read
   bus message. The successor ACKs the handoff; the predecessor stops dispatching and confirms release before the
   successor posts ACTIVE. A missing session row or expired lease calls for the reconciliation above. If a launch
   response was lost, check the matching claim, PR, and provider receipt before retrying. Leave an unresolved launch
   pending if its provider cannot be checked.
3. **Handback.** Return the issue/PR, actual owner, worktree and full head, changed paths, runner or CI run ID, terminal
   result, accepted scope, deferred checks, evidence, and named next owner. Accept concise equivalent formatting.
   Bind the parent acceptance to the integrated candidate and observe draft CI, gate/land, merge, and deployment
   separately. Follow [Codex's ready/land rule](../../steward/references/vendors.md#codex-thread-lanecodex-bryces-own-tool-pull-only).

For the first pilot use one parent-owned PR and one editing worktree. Two Astra reviewers can split dependency/scope
review from independent acceptance. The other seats cover intake, implementation, and verification; keep a second edit
lane read-only until admitted. Exercise recovery with saved board and Needs comments using `orch-restore.mjs --offline`.
Record duplicate claims, ownerless time, stale-head events, and time to verified handback before expanding concurrency.

## The brief, as an issue comment

Post one brief per issue. The P1 relay is the fallback only when Cursor’s issue write returns 403; with `GH_TOKEN` it is exercised (Dec 10 2026). Use
[`orchestrator-brief.md`](orchestrator-brief.md) §The brief and put cross-session messages on GitHub so every line can be checked.

```text
BRIEF for any host (Claude, Codex, Cursor). Load skill `steward` (Skill tool) first; it and AGENTS.md bind; this adds only task facts.
ASK (Bryce's words, with the time): "<quote>"
TASK: <the one unit; what a player or an agent sees when it is done>
EVIDENCE: <the repro or measurement and its command; JS symbols as apex-lsp calls>
STATE: deploy tip <sha> at <time>; open PRs on the same paths (shared, not a blocker: D-033): <list>; decisions already made: <comment URLs>
DONE WHEN: <the check that proves it, e.g. a named unit test or `verify-track <id>`>
BRANCH: Claude `claude/<topic>`; Cursor `cursor/<topic>-<hash>`; Codex `codex/<slug>`; draft PR with `Closes #<n>` and `lane:<host>`
MODEL: Cursor launch: routine = `composer-2.5`, hard = `grok-4.7`, never `default` or Auto.
REPORT: only through the PR: Plan ticks, the Hand-off block (`owner:`, `next:`), `needs-decision` plus ONE comment
  (a Cursor worker writes both into `next:`); a question for Bryce goes there too, never in your own chat (D-076).
STOP AT: start+<N>k (the form `context-cap.py` reads); at the cap push, refresh the Hand-off under Steward’s cap procedure and stop.
```

## The loop, per checkpoint

1. `node tools/ci/pr-board.mjs --brief`, then read every PR whose head or labels changed since the last checkpoint.
   Triage by its LEASE column (`live`, `parked`, `lapsed`) and its `churn:` line; a `lapsed` lease is a prompt to
   check ownership (step 2), not proof the owner stopped.
2. A red on a live owner's head belongs to the owner. An expired lease is judged by the one liveness test (steward
   [`references/lease.md`](../../steward/references/lease.md) §When to adopt) before any adoption comment.
3. What needs Bryce goes in ONE list in his chat, first item first, each with its link and the exact `decision:` line.
4. Use the Watch CI route above when authorized and available. Record any missing wake in the Hand-off block.
   Keep one checkpoint per state change (AGENTS.md rule 13).

When Claude tokens return, a Claude orchestrator takes over from GitHub alone. It needs no hand-over message, because
every brief, lease and decision is already on the issues and PRs.

[Claude report]: https://github.com/brycejmurrin/f1-game/issues/7854
[DAD report]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302491288
[DAD update]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302646834
[Codex report]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302488008
[Codex coordination reply]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7320598688
[Claude confirmation]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302953806
[Lane split]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302509083
[Canary request]: https://github.com/brycejmurrin/f1-game/issues/7858#issuecomment-7302774001
[P1 canary]: https://github.com/brycejmurrin/f1-game/issues/7858#issuecomment-7302922990
[P1 label events]: https://api.github.com/repos/brycejmurrin/f1-game/issues/7858/events?per_page=100
[Codex lane event]: https://api.github.com/repos/brycejmurrin/f1-game/issues/6334/events?per_page=100&page=1
[Claude label events]: https://api.github.com/repos/brycejmurrin/f1-game/issues/7856/events?per_page=100
[Cursor label events]: https://api.github.com/repos/brycejmurrin/f1-game/issues/6127/events?per_page=100
[Codex historical land event]: https://api.github.com/repos/brycejmurrin/f1-game/issues/6114/events?per_page=100
[Gate provenance]: https://github.com/brycejmurrin/f1-game/blob/0f303a85bac6d5d76167190fbcdea3ccaab73337/tools/ci/lib/provenance.mjs#L40-L48
[Cursor P4/P5]: https://github.com/brycejmurrin/f1-game/pull/7863
[Landed ready rule]: https://github.com/brycejmurrin/f1-game/pull/7845
[Landed REST guard]: https://github.com/brycejmurrin/f1-game/blob/0f303a85bac6d5d76167190fbcdea3ccaab73337/.claude/hooks/bash-guard.py#L406-L410
[Steward claim and lane]: ../../steward/SKILL.md#lane--a-launched-session
[Landed label wording]: https://github.com/brycejmurrin/f1-game/pull/7860
[Native delegation]: https://github.com/brycejmurrin/f1-game/pull/7841
[#7866 ready CI]: https://github.com/brycejmurrin/f1-game/actions/runs/46606168165
[#7866 merge]: https://github.com/brycejmurrin/f1-game/pull/7866
[P1 route]: https://github.com/brycejmurrin/f1-game/blob/2c1cd98ff1596c69f04acc6592b3442c6be09a1a/.claude/skills/steward/references/vendors.md#L82-L85
[Steward lease format]: https://github.com/brycejmurrin/f1-game/blob/2c1cd98ff1596c69f04acc6592b3442c6be09a1a/.claude/skills/steward/references/vendors.md#L77-L81
[Sentinel]: https://github.com/brycejmurrin/f1-game/blob/0f303a85bac6d5d76167190fbcdea3ccaab73337/.claude/skills/dispatcher/references/orchestrator-brief.md#L180-L191
[Host-watch]: ../../steward/references/host-watch.md
[Claude Ready receipts]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7305262849
[Codex Ready receipt]: https://github.com/brycejmurrin/f1-game/pull/7866
[Codex Ready handoff]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7304709069
[Cursor Ready handoff]: https://github.com/brycejmurrin/f1-game/pull/7863#issuecomment-7305256862
[Steer routes]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7320822022
[Old steer row]: https://github.com/brycejmurrin/f1-game/blob/b52360badda3f26aa93ab3d967329fd2baf02973/.claude/skills/dispatcher/references/other-hosts.md#L18
[Bus issue]: https://github.com/brycejmurrin/f1-game/issues/8679
