---
name: f1-goals
description: "Use when managing Apex 26 Goals."
---

# F1 Goals

Start or replace a Goal only on explicit user request. Check the active objective first and reuse it when applicable. For advice, a single review, status, LIGHT or FULL intake, handle the task directly. A Goal belongs to one parent thread. Each explicitly authorized parent sets its own via [session setup](../f1-orchestrator/references/session-setup.md). Successors recover durable work via [coordination](../f1-agent-coordination/SKILL.md) and need explicit Goal authorization.

## Define the finish

Record scope, starting evidence, constraints, protected decisions, observable finish and fallback in the parent task list. Delegate bounded assignments under that Goal. If host controls are unavailable, track the objective there and disclose the limitation.

- For a wave, verify each admitted issue’s draft PR, passing remote head, Plan and Hand-off.
- For stewardship, verify `node tools/ci/ship-pr.mjs --pr 123` exits 0 on the current full head and record ready and `land` as next. D-065 defers those actions until this thread ends. Confirm merge later via GitHub `merged_at`. Deployment requires separate live revision evidence.
- For regression recovery, pin the failing SHA, reproduce and verify the fix with the named checks.

## Resume and stop

Recheck heads, leases, holds, CI and prior external effects before retrying. Recover failures and continue independent work. Keep the Goal active at the first blocker. When no authorized work remains, record the blocker in the task list and PR Hand-off and follow the host’s blocked-state rules. Complete only after recording current evidence of the requested finish.

Use available controls for requested pause, resume or clear. Host budgets and interruptions apply. Goals confer no permissions, lease extensions or schedules. Use a separately authorized [automation](../f1-automations/SKILL.md) for a timed wait and retire it at its own stop condition.

[Using Goals in Codex](https://learn.chatgpt.com/cookbook/examples/codex/using_goals_in_codex) · [Long-running work](https://learn.chatgpt.com/docs/long-running-work) · [Follow a goal](https://learn.chatgpt.com/use-cases/follow-goals)
