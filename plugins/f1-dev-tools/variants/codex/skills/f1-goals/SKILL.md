---
name: f1-goals
description: "Use when managing Apex 26 Goals."
---

# F1 Goals

Handle advice, review, status and LIGHT/FULL intake directly. Reuse matching active Goals. Create or replace only on explicit parent-thread request per [setup](../f1-orchestrator/references/session-setup.md). Successors [recover work](../f1-agent-coordination/SKILL.md) but need fresh Goal authorization.

Parent task list tracks scope, baseline evidence, constraints, protected decisions, observable finish and fallback. Delegate bounded tasks. Disclose missing controls and track manually.

- Wave — verify each admitted issue’s draft PR, passing remote head, Plan and Hand-off.
- Stewardship — require `node tools/ci/ship-pr.mjs --pr 123` exit 0 on current full head. Record ready and `land` next after thread ends (D-065). Verify GitHub `merged_at` and live revision separately.
- Regression — pin failing SHA, reproduce and verify fix with named checks.

Recheck heads, leases, holds, CI and external effects before retries. Recover failures. Continue independent work until authorized options run out. Then log blockers in task list and PR Hand-off per host rules. Require recorded current finish evidence for completion.

Honor requested pause, resume or clear via available controls. Respect budgets and interruptions. Goals grant no authority, lease extensions or schedules. Timed waits require separately authorized [automation](../f1-automations/SKILL.md). Retire at stop condition.

[Goals](https://learn.chatgpt.com/cookbook/examples/codex/using_goals_in_codex) · [Long tasks](https://learn.chatgpt.com/docs/long-running-work) · [Follow](https://learn.chatgpt.com/use-cases/follow-goals)
