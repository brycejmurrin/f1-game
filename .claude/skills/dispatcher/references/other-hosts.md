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

Codex and Cursor have none of these: GitHub is the whole bus and Bryce launches (§Orchestrator bus, §The brief, as an issue comment).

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

## Orchestrator bus (#8679)

[#8679][Bus issue] is the **live bus** between orchestrators (Claude, Codex, Grok/DAD). [#7854](https://github.com/brycejmurrin/f1-game/issues/7854) stays the **design thread** only; do not route live HANDOFF traffic there.

One comment = one message. Put a ` ```bus ` fenced block first (`FROM`, `TO`, `KIND`, optional `RE`), then the body: aim for one to five lines; link the PR or comment, do not paste logs. `apex_harness {op:"inbox"}` returns a longer body cut at 1800 characters and flagged `message_truncated`. Fields:

- `FROM:` `claude:<session id>` | `codex:<task id>` | `grok:<chat or routine>` | `antigravity:<session id>`
- `TO:` `all` | `claude` | `codex` | `grok` | `antigravity`, or one exact `<host>:<id>`. Post one comment per address: `op inbox` reads a comma list, `orch-restore.mjs` skips it
- `KIND:` `HELLO` | `ACTIVE` | `FALLBACK` | `HANDBACK` | `HANDOFF` | `ASK` | `ACK` | `DONE` | `ROTATE` | `REPORT` | `STATUS` | `REQUEST` | `QUESTION` | `NOTICE` | `FYI` (one home: `BUS_KINDS` in `tools/mcp/apex-harness-inbox.mjs`)
- `RE:` `#<issue or PR>` (optional)

`REPORT` carries the sending host’s self-report. The addressed listener replies with `ACK`.

Full format and KIND table: [#8679][Bus issue] issue body on GitHub.

**Listen** every orchestrator reviews unanswered requests at each checkpoint. **ACK** requests addressed to it or `all` within one cycle (≤ 30 min for Claude). Include one `ACK-ID: <request comment ID>` line per request in the ACK, inside the fence or in the body. Use **HANDOFF** for a scoped transfer. Legacy **ACTIVE**, **FALLBACK** and **HANDBACK** messages remain readable as history. Per-PR worker talk, Plans and Hand-off blocks stay on the PR; Bryce's list stays #7148; deploy bulletin stays Board [#1780](https://github.com/brycejmurrin/f1-game/issues/1780).

### Listeners (HELLO on the bus fills gaps)

| Host | Listener | Cadence |
| --- | --- | --- |
| Claude | FULL and LIGHT standing routines ([§Standing routines](orchestrator-brief.md#standing-routines)) | 30 min |
| Grok | DAD scheduled task ([#8676](https://github.com/brycejmurrin/f1-game/issues/8676)), for its Cursor lanes too; it reports a red deploy tip through the P1 route | to fill |
| Codex | Read [#8679][Bus issue], send `REPORT` for self-reports, acknowledge reports addressed to Codex or all, and edit the `codex-heartbeat:` comment each cycle (below) | On launch / checkpoint; a scheduled task only when Bryce authorizes one; heartbeat older than 30 min while `active` → `CODEX-SILENT` (land-stall) |
| Antigravity | Scoped parallel orchestrator (`lane:antigravity`, `antigravity/<slug>`); reads [#8679][Bus issue], [#1780](https://github.com/brycejmurrin/f1-game/issues/1780) and [#7148](https://github.com/brycejmurrin/f1-game/issues/7148) via `orch-restore.mjs --host antigravity --bus-only` | 30 min trigger (`:14`, `:44` PT, resuming its conversation); `launch: on-ask` outside its lane |
| Antigravity | Cloud `/automation` (Bryce-owned schedule on `antigravity.google.com`) or `create_trigger` per-PR wake; `/swarm` for within-PR parallelism; reports to [#8679][Bus issue] when orchestrated | On launch / wake; `/automation` cadence set by Bryce |

**Codex heartbeat** (#12860): each Codex orchestrator cycle edits ONE comment on [#8679][Bus issue] whose first line is
`codex-heartbeat: <ISO UTC> codex:<task id> active`. Post it once at launch; write `stopped` when the orchestrator ends.

**Codex automations** (#12856): "Run now" returns 404, so run the cycle inline instead. An automation notifies the chat
it was created in: create it from the chat that should get its results, after disabling any duplicate.

**Steer a worker on another host.** Cursor: write the change into the worker PR's Hand-off `next:` line or apply a PR
label. Grok: relay it through DAD. Codex: §Codex as orchestrator; Claude: §Claude.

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

Post one brief per issue: `node tools/ci/brief.mjs render --spec <f> --comment <n>` (`--dry-run` previews; #12906), so Bryce
pastes only `ISSUE <n>` into the Codex task. The P1 relay is the fallback only when Cursor’s issue write returns 403; with `GH_TOKEN` it is exercised (Dec 10 2026). Use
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
4. Watch CI by your host's route ([`host-watch.md`](../../steward/references/host-watch.md)) when authorized and available. Record any missing wake in the Hand-off block.
   Keep one checkpoint per state change (AGENTS.md rule 13).

When Claude tokens return, a Claude orchestrator takes over from GitHub alone. It needs no hand-over message, because
every brief, lease and decision is already on the issues and PRs.

[Claude confirmation]: https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7302953806
[P1 canary]: https://github.com/brycejmurrin/f1-game/issues/7858#issuecomment-7302922990
[Cursor label events]: https://api.github.com/repos/brycejmurrin/f1-game/issues/6127/events?per_page=100
[Cursor P4/P5]: https://github.com/brycejmurrin/f1-game/pull/7863
[Landed ready rule]: https://github.com/brycejmurrin/f1-game/pull/7845
[Landed label wording]: https://github.com/brycejmurrin/f1-game/pull/7860
[P1 route]: https://github.com/brycejmurrin/f1-game/blob/2c1cd98ff1596c69f04acc6592b3442c6be09a1a/.claude/skills/steward/references/vendors.md#L82-L85
[Steward lease format]: https://github.com/brycejmurrin/f1-game/blob/2c1cd98ff1596c69f04acc6592b3442c6be09a1a/.claude/skills/steward/references/vendors.md#L77-L81
[Bus issue]: https://github.com/brycejmurrin/f1-game/issues/8679
