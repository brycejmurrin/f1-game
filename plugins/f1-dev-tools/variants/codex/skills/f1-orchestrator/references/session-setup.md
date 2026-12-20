# Set up orchestration sessions

## Resolve the assignment

Record each parent's issues, PRs, milestone, acceptance evidence, host and requested coverage.
Check claims, leases, holds and reservations. Resolve overlaps per item. Continue unaffected work.
Confirm independent launches through provider status. Keep native child IDs, task IDs and leases separate.
If dispatch fails, report it and continue locally owned work.

## Set up what the user authorized

1. Pass explicit instructions to each named parent. Start or replace [Goals](../../f1-goals/SKILL.md) only on
   request, after confirming scope and finish conditions. Update existing plans as evidence changes.
2. For requested monitoring or notifications verify host support, destination and coverage. Reuse exact
   active matches. Follow [automations](../../f1-automations/SKILL.md) for defaults and cleanup.
   A Goal alone grants no schedule or external message.
3. Use [native delegation](../../f1-agent-coordination/references/codex-workflows.md#decide-whether-to-delegate)
   for bounded work. Parents own integration, GitHub and browsers. Child assignments grant no Goal or schedule.
4. Record launch receipt, milestone, watcher ID, delivery thread, gaps and next action. An attachment cannot prove a wake.

## Ask or notify

- Decide item questions under the repository's decision route (D-067). A worker asks with `needs-decision` and one comment; the orchestrator that owns the item investigates and posts `Orchestrator pick (<option>) under Bryce's grant (2026-12-07 21:44Z): <why>`. Ask the user only for what stays Bryce's: `hold`, merges, `config-ok` on a PROTECTED path, secrets, device acts, and ratchet raises over budget. Bryce answers with his own label click or a `decision:` comment. Ask the user about this host's own setup only when it is missing and changes the result: two parents claiming the same live item, replacing an active Goal, a missing finish milestone, or an external delivery destination the user has not authorized. Use the host's question or approval control when available. Give the exact item, options and consequence, ask once, and keep independent work moving while the answer is pending.
- Notify for an actionable blocker, an approval request, a material change relevant to the user's request, or the requested milestone. Prefer the current thread and the available user-attention or scheduled result mechanism. An external channel needs its own authorization and a verified recipient. Routine progress belongs in the parent task list, PR Hand-off or scheduled result. Preserve repo decision and protected-approval routing for the affected item.
- A child routes missing input and status to its parent. The designated parent owns the user-facing request or notification. When the user answers, apply it only to the stated scope and verify that the current head, owner and permissions still match before acting.
