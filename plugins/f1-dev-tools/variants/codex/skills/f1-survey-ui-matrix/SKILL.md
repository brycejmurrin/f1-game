---
name: f1-survey-ui-matrix
description: "Use when asked to audit responsive UI across screen sizes, iPhone landscape, touch targets, clipping and interface scales in Apex 26 (brycejmurrin/f1-game)."
---

# Survey ui matrix

Use the checkout’s `.claude/skills/survey-ui-matrix/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_ui_fit` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

List valid screens and viewports via node tools/ui/layout-audit.mjs --list or the hosted catalog. Pin target build, orientation, safe insets and scale.

1. Measure one cell first, for example {"screen":"settings","viewport":"ios-iphone-landscape"}. Record clipped bounds, tap sizes and offscreen controls. Use apex_ui_inspect for the affected element.
2. For a guided journey call apex_ui_mission_plan with mission first-race or settings-persistence. It only plans. For a matrix preview apex_job_start kind ui_matrix with the affected screens and viewports, then track the owned job.
3. Compare matching before/after cells and show the worst delta, screenshot and remaining untested combinations. Mark emulated device insets explicitly.
