---
name: f1-ai-racecraft
description: "Use when asked to debug rival overtakes, AI braking, traffic, rubber banding, ERS decisions and stuck opponents in Apex 26 (brycejmurrin/f1-game)."
---

# Ai racecraft

Read `.claude/skills/ai-racecraft/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_agent` support before hosted work. Keep one browser owner.

Record the circuit, driver, ratings, lap, seed, nearby cars and caution level. If a flag is holding the field, use f1-race-incidents-control.

1. Inspect the field around the first poor decision. Separate target speed, brake point and passing intent from the resulting vehicle motion. Follow AiDrive in js/physics/ai-drive.js using LSP.
2. Before the edit save a baseline in the checkout: node tools/check/ai-tactics-ab.mjs --save artifacts/ai-ab/base.json --track monza,spa --laps 3 --runs 5 (one background job, minutes). After it, rerun with --against artifacts/ai-ab/base.json. Runs are deterministic per seed but chaotic, so compare medians and treat a delta inside the run-to-run spread as unproven. node tools/check/ai-race.mjs tactics --track <id> drills into one circuit. Isolate lap-one congestion from clean-air pace.
3. Report attempts, completed passes, contacts and stuck time where observed. Preserve per-tick ordering and avoid new allocations or per-circuit fixes.
