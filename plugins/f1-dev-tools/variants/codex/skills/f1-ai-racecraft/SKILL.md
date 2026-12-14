---
name: f1-ai-racecraft
description: "Use when asked to debug rival overtakes, AI braking, traffic, rubber banding, ERS decisions and stuck opponents in Apex 26 (brycejmurrin/f1-game)."
---

# Ai racecraft

Use the checkout’s `.claude/skills/ai-racecraft/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_agent` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

Record the circuit, driver, ratings, lap, seed, nearby cars and caution level. If a flag is holding the field, use f1-race-incidents-control.

1. Inspect the field around the first poor decision. Separate target speed, brake point and passing intent from the resulting vehicle motion. Follow AiDrive in js/physics/ai-drive.js using LSP.
2. Run node tools/check/ai-race.mjs tactics --track monza --runs 5 in the checkout. Compare matched seeds and ratings on a second circuit. Isolate lap-one congestion from clean-air pace.
3. Report attempts, completed passes, contacts and stuck time where observed. Preserve per-tick ordering and avoid new allocations or per-circuit fixes.
