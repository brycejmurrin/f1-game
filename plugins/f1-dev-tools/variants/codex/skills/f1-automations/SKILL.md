---
name: f1-automations
description: "Use when scheduling Apex 26 PR checks."
---

# F1 automations

Run one-off reviews, status, LIGHT and FULL immediately. Schedule only requested future work. Record scope, owner, outcome, delivery, cadence and stop condition. Follow [session setup](../f1-orchestrator/references/session-setup.md) for unresolved choices. Check [coverage and lifecycle](references/lifecycle.md) before any task action. Recurring dispatch needs explicit authorization. Use [Goals](../f1-goals/SKILL.md) for explicitly requested sustained thread objectives.

- Orchestrator owns one read-only LIGHT sweep per wave, including child PRs. Use one check for finite waits and recur only for requested monitoring. Stop at milestone, transfer or expiry.
- Standalone stewards outside that sweep may hold one pending check within the repository limit (currently 50 minutes). Record head, owner and dependency. Rearm only after material change within scope. Stop on release, transfer, closure or milestone.
- Workers, reviewers and triage return PR, exact head and pending runner to the parent.
- Landing and deployment use one check per assigned batch through the repository route. Verify the receipt or hand failure to its eligible owner.
