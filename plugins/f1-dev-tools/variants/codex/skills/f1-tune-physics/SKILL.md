---
name: f1-tune-physics
description: "Use when asked to investigate player handling, understeer, oversteer, braking, grip and turn-in with controlled physics comparisons in Apex 26 (brycejmurrin/f1-game)."
---

# Tune physics

Use the checkout’s `.claude/skills/tune-physics/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_sim_trace` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

Read docs/PHYSICS.md. Pin assists, seat, speed, tyre state and track. Separate camera motion from measured car yaw.

1. Run TRACK=monza FRAC=0.0 node tools/check/player-dyn.mjs --json for skidpad and step steer. For lockup run node tools/check/lockup-bench.mjs --json. Save the baseline.
2. Change one parameter at a time when authorized. Compare the same input trace, yaw response, lateral acceleration and braking distance. Check both coast and brake entry and repeat on another circuit.
3. Report units, settings and regressions. Respect the PACE speed scale. With assists off, keep racing-line and track curvature data out of player controls.
