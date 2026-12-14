---
name: f1-goals
description: "Use when managing Apex 26 Goals."
---

# F1 Goals

Handle advice, review, status and LIGHT/FULL intake directly. Check and reuse a matching active Goal. Create or replace only on explicit request per parent thread. Follow [setup](../f1-orchestrator/references/session-setup.md). Successors [recover work](../f1-agent-coordination/SKILL.md) but need fresh Goal authorization.

Record scope, baseline evidence, constraints, protected decisions, observable finish and fallback in the parent task list. Delegate bounded tasks. If controls are missing, track there and disclose.

- Wave — verify each admitted issue’s draft PR, passing remote head, Plan and Hand-off.
- Stewardship — require `node tools/ci/ship-pr.mjs --pr 123` exit 0 on current full head. Record ready and `land` as next after thread end (D-065). Confirm merge via GitHub `merged_at` and deployment via live revision separately.
- Regression — pin failing SHA, reproduce, verify fix with named checks.

Before retrying check heads, leases, holds, CI and external effects. Recover failures and continue independent work. Stay active until authorized work runs out, then log blockers in task list and PR Hand-off under host blocked-state rules. Complete only with recorded current finish evidence.

Honor requested pause, resume or clear via available controls. Respect host budgets and interruptions. Goals grant no authority, lease extensions or schedules. Timed waits need separately authorized [automation](../f1-automations/SKILL.md). Retire at its stop condition.

[Goals](https://learn.chatgpt.com/cookbook/examples/codex/using_goals_in_codex) · [Long tasks](https://learn.chatgpt.com/docs/long-running-work) · [Follow](https://learn.chatgpt.com/use-cases/follow-goals)
