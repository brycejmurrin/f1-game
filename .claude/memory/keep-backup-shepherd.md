---
name: keep-backup-shepherd
description: "Bryce wants one standing backup shepherd kept per account, though workers should ideally own and ship their own PRs"
metadata:
  node_type: memory
  type: feedback
  modified: 2026-12-18T09:00:00Z
---

Bryce, 2026-12-18T01:56Z: "I want a backup Shepard but workers should ideally own".
Confirmed 2026-12-18 08:52Z when he said yes to recording it in a memory-only PR.

Workers own and ship their own PRs; D-089's `shepherd-pass` is the default path. The
orchestrator still keeps ONE standing shepherd session per account as a BACKUP,
recorded on its ```orchestrator block `shepherd:` line and rotated like any seat.

**Why:** this overrides D-089's "no standing shepherd seat" default on Bryce's word;
he wants a safety net for PRs a worker leaves green but unshipped.

**How to apply:** do not retire or skip the backup shepherd seat as a cost saving;
keep workers shipping their own PRs first, and let the backup catch only what they drop.
Related: [[rules-are-agent-written-drafts]].
