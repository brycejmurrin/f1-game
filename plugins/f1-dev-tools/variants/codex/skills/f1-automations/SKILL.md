---
name: f1-automations
description: "Use when asked to set up, verify, and retire timed Apex 26 PR check-ins and wave monitoring for brycejmurrin/f1-game."
---

# F1 automations

Use timed check-ins for follow-through on this host. Capture the requested outcome, repository and PR or wave scope, owner, delivery target, and finish condition. A one-off LIGHT, FULL, status check or review runs immediately and leaves scheduling alone. Set up future runs when the user requests them, including a scoped request to be notified later. Apply the authorized cadence and destination without another prompt when the intent is clear. Use [session setup — ask or notify](../f1-orchestrator/references/session-setup.md) for permission or delivery choices that materially affect the result. Recurring dispatch requires its own explicit scope and authorization. Use [F1 Goals](../f1-goals/SKILL.md) when an explicitly requested thread objective needs sustained progress to a verifiable finish.

## Choose a schedule

| Role | What to schedule | When to stop |
| --- | --- | --- |
| Orchestrator | One read-only LIGHT sweep for the assigned wave, covering the PRs handed back by its native children. Use one timed check-in for a finite wait. Use a single recurring LIGHT only when ongoing monitoring is requested. | End when the wave reaches its milestone, its work transfers, or its scheduled window ends. |
| PR steward | For a standalone PR or dependency outside the parent's sweep, use at most one pending check-in within the repository's wait limit, currently 50 minutes. Record the expected SHA, owner and check or dependency. | A one-shot finishes on its own. The owner can arm a new one after a material state change leaves a useful wait, within scope. Stop at release, ownership transfer, closure, or the requested milestone. |
| Worker, reviewer, verifier or CI triage | Return the PR, exact head and any pending check or runner to the parent. Work from the current assignment. | End after handback. The parent or steward owns the wait. |
| Landing or deploy sentinel | Use the repository’s existing route for the assigned landing or deploy batch. If it needs a timed check, cover the batch in one check. | End when the requested receipt is verified, or hand a failure back to the eligible owner. |

Before creating, updating, running or retiring any task, check cadence, coverage and stop conditions. [Cadence and coverage](references/lifecycle.md)
