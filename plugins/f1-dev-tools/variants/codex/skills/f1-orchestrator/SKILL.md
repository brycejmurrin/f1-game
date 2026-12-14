---
name: f1-orchestrator
description: "Use when asked to run Apex 26 LIGHT or FULL orchestration, coordinate a named wave or shared queue, assign Codex workers, or manage ongoing orchestrator routines and durable progress."
---

# F1 orchestrator

Manual only via `$f1-dev-tools:f1-orchestrator`. Read AGENTS.md, dispatcher, its references/other-hosts.md and docs/DECISIONS.md §Scoped orchestration. Claim eligible work only. Bus messages grant no exclusivity.

1. Follow [routines](../f1-agent-coordination/references/codex-routines.md) for admission, Board, bus and schedules. Multiple parents require [setup](references/session-setup.md). Parent tracks scope, owners, acceptance and tasks.
2. LIGHT observes CI, handoffs, dependencies, deploys and stalls once. FULL admits named work or reconciles queue claims across waves. Continue independent work during conflicts. Use [steward](../f1-pr-steward/SKILL.md) for owned PR transitions.
3. Check slots, [host](../f1-agent-coordination/SKILL.md), [workers and handbacks](../f1-agent-coordination/references/codex-workflows.md) and .claude/agents card before dispatch. Use read-only scouts or disjoint registered worktrees. Parent verifies findings and handbacks and owns GitHub and browser transitions.
4. Independent Cloud tasks require necessity and authorization. Verify target, retain receipt and distinguish native and Cloud task, thread, checkout and lease IDs.
5. Cycles grant neither schedules nor Goals. Use [automations](../f1-automations/SKILL.md) for authorized schedules and [Goals](../f1-goals/SKILL.md) for explicitly requested durable work.
