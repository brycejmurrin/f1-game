## Choose the host before startup

Start with the actual task and the capabilities exposed in this session. For Codex-native delegation, job follow-up or a handoff, read [Codex workflows](codex-workflows.md) first. Native children share the parent's task and usually its filesystem; they are not independent Codex Cloud, Claude Code or Cursor sessions. A repository persona can supply a bounded brief, but its Claude frontmatter does not enforce Codex permissions, tools, model or lifetime.

Use native collaboration when delegation is requested or required by the applicable workflow. Discover its actual spawn, message, follow-up, status, wait and interrupt schemas before acting; native tools may be exposed outside the connector registry. Do not invent a subscription, timer or provider session API. A native-agent task does not require a game browser, local Codex CLI, provider API key or a new MCP server.

For Cursor Cloud, Grok Cloud, or Claude Code Cloud account and transcript
reads, follow [Cloud harness and catalog checks](../../f1-dev-tools/references/cloud-harness.md).
For an independent external session, use the provider route below and [transport adapters](transports.md). Verify that the authenticated service exists before promising a launch or delivery. Keep native child IDs, provider session IDs and runner IDs distinct. A configured or advertised capability still needs an appropriate successful live call before it is called verified.

## Apex Cloud route

Use the attached F1 Cloud MCP 1.19 App and follow [hosted readiness — hosted readiness](../../f1-dev-tools/references/environment.md) for endpoint identity, Cloud configuration, and worker ownership. Use the verified checkout for CLI fallbacks. Run setup only when a required local dependency is missing. Keep browser ownership with the parent and apply the checkout's browser locking rules.

When an F1 MCP call fails, apply [MCP recovery](../../f1-dev-tools/references/recovery.md) before retrying. A native child sends the parent a bounded failure receipt for browser or gateway lifecycle issues. The parent handles recovery and can keep unrelated reads moving.

An agent/setup request is about the development environment; do not start fixing gameplay bugs. Apply the Cloud MCP checks when the task needs that workspace or browser. Native delegation alone follows the host route above.

## Choose and verify the route

1. Inspect the tools exposed in this session. Repository `.mcp.json`, installed skills and plugin manifests describe configuration, not active connections. A tool-name snapshot contains names only, never descriptions or credentials.
2. Run `node <plugin-root>/scripts/agent-readiness.mjs --catalog <fresh-host-tools.json>` when local execution is available. Include native collaboration names discovered outside the connector registry. The report checks GitHub issue/PR/comment, label and handoff tool exposure. Provider read adapters are listed separately from independent launch transports. No snapshot means UNKNOWN, not unavailable. This report detects names; its `AVAILABLE_NEEDS_LIVE_TEST` is not a verified service result.
3. Native team: use exposed spawn, message, follow-up, status, wait and interrupt controls. On the current hosted Codex surface these are `collaboration.spawn_agent`, `send_message`, `followup_task`, `list_agents`, `wait_agent`, and `interrupt_agent`. Use these as direct host calls, outside code-mode orchestration. Inspect the live schema before calling; other hosts use different names. For setup verification, assign one read-only child the exact checkout, SHA and role card. Require an explicit working directory for every source command and a READY receipt with verified root, SHA and status. Send an idle nonce follow-up and verify the exact reply. Report the observed worker limit rather than promising a fixed global limit.
4. Cross-session coordination: read `.claude/skills/dispatcher/SKILL.md` and `.claude/skills/steward/SKILL.md` from the
   intended checkout. Issues carry briefs, the PR Plan and Hand-off carry ownership, and labels signal state. Read actor
   evidence before relying on an approval or a release. Use the repository’s guarded helpers for adoption and Plan or Hand-off updates. Use the connected GitHub MCP for authorized comments and PR or label transitions according to the host’s steward rules. A claim comment records the session identity without proving provider launch.
5. Independent external launches: discover a provider-specific authenticated service before attempting launch or follow-up. A GitHub comment does not create or wake an agent. Native children do not become independent Codex Cloud tasks. General ChatGPT chats are not addressable agent sessions. Report a missing connection explicitly, and never pretend that changing a manifest or installing a skill supplies it.
