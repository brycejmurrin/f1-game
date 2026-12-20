---
name: f1-orchestrator
description: "Use when asked to run Apex 26 LIGHT or FULL orchestration, coordinate a named wave or shared queue, assign Codex workers, or manage ongoing orchestrator routines and durable progress."
---

# F1 orchestrator

Manual only via `$f1-dev-tools:f1-orchestrator`. Read AGENTS.md, dispatcher, its references/other-hosts.md and docs/DECISIONS.md §Scoped orchestration. Claim eligible work only. Bus messages grant no exclusivity.

For an authorized maintenance cycle use [hunter workflow](references/hunter.md).
For a requested backup review use [backup assessment](references/backup-assessment.md) and stop after reporting.
For a single assignment use [native delegation](../f1-agent-coordination/references/codex-workflows.md).

1. Follow [routines](../f1-agent-coordination/references/codex-routines.md) for Board, bus and admission.
   Use [setup](references/session-setup.md) for multiple parents.
2. LIGHT checks CI, ownership, deploy and stalls once. FULL coordinates assigned work or queue intake.
   Continue independent work. Use [steward](../f1-pr-steward/SKILL.md) for owned PRs.
3. Check [host](../f1-agent-coordination/SKILL.md), slots and role support. Parent owns acceptance, GitHub
   and browser actions. Verify independent launches and distinguish task, child and lease IDs.
4. Only on request use [automations](../f1-automations/SKILL.md) for schedules or [Goals](../f1-goals/SKILL.md).
