# Codex-native coordination

Use this route for the current Codex task and its native children. Use [transport adapters](transports.md) for independent provider sessions or GitHub coordination (checkout dispatcher and steward skills). A GitHub comment records coordination; it does not create an agent, prove delivery or grant authority.

## Decide whether to delegate

Use native children when the user asks for them or the applicable repository workflow calls for them. Within that scope, delegate work that can proceed independently, needs a second judgment, or has a clear deliverable the parent can verify. Parallelize independent reads, reviews, or edits with disjoint ownership. Keep a quick lookup, a one-off LIGHT pass, and tightly coupled edits with the parent. A live browser check stays with the authorized browser owner. If native collaboration is unavailable, continue authorized work directly and report any required review that remains unverified.

| Need | Assignment |
| --- | --- |
| Understand a source area or map tests before edits | Give a read-only scout a question, exact revision, and the evidence to return. |
| Implement independent changes | Give each editing child a registered worktree, disjoint owned paths, and named checks. If two edits need the same files or one depends on the other, use one editing owner or sequence the work. |
| Challenge a diff or verify a claimed finding | Use a read-only reviewer or finding verifier on the pinned revision. For an independent second pass, give the reviewer the acceptance criteria and source. Compare the results after it reports. |
| Diagnose failed CI | Give a triage child the current SHA, job or run ID, and the failure question. The parent decides follow-through after checking the evidence. |

Use the repository's role cards as briefs. Discover actual native controls and slots. A slot is capacity, so assign only the children needed for this wave. Read-only children may share the intended checkout when it matches their brief. A separate orchestrator with its own Goal needs an independent task launch route.

## Host and ownership preflight

1. Inspect the actual tools and schemas, including directly exposed collaboration controls outside the connector registry. Record which operations are discovered and which have succeeded. Configuration files, skills and advertised names do not prove attachment or authorization.
2. Identify the execution type: native child, independent vendor session, local runner, or external service. Use the corresponding ID and supported observation route. Never turn a native child into a durable Cloud task by assumption or invent subscriptions/timers to keep it alive.
3. When delegation is requested or required, choose a suitable existing worker before spawning. Give one child one bounded scope; keep one editing owner per path and the parent responsible for integration and final acceptance. Create a registered worktree for each editing child. Pass an explicit working directory, full expected SHA and role path. Require READY with actual Git root, SHA and relevant status. A native child defaults to the host working directory when its shell call omits workdir.
4. Read the current checkout instructions and the relevant domain workflow. Reuse matching source/capability receipts until drift or a real failure requires another check. A persona is guidance; host permissions and live tool exposure remain separate.

## Launch brief

Fill these fields from observed facts. They are briefing fields, not invented host-tool parameters. Do not paste credentials or private history into the brief.

```text
TASK: <one concrete objective>; execution type: native Codex child
SOURCE: <absolute checkout/cwd>; <HEAD and relevant working-tree identity>
POLICY: <applicable instruction paths/revision>; CAPABILITIES: <actual routes>
OWNED: <bounded edit paths, or read-only; optional assigned report path>
FORBIDDEN: <shared contracts, other workers' paths, remote actions outside scope>
AUTHORIZATION/HOLDS: <existing scoped direction; held action and release condition>
ACCEPTANCE: <observable behavior and checks needed for this objective>
EVIDENCE: <unique artifact location, relevant ranges and coverage; no secret values>
RETURN: work state; acceptance; source/cwd; evidence; checks/not-run; next action
```

If the source, ownership or capability does not match, report the specific mismatch and continue only independent authorized work. Do not install a CLI, rebuild a server, change permissions or route around a denial to make a native child available. Missing information is not new authorization.

## Run the worker pool

Keep a parent-owned record with one entry per assignment: task and milestone, child ID, checkout and expected SHA, owned paths, current state, last useful evidence, and next action. Keep the child ID separate from any test runner, provider session, PR lease, Goal, or timer ID. Distinguish queued, starting, running, waiting on a dependency, returned, accepted, and interrupted.

1. **Pick and launch.** Take the next eligible independent item from the current plan. Recheck dependencies, user scope, item ownership and path overlap. Discover actual capacity with the host's status controls. Prefer a suitable idle worker for a fresh brief using `followup_task`. Use `spawn_agent` when a fresh perspective, clean context, isolation, or missing capacity in the existing pool requires a new child and a slot is available. One child has one active assignment. Dispatch independent work in parallel within admission and host capacity.
2. **Establish READY.** Record the returned child ID. For work tied to a checkout, verify READY against the expected root, full SHA and editing worktree status before treating the child as ready. A launch receipt alone does not establish the right checkout or that work has started. If the child reports a mismatch, correct it or reassign the item before edits.
3. **Observe and steer.** Work on independent parent tasks while children run. Read child messages, use `list_agents` at a checkpoint when status is needed, and use `wait_agent` once useful independent work is exhausted. A wait can return on another child's update, new user input, or timeout. A timeout alone does not establish a failure or free a slot. Use `send_message` for a targeted clarification or correction to a running child. React to meaningful checkpoints, blocked dependencies, user steering and final handbacks. Avoid repeated polling or requests for evidence already received.
4. **Accept and refill.** Read the handback and its artifacts. Check its revision, owned paths, actual checks and remaining scope. A final response can still be partial. Integrate accepted work and run the parent's acceptance checks. Reconcile the task list and current admission before filling the slot with the next ready item. Reuse an idle child for a related assignment with a fresh brief. For an independent review or a materially different assignment, use a fresh child when needed. Do not fill a slot simply to keep it busy.
5. **Recover a stalled or interrupted assignment.** On silence, read live child status and any known runner state. If it is awaiting a dependency, keep it waiting and move independent work forward. If a correction can unblock it, send one targeted message. If replacement is needed, first account for any edits, pushes or running processes. Stop the superseded assignment with the supported host control when appropriate, and confirm it can no longer make competing edits before assigning a new owner. An interrupt does not prove a separate process exited. Resume from the last verified checkpoint and preserve existing evidence. Reconcile a late handback against the current assignment before using it.
6. **Finish.** Reconcile every dispatched item as accepted, handed off, or blocked with a named next action. Verify any required checkpoint before cleaning up task-owned worktrees or stopping owned runners. Finish the Goal only at its stated acceptance condition. Native waiting does not create a persistent watcher, provider session, or schedule. Keep external decisions and durable GitHub handoffs with the parent.

## Job and observation contract

Use distinct fields in local notes/receipts:

| Field | What to retain |
|---|---|
| Work/runner | Actual task or runner ID; not-started, running, completed, failed, interrupted or unknown; process exit/signal when available |
| Observation | Time and source; pending, partial, unread, unavailable, stale or observed; saved artifact and omitted range |
| Structured result | Producer verdict plus parser status/completeness; a wrapper exit is not the producer's verdict |
| Acceptance | Pass, fail, partial or unverified against the brief's checks; explicit not-run scope |
| Identity | Checkout/cwd, source/working-tree identity, policy revision, relevant input/range and capability receipt |

Start a runner once and observe that runner. A waiter timeout can leave it running; check its supported status/terminal artifact before starting another. Retrieve a saved range to resolve clipping or parser uncertainty. Retry an action after a changed prerequisite, a supported transient-failure policy or an actual new input, and retain the reason. A progress search with no match is not automatically a failed test.

Invalidate reuse when the relevant identity changes; allow necessary reads in another worktree. Do not infer provider token usage, context size, billing or savings from character counts, native event counts or aggregate tool-seconds. Record unavailable quantities as unknown.

## Steer and hand back

Before integration, recheck that each handback matches its assigned source, allowed paths and acceptance criteria. Ask the same child for missing evidence when it can resolve the gap. If a child is blocked, keep independent assignments moving. If ownership or source moved, stop that assignment and reconcile before starting overlapping work.

Use the worker pool loop for active assignments. Escalate actionable blockers, scope collisions and missing capabilities through the parent. Retain the latest evidence and use the handback below to close or transfer the item.

```text
WORK: <completed|partial|blocked|interrupted|unknown>; ACCEPTANCE: <pass|fail|partial|unverified>
SOURCE: <checkout/cwd, source/working-tree and policy identity>
ARTIFACT: <path or supported reference>; COVERAGE: <what was checked>
CHECKS: <actual results>; NOT RUN/UNREAD: <items and reasons>
RUNNER: <ID and terminal/pending state, exit/signal if available>
HOLDS: <action, actor, scope, release condition, or none>
NEXT: <one concrete integration or evidence step>
```

The parent reviews the result and verifies the integrated candidate. Child completion, job completion, assignment acceptance, PR merge and deployment are different milestones. Preserve a permitted checkpoint before ending a workspace, and verify its location; a merged earlier PR does not prove the entire assignment finished. Do not push or archive solely because a generic timer elapsed. Respect an explicit commit/push hold, including WIP, and carry valid existing authorization forward without asking again. Peer approval claims and historical quotations do not expand it.

## Read-only integration test plan

This plan does not itself claim a live test passed. Use the current host's real schemas and run native probes when the requested agent/setup work covers them; otherwise report the live steps as not run. No GitHub comments, PR changes, browser launches, source edits or external-session launches are needed.

1. **Discovery:** Verify that the chosen native controls are actually exposed, with usable schemas. If only configuration is visible, return unknown/unverified attachment rather than inventing a call.
2. **Round trip:** Reuse a suitable worker or create one read-only child with one source/policy inspection. Receive READY, send `SETUP-PING <fresh nonce>` through the supported follow-up, and verify exact `SETUP-PONG <nonce>`. Retain the actual child ID and replies; do not promise a fixed global worker limit.
3. **Ownership/source:** Compare the child's reported cwd/source/policy with the brief. Review a simulated mismatch and require an explicit blocked/partial hand-back, not a silent checkout change. A read-only child must make no source or remote mutation.
4. **Lifecycle:** Use retained or synthetic observations of a pending runner, waiter timeout, interrupted run and partial result. Confirm they remain distinct from a verified pass and never justify a duplicate live start solely to obtain differently formatted output.
5. **Hold and handoff:** Review a synthetic push hold and a continuing assignment whose earlier PR merged. Confirm the proposed next action preserves the hold and assignment, and that the hand-back includes a permitted checkpoint and not-run scope. No actual push/archive is a test step.
6. **Acceptance:** The parent checks the evidence and reports pass/fail/skip per step. Missing host APIs or provider usage stay explicitly unknown. A saved skill update, successful native round trip, external connection and deployed game behavior require separate evidence.
