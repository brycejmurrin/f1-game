---
name: f1-automations
description: "Use when scheduling Apex 26 PR checks."
---

# F1 automations

Run one-off reviews, status and LIGHT/FULL now. Schedule only requested future work. Recurring dispatch requires explicit consent. Record scope, owner, outcome, delivery, cadence and stop. Resolve choices via [setup](../f1-orchestrator/references/session-setup.md). Check [coverage and lifecycle](references/lifecycle.md) before any task action. Use [Goals](../f1-goals/SKILL.md) for explicitly requested sustained objectives.

- Orchestrator owns one read-only LIGHT sweep per wave including child PRs. Check finite waits once. Repeat only for requested monitoring until milestone, transfer or expiry.
- Outside sweeps, stewards may hold one pending check within repo limit (currently 50 minutes). Log head, owner and dependency. Rearm only for material in-scope change. Stop at release, transfer, closure or milestone.
- Workers, reviewers and triage return PR, exact head and pending runner to parent.
- Landing/deploy owners check once per assigned batch via repo route. Verify receipt or route failure to eligible owner.
