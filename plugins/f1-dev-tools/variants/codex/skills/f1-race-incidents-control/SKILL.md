---
name: f1-race-incidents-control
description: "Use when asked to diagnose pile-ups, debris, frozen cars, reliability retirements, safety car deployment, VSC and yellow or red flags in Apex 26 (brycejmurrin/f1-game)."
---

# Race incidents control

Use the checkout’s `.claude/skills/race-incidents-control/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_agent` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

Pin track, seed and tick. Capture a timeline from before impact through recovery. Use the multiplayer host for race control.

1. Inspect caution level, sinceT, hazard and stopped-car state. At level zero with growing stuckT and speed below 7, check f1-ai-racecraft.
2. Trace debris hazards to DebrisWorld, bounded car takeovers to IncidentSim and flag transitions to RaceControl. Check storm and scripted holds before attributing a persistent flag to a collision.
3. Reproduce with the same seed. Report the first wrong transition and verify that takeover expires, overtaking resumes and cars recover. Keep sporting time penalties in f1-race-weekend.
