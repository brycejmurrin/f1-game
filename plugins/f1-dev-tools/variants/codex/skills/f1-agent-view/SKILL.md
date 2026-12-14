---
name: f1-agent-view
description: "Use when reading Apex 26 headless VM telemetry, lap gaps or traces."
---

# Agent view

Read `.claude/skills/agent-view/SKILL.md` in the checkout. Check `apex_status` and revision first. For telemetry use `apex_agent` with this explicit browser-free request:

```json
{"track":"monza","command":"world","detail":"brief","vm":true}
```

Omitting vm can start Chromium. Check the live schema for supported commands and confirm VM execution in the result. Locally run `node tools/shot/agent.mjs monza world --vm --detail brief`. For pixels use the [browser owner](../f1-dev-tools/references/host.md). For trace comparisons inspect `apex_sim_trace` and pin circuit, seed, input and ticks.

1. Preview {"op":"record","track":"portimao","seed":42,"ticks":30} with dryRun. Record the baseline and candidate using identical recipes and separate receipts. Keep the source revision of each.
2. Use op compare with before and after objects containing each returned path and sha256 on the same host. Report first changed tick and fields or the matched interval. Never substitute a preview for a receipt.
3. For TrackGraph geometry use apex_graph_parity with one id and a distinct, resolvable git base (a self-comparison is rejected). Report equal or different and the geometry deltas. Pixel and camera checks require separate evidence.
