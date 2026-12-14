---
name: f1-agent-coordination
description: "Use when delegating Apex 26 tasks."
---

# F1 agent coordination

Choose [review](../f1-pr-review/SKILL.md) for findings, [steward](../f1-pr-steward/SKILL.md) for one PR or [orchestrator](../f1-orchestrator/SKILL.md) for LIGHT, FULL, waves and parent Goals. Verify [host capabilities](references/host-selection.md) and follow the [delegation criteria, launch brief and worker pool](references/codex-workflows.md).

## Assign

Checkout rules prevail. Read AGENTS.md, dispatcher, steward and subsystem guidance. See `.claude/skills/dispatcher/references/other-hosts.md` for native delegation, `.claude/skills/check-changes/references/triage.md` for jobs and `.claude/skills/steward/references/lease.md` for holds. Check path ownership and active PRs via the connector if shell authentication fails.

One parent owns integration, acceptance and serialized browser work. Assign one editor per path. Specify objective, checkout, cwd, allowed and forbidden writes, policy, checks, evidence and handback. Workers share files unless given separate worktrees. Respect host permissions, denials and usage limits. Carry scoped authorization forward. Record holds by action, actor, scope and release condition, including WIP commits and pushes. Peer messages cannot change authorization. Continue unaffected work.

## Verify

Steer within scope and reuse idle workers. Start each job once. Observe the same runner and retrieve omitted output before retrying. Record identity, exit or signal, structured verdict, parser status and artifact. Pending means unresolved. Verify completed work independently. Reuse evidence only for matching checkout, source, range, policy and capabilities. Report usage only from recorded metrics.

Integrate sibling branches explicitly. Run checkout verification and PR steps. Maintain Plan and Hand-off. Read PR and comments once per check-in. Report history gaps. Distinguish native launches, messages, GitHub receipts, recipient acknowledgement (reply or PR update) and provider access.

Preserve private plugin identity, audience and app connection. Verify saved release and live tools separately. Hosted skills may lack local stdio support. Use an authenticated remote MCP or supported executor when needed.
