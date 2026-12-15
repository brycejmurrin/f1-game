---
name: f1-ai-racecraft
description: "Use when Apex 26 AI gets stuck or overtakes poorly."
---

# Ai racecraft

Read `.claude/skills/ai-racecraft/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_agent` before hosted work. Use one browser owner.

Record circuit, driver, ratings, lap, seed, nearby cars and caution level; a flag holding the field → f1-race-incidents-control.

1. Inspect the field around the first poor decision. Separate target speed, brake point and passing intent from vehicle motion. Trace AiDrive (js/physics/ai-drive.js) with LSP.
2. Baseline before the edit: node tools/check/ai-tactics-ab.mjs --save artifacts/ai-ab/base.json --track monza,spa --laps 3 --runs 5 (one background job); after it, rerun with --against artifacts/ai-ab/base.json. Runs are seed-deterministic but chaotic: compare medians; a delta inside the run spread is unproven. One circuit: node tools/check/ai-race.mjs tactics --track <id>. Isolate lap-one congestion from clean-air pace.
3. Report attempts, passes, contacts and stuck time. Keep per-tick ordering; no new allocations or per-circuit fixes.
