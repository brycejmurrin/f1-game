---
name: dispatcher
description: "Use when asked how workers get launched, why my issue wasn't picked up, to plan a wave, or for a retro (needless syncs, train waits, tool tallies): orchestrator, create_session briefs, ready-sweep. Not for: owning one PR → steward."
---

# Dispatch — the orchestrator session launches workers

An orchestrator is any authorized session that coordinates a scope of work (issues, PRs, a queue wave, a shared
operation; [Scoped orchestration](../../../docs/DECISIONS.md#scoped-orchestration)). The Claude one is usually the session Bryce steers in his own chat (skill `steward` §CI): it reads GitHub state, launches each worker
([`references/other-hosts.md`](references/other-hosts.md) §Claude) with a one-line address (`ISSUE n` / `CONTINUE PR n` / `DEPLOY-RED <run id>` / `TASK <slug>`) plus a brief, and
re-owns a silent PR (`needs-owner`, one `CONTINUE PR n`). A launched session loads skill `steward` §Lane.

- Run acts (cancel, re-run failed jobs, dispatch): [`references/ci-run-acts.md`](references/ci-run-acts.md).
- Bryce's phone commands (/train, /needs, /seat, /new-orch) and state-change pushes: [`references/commands.md`](references/commands.md).
- The brief: [`references/orchestrator-brief.md`](references/orchestrator-brief.md) (before a wave, roles, launch
  precedence, `brief.mjs render`, deciding `needs-decision` under Bryce's grant, while workers run, status page,
  durable state). The FULL, LIGHT and REQUESTS routines: [`references/routines.md`](references/routines.md)
  (a confirmed tip red gets ONE `DEPLOY-RED` fixer even at admit 0; cross-harness requests answered within ~15 min). The PR sentinel
  (watches shipped PRs, reports `RED` lines), the PR shepherd (reviews and ships green drafts) and every launched
  role: skill [`fleet`](../fleet/SKILL.md) + `references/<role>.md`, which also holds §Session names; session or
  subagent: §Session or subagent below. A hand fire's address prompt: `tools/ci/worker-prompt.md`.
- How many: `node tools/ci/status-board.mjs` prints `admit N` (orchestrator-brief §Launch precedence row 3; an empty
  pipe admits at least 1). Run `node tools/ci/orch-restore.mjs` first: without its `scratch/orch/pr-board.json` the
  admit counts nothing landing and no drafts. The board's GETs can pass 2 minutes, so it is a background task (rule 4), like
  every slow routine step ([`references/routines.md`](references/routines.md) "Reads run in the background":
  `orch-cycle.mjs` runs the cycle's reads as one background job).
- The launch rule: a `ready` issue without `claimed`, `blocked`, `needs-decision` or `epic`, not a `batched` member
  (its `batch` issue is the ONE launch), and with no open PR that closes it. `node tools/ci/ready-sweep.mjs` (GETs
  only, background) lists those units, their stale cites and the "ready over cap" row; `node tools/ci/pr-board.mjs --json` (background) lists
  open PRs with their heads, leases and owners.
- Steering: `priority` on an issue or PR goes first (who may add it: steward
  [`references/labels.md`](../steward/references/labels.md) `priority` row); `dispatch:merge-pause` on the Dispatch
  issue (#3899) stops `land.yml` arming.
- The Board is issue #1780: the orchestrator posts `tip-red:` bulletins there; `tip-alarm.yml` posts the tip's red
  and green notes and labels it `deploy:red`.
- A fleet retro (sync conflict replay, queue waits, train boarding, transcript tallies; `retro-stats.mjs`):
  a launched `retro` role, skill `fleet` [`references/retro.md`](../fleet/references/retro.md); issue grooming is the
  `groomer` role, [`references/groomer.md`](../fleet/references/groomer.md).
- Context thresholds (window 300k: the orchestrator and sentinel compact in place; worker `STOP AT: start+150k`) and
  orchestrator rotation on a lineage need: [`references/rotation.md`](references/rotation.md) §Threshold (D-068).

## Session or subagent

The one home for this rule (Bryce, 2026-12-12 ~03:05Z; the shepherd's backup scope Bryce 2026-12-18 ~01:57Z, which
supersedes D-089 R1). The standing PR sentinel and PR shepherd are ALWAYS sessions: the orchestrator launches each as
its OWN session (`brief.mjs render`, then the launch; the orchestrator is the parent), one of each per account,
recorded as `sentinel:` / `shepherd:` lines in its ```orchestrator block. The sentinel is capped by spend and age
(skill `fleet` [sentinel.md](../fleet/references/sentinel.md) §Rotation). The shepherd is a BACKUP: workers ship their
own PRs, and it acts only on green drafts whose owner is gone (skill `fleet`
[shepherd.md](../fleet/references/shepherd.md)). Agent `sentinel-pass` is a one-shot helper inside
the orchestrator's own turn (one reconcile of the watch list); `shepherd-pass` (one PR's ship/no-ship verdict) is run only by the shepherd seat, which you wake with `REVIEW #n`, never inline. Both return a report and
never subscribe, wait, send or write, and never stand in for a missing or idle session: `SENTINEL-NONE` /
`SHEPHERD-NONE` means launch the session, not the agent. Agent `pr-reviewer` is the read-only diff reviewer the
shepherd spawns, not the shepherd session.

## Model choice

The one home for which model a launch runs on (Bryce, 2026-12-10 06:57Z, #10182, D-072). The spec's `model` is
`inherited`, `opus`, `sonnet`, `haiku`, `fable` or a `claude-…` id, for any role. Every launch names it: `render`
refuses a spec with no `model` (nor a role row's), so each sent brief carries a `MODEL:` line, and `spec` proposes
`sonnet` when every OWNED path is under `docs/` or ends in `.md`, else `inherited` (#10551). A pick that is not
Opus-tier and not the role row's own (`tests/data/fleet-roles.json`: `sync` runs sonnet) needs a one-line `modelWhy`:
`brief.mjs render` refuses without it, prints it in the LAUNCH block, and sends `MODEL: <model> — <why>`; a launch
below Opus also gets an `ESCALATE:` line (hand back for a relaunch on inherited at a STOP, a second red on one test,
or a denial).

| model | for |
|---|---|
| inherited (Opus) | CI, gate and merge-train tooling; PROTECTED or routine config; physics; the render engine; multi-file or cross-module batches; a `CONTINUE PR` after a red; attended work |
| sonnet | a single-module bug or dead-code batch with a unit-test Done-when; docs-only; sync; the PR sentinel; issue grooming |
| haiku | read-only `TASK`s that only read GitHub or session state |
| fable | only on Bryce's word, until measured |

In doubt, inherited: a cheaper tier that stalls costs a `HANDBACK` and a relaunch, more than the saving. A `HANDBACK` from a below-Opus worker relaunches as `CONTINUE PR` on inherited. Post-train
conflicts (a train's fallout: appended tests, decision numbers) go as `SYNC #<n>` messages (`brief.mjs sync <n>`) to
the wave's ONE standing Sonnet sync worker, launched on the first need, never as a cold session per PR; Opus only for
a conflict in `js/` ([`sync-worker.md`](../steward/references/sync-worker.md) §Hand back). Log each pick
(`#<n> <model> — <why>`) on a `models:` line of the wave's ```orchestrator block on the Board. Subagent tiers stay in
[`.claude/agents/README.md`](../../agents/README.md) §Models.

The launch and message tools per host, and an orchestrator on Codex or Cursor (no session launch or message: GitHub is
the whole bus, Bryce launches): [`references/other-hosts.md`](references/other-hosts.md).
Channels, `land` lanes, relayed grants and a shared phone, from a five-worker run:
[`references/sibling-sessions.md`](references/sibling-sessions.md).

## Why was issue #n not picked up?
1. Nothing launches on its own: an issue waits until the orchestrator's next wave. Ask whether one is running.
2. `node tools/ci/ready-sweep.mjs --json`: #n absent from the launchable list means it failed the launch rule above
   (a label, a batch, or an open PR closing it); `--issue <n>` prints its cites for agent `finding-verifier`. #n
   present but unlaunched: `node tools/ci/status-board.mjs` prints `admit 0` or the queue hold; only red-fix
   `CONTINUE PR`s and read-only TASKs launch then (orchestrator-brief §Launch precedence row 3).
3. Claimed, the usual cause: `node tools/ci/ready-sweep.mjs --claims` prints `STALE-CLAIM #n` (older than 2 h, no
   open PR names it) or `LABEL-ONLY #n`. Whether the claimant is dead: save the `list_sessions` pages, then
   `ready-sweep.mjs --sessions <page>` lists `LAUNCHABLE #n dead-claim`. The launch posts `releases #<n> — <owner>` first.
4. Launch reported but no claim comment: reconcile before retrying with `ready-sweep.mjs --sessions <page>` (the
   issue) and `pr-board.mjs --brief --sessions <page>` (`OWNER-GONE` / `UNOWNED-DEAD`, the PR). An unread or
   truncated page leaves the launch pending. Relaunch once if the session list shows the worker never started or
   stood down and the issue is still eligible.

Editing this skill's tools: `node --test tests/unit/status-board.test.mjs tests/unit/ready-sweep*.test.mjs
tests/unit/brief*.test.mjs`.
