---
name: f1-dev-tools
description: "Use when profiling Apex 26 UI or replays."
---

# F1 Dev Tools

Read [host setup](references/host.md) before probing. Check the intended checkout, exposed schemas and browser owner. On F1 Cloud MCP call `apex_status` first. Follow wait advice. Verify local edits in their own worktree under AGENTS.md. Only the owner releases the browser.

For profiling, UI replays and comparisons use [helpers](references/helpers.md). For local play use [Run Apex 26](../f1-run-game/SKILL.md). For other tasks choose the narrowest [workflow and tool](references/routes.md).

For hosted diagnostics preview `apex_job_start` with dryRun, submit supported fields, poll `apex_job_status` and inspect the report on its host. Use [recovery](references/environment.md) and [readiness](references/readiness.md) when needed.

Report checkout, executed checks, verdict and artifact locations. Distinguish tool exposure, service results, rendered evidence, CI and deployment. This skill grants no installation or merge authority.

## Codex roles

Use [review](../f1-pr-review/SKILL.md) for advice. Only on explicit request use [steward](../f1-pr-steward/SKILL.md) for one PR or [orchestration](../f1-orchestrator/SKILL.md) for waves.
