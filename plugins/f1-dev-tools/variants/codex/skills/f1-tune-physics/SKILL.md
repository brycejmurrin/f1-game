---
name: f1-tune-physics
description: "Use when asked to investigate player handling, understeer, oversteer, braking, grip and turn-in with controlled physics comparisons in Apex 26 (brycejmurrin/f1-game)."
---

# Tune physics

Read `.claude/skills/tune-physics/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_sim_trace` support before hosted work. Keep one browser owner.

Read docs/PHYSICS.md. Pin assists, seat, speed, tyre state and track. Separate camera motion from measured car yaw.

1. Run TRACK=monza FRAC=0.0 node tools/check/player-dyn.mjs --json for skidpad and step steer. For lockup run node tools/check/lockup-bench.mjs --json. Save the baseline.
2. Change one parameter at a time when authorized. Compare the same input trace, yaw response, lateral acceleration and braking distance. Check both coast and brake entry and repeat on another circuit.
3. Landing a default moves the committed baseline tests/data/physics-baseline.json, so node --test tests/unit/physics-characterization-vm.test.mjs goes red by design. Confirm that only the intended field moved, never hand-edit the JSON, and request a CI re-bless from the orchestrator.
4. Report units, settings and regressions. Respect the PACE speed scale. With assists off, keep racing-line and track curvature data out of player controls.
