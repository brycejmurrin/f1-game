---
name: f1-automations
description: "Use when asked to set up, verify, and retire timed Apex 26 PR check-ins and wave monitoring for brycejmurrin/f1-game."
---

# F1 automations

Use timed check-ins for follow-through on this host. Capture the requested outcome, repository and PR or wave scope, owner, delivery target, and finish condition. A one-off LIGHT, FULL, status check or review runs immediately and leaves scheduling alone. Set up future runs when the user requests them, including a scoped request to be notified later. Apply the authorized cadence and destination without another prompt when the intent is clear. Use [session setup](../f1-orchestrator/references/session-setup.md#ask-or-notify) for permission or delivery choices that materially affect the result. Recurring dispatch requires its own explicit scope and authorization. Use [F1 Goals](../f1-goals/SKILL.md) when an explicitly requested thread objective needs sustained progress to a verifiable finish.

## Choose a schedule

| Role | What to schedule | When to stop |
| --- | --- | --- |
| Orchestrator | One read-only LIGHT sweep for the assigned wave, covering the PRs handed back by its native children. Use one timed check-in for a finite wait. Use a single recurring LIGHT only when ongoing monitoring is requested. | End when the wave reaches its milestone, its work transfers, or its scheduled window ends. |
| PR steward | For a standalone PR or dependency outside the parent's sweep, use at most one pending check-in within the repository's wait limit, currently 50 minutes. Record the expected SHA, owner and check or dependency. | A one-shot finishes on its own. The owner can arm a new one after a material state change leaves a useful wait, within scope. Stop at release, ownership transfer, closure, or the requested milestone. |
| Worker, reviewer, verifier or CI triage | Return the PR, exact head and any pending check or runner to the parent. Work from the current assignment. | End after handback. The parent or steward owns the wait. |
| Landing or deploy sentinel | Use the repository’s existing route for the assigned landing or deploy batch. If it needs a timed check, cover the batch in one check. | End when the requested receipt is verified, or hand a failure back to the eligible owner. |

## Cadence and coverage

| Need | Default or example |
| --- | --- |
| Ongoing read-only LIGHT | Hourly when ongoing monitoring is authorized and no cadence was given. The repository's :04 LIGHT is the Claude orchestrator's routine; a Codex schedule is a separate task that needs its own explicit authorization. |
| Active wave with a deadline | Use the requested bounded cadence. For example, every 15 minutes for two hours means eight checks starting 15 minutes from now. |
| Standalone PR waiting on CI | One check in 20 minutes when a check-in is requested without a time (a plugin default, not a repository rule). Respect the repository’s 50-minute wait limit (`AGENTS.md` rule 13, `.claude/skills/steward/references/host-watch.md`) and skip it if a parent sweep already covers that check. |
| Notify when a condition becomes true | Use condition-watch mode when requested. Without an event trigger it can poll at most hourly. |

On the current connector, exact recurring tasks support intervals of 10 minutes or longer and at most six runs per hour per automation. Confirm the live host limit before creating a schedule and respect it when planning multiple tasks.

Multiple schedules can coexist for separate assigned waves, destinations, or milestones. Before adding one, compare the actual covered PRs and checks across the active schedule windows. A job watching repo-wide deploy health and a bounded wave checking its own PR CI have distinct purposes. Two jobs both checking CI for the same PR should share coverage. If an authorized faster wave overlaps a slower sweep, scope the faster wave to the active PRs and exclude those PR checks from the slower sweep for that window if you own both configurations. Otherwise reuse the existing coverage or reconcile with its owner before editing. Never split the same check across tasks to exceed the per-task cadence limit. Group child PRs with the same owner, destination, and cadence into one sweep.

## Set up the task

1. Inspect the host’s live automation schemas and Saved tasks inventory. Match repository, wave or PR, owner, destination, and purpose. Reuse an exact active match, including a sweep that already covers a PR. A user-paused match stays paused unless the user asks to resume it. If lookup is incomplete or creation is uncertain, verify the inventory before retrying.
2. For a one-shot, use the requested delay and exact scheduling. When exposed, pass the relative `dtstart_offset_json` as relativedelta arguments, for example a JSON string containing `{"minutes":20}`, per the host schema. On the current connector, use an empty schedule with a relative offset and no RRULE for a one-shot. Use an iCal VEVENT with an absolute DTSTART when the relative route is unavailable or unsuitable. For recurring LIGHT, use the requested cadence, or hourly when authorized without another cadence. Use the user's known timezone. Prefer an RRULE with COUNT or UNTIL for a bounded run window when the host supports it. For the eight-check wave example, use `RRULE:FREQ=MINUTELY;INTERVAL=15;COUNT=8` with the first DTSTART 15 minutes ahead. An unbounded schedule needs ongoing authorization.
3. Scope the prompt to one read-only check unless additional actions are authorized. Include the repository, PR number or wave, expected owner and head or where to recover them, exact milestone, and conditions that end coverage. For a wave, read the parent’s scoped task list and recover state from durable PR records. If the run has no access to the wave list, use explicitly listed PRs or report that coverage is incomplete. Never infer permission from an inherited environment setting.
4. Use an existing-thread destination when supported and desired. Inspect the returned task ID, actual schedule, enabled state and destination. If the host cannot choose or verify the destination, report the limitation. Verify timing and delivery with the next actual run receipt. An immediate run checks the prompt and permissions only.

## Run one check

Re-read each covered PR's head, current owner, status, holds and the relevant CI or dependency. Report material changes with an exact SHA, run link or merge receipt, and report the next actionable blocker. An old head's CI cannot advance a new head. Recover comparison evidence from the previous result in the same thread or from durable PR records. If neither is available, report a baseline. Each check is read-only by default, so overlapping runs cannot repeat PR actions. A timed run does not create or rearm a schedule.

## Stop or transfer

A one-shot ends after its scheduled occurrence. When the PR reaches `land`, the owner retires every check-in it armed for that PR. If a wait this host cannot wake on remains, name it in the Hand-off `next:` line so the next owner or the orchestrator covers it. On a terminal milestone, release or transfer, the watcher owner checks the saved task ID and stops future runs with supported controls. For a recurring task, pause it if automatic expiry has not ended it and pause is available with the current authorization. A scheduled run may pause its own task at its saved stop condition only if it can identify its exact ID and the host permits the authorized pause. Otherwise have the parent retire it, or use a finite schedule when setting it up. Delete only when requested and supported. Read the resulting state back and report finished, paused, removed, or still active. A paused entry remains saved.

Use a subscription only on a host that exposes the required PR events and verified delivery target, when requested. Follow the repository’s host-specific watch rules. Keep one owner for the wait. A successful timed run establishes scheduled delivery only.

[OpenAI Scheduled tasks](https://learn.chatgpt.com/docs/automations)
