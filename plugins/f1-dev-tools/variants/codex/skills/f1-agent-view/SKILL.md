---
name: f1-agent-view
description: "Use when asked to inspect headless telemetry, deterministic simulation traces, lap gaps, track geometry and rollout state in Apex 26 (brycejmurrin/f1-game)."
---

# Agent view

Use the checkout’s `.claude/skills/agent-view/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_sim_trace` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

Start with apex_agent for current world state or node tools/shot/agent.mjs monza world --vm --detail brief. Pin circuit, seed, input and tick count.

1. Preview {"op":"record","track":"portimao","seed":42,"ticks":30} with dryRun. Record the baseline and candidate using identical recipes and separate receipts. Keep the source revision of each.
2. Use op compare with before and after objects containing each returned path and sha256 on the same host. Report first changed tick and fields or the matched interval. Never substitute a preview for a receipt.
3. For TrackGraph geometry use apex_graph_parity with one id and a distinct, resolvable git base (a self-comparison is rejected). Report equal or different and the geometry deltas. Pixel and camera checks require separate evidence.
