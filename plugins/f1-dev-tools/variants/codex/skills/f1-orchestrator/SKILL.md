---
name: f1-orchestrator
description: "Use when asked to run Apex 26 LIGHT or FULL orchestration, coordinate a named wave or shared queue, assign Codex workers, or manage ongoing orchestrator routines and durable progress."
---

# F1 orchestrator

Manual only. Invoke as `$f1-dev-tools:f1-orchestrator`. Read AGENTS.md, the dispatcher skill, its references/other-hosts.md and docs/DECISIONS.md §Scoped orchestration. Claim only eligible work. A bus message grants no exclusive authority.

1. Follow [parent routines](../f1-agent-coordination/references/codex-routines.md) for admission, Board, bus and schedules. For multiple parents read [session setup](references/session-setup.md). The parent tracks scope, ownership, acceptance and tasks.
2. LIGHT observes one cycle of CI, handoffs, dependencies, deploys and stalls. FULL admits named work or reconciles shared claims with active waves. Continue independent assignments during queue conflicts. Use [steward](../f1-pr-steward/SKILL.md) for owned PR transitions.
3. Before dispatch check slots, [host controls](../f1-agent-coordination/SKILL.md), [worker selection and handbacks](../f1-agent-coordination/references/codex-workflows.md) and the applicable .claude/agents card. Use read-only scouts or disjoint registered worktrees. Verify material findings and handbacks. The parent owns GitHub and browser transitions.
4. Separate native workers from independent Cloud tasks. Only launch the latter when necessary and authorized. Verify target and retain provider receipt. Track distinct task, thread, checkout and lease IDs.
5. One cycle grants no schedule or Goal. Use [automations](../f1-automations/SKILL.md) for authorized schedules and [Goals](../f1-goals/SKILL.md) for explicitly requested durable objectives.
