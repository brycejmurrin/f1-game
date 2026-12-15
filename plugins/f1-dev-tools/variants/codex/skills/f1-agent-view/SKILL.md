---
name: f1-agent-view
description: "Use when reading Apex 26 VM telemetry, lap gaps or traces."
---

# Agent view

Read checkout `.claude/skills/agent-view/SKILL.md`. Verify `apex_status`, revision and live schema. Omitting vm can launch Chromium. Confirm VM execution in `apex_agent` results.

```json
{"track":"monza","command":"world","detail":"brief","vm":true}
```

Locally run `node tools/shot/agent.mjs monza world --vm --detail brief`. Pixels require the [browser owner](../f1-dev-tools/references/host.md).

1. Inspect `apex_sim_trace`. Preview {"op":"record","track":"portimao","seed":42,"ticks":30} with dryRun. Record both revisions separately with identical circuit, seed, input and ticks. Previews never count as receipts.
2. On that host run op compare with before and after objects containing returned path and sha256. Report first changed tick and fields or matched interval.
3. For TrackGraph run apex_graph_parity with one id and a distinct resolvable git base. Report equality and geometry deltas. Verify pixels and cameras separately.
